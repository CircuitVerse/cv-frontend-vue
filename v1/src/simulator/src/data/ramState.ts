import type Scope from "../circuit";

export interface RamLike {
  objectType: string;
  scope?: Scope;
  bitWidth: number;
  addressWidth: number;
  data: (number | undefined)[];
}

interface RamDataSnapshot {
  entries: Map<number, number>;
  length: number;
}

// Contents per width configuration, so snapshotting a RAM at one width
// never overwrites what it held at another.
type RamSnapshot = Map<string, RamDataSnapshot>;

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
  subInstanceStates: Map<number, DetachedScopeState>;
}

const ramInstanceIds = new WeakMap<object, number>();
const scopeRamHistory = new WeakMap<object, RamScopeHistory>();
let nextRamInstanceId = 1;
const definitionOrigins = new WeakMap<object, number>();
// Detached state of each instance scope's elements, so one that leaves the
// definition and comes back through undo keeps its identity and contents
// without retaining references to old elements or scopes.
interface DetachedRamState {
  kind: "ram";
  id: number;
  widthKey: string;
  data: RamDataSnapshot;
}

interface DetachedSubCircuitState {
  kind: "sub";
  id: number;
  localState?: DetachedScopeState;
}

type DetachedElementState = DetachedRamState | DetachedSubCircuitState;
type DetachedScopeState = Map<number, DetachedElementState>;

const instanceStates = new WeakMap<Scope, DetachedScopeState>();
// Each manual width change gets a new revision, which undo and redo restore, so
// saved contents return through history but not by editing the width back.
const widthRevisions = new WeakMap<object, number>();
let nextWidthRevision = 1;

