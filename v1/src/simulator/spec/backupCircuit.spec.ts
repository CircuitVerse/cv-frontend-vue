import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("#/simulator/src/data/project", () => ({
  projectSavedSet: vi.fn(),
}));

import { MAX_BACKUP_HISTORY, scheduleBackup } from "#/simulator/src/data/backupCircuit";
import { moduleList } from "#/simulator/src/metadata";

function createMockScope(name = "TestScope") {
  const scope: Record<string, any> = {
    id: "scope-1",
    name,
    layout: {},
    verilogMetadata: {},
    allNodes: [],
    testbenchData: undefined,
    restrictedCircuitElementsUsed: [],
    nodes: [],
    SubCircuit: [],
    backups: [],
    history: ["stale-redo"],
    timeStamp: 0,
  };

  for (const mod of moduleList) {
    scope[mod] = [];
  }

  return scope;
}

describe("scheduleBackup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("skips duplicate consecutive snapshots and clears redo history on new backups", () => {
    const scope = createMockScope();

    scheduleBackup(scope as any);
    expect(scope.backups).toHaveLength(1);
    expect(scope.history).toEqual([]);

    scope.history = ["redo-entry"];
    scheduleBackup(scope as any);
    expect(scope.backups).toHaveLength(1);
    expect(scope.history).toEqual(["redo-entry"]);
  });

  it("caps scope.backups at MAX_BACKUP_HISTORY by dropping oldest snapshots", () => {
    const scope = createMockScope();

    for (let i = 0; i < MAX_BACKUP_HISTORY + 15; i++) {
      scope.name = `Scope-${i}`;
      scheduleBackup(scope as any);
    }

    expect(scope.backups).toHaveLength(MAX_BACKUP_HISTORY);
    const oldestKept = JSON.parse(scope.backups[0]);
    const newestKept = JSON.parse(scope.backups[scope.backups.length - 1]);
    expect(oldestKept.name).toBe("Scope-15");
    expect(newestKept.name).toBe(`Scope-${MAX_BACKUP_HISTORY + 14}`);
  });
});

