import type Scope from "../circuit";

export interface RamLike {
  objectType: string;
  scope?: Scope;
  bitWidth: number;
  addressWidth: number;
  data: (number | undefined)[];
}

// Contents per width configuration, so snapshotting a RAM at one width
// never overwrites what it held at another.
type RamSnapshot = Map<string, (number | undefined)[]>;

const widthKey = (ram: RamLike) => `${ram.bitWidth}:${ram.addressWidth}`;

// RAM IDs grouped by scope, so a RAM count change inside one subcircuit
// does not stop the RAMs in other scopes from being restored.
interface RamIds {
  rams: number[];
  subs: RamIds[];
}

interface RamScopeHistory {
  backupIds: RamIds[];
  historyIds: RamIds[];
  snapshots: Map<number, RamSnapshot>;
}

const ramInstanceIds = new WeakMap<object, number>();
const scopeRamHistory = new WeakMap<object, RamScopeHistory>();
let nextRamInstanceId = 1;

// Each subcircuit instance holds its own RAMs in its localScope.
function getScopeParts(scope: Scope | undefined) {
  const { RAM, SubCircuit } = (scope ?? {}) as {
    RAM?: RamLike[];
    SubCircuit?: { localScope?: Scope }[];
  };
  return {
    rams: RAM ?? [],
    subScopes: (SubCircuit ?? []).map((sub) => sub.localScope),
  };
}

function getScopeRams(scope: Scope | undefined): RamLike[] {
  const { rams, subScopes } = getScopeParts(scope);
  return [...rams, ...subScopes.flatMap(getScopeRams)];
}

function flattenIds(ids: RamIds): number[] {
  return [...ids.rams, ...ids.subs.flatMap(flattenIds)];
}

function getOrCreateScopeHistory(scope: Scope): RamScopeHistory {
  let state = scopeRamHistory.get(scope);
  if (!state) {
    state = {
      backupIds: [],
      historyIds: [],
      snapshots: new Map(),
    };
    scopeRamHistory.set(scope, state);
  }
  return state;
}

/**
 * Returns the session-scoped runtime ID for a RAM instance without
 * attaching enumerable properties that could leak into saves or clipboard.
 */
export function getRamRuntimeId(ram: object): number {
  let id = ramInstanceIds.get(ram);
  if (id === undefined) {
    id = nextRamInstanceId++;
    ramInstanceIds.set(ram, id);
  }
  return id;
}

function snapshotRam(ram: RamLike, snapshots: Map<number, RamSnapshot>): number {
  const id = getRamRuntimeId(ram);
  const snapshot: RamSnapshot = snapshots.get(id) ?? new Map();
  snapshot.set(widthKey(ram), ram.data.slice());
  snapshots.set(id, snapshot);
  return id;
}

function snapshotIds(
  scope: Scope | undefined,
  snapshots: Map<number, RamSnapshot>,
): RamIds {
  const { rams, subScopes } = getScopeParts(scope);
  return {
    rams: rams.map((ram) => snapshotRam(ram, snapshots)),
    subs: subScopes.map((subScope) => snapshotIds(subScope, snapshots)),
  };
}

/**
 * Captures the latest RAM contents for all RAMs currently in the scope.
 */
export function snapshotScopeRams(scope: Scope): void {
  const state = getOrCreateScopeHistory(scope);
  for (const ram of getScopeRams(scope)) {
    snapshotRam(ram, state.snapshots);
  }
}

/**
 * Captures a RAM's contents right before deletion so undo can restore them.
 */
export function snapshotDeletedRam(ram: RamLike): void {
  if (ram.objectType !== "RAM" || !ram.scope) return;
  const state = getOrCreateScopeHistory(ram.scope);
  snapshotRam(ram, state.snapshots);
}

/**
 * Captures the RAMs inside a subcircuit instance right before it is deleted.
 */
export function snapshotDeletedSubCircuit(parent: Scope, localScope: Scope): void {
  const state = getOrCreateScopeHistory(parent);
  for (const ram of getScopeRams(localScope)) {
    snapshotRam(ram, state.snapshots);
  }
}

/**
 * Records RAM runtime IDs aligned with `scope.backups` when a backup is scheduled.
 */
export function recordRamBackup(scope: Scope, pushedNewBackup: boolean): void {
  const state = getOrCreateScopeHistory(scope);
  const ids = snapshotIds(scope, state.snapshots);
  if (pushedNewBackup) {
    const targetLen = scope.backups.length - 1;
    while (state.backupIds.length < targetLen) {
      state.backupIds.push({ rams: [], subs: [] });
    }
    if (state.backupIds.length > targetLen) {
      state.backupIds.length = targetLen;
    }
    state.backupIds.push(ids);
    state.historyIds = [];

    const activeIds = new Set<number>(state.backupIds.flatMap(flattenIds));
    for (const id of state.snapshots.keys()) {
      if (!activeIds.has(id)) {
        state.snapshots.delete(id);
      }
    }
  }
}

function restoreRamsFromIds(
  rebuiltScope: Scope | undefined,
  targetIds: RamIds | undefined,
  snapshots: Map<number, RamSnapshot>,
): void {
  if (!targetIds) return;
  const { rams, subScopes } = getScopeParts(rebuiltScope);

  // Matching is by position, so skip a scope whose RAM count has changed.
  if (targetIds.rams.length === rams.length) {
    rams.forEach((rebuiltRam, i) => {
      const id = targetIds.rams[i];
      ramInstanceIds.set(rebuiltRam, id);

      const data = snapshots.get(id)?.get(widthKey(rebuiltRam));
      if (data) {
        rebuiltRam.data = data.slice();
      }
    });
  }

  subScopes.forEach((subScope, i) => {
    restoreRamsFromIds(subScope, targetIds.subs[i], snapshots);
  });
}

/**
 * Restores RAM runtime identities and contents onto a scope rebuilt by undo.
 */
export function restoreRamStateOnUndo(originalScope: Scope, rebuiltScope: Scope): void {
  const state = getOrCreateScopeHistory(originalScope);
  snapshotScopeRams(originalScope);

  const targetIndex = originalScope.backups.length - 2;
  const targetIds = targetIndex >= 0 ? state.backupIds[targetIndex] : undefined;
  restoreRamsFromIds(rebuiltScope, targetIds, state.snapshots);

  const popped = state.backupIds.pop();
  if (popped !== undefined) {
    state.historyIds.push(popped);
  }
  scopeRamHistory.set(rebuiltScope, state);
}

/**
 * Restores RAM runtime identities and contents onto a scope rebuilt by redo.
 */
export function restoreRamStateOnRedo(originalScope: Scope, rebuiltScope: Scope): void {
  const state = getOrCreateScopeHistory(originalScope);
  snapshotScopeRams(originalScope);

  const targetIds =
    state.historyIds.length > 0 ? state.historyIds[state.historyIds.length - 1] : undefined;
  restoreRamsFromIds(rebuiltScope, targetIds, state.snapshots);

  const popped = state.historyIds.pop();
  if (popped !== undefined) {
    state.backupIds.push(popped);
  }
  scopeRamHistory.set(rebuiltScope, state);
}

/**
 * Preserves RAM runtime identities and contents when a scope is cloned via loadScope.
 */
export function preserveRamStateAcrossClone(sourceScope: Scope, clonedScope: Scope): void {
  const state = getOrCreateScopeHistory(sourceScope);
  const ids = snapshotIds(sourceScope, state.snapshots);
  restoreRamsFromIds(clonedScope, ids, state.snapshots);
  scopeRamHistory.set(clonedScope, state);
}
