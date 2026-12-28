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

const widthKey = (ram: RamLike) =>
  `${ram.bitWidth}:${ram.addressWidth}:${widthRevisions.get(ram) ?? 0}`;

// RAM IDs grouped by scope, so a RAM count change inside one subcircuit
// does not stop the RAMs in other scopes from being restored.
interface RamRef {
  id: number;
  // ID of the definition element this was built from (subcircuit contents only).
  origin?: number;
  // Width revision of a RAM owned by the scope.
  revision?: number;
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
// Each manual width change gets a new revision, which undo and redo restore, so
// saved contents return through history but not by editing the width back.
const widthRevisions = new WeakMap<object, number>();
let nextWidthRevision = 1;

export function startRamWidthRevision(ram: object): void {
  widthRevisions.set(ram, nextWidthRevision++);
}
// Data arrays of instance RAMs left empty by a rebuild at a different width.
const uncarriedData = new WeakMap<object, unknown[]>();

// True until the RAM is written to or cleared (clearing replaces the array).
function isAwaitingRestore(ram: RamLike): boolean {
  return uncarriedData.get(ram) === ram.data && !ram.data.some((value) => value !== undefined);
}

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
  // An empty rebuilt RAM must not replace contents saved at this width.
  if (!isAwaitingRestore(ram) || !snapshot.has(widthKey(ram))) {
    snapshot.set(widthKey(ram), ram.data.slice());
  }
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
      revision: widthRevisions.get(ram),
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
      if (!original) return;
      definitionOrigins.set(element, getRamRuntimeId(original));
      const revision = widthRevisions.get(original);
      if (revision !== undefined) widthRevisions.set(element, revision);
    });
  }
}

function copyInstanceState(previous: Scope | undefined, next: Scope | undefined): void {
  const before = getScopeParts(previous);
  const after = getScopeParts(next);
  const findPrevious = <T extends object>(elements: T[], element: object) => {
    const origin = definitionOrigins.get(element);
    return elements.find((old) => definitionOrigins.get(old) === origin);
  };

  for (const ram of after.rams) {
    const old = findPrevious(before.rams, ram);
    if (!old) continue;
    ramInstanceIds.set(ram, getRamRuntimeId(old));
    const sameWidth = widthKey(old) === widthKey(ram);
    if (sameWidth) {
      ram.data = old.data.slice();
    }
    if (!sameWidth || isAwaitingRestore(old)) {
      uncarriedData.set(ram, ram.data);
    }
  }
  for (const sub of after.subs) {
    const old = findPrevious(before.subs, sub);
    if (!old) continue;
    ramInstanceIds.set(sub, getRamRuntimeId(old));
    copyInstanceState(old.localScope, sub.localScope);
  }
}

/**
 * Moves RAM identities and contents onto a subcircuit instance that is being
 * rebuilt because its definition changed.
 */
export function carryOverInstanceState(parent: Scope, previous: Scope, next: Scope): void {
  snapshotDeletedSubCircuit(parent, previous);
  copyInstanceState(previous, next);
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
// come from the current definition, so they match by definition element, falling
// back to the live instance for elements added after the backup was taken.
function findRef<T extends RamRef>(
  target: T[],
  current: T[] | undefined,
  element: object,
  index: number,
): T | undefined {
  const origin = definitionOrigins.get(element);
  if (origin === undefined) return target[index];
  const sameOrigin = (ref: T) => ref.origin === origin;
  return target.find(sameOrigin) ?? current?.find(sameOrigin);
}

function restoreRamsFromIds(
  rebuiltScope: Scope | undefined,
  targetIds: RamIds | undefined,
  snapshots: Map<number, RamSnapshot>,
  currentIds?: RamIds,
): void {
  if (!targetIds) return;
  const { rams, subs } = getScopeParts(rebuiltScope);

  rams.forEach((rebuiltRam, i) => {
    const ref = findRef(targetIds.rams, currentIds?.rams, rebuiltRam, i);
    if (!ref) return;
    ramInstanceIds.set(rebuiltRam, ref.id);
    // Instance RAMs take their revision from the definition instead.
    if (ref.origin === undefined && ref.revision !== undefined) {
      widthRevisions.set(rebuiltRam, ref.revision);
    }

    const data = snapshots.get(ref.id)?.get(widthKey(rebuiltRam));
    if (data) {
      rebuiltRam.data = data.slice();
    }
  });

  subs.forEach((rebuiltSub, i) => {
    const ref = findRef(targetIds.subs, currentIds?.subs, rebuiltSub, i);
    if (!ref) return;
    // Keeps the ID stable, as instances built from this scope refer to it.
    ramInstanceIds.set(rebuiltSub, ref.id);
    const current = currentIds?.subs.find((sub) =>
      ref.origin === undefined ? sub.id === ref.id : sub.origin === ref.origin,
    );
    restoreRamsFromIds(rebuiltSub.localScope, ref.tree, snapshots, current?.tree);
  });
}

/**
 * Restores RAM runtime identities and contents onto a scope rebuilt by undo.
 */
export function restoreRamStateOnUndo(originalScope: Scope, rebuiltScope: Scope): void {
  const state = getOrCreateScopeHistory(originalScope);
  const currentIds = snapshotIds(originalScope, state.snapshots);

  const targetIndex = originalScope.backups.length - 2;
  const targetIds = targetIndex >= 0 ? state.backupIds[targetIndex] : undefined;
  restoreRamsFromIds(rebuiltScope, targetIds, state.snapshots, currentIds);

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
  const currentIds = snapshotIds(originalScope, state.snapshots);

  const targetIds =
    state.historyIds.length > 0 ? state.historyIds[state.historyIds.length - 1] : undefined;
  restoreRamsFromIds(rebuiltScope, targetIds, state.snapshots, currentIds);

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
