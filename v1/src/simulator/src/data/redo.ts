/* eslint-disable import/no-cycle */
import { layoutModeGet } from "../layoutMode";
import Scope, { scopeList } from "../circuit";
import { loadScope } from "./load";
import { updateRestrictedElementsInScope } from "../restrictedElementDiv";
import { errorDetectedGet, errorDetectedSet, forceResetNodesSet } from "../engine";
import { backUp, scheduleBackup } from "./backupCircuit";
import { projectSavedSet } from "./project";

// Extend the Scope type to include missing properties
interface ExtendedScope extends Scope {
  testbenchData: any;
  ox: number;
  oy: number;
  scale: number;
  history: string[];
  backups: string[];
  name: string;
  id: string | number;
}

// Type declarations for global variables
declare var globalScope: ExtendedScope;
// loading is a global set on window

/**
 * Function to restore copy from backup
 * @param {ExtendedScope=} scope - The circuit on which redo is called
 * @category data
 */
export default function redo(scope: ExtendedScope = globalScope): void {
  if (layoutModeGet() || scope.history.length === 0) return;
  // Record edits made since the last mousedown; a new edit clears the redo history
  // instead of being overwritten by the redone state
  scheduleBackup(scope);
  if (scope.history.length === 0) return;

  const previousError = errorDetectedGet();

  // Store the current view state
  const backupOx: number = globalScope.ox;
  const backupOy: number = globalScope.oy;
  const backupScale: number = globalScope.scale;

  // Reset the view position
  globalScope.ox = 0;
  globalScope.oy = 0;

  // Create a temporary scope
  let tempScope: ExtendedScope;
  let restoredData: string;
  (window as any).loading = true;

  // Get the redo data and update history only after loading succeeds.
  const redoData = scope.history[scope.history.length - 1];

  // Load the scope data
  try {
    tempScope = new Scope(scope.name) as ExtendedScope;
    loadScope(tempScope, JSON.parse(redoData));

    // Transfer persistent properties
    tempScope.backups = scope.backups;
    tempScope.history = scope.history;
    tempScope.id = scope.id;
    tempScope.name = scope.name;
    tempScope.testbenchData = scope.testbenchData;
    // Keep the restored entry identical to how the loaded circuit serializes, so the next
    // backup does not mistake a different connection order for a new edit
    restoredData = JSON.stringify(backUp(tempScope));
  } catch (error) {
    errorDetectedSet(previousError);
    console.error("Failed to restore redo backup:", error);
    return;
  } finally {
    globalScope.ox = backupOx;
    globalScope.oy = backupOy;
    (window as any).loading = false;
  }

  scope.history.pop();
  scope.backups.push(restoredData);

  // Update the scope list
  scopeList[scope.id] = tempScope;

  // Update global scope
  globalScope = tempScope;

  // Restore view state
  globalScope.ox = backupOx;
  globalScope.oy = backupOy;
  globalScope.scale = backupScale;

  (window as any).loading = false;
  projectSavedSet(false);
  forceResetNodesSet(true);

  // Update restricted elements
  updateRestrictedElementsInScope();
}
