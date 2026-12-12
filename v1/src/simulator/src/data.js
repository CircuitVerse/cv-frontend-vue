import { fullView } from './ux'
import { createSubCircuitPrompt } from './subcircuit'
import save from './data/save'
import load from './data/load'
import createSaveAsImgPrompt from './data/saveImage'
import { clearProject, newProject, saveOffline, openOffline, recoverProject } from './data/project'
import { createNewCircuitScope } from './circuit'
import { createCombinationalAnalysisPrompt } from './combinationalAnalysis'
import { colorThemes } from './themer/themer'
import { showTourGuide } from './tutorials'
import { createVerilogCircuit } from './Verilog2CV'
import { generateVerilog } from './verilog'
import { bitConverterDialog, showError, showMessage } from './utils'
import { keyBinder } from '#/components/DialogBox/CustomShortcut.vue'
import { ExportProject } from '#/components/DialogBox/ExportProject.vue'
import { ImportProject } from '#/components/DialogBox/ImportProject.vue'
import { canonicaliseProject, canonicaliseScopeWithInstanceMap } from './data/canonical'
import { importCanonical } from './data/importCanonical'
import { scopeList, switchCircuit } from './circuit'
import { backUp, scheduleBackup } from './data/backupCircuit'
import { simulationArea } from './simulationArea'
import { syncTestbenchWithScope } from './testbench'
import { partialBeautifyCircuit } from './data/partialBeautify'
import { SimulatorStore } from '#/store/SimulatorStore/SimulatorStore'
import { useProjectStore } from '#/store/projectStore'

/** Safely unwrap scopeList whether it's a plain object or a Vue ref */
function getScopeList() {
  return scopeList?.value ?? scopeList;
}

let beautifyInProgress = false;

const logixFunction = {};
logixFunction.save = save;
logixFunction.load = load;
logixFunction.createSaveAsImgPrompt = createSaveAsImgPrompt;
logixFunction.clearProject = clearProject;
logixFunction.newProject = newProject;
logixFunction.saveOffline = saveOffline;
logixFunction.createOpenLocalPrompt = openOffline;
logixFunction.recoverProject = recoverProject;
logixFunction.createSubCircuitPrompt = createSubCircuitPrompt;
logixFunction.createCombinationalAnalysisPrompt = createCombinationalAnalysisPrompt;
logixFunction.fullViewOption = fullView;
logixFunction.colorThemes = colorThemes;
logixFunction.showTourGuide = showTourGuideHelper;
logixFunction.newVerilogModule = createVerilogCircuit;
logixFunction.generateVerilog = generateVerilog;
logixFunction.bitconverter = bitConverterDialog;
logixFunction.createNewCircuitScope = createNewCircuit;
logixFunction.customShortcut = keyBinder;
logixFunction.ExportProject = ExportProject;
logixFunction.ImportProject = ImportProject;
logixFunction.beautifyCircuit = triggerBeautifyCircuit;
export default logixFunction;

// Hack to restart tour guide
function showTourGuideHelper() {
  setTimeout(() => {
    showTourGuide();
  }, 100);
}

// Hack to call createNewCircuitScope with keyboard shortcut
function createNewCircuit() {
  createNewCircuitScope();
}

/**
 * Rebuilds the active circuit with ELK while preserving project state and undo history.
 */
