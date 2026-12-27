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
interface RamRef {
  id: number;
  // ID of the definition element this was built from (subcircuit contents only).
  origin?: number;
}

interface RamIds {
  rams: RamRef[];
  subs: (RamRef & { tree: RamIds })[];
}

interface RamScopeHistory {
  backupIds: RamIds[];
  historyIds: RamIds[];
  snapshots: Map<number, RamSnapshot>;
}

const ramInstanceIds = new WeakMap<object, number>();
const scopeRamHistory = new WeakMap<object, RamScopeHistory>();
let nextRamInstanceId = 1;
const definitionOrigins = new WeakMap<object, number>();

// Each subcircuit instance holds its own RAMs in its localScope.
function getScopeParts(scope: Scope | undefined) {
  const { RAM, SubCircuit } = (scope ?? {}) as {
    RAM?: RamLike[];
    SubCircuit?: { localScope?: Scope }[];
  };
  return {
    rams: RAM ?? [],
    subs: SubCircuit ?? [],
  };
}

function getScopeRams(scope: Scope | undefined): RamLike[] {
  const { rams, subs } = getScopeParts(scope);
  return [...rams, ...subs.flatMap((sub) => getScopeRams(sub.localScope))];
}

function flattenIds(ids: RamIds): number[] {
  return [
    ...ids.rams.map((ram) => ram.id),
    ...ids.subs.flatMap((sub) => flattenIds(sub.tree)),
  ];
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
  const { rams, subs } = getScopeParts(scope);
  return {
    rams: rams.map((ram) => ({
      id: snapshotRam(ram, snapshots),
      origin: definitionOrigins.get(ram),
    })),
    subs: subs.map((sub) => ({
      id: getRamRuntimeId(sub),
      origin: definitionOrigins.get(sub),
      tree: snapshotIds(sub.localScope, snapshots),
    })),
  };
}

/**
 * Links a subcircuit instance's RAMs and nested instances to the definition
 * elements they were built from, which stay the same when positions shift.
 */
export function linkInstanceToDefinition(localScope: Scope, definition: Scope): void {
  const local = getScopeParts(localScope);
  const source = getScopeParts(definition);
  for (const key of ["rams", "subs"] as const) {
    local[key].forEach((element, i) => {
      const original = source[key][i];
      if (original) definitionOrigins.set(element, getRamRuntimeId(original));
    });
  }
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

// A scope rebuilt from its own backup matches by position. Subcircuit contents
// come from the current definition, so they match by definition element.
function findRef<T extends RamRef>(refs: T[], element: object, index: number): T | undefined {
  const origin = definitionOrigins.get(element);
  return origin === undefined ? refs[index] : refs.find((ref) => ref.origin === origin);
}

function restoreRamsFromIds(
  rebuiltScope: Scope | undefined,
  targetIds: RamIds | undefined,
  snapshots: Map<number, RamSnapshot>,
): void {
  if (!targetIds) return;
  const { rams, subs } = getScopeParts(rebuiltScope);

  rams.forEach((rebuiltRam, i) => {
    const ref = findRef(targetIds.rams, rebuiltRam, i);
    if (!ref) return;
    ramInstanceIds.set(rebuiltRam, ref.id);

    const data = snapshots.get(ref.id)?.get(widthKey(rebuiltRam));
    if (data) {
      rebuiltRam.data = data.slice();
    }
  });

  subs.forEach((rebuiltSub, i) => {
    const ref = findRef(targetIds.subs, rebuiltSub, i);
    if (!ref) return;
    // Keeps the ID stable, as instances built from this scope refer to it.
    ramInstanceIds.set(rebuiltSub, ref.id);
    restoreRamsFromIds(rebuiltSub.localScope, ref.tree, snapshots);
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