export function startRamWidthRevision(ram: RamLike): void {
  if (ram.objectType === "RAM" && ram.scope) {
    const state = getOrCreateScopeHistory(ram.scope);
    snapshotRam(ram, state.snapshots);
  }
  widthRevisions.set(ram, nextWidthRevision++);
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

function flattenSubIds(ids: RamIds): number[] {
  return ids.subs.flatMap((sub) => [sub.id, ...flattenSubIds(sub.tree)]);
}

function collectDetachedRamIds(
  state: DetachedScopeState | undefined,
  ids = new Set<number>(),
): Set<number> {
  if (!state) return ids;
  for (const element of state.values()) {
    if (element.kind === "ram") {
      ids.add(element.id);
    } else {
      collectDetachedRamIds(element.localState, ids);
    }
  }
  return ids;
}

function getOrCreateScopeHistory(scope: Scope): RamScopeHistory {
  let state = scopeRamHistory.get(scope);
  if (!state) {
    state = {
      backupIds: [],
      historyIds: [],
      snapshots: new Map(),
      subInstanceStates: new Map(),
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

function captureRamData(ram: RamLike): RamDataSnapshot {
  const entries = new Map<number, number>();
  ram.data.forEach((value, index) => {
    if (value !== undefined) {
      entries.set(index, value);
    }
  });
  return { entries, length: ram.data.length };
}

function ramDataMatchesSnapshot(
  data: (number | undefined)[],
  snapshot: RamDataSnapshot,
): boolean {
  if (data.length !== snapshot.length) return false;
  let definedCount = 0;
  let matches = true;
  data.forEach((value, index) => {
    if (value === undefined) return;
    definedCount++;
    if (snapshot.entries.get(index) !== value) {
      matches = false;
    }
  });
  return matches && definedCount === snapshot.entries.size;
}

function restoreRamData(snapshot: RamDataSnapshot): (number | undefined)[] {
  const data: (number | undefined)[] = [];
  data.length = snapshot.length;
  for (const [index, value] of snapshot.entries) {
    data[index] = value;
  }
  return data;
}

function snapshotRam(ram: RamLike, snapshots: Map<number, RamSnapshot>): number {
  const id = getRamRuntimeId(ram);
  const snapshot: RamSnapshot = snapshots.get(id) ?? new Map();
  const key = widthKey(ram);
  const existing = snapshot.get(key);
  if (!existing || !ramDataMatchesSnapshot(ram.data, existing)) {
    snapshot.set(key, captureRamData(ram));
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

function captureScopeState(
  scope: Scope,
  states?: Map<number, DetachedScopeState>,
  snapshots?: Map<number, RamSnapshot>,
): DetachedScopeState {
  const { rams, subs } = getScopeParts(scope);
  const state: DetachedScopeState = new Map(instanceStates.get(scope));
  for (const ram of rams) {
    const origin = definitionOrigins.get(ram);
    if (origin === undefined) continue;
    const ramId = getRamRuntimeId(ram);
    const widthKeyRam = widthKey(ram);
    const existingSnapshot = snapshots?.get(ramId)?.get(widthKeyRam);
    state.set(origin, {
      kind: "ram",
      id: ramId,
      widthKey: widthKeyRam,
      data: existingSnapshot ?? captureRamData(ram),
    });
  }
  for (const sub of subs) {
    const localState = sub.localScope
      ? captureScopeState(sub.localScope, states, snapshots)
      : undefined;
    const origin = definitionOrigins.get(sub);
    if (origin !== undefined) {
      state.set(origin, {
        kind: "sub",
        id: getRamRuntimeId(sub),
        localState,
      });
    }
    if (states && localState && localState.size > 0) {
      states.set(getRamRuntimeId(sub), localState);
    }
  }
  return state;
}

function copyInstanceState(
  previousState: DetachedScopeState,
  next: Scope,
  snapshots: Map<number, RamSnapshot>,
): void {
  const after = getScopeParts(next);
  instanceStates.set(next, previousState);

  for (const ram of after.rams) {
    const origin = definitionOrigins.get(ram);
    if (origin === undefined) continue;
    const old = previousState.get(origin);
    if (!old || old.kind !== "ram") continue;
    ramInstanceIds.set(ram, old.id);
    // At another width, use what was saved the last time it had this one.
    if (old.widthKey === widthKey(ram)) {
      ram.data = restoreRamData(old.data);
    } else {
      const snapshot = snapshots.get(old.id)?.get(widthKey(ram));
      if (snapshot) {
        ram.data = restoreRamData(snapshot);
      }
    }
  }
  for (const sub of after.subs) {
    const origin = definitionOrigins.get(sub);
    if (origin === undefined) continue;
    const old = previousState.get(origin);
    if (!old || old.kind !== "sub" || !old.localState || !sub.localScope) continue;
    ramInstanceIds.set(sub, old.id);
    copyInstanceState(old.localState, sub.localScope, snapshots);
  }
}

/**
 * Moves RAM identities and contents onto a subcircuit instance that is being
 * rebuilt because its definition changed.
 */
export function carryOverInstanceState(parent: Scope, previous: Scope, next: Scope): void {
  snapshotDeletedSubCircuit(parent, previous);
  copyInstanceState(
    captureScopeState(previous, undefined, getOrCreateScopeHistory(parent).snapshots),
    next,
    getOrCreateScopeHistory(parent).snapshots,
  );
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
export function snapshotDeletedSubCircuit(
  parent: Scope,
  localScope: Scope,
  sub?: object,
): void {
  const state = getOrCreateScopeHistory(parent);
  for (const ram of getScopeRams(localScope)) {
    snapshotRam(ram, state.snapshots);
  }
  if (sub) {
    const captured = captureScopeState(localScope, state.subInstanceStates, state.snapshots);
    if (captured.size > 0) {
      state.subInstanceStates.set(getRamRuntimeId(sub), captured);
    }
  }
}

function alignBackupIds(state: RamScopeHistory, targetLength: number): RamIds[] {
  const dropped: RamIds[] = [];
  if (state.backupIds.length > targetLength) {
    dropped.push(...state.backupIds.splice(0, state.backupIds.length - targetLength));
  }
  while (state.backupIds.length < targetLength) {
    state.backupIds.push({ rams: [], subs: [] });
  }
  return dropped;
}

/**
 * Records RAM runtime IDs aligned with `scope.backups` when a backup is scheduled.
 */
export function recordRamBackup(scope: Scope, pushedNewBackup: boolean): void {
  const state = getOrCreateScopeHistory(scope);
  const ids = snapshotIds(scope, state.snapshots);
  if (pushedNewBackup) {
    const targetLen = Math.max(0, scope.backups.length - 1);
    const droppedBackupEntries = alignBackupIds(state, targetLen);
    // Keep snapshots of dropped entries so rebuilds can still restore RAMs
    // that no longer exist in the scope.
    const droppedIds = new Set<number>(droppedBackupEntries.flatMap(flattenIds));
    state.backupIds.push(ids);
    state.historyIds = [];
    collectSubInstanceStates(scope, state.subInstanceStates, state.snapshots);

    const activeSubIds = new Set<number>([
      ...state.backupIds.flatMap(flattenSubIds),
      ...state.historyIds.flatMap(flattenSubIds),
    ]);
    for (const id of state.subInstanceStates.keys()) {
      if (!activeSubIds.has(id)) {
        state.subInstanceStates.delete(id);
      }
    }
    const activeIds = new Set<number>([
      ...state.backupIds.flatMap(flattenIds),
      ...droppedIds,
    ]);
    for (const detached of state.subInstanceStates.values()) {
      collectDetachedRamIds(detached, activeIds);
    }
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
  target: T[] | undefined,
  current: T[] | undefined,
  element: object,
  index: number,
): T | undefined {
  const origin = definitionOrigins.get(element);
  if (origin === undefined) return target?.[index];
  const sameOrigin = (ref: T) => ref.origin === origin;
  return target?.find(sameOrigin) ?? current?.find(sameOrigin);
}

function collectSubInstanceStates(
  scope: Scope | undefined,
  states = new Map<number, DetachedScopeState>(),
  snapshots?: Map<number, RamSnapshot>,
): Map<number, DetachedScopeState> {
  const { subs } = getScopeParts(scope);
  for (const sub of subs) {
    if (!sub.localScope) continue;
    const captured = captureScopeState(sub.localScope, states, snapshots);
    if (captured.size > 0) {
      states.set(getRamRuntimeId(sub), captured);
    }
  }
  return states;
}

function restoreRamFromRetained(
  ram: RamLike,
  retained: DetachedRamState,
  snapshots: Map<number, RamSnapshot>,
): void {
  ramInstanceIds.set(ram, retained.id);
  if (retained.widthKey === widthKey(ram)) {
    ram.data = restoreRamData(retained.data);
    return;
  }
  const snapshot = snapshots.get(retained.id)?.get(widthKey(ram));
  if (snapshot) {
    ram.data = restoreRamData(snapshot);
  }
}

function restoreRamsFromIds(
  rebuiltScope: Scope | undefined,
  targetIds: RamIds | undefined,
  snapshots: Map<number, RamSnapshot>,
  currentIds?: RamIds,
  subInstanceStates?: Map<number, DetachedScopeState>,
  retainedState?: DetachedScopeState,
): void {
  if (!targetIds && !retainedState) return;
  const { rams, subs } = getScopeParts(rebuiltScope);

  rams.forEach((rebuiltRam, i) => {
    const ref = findRef(targetIds?.rams, currentIds?.rams, rebuiltRam, i);
    if (!ref) {
      const origin = definitionOrigins.get(rebuiltRam);
      const retained = origin === undefined ? undefined : retainedState?.get(origin);
      if (retained?.kind === "ram") {
        restoreRamFromRetained(rebuiltRam, retained, snapshots);
      }
      return;
    }
    ramInstanceIds.set(rebuiltRam, ref.id);
    // Instance RAMs take their revision from the definition instead.
    if (ref.origin === undefined && ref.revision !== undefined) {
      widthRevisions.set(rebuiltRam, ref.revision);
    }

    const snapshot = snapshots.get(ref.id)?.get(widthKey(rebuiltRam));
    if (snapshot) {
      rebuiltRam.data = restoreRamData(snapshot);
    }
  });

  subs.forEach((rebuiltSub, i) => {
    const ref = findRef(targetIds?.subs, currentIds?.subs, rebuiltSub, i);
    let subId: number;
    let tree: RamIds | undefined;
    let currentTree: RamIds | undefined;
    let retained: DetachedScopeState | undefined;
    if (ref) {
      subId = ref.id;
      tree = ref.tree;
      const current = currentIds?.subs.find((sub) =>
        ref.origin === undefined ? sub.id === ref.id : sub.origin === ref.origin,
      );
      currentTree = current?.tree;
      retained = subInstanceStates?.get(ref.id);
    } else {
      const origin = definitionOrigins.get(rebuiltSub);
      const retainedEntry =
        origin === undefined ? undefined : retainedState?.get(origin);
      if (retainedEntry?.kind !== "sub") return;
      subId = retainedEntry.id;
      retained = retainedEntry.localState ?? subInstanceStates?.get(subId);
    }
    // Keeps the ID stable, as instances built from this scope refer to it.
    ramInstanceIds.set(rebuiltSub, subId);
    if (retained && rebuiltSub.localScope) {
      instanceStates.set(rebuiltSub.localScope, new Map(retained));
    }
    restoreRamsFromIds(
      rebuiltSub.localScope,
      tree,
      snapshots,
      currentTree,
      subInstanceStates,
      retained,
    );
  });
}

/**
 * Restores RAM runtime identities and contents onto a scope rebuilt by undo.
 */
export function restoreRamStateOnUndo(originalScope: Scope, rebuiltScope: Scope): void {
  const state = getOrCreateScopeHistory(originalScope);
  const currentIds = snapshotIds(originalScope, state.snapshots);
  // Keep live retained state in the history map so branches that remove an
  // instance and later redo it still have the state of its absent elements.
  collectSubInstanceStates(originalScope, state.subInstanceStates, state.snapshots);

  const targetIndex = originalScope.backups.length - 2;
  const targetIds = targetIndex >= 0 ? state.backupIds[targetIndex] : undefined;
  restoreRamsFromIds(
    rebuiltScope,
    targetIds,
    state.snapshots,
    currentIds,
    state.subInstanceStates,
  );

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
  collectSubInstanceStates(originalScope, state.subInstanceStates, state.snapshots);

  const targetIds =
    state.historyIds.length > 0 ? state.historyIds[state.historyIds.length - 1] : undefined;
  restoreRamsFromIds(
    rebuiltScope,
    targetIds,
    state.snapshots,
    currentIds,
    state.subInstanceStates,
  );

  const popped = state.historyIds.pop();
  if (popped !== undefined) {
    alignBackupIds(state, originalScope.backups.length);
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
  collectSubInstanceStates(sourceScope, state.subInstanceStates, state.snapshots);
  restoreRamsFromIds(
    clonedScope,
    ids,
    state.snapshots,
    undefined,
    state.subInstanceStates,
  );
  scopeRamHistory.set(clonedScope, state);
}