async function triggerBeautifyCircuit() {
  if (beautifyInProgress) return;
  const selected = simulationArea.multipleObjectSelections || [];
  const selectedComponents = selected.filter(
    (component) =>
      component &&
      typeof component.objectType === "string" &&
      component.objectType !== "Wire" &&
      component.objectType !== "CircuitElement" &&
      component.objectType !== "Text" &&
      component.type !== 2, // exclude intermediate nodes
  );
  if (selectedComponents.length > 0) {
    await triggerPartialBeautifyCircuit(selectedComponents);
    return;
  }
  // The user explicitly selected something, but it contained no beautifiable
  // circuit components (only Text/intermediate nodes). Do not silently fall
  // through to a full-circuit beautify.
  if (selected.length > 0) {
    showMessage("Selection contains no circuit components to beautify.");
    return;
  }

  const scopes = Object.values(getScopeList());
  const activeCircuitId = String(globalScope.id);
  const savedScopeState = new Map(
    scopes.map((scope) => [
      String(scope.id),
      {
        backups: [...scope.backups],
        history: [...scope.history],
        testbenchData: scope.testbenchData,
        subcircuitSymbol: scope.layout ? { ...scope.layout } : undefined,
        subcircuitMetadata: new Map(
          Object.keys(scope).filter((k) => k.endsWith("SubCircuitMetadata")).map((k) => [k, Reflect.get(scope, k)])
        ),
      },
    ]),
  );
  let importStarted = false;
  let originalProject;
  let nativeProjectBackup;
  try {
    nativeProjectBackup = captureNativeProjectBackup(scopes);
  } catch (e) {
    console.error("[beautifyCircuit] Failed to capture native project backup:", e);
  }

  // Acquire the beautify-in-progress guard so concurrent beautify calls cannot
  // race with this full-circuit import/ELK pass.
  beautifyInProgress = true;

  try {
    // Capture full-circuit undo snapshot BEFORE import (for undo/redo history)
    const preBeautifyBackup = JSON.stringify(backUp(globalScope));

    const project = await canonicaliseProject(scopes);
    originalProject = JSON.parse(JSON.stringify(project));
    const activeCircuit = project.circuits[activeCircuitId];
    if (!activeCircuit) {
      throw new Error(`Active circuit "${activeCircuitId}" was not found.`);
    }

    // Store original canonical hash for logic integrity verification
    const originalHash = project.canonicalHash;
    console.log(`🔍 [beautifyCircuit] Original circuit canonical hash: ${originalHash}`);

    // Keep locked components stationary - record their canonical IDs so each
    // locked instance can be matched 1-to-1 after importCanonical rebuilds scopes.
    const childHashes = new Map();
    for (const [id, circuit] of Object.entries(project.circuits)) {
      childHashes.set(Number(id), circuit.canonicalHash);
    }

    const lockedByScope = new Map();
    for (const scope of Object.values(getScopeList())) {
      const hasLocked = Object.keys(scope).some((key) => {
        const list = scope[key];
        return Array.isArray(list) && list.some((comp) => comp?.isPositionLocked);
      });
      if (!hasLocked) continue;

      const { instanceToId } = await canonicaliseScopeWithInstanceMap(scope, childHashes);
      const lockedMap = new Map();
      for (const [comp, canonicalId] of instanceToId) {
        if (comp?.isPositionLocked) {
          lockedMap.set(canonicalId, { x: comp.x, y: comp.y });
        }
      }
      if (lockedMap.size > 0) {
        lockedByScope.set(String(scope.id), lockedMap);
      }
    }

    // Preserve Scope-shaped layout (width, height, title_x, title_y, titleEnabled)
    // and subcircuitMetadata before clearing canonical layout.
    const savedSubcircuitSymbol = savedScopeState.get(activeCircuitId)?.subcircuitSymbol;
    const savedSubcircuitMetadata = new Map();
    for (const [key, value] of Object.entries(activeCircuit)) {
      if (key.endsWith("SubCircuitMetadata")) {
        savedSubcircuitMetadata.set(key, Reflect.get(activeCircuit, key));
      }
    }

    activeCircuit.layout = undefined;
    importStarted = true;
    const result = await importCanonical(project);
    if (!result.success) throw new Error(result.errors.join("\n"));

    // Restore subcircuitSymbol and subcircuitMetadata after import
    if (savedSubcircuitSymbol) {
      const rebuiltScope = getScopeList()[activeCircuitId];
      if (rebuiltScope) {
        rebuiltScope.layout = { ...savedSubcircuitSymbol };
      }
    }
    if (savedSubcircuitMetadata.size > 0) {
      const rebuiltScope = getScopeList()[activeCircuitId];
      if (rebuiltScope) {
        for (const [key, value] of savedSubcircuitMetadata) {
          Reflect.set(rebuiltScope, key, value);
        }
      }
    }

    // Apply locked component positions to the exact matching rebuilt instances
    for (const [scopeId, lockedMap] of lockedByScope) {
      const rebuiltScope = getScopeList()[scopeId];
      if (!rebuiltScope) continue;
      const { instanceMap } = await canonicaliseScopeWithInstanceMap(rebuiltScope, childHashes);
      for (const [canonicalId, pos] of lockedMap) {
        const comp = instanceMap.get(canonicalId);
        if (!comp) continue;
        comp.x = pos.x;
        comp.y = pos.y;
        comp.isPositionLocked = true;
        comp.update?.();
      }
    }

    for (const [id, state] of savedScopeState) {
      const rebuiltScope = getScopeList()[id];
      if (!rebuiltScope) continue;
      rebuiltScope.backups = [...state.backups];
      rebuiltScope.history = [...state.history];
      rebuiltScope.testbenchData = state.testbenchData;
    }

    const rebuiltScope = getScopeList()[activeCircuitId];
    if (!rebuiltScope) {
      throw new Error(`Rebuilt circuit "${activeCircuitId}" was not found.`);
    }

    // Capture undo snapshot BEFORE import (store pre-beautify state for undo)
    if (rebuiltScope.backups[rebuiltScope.backups.length - 1] !== preBeautifyBackup) {
      rebuiltScope.backups.push(preBeautifyBackup);
    }
    scheduleBackup(rebuiltScope);
    syncTestbenchWithScope(rebuiltScope);

    // ── Progress: Beautification Done ──
    showMessage("Beautification done");

    // ── Progress: Post-Beautification Test Run ──
    showMessage("🔬 Post-beautification logic integrity test running...");

    const { canonicalHash: newHash } = await canonicaliseProject(Object.values(getScopeList()));

    if (newHash === originalHash) {
      // ── Progress: Test Verified ──
      showMessage("Test verified: logic integrity preserved");
      console.log(`[beautifyCircuit] Logic integrity VERIFIED: canonical hash preserved (${newHash})`);
    } else {
      // ── Progress: Test Failed, Attempting Restoration ──
      console.error(`[beautifyCircuit] Logic integrity FAILED: hash changed!`);
      console.error(`   Original: ${originalHash}`);
      console.error(`   After:    ${newHash}`);

      const restored = await restorePreBeautifyState({
        originalProject,
        nativeProjectBackup,
        savedScopeState,
        targetFocusId: activeCircuitId,
      });
      if (restored) {
        // ── Progress: Restoration Succeeded ──
        showError("Test failed: logic integrity check failed — circuit restored");
      } else {
        showError("Test failed: logic integrity check failed — restoration failed");
      }
    }
  } catch (err) {
    console.error("[beautifyCircuit] Error:", err);
    const errMsg = err instanceof Error ? err.message : String(err);
    if (!importStarted) {
      showError(`Beautify Circuit failed: ${errMsg}`);
      return;
    }
    const restored = await restorePreBeautifyState({
      originalProject,
      nativeProjectBackup,
      savedScopeState,
      targetFocusId: activeCircuitId,
    });
    showError(
      restored
        ? `Beautify Circuit failed: ${errMsg}`
        : `Beautify Circuit failed (restoration failed — project may be incomplete): ${errMsg}`,
    );
  } finally {
    beautifyInProgress = false;
  }
}

