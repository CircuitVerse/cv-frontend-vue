/* eslint-disable import/no-cycle */
import { layoutModeGet } from "../layoutMode";
import Scope, { scopeList } from "../circuit";
import { loadScope } from "./load";
import { updateRestrictedElementsInScope } from "../restrictedElementDiv";
import { errorDetectedGet, errorDetectedSet, forceResetNodesSet } from "../engine";
import { backUp, scheduleBackup } from "./backupCircuit";
import { projectSavedSet } from "./project";

// Declare global variables
declare let globalScope: Scope;
// loading is a global set on window

/**
 * Function to restore copy from backup
 * @param scope - The circuit on which undo is called
 * @category data
 */
export default function undo(scope: Scope = globalScope): void {
  if (layoutModeGet()) return;
  // Record edits made since the last mousedown so this step reverts only the latest one
  if (scope.backups.length) scheduleBackup(scope);
  if (scope.backups.length < 2) return;

  const previousError = errorDetectedGet();
  const { ox, oy, scale } = saveGlobalScopePosition();
  resetGlobalScopePosition();

  (window as any).loading = true;
  let restored: { tempScope: Scope; restoredData: string } | undefined;
  try {
    restored = createTempScope(scope);
  } finally {
    globalScope.ox = ox;
    globalScope.oy = oy;
    (window as any).loading = false;
  }
  if (!restored) {
    errorDetectedSet(previousError);
    return;
  }

  const { tempScope, restoredData } = restored;
  const undoData = popLastBackup(scope)!;
  scope.history.push(undoData);
  tempScope.backups[tempScope.backups.length - 1] = restoredData;

  updateGlobalScope(tempScope, ox, oy, scale);
  projectSavedSet(false);
  forceResetNodesSet(true);
  updateRestrictedElementsInScope();
}

function saveGlobalScopePosition() {
  return {
    ox: globalScope.ox,
    oy: globalScope.oy,
    scale: globalScope.scale,
  };
}

function resetGlobalScopePosition() {
  globalScope.ox = 0;
  globalScope.oy = 0;
}

function popLastBackup(scope: Scope): string | undefined {
  return scope.backups.pop();
}

function createTempScope(scope: Scope): { tempScope: Scope; restoredData: string } | undefined {
  try {
    const tempScope = new Scope(scope.name);
    loadScope(tempScope, JSON.parse(scope.backups[scope.backups.length - 2]));

    tempScope.backups = scope.backups;
    tempScope.history = scope.history;
    tempScope.id = scope.id;
    tempScope.name = scope.name;
    tempScope.testbenchData = scope.testbenchData;
    // Keep the restored entry identical to how the loaded circuit serializes, so the next
    // backup does not mistake a different connection order for a new edit
    const restoredData = JSON.stringify(backUp(tempScope));

    return { tempScope, restoredData };
  } catch (error) {
    console.error("Failed to restore undo backup:", error);
    return undefined;
  }
}

function updateGlobalScope(tempScope: Scope, ox: number, oy: number, scale: number) {
  scopeList[tempScope.id] = tempScope;
  globalScope = tempScope;
  globalScope.ox = ox;
  globalScope.oy = oy;
  globalScope.scale = scale;
  (window as any).loading = false;
}
