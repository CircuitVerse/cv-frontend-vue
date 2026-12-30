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
import { bitConverterDialog, showMessage } from './utils'
import { keyBinder } from '#/components/DialogBox/CustomShortcut.vue'
import { ExportProject } from '#/components/DialogBox/ExportProject.vue'
import { ImportProject } from '#/components/DialogBox/ImportProject.vue'
import { canonicaliseProject, canonicaliseScopeWithInstanceMap } from './data/canonical'
import { importCanonical, resolvePortNode } from './data/importCanonical'
import { scopeList, switchCircuit } from './circuit'
import { backUp, scheduleBackup } from './data/backupCircuit'
import { simulationArea } from './simulationArea'
import { syncTestbenchWithScope } from './testbench'
import { annotationList, circuitElementList } from './metadata'
import modules from './modules'
import Node from './node'
import { SimulatorStore } from '#/store/SimulatorStore/SimulatorStore'
import { useActions } from '#/store/SimulatorStore/actions'
import { useProjectStore } from '#/store/projectStore'

/** Show an error toast without setting the simulation error flag. */
const showErrorNotification = (message) => useActions().showMessage(message, 'error')

function isScopeListUnchanged(expected) {
  const current = getScopeList();
  const keys = Object.keys(current);
  return keys.length === expected.size && keys.every((k) => current[k] === expected.get(k));
}

function snapshotScopeContents(scopes) {
  return new Map(scopes.map((scope) => [String(scope.id), JSON.stringify(backUp(scope))]));
}