/**
 * Captures a serialized native CircuitVerse project backup in dependency order
 * without prompting or mutating UI/store state.
 */
function captureNativeProjectBackup(scopes) {
  const scopeById = new Map(scopes.map((s) => [String(s.id), s]));
  const orderedScopes = [];
  const visited = new Set();

  function visit(id) {
    if (visited.has(id)) return;
    visited.add(id);
    const scope = scopeById.get(id);
    if (!scope) return;
    const deps = typeof scope.getDependencies === "function" ? scope.getDependencies() : [];
    for (const depId of deps) {
      visit(String(depId));
    }
    orderedScopes.push(backUp(scope));
  }

  for (const id of scopeById.keys()) {
    visit(id);
  }

  const simulatorStore = SimulatorStore();
  const projectStore = useProjectStore();
  return JSON.stringify({
    name: projectStore.getProjectNameDefined ? projectStore.getProjectName.trim() : "Untitled",
    timePeriod: simulationArea.timePeriod,
    clockEnabled: simulationArea.clockEnabled,
    focussedCircuit: String(globalScope.id),
    orderedTabs: (simulatorStore.circuit_list || []).map((c) => String(c.id)),
    scopes: orderedScopes,
  });
}

function applySavedScopeState(savedScopeState) {
  for (const [id, state] of savedScopeState) {
    const restoredScope = getScopeList()[id];
    if (!restoredScope) continue;
    restoredScope.backups = [...state.backups];
    restoredScope.history = [...state.history];
    restoredScope.testbenchData = state.testbenchData;
  }
}

/**
 * Restores the entire project registry to its pre-beautification state.
 * Falls back to native `load()` when `importCanonical` is unavailable or fails
 * after resetting `scopeList`, avoiding partial/detached scope mutations.
 */
