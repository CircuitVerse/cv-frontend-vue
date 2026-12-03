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
import { scopeList } from './circuit'
import { backUp, scheduleBackup } from './data/backupCircuit'
import { simulationArea } from './simulationArea'
import { syncTestbenchWithScope } from './testbench'
import { partialBeautifyCircuit } from './data/partialBeautify'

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
      component.objectType !== "CircuitElement",
  );
  if (selectedComponents.length > 0) {
    await triggerPartialBeautifyCircuit(selectedComponents);
    return;
  }
  beautifyInProgress = true;

  // ── Progress: Full Beautification Start ──
  showMessage("🎨 Full Beautification started...");

  const scopes = Object.values(getScopeList());
  const activeCircuitId = String(globalScope.id);
  const savedScopeState = new Map(
    scopes.map((scope) => [
      String(scope.id),
      {
        backups: [...scope.backups],
        history: [...scope.history],
        testbenchData: scope.testbenchData,
      },
    ]),
  );
  let originalProject;

  try {
    const project = await canonicaliseProject(scopes);
    originalProject = JSON.parse(JSON.stringify(project));
    const activeCircuit = project.circuits[activeCircuitId];
    if (!activeCircuit) {
      throw new Error(`Active circuit "${activeCircuitId}" was not found.`);
    }

    // Store original canonical hash for logic integrity verification
    const originalHash = project.canonicalHash;
    console.log(`🔍 [beautifyCircuit] Original circuit canonical hash: ${originalHash}`);

    activeCircuit.layout = undefined;
    const result = await importCanonical(project);
    if (!result.success) throw new Error(result.errors.join("\n"));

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
    const preBeautifyBackup = JSON.stringify(backUp(globalScope));
    if (rebuiltScope.backups[rebuiltScope.backups.length - 1] !== preBeautifyBackup) {
      rebuiltScope.backups.push(preBeautifyBackup);
    }
    scheduleBackup(rebuiltScope);
    syncTestbenchWithScope(rebuiltScope);

    // ── Progress: Beautification Done ──
    showMessage("✅ Beautification done");

    // ── Progress: Post-Beautification Test Run ──
    showMessage("🔬 Post-beautification logic integrity test running...");

    const { canonicalHash: newHash } = await canonicaliseProject(Object.values(getScopeList()));

    if (newHash === originalHash) {
      // ── Progress: Test Verified ──
      showMessage("✅ Test verified: logic integrity preserved");
      console.log(`✅ [beautifyCircuit] Logic integrity VERIFIED: canonical hash preserved (${newHash})`);
    } else {
      // ── Progress: Test Failed, Circuit Restored ──
      showError("❌ Test failed: logic integrity check failed — circuit restored");
      console.error(`❌ [beautifyCircuit] Logic integrity FAILED: hash changed!`);
      console.error(`   Original: ${originalHash}`);
      console.error(`   After:    ${newHash}`);
      throw new Error("Beautification altered circuit logic — canonical hash mismatch");
    }
  } catch (err) {
    console.error("[beautifyCircuit] Error:", err);
    if (originalProject) {
      try {
        const rollbackResult = await importCanonical(originalProject);
        if (!rollbackResult.success) {
          throw new Error(rollbackResult.errors.join("\n"));
        }
        for (const [id, state] of savedScopeState) {
          const restoredScope = getScopeList()[id];
          if (!restoredScope) continue;
          restoredScope.backups = [...state.backups];
          restoredScope.history = [...state.history];
          restoredScope.testbenchData = state.testbenchData;
        }
        syncTestbenchWithScope(getScopeList()[activeCircuitId]);
      } catch (rollbackError) {
        console.error("[beautifyCircuit] Rollback failed:", rollbackError);
      }
    }
    showError(`Beautify Circuit failed: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    beautifyInProgress = false;
  }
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
  beautifyInProgress = true;

  // ── Progress: Partial Beautification Start ──
  showMessage("🎨 Partial Beautification started...");

  // Snapshot FULL project canonical state for reliable restore (same as full beautify)
  let originalProject;
  try {
    const scopes = Object.values(getScopeList());
    originalProject = await canonicaliseProject(scopes);
    originalProject = JSON.parse(JSON.stringify(originalProject));
  } catch (e) {
    console.error("[partialBeautifyCircuit] Failed to capture original project:", e);
  }

  // Snapshot before-state so the operation is undoable.
  const preBackup = JSON.stringify(backUp(globalScope));
  if (globalScope.backups[globalScope.backups.length - 1] !== preBackup) {
    globalScope.backups.push(preBackup);
  }

  try {
    const { canonicalScope, instanceMap, instanceToId } =
      await canonicaliseScopeWithInstanceMap(globalScope);
    const { netlist } = canonicalScope;
    const { components, nets } = netlist;

    // Store original canonical hash for logic integrity verification
    const originalHash = canonicalScope.canonicalHash;
    console.log(`🔍 [partialBeautifyCircuit] Original circuit canonical hash: ${originalHash}`);

    // ── Progress: Beautification in progress ──
    showMessage("🔧 Beautifying selected components...");

    await partialBeautifyCircuit(
      selectedComponents,
      components,
      nets,
      instanceMap,
      instanceToId,
      globalScope,
    );

    // ── Progress: Beautification Done ──
    showMessage("✅ Partial beautification done");

    // ── Progress: Post-Beautification Test Run ──
    showMessage("🔬 Post-beautification logic integrity test running...");

    const { canonicalScope: newScope } = await canonicaliseScopeWithInstanceMap(globalScope);
    const newHash = newScope.canonicalHash;

    if (newHash === originalHash) {
      // ── Progress: Test Verified ──
      showMessage("✅ Test verified: logic integrity preserved");
      console.log(`✅ [partialBeautifyCircuit] Logic integrity VERIFIED: canonical hash preserved (${newHash})`);
      scheduleBackup(globalScope);
    } else {
      // Hash mismatch - circuit logic was altered, revert using full project re-import
      console.error(`❌ [partialBeautifyCircuit] Logic integrity FAILED: hash changed!`);
      console.error(`   Original: ${originalHash}`);
      console.error(`   After:    ${newHash}`);

      // ── Progress: Test Failed, Circuit Restored ──
      showError("❌ Test failed: logic integrity check failed — circuit restored");

      // Restore by re-importing the full original project (same as full beautify)
      console.log("🔄 [partialBeautifyCircuit] Reverting circuit to pre-beautification state...");
      try {
        if (originalProject) {
          const restoreResult = await importCanonical(originalProject);
          if (!restoreResult.success) {
            throw new Error(restoreResult.errors.join("\n"));
          }
          console.log("✅ [partialBeautifyCircuit] Circuit reverted successfully via full project re-import");
        } else {
          // Fallback: try scope-level restore
          const restoreData = JSON.parse(preBackup);
          const { loadScope } = await import('./data/load');
          loadScope(globalScope, restoreData);
          console.log("✅ [partialBeautifyCircuit] Circuit reverted successfully via scope restore");
        }
      } catch (restoreErr) {
        console.error("[partialBeautifyCircuit] Restore failed:", restoreErr);
      }

      // ── Progress: Try Full Beautification ──
      // Show error for longer duration (5 seconds) so user can read it
      showError("🔄 Partial beautification failed. Try full 'Beautify Circuit' (no selection) instead.", 5000);
    }
  } catch (err) {
    console.error("[partialBeautifyCircuit] Error:", err);
    // If partial beautify throws, also try to revert using full project re-import
    if (originalProject) {
      try {
        const restoreResult = await importCanonical(originalProject);
        if (!restoreResult.success) {
          throw new Error(restoreResult.errors.join("\n"));
        }
        console.log("🔄 [partialBeautifyCircuit] Reverted after error via full project re-import");
      } catch (restoreErr) {
        console.error("[partialBeautifyCircuit] Restore failed:", restoreErr);
      }
    }
    // Show error for longer duration (5 seconds) so user can read it
    showError(`Partial Beautify Circuit failed: ${err instanceof Error ? err.message : String(err)}`, 5000);
  } finally {
    beautifyInProgress = false;
  }
}
