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
import { circuitElementList } from './metadata'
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
    showError(
      "Partial circuit beautification is not yet available. Deselect all components to beautify the entire circuit.",
    );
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

    // Preserve the active circuit's original bounding-box centroid before clearing layout.
    const activeInstances = circuitElementList.flatMap((typeName) => globalScope[typeName] ?? []);
    const { computeCircuitCentroid } = await import("./data/autoLayout");
    const originalCentroid = computeCircuitCentroid(activeInstances);

    activeCircuit.layout = undefined;
    importStarted = true;
    const importOptions = originalCentroid
      ? { targetCentroids: new Map([[Number(activeCircuitId), originalCentroid]]) }
      : undefined;
    const result = await importCanonical(project, importOptions);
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

    showMessage("Circuit layout updated.");

    showMessage("Verifying circuit integrity...");

    const { canonicalHash: newHash } = await canonicaliseProject(Object.values(getScopeList()));

    if (newHash === originalHash) {
      showMessage("Circuit beautified successfully. Logic integrity verified.");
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
        showError("Circuit integrity check failed. Original circuit restored.");
      } else {
        showError("Circuit integrity check failed. Unable to restore the original circuit.");
      }
    }
  } catch (err) {
    console.error("[beautifyCircuit] Error:", err);
    const errMsg = err instanceof Error ? err.message : String(err);
    if (!importStarted) {
      showError(`Circuit beautification failed: ${errMsg}`);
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
        ? `Circuit beautification failed. Original circuit restored: ${errMsg}`
        : `Circuit beautification failed and the original circuit could not be restored. Project state may be incomplete: ${errMsg}`,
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