async function restorePreBeautifyState({
  originalProject,
  nativeProjectBackup,
  savedScopeState,
  targetFocusId,
}) {
  let restored = false;

  if (originalProject) {
    try {
      const restoreResult = await importCanonical(originalProject);
      if (!restoreResult.success) {
        throw new Error(restoreResult.errors.join("\n"));
      }
      applySavedScopeState(savedScopeState);
      restored = true;
    } catch (restoreErr) {
      console.error("[beautifyCircuit] Canonical project restore failed:", restoreErr);
    }
  }

  if (!restored && nativeProjectBackup) {
    try {
      load(JSON.parse(nativeProjectBackup));
      applySavedScopeState(savedScopeState);
      restored = true;
    } catch (fallbackErr) {
      console.error("[beautifyCircuit] Native project restore failed:", fallbackErr);
    }
  }

  if (restored) {
    if (
      targetFocusId &&
      getScopeList()[targetFocusId] &&
      String(globalScope?.id) !== String(targetFocusId)
    ) {
      switchCircuit(String(targetFocusId));
    }
    syncTestbenchWithScope(globalScope);
  }

  return restored;
}

/**
 * Collects child scope canonical hashes in dependency order so scopes containing
 * SubCircuit components can be canonicalized without missing-child-hash errors.
 */
async function collectChildHashes(rootScope, scopeMap, precomputedProject) {
  const childHashes = new Map();
  if (precomputedProject?.circuits) {
    for (const [id, circuit] of Object.entries(precomputedProject.circuits)) {
      childHashes.set(Number(id), circuit.canonicalHash);
    }
    return childHashes;
  }

  const visited = new Set();
  async function visit(scope) {
    const numId = Number(scope.id);
    if (visited.has(numId)) return;
    visited.add(numId);
    for (const sub of scope.SubCircuit ?? []) {
      const childScope = scopeMap[String(sub.id)];
      if (childScope) await visit(childScope);
    }
    if (scope !== rootScope) {
      const { canonicalScope } = await canonicaliseScopeWithInstanceMap(scope, childHashes);
      childHashes.set(numId, canonicalScope.canonicalHash);
    }
  }
  await visit(rootScope);
  return childHashes;
}

/**
 * Beautifies only the selected subset of components in the active circuit.
 * Unselected components remain at their current positions; wires crossing
 * the selection boundary are re-drawn orthogonally.
 *
 * @param {object[]} selectedComponents - Live component instances chosen by the user.
 */