function isProjectStateUnchanged(expectedScopes, expectedContents) {
  if (!isScopeListUnchanged(expectedScopes)) return false;
  const current = getScopeList();
  for (const [id, snapshot] of expectedContents) {
    if (!current[id] || JSON.stringify(backUp(current[id])) !== snapshot) return false;
  }
  return true;
}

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
    showErrorNotification(
      "Partial circuit beautification is not yet available. Deselect all components to beautify the entire circuit.",
    );
    return;
  }

  const startingScope = globalScope;
  const activeCircuitId = String(startingScope.id);
  const startingScopes = new Map(Object.entries(getScopeList()));
  const scopes = Object.values(getScopeList());
  const savedScopeState = new Map(
    scopes.map((scope) => [
      String(scope.id),
      {
        backups: [...scope.backups],
        history: [...scope.history],
        testbenchData: scope.testbenchData,
        subcircuitSymbol: scope.layout ? { ...scope.layout } : undefined,
        viewport: { scale: scope.scale, ox: scope.ox, oy: scope.oy },
      },
    ]),
  );
  let importStarted = false;
  let committedScopes;
  let committedContents;
  let originalProject;
  let nativeProjectBackup;
  try {
    nativeProjectBackup = captureNativeProjectBackup(scopes, startingScope.id);
  } catch (e) {
    console.error("[beautifyCircuit] Failed to capture native project backup:", e);
  }

  // Acquire the beautify-in-progress guard so concurrent beautify calls cannot
  // race with this full-circuit import/ELK pass.
  beautifyInProgress = true;

  try {
    // Capture undo snapshot, content snapshots, and centroid from the starting circuit before any await.
    const startingContents = snapshotScopeContents(scopes);
    const preBeautifyBackup = startingContents.get(activeCircuitId);
    const startingInstances = circuitElementList.flatMap(
      (typeName) => startingScope[typeName] ?? [],
    );
    const { computeCircuitCentroid } = await import("./data/autoLayout");
    const originalCentroid = computeCircuitCentroid(startingInstances);
    const expectedAnnotations = annotationList.reduce(
      (sum, typeName) => sum + (startingScope[typeName]?.length ?? 0),
      0,
    );

    const project = await canonicaliseProject(scopes);
    if (!isProjectStateUnchanged(startingScopes, startingContents)) {
      showErrorNotification("Project changed during beautification. Operation cancelled.");
      return;
    }

    originalProject = JSON.parse(JSON.stringify(project));
    const activeCircuit = project.circuits[activeCircuitId];
    if (!activeCircuit) {
      throw new Error(`Active circuit "${activeCircuitId}" was not found.`);
    }
    const originalLayout = activeCircuit.layout;

    // Store original canonical hash for logic integrity verification
    const originalHash = project.canonicalHash;

    // Keep locked components stationary - record their canonical IDs so each
    // locked instance can be matched 1-to-1 after importCanonical rebuilds scopes.
    const childHashes = new Map();
    for (const [id, circuit] of Object.entries(project.circuits)) {
      childHashes.set(Number(id), circuit.canonicalHash);
    }

    const lockedByScope = new Map();
    for (const scope of scopes) {
      const hasLocked = Object.keys(scope).some((key) => {
        const list = scope[key];
        return Array.isArray(list) && list.some((comp) => comp?.isPositionLocked);
      });
      if (!hasLocked) continue;

      const { instanceToId } = await canonicaliseScopeWithInstanceMap(scope, childHashes);
      if (!isProjectStateUnchanged(startingScopes, startingContents)) {
        showErrorNotification("Project changed during beautification. Operation cancelled.");
        return;
      }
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

    // Preserve scope symbol, annotations, component-level subcircuitMetadata, and
    // dangling wire stubs (< 2 ports) before clearing activeCircuit.layout.
    const scopeSymbol = savedScopeState.get(activeCircuitId)?.subcircuitSymbol;
    const savedSubcircuitSymbol =
      originalLayout?.subcircuitSymbol ??
      (scopeSymbol
        ? {
            width: scopeSymbol.width,
            height: scopeSymbol.height,
            titleX: scopeSymbol.title_x,
            titleY: scopeSymbol.title_y,
            titleEnabled: scopeSymbol.titleEnabled,
          }
        : undefined);
    const savedAnnotations = originalLayout?.annotations ?? [];
    const savedSubcircuitMetadata = new Map();
    if (originalLayout) {
      for (const [key, value] of Object.entries(originalLayout)) {
        if (
          key === "subcircuitSymbol" ||
          key === "intermediateNodes" ||
          key === "annotations"
        ) {
          continue;
        }
        if (value?.subcircuitMetadata) {
          savedSubcircuitMetadata.set(key, { ...value.subcircuitMetadata });
        }
      }
    }
    const danglingStubs = [];
    if (originalLayout?.intermediateNodes) {
      for (const net of activeCircuit.netlist.nets) {
        if (net.connections.length < 2 && originalLayout.intermediateNodes[net.id]) {
          danglingStubs.push({ net, routing: originalLayout.intermediateNodes[net.id] });
        }
      }
    }

    if (!isProjectStateUnchanged(startingScopes, startingContents)) {
      showErrorNotification("Project changed during beautification. Operation cancelled.");
      return;
    }

    activeCircuit.layout = undefined;
    importStarted = true;
    const importOptions = {};
    if (originalCentroid) {
      importOptions.targetCentroids = new Map([[Number(activeCircuitId), originalCentroid]]);
    }
    if (savedSubcircuitSymbol || savedSubcircuitMetadata.size > 0) {
      importOptions.preservedSubcircuitLayouts = new Map([
        [
          Number(activeCircuitId),
          {
            subcircuitSymbol: savedSubcircuitSymbol,
            subcircuitMetadata:
              savedSubcircuitMetadata.size > 0 ? savedSubcircuitMetadata : undefined,
          },
        ],
      ]);
    }
    const result = await importCanonical(
      project,
      Object.keys(importOptions).length > 0 ? importOptions : undefined,
    );
    if (!result.success) throw new Error(result.errors.join("\n"));
    committedScopes = new Map(Object.entries(getScopeList()));

    // Restore locked component positions and dangling wire stubs for every
    // scope this operation still owns. Subcircuit symbol and component-level
    // subcircuitMetadata are applied inside importCanonical before parent
    // SubCircuit instances snapshot this scope.
    let registryChanged = false;
    const scopesToMap = new Set(lockedByScope.keys());
    if (danglingStubs.length > 0) {
      scopesToMap.add(activeCircuitId);
    }
    for (const scopeId of scopesToMap) {
      const rebuiltScope = getScopeList()[scopeId];
      if (!rebuiltScope || rebuiltScope !== committedScopes.get(scopeId)) {
        registryChanged = true;
        continue;
      }
      const { instanceMap } = await canonicaliseScopeWithInstanceMap(rebuiltScope, childHashes);
      if (!isScopeListUnchanged(committedScopes)) {
        registryChanged = true;
      }
      if (getScopeList()[scopeId] !== rebuiltScope) {
        continue;
      }

      const lockedMap = lockedByScope.get(scopeId);
      if (lockedMap) {
        for (const [canonicalId, pos] of lockedMap) {
          const comp = instanceMap.get(canonicalId);
          if (!comp) continue;
          comp.x = pos.x;
          comp.y = pos.y;
          comp.isPositionLocked = true;
          comp.update?.();
        }
      }

      if (scopeId === activeCircuitId) {
        for (const { net, routing } of danglingStubs) {
          let dx = 0;
          let dy = 0;
          if (net.connections.length === 1) {
            const portRef = net.connections[0];
            const compId = portRef.slice(0, portRef.indexOf("."));
            const oldPos = originalLayout?.[compId];
            const rebuiltComp = instanceMap.get(compId);
            if (oldPos && rebuiltComp) {
              dx = rebuiltComp.x - oldPos.x;
              dy = rebuiltComp.y - oldPos.y;
            }
          }
          const junctionNodes = routing.nodes.map(
            (pt) => new Node(pt.x + dx, pt.y + dy, 2, rebuiltScope.root, net.bitWidth),
          );
          const resolve = (ep) =>
            typeof ep === "number" ? junctionNodes[ep] : resolvePortNode(ep, instanceMap);
          for (const [a, b] of routing.connections) {
            resolve(a)?.connect(resolve(b));
          }
        }
      }
    }

    applySavedScopeState(savedScopeState, false, committedScopes);

    const rebuiltScope = getScopeList()[activeCircuitId];
    if (!rebuiltScope) {
      throw new Error(`Rebuilt circuit "${activeCircuitId}" was not found.`);
    }

    const ownsActiveScope = rebuiltScope === committedScopes.get(activeCircuitId);
    if (ownsActiveScope) {
      // Rebuild saved annotations (Text, shapes, images) dropped when layout was cleared.
      for (const ann of savedAnnotations) {
        const Constructor = modules[ann.type];
        if (typeof Constructor !== "function") continue;
        const instance = new Constructor(ann.x, ann.y, rebuiltScope, ...ann.constructorParamaters);
        instance.label = ann.label ?? "";
        instance.labelDirection = ann.labelDirection;
        instance.propagationDelay = ann.propagationDelay;
      }

      // Store pre-beautify snapshot for Undo. scheduleBackup() intentionally clears
      // pending redo history when the new layout differs (standard edit semantics).
      if (rebuiltScope.backups[rebuiltScope.backups.length - 1] !== preBeautifyBackup) {
        rebuiltScope.backups.push(preBeautifyBackup);
      }
      scheduleBackup(rebuiltScope);
      if (rebuiltScope === globalScope) {
        syncTestbenchWithScope(rebuiltScope);
      }
    }

    if (registryChanged || !isScopeListUnchanged(committedScopes)) {
      showErrorNotification(
        "Project changed during beautification. Saved circuit data restored; verification skipped.",
      );
      return;
    }

    committedContents = snapshotScopeContents(Object.values(getScopeList()));
    showMessage("Circuit layout updated.");
    showMessage("Verifying circuit integrity...");

    const actualAnnotations = annotationList.reduce(
      (sum, typeName) => sum + (rebuiltScope[typeName]?.length ?? 0),
      0,
    );
    const { canonicalHash: newHash } = await canonicaliseProject(Object.values(getScopeList()));
    if (!isProjectStateUnchanged(committedScopes, committedContents)) {
      showErrorNotification(
        "Project changed during beautification verification. Keeping latest changes.",
      );
      return;
    }

    if (newHash === originalHash && actualAnnotations === expectedAnnotations) {
      showMessage("Circuit beautified successfully. Logic integrity verified.");
    } else {
      if (newHash !== originalHash) {
        console.error(`[beautifyCircuit] Logic integrity FAILED: hash changed!`);
        console.error(`   Original: ${originalHash}`);
        console.error(`   After:    ${newHash}`);
      } else {
        console.error(
          `[beautifyCircuit] Annotation count mismatch: expected ${expectedAnnotations}, got ${actualAnnotations}`,
        );
      }

      const restored = await restorePreBeautifyState({
        originalProject,
        nativeProjectBackup,
        savedScopeState,
        targetFocusId: activeCircuitId,
        expectedScopes: committedScopes,
        expectedContents: committedContents,
      });
      showErrorNotification(
        restored
          ? "Circuit integrity check failed. Original circuit restored."
          : "Circuit integrity check failed. Unable to restore the original circuit.",
      );
    }
  } catch (err) {
    console.error("[beautifyCircuit] Error:", err);
    const errMsg = err instanceof Error ? err.message : String(err);
    if (
      !importStarted ||
      (committedScopes &&
        (committedContents
          ? !isProjectStateUnchanged(committedScopes, committedContents)
          : !isScopeListUnchanged(committedScopes)))
    ) {
      showErrorNotification(`Circuit beautification failed: ${errMsg}`);
      return;
    }
    const restored = await restorePreBeautifyState({
      originalProject,
      nativeProjectBackup,
      savedScopeState,
      targetFocusId: activeCircuitId,
      expectedScopes: committedScopes,
      expectedContents: committedContents,
    });
    showErrorNotification(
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
function captureNativeProjectBackup(scopes, focussedCircuitId = globalScope.id) {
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
    focussedCircuit: String(focussedCircuitId),
    orderedTabs: (simulatorStore.circuit_list || []).map((c) => String(c.id)),
    scopes: orderedScopes,
  });
}

function applySavedScopeState(savedScopeState, restoreViewport = false, ownedScopes = undefined) {
  for (const [id, state] of savedScopeState) {
    const restoredScope = getScopeList()[id];
    if (!restoredScope) continue;
    if (ownedScopes && restoredScope !== ownedScopes.get(id)) continue;
    restoredScope.backups = [...state.backups];
    restoredScope.history = [...state.history];
    restoredScope.testbenchData = state.testbenchData;
    if (restoreViewport && state.viewport) {
      restoredScope.scale = state.viewport.scale;
      restoredScope.ox = state.viewport.ox;
      restoredScope.oy = state.viewport.oy;
    }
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
  expectedScopes,
  expectedContents,
}) {
  if (
    expectedScopes &&
    (expectedContents
      ? !isProjectStateUnchanged(expectedScopes, expectedContents)
      : !isScopeListUnchanged(expectedScopes))
  ) {
    return false;
  }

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
      applySavedScopeState(savedScopeState, true);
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