async function triggerPartialBeautifyCircuit(selectedComponents) {
  if (beautifyInProgress) return;

  // Filter out annotations, intermediate nodes, and non-circuit elements
  const validSelectedComponents = selectedComponents.filter(
    (comp) =>
      comp &&
      typeof comp.objectType === "string" &&
      comp.objectType !== "Wire" &&
      comp.objectType !== "CircuitElement" &&
      comp.objectType !== "Text" &&
      comp.type !== 2, // exclude intermediate nodes
  );

  if (validSelectedComponents.length === 0) {
    // Selection contained only annotations/wire-nodes → not a valid partial beautify
    console.warn("[partialBeautifyCircuit] Skipped: selection contains no circuit components");
    return;
  }

  // Capture starting scope to bind partial beautify to this circuit
  const startingScope = globalScope;
  const startingScopeId = startingScope.id;
  const isStartingScopeRegistered = () => getScopeList()[startingScopeId] === startingScope;

  // Enter protected try immediately after acquiring guard
  beautifyInProgress = true;

  let originalProject;
  let nativeProjectBackup;
  let preBackup;
  let savedScopeState = new Map();
  let layoutMutated = false;

  try {
    // ── Progress: Partial Beautification Start ──
    showMessage("Partial Beautification started...");

    // Snapshot before-state so the operation is undoable.
    preBackup = JSON.stringify(backUp(startingScope));
    if (startingScope.backups[startingScope.backups.length - 1] !== preBackup) {
      startingScope.backups.push(preBackup);
    }

    // Save scope state (backups/history) and a native project backup for all scopes
    // so rollback can always rebuild a clean, registered scopeList if importCanonical fails.
    const scopes = Object.values(getScopeList());
    try {
      nativeProjectBackup = captureNativeProjectBackup(scopes);
    } catch (e) {
      console.error("[partialBeautifyCircuit] Failed to capture native project backup:", e);
    }
    savedScopeState = new Map(
      scopes.map((scope) => [
        String(scope.id),
        {
          backups: [...scope.backups],
          history: [...scope.history],
          testbenchData: scope.testbenchData,
        },
      ]),
    );

    // Snapshot FULL project canonical state for reliable restore (same as full beautify)
    try {
      originalProject = await canonicaliseProject(scopes);
      originalProject = JSON.parse(JSON.stringify(originalProject));
    } catch (e) {
      console.error("[partialBeautifyCircuit] Failed to capture original project:", e);
    }

    const childHashes = await collectChildHashes(startingScope, getScopeList(), originalProject);

    const { canonicalScope, instanceMap, instanceToId } =
      await canonicaliseScopeWithInstanceMap(startingScope, childHashes);
    const { netlist } = canonicalScope;
    const { components, nets } = netlist;

    // Store original canonical hash for logic integrity verification
    const originalHash = canonicalScope.canonicalHash;
    console.log(`[partialBeautifyCircuit] Original circuit canonical hash: ${originalHash}`);

    // ── Progress: Beautification in progress ──
    showMessage("Beautifying selected components...");

    // Abort cleanly before mutating if startingScope was replaced/removed from
    // scopeList. Benign tab focus changes keep startingScope registered and proceed.
    if (!isStartingScopeRegistered()) {
      console.warn("[partialBeautifyCircuit] Starting scope was replaced before layout, aborting");
      return;
    }

    const layoutResult = await partialBeautifyCircuit(
      validSelectedComponents,
      components,
      nets,
      instanceMap,
      instanceToId,
      startingScope,
      () => !isStartingScopeRegistered(),
      () => {
        layoutMutated = true;
      },
    );

    if (!isStartingScopeRegistered()) {
      console.warn("[partialBeautifyCircuit] Starting scope was replaced during layout, skipping verification");
      return;
    }

    if (layoutResult?.status === "skipped") {
      console.warn(`[partialBeautifyCircuit] Skipped: ${layoutResult.reason}`);
      showMessage(`Partial beautification skipped: ${layoutResult.reason}`, 4000);
      return;
    }

    // ── Progress: Beautification Done ──
    showMessage("Partial beautification done");

    // ── Progress: Post-Beautification Test Run ──
    showMessage("Post-beautification logic integrity test running...");

    const { canonicalScope: newScope } = await canonicaliseScopeWithInstanceMap(
      startingScope,
      childHashes,
    );
    if (!isStartingScopeRegistered()) {
      console.warn("[partialBeautifyCircuit] Starting scope was replaced during verification, aborting");
      return;
    }
    const newHash = newScope.canonicalHash;

    if (newHash === originalHash) {
      // ── Progress: Test Verified ──
      showMessage("Test verified: logic integrity preserved");
      console.log(`[partialBeautifyCircuit] Logic integrity VERIFIED: canonical hash preserved (${newHash})`);
      scheduleBackup(startingScope);
    } else {
      // Hash mismatch - circuit logic was altered, revert using full project re-import
      console.error(`[partialBeautifyCircuit] Logic integrity FAILED: hash changed!`);
      console.error(`   Original: ${originalHash}`);
      console.error(`   After:    ${newHash}`);

      console.log("[partialBeautifyCircuit] Reverting circuit to pre-beautification state...");
      const restored = await restorePreBeautifyState({
        originalProject,
        nativeProjectBackup,
        savedScopeState,
        targetFocusId: String(globalScope?.id ?? startingScopeId),
      });

      // Report restoration only after it succeeds
      if (restored) {
        showError("Test failed: logic integrity check failed — circuit restored");
      } else {
        showError("Test failed: logic integrity check failed — restoration failed");
      }

      // ── Progress: Try Full Beautification ──
      showError("Partial beautification failed. Try full 'Beautify Circuit' (no selection) instead.", 5000);
    }
  } catch (err) {
    console.error("[partialBeautifyCircuit] Error:", err);
    const errMsg = err instanceof Error ? err.message : String(err);
    if (!isStartingScopeRegistered() || !layoutMutated) {
      showError(`Partial Beautify Circuit failed: ${errMsg}`, 5000);
      return;
    }
    const restored = await restorePreBeautifyState({
      originalProject,
      nativeProjectBackup,
      savedScopeState,
      targetFocusId: String(globalScope?.id ?? startingScopeId),
    });
    if (!restored && preBackup && isStartingScopeRegistered()) {
      // Last-resort: ensure at least the pre-backup exists on the registered scope so undo is possible
      if (startingScope.backups[startingScope.backups.length - 1] !== preBackup) {
        startingScope.backups.push(preBackup);
      }
    }
    // Show error for longer duration (5 seconds) so user can read it
    const suffix = restored ? "" : " (restoration failed)";
    showError(`Partial Beautify Circuit failed${suffix}: ${errMsg}`, 5000);
  } finally {
    // Release progress guard even if setup throws
    beautifyInProgress = false;
  }
}
