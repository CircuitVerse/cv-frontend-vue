import { createPinia, setActivePinia } from "pinia";
import { beforeAll, describe, expect, test, vi } from "vitest";

vi.mock("../src/Verilog2CV", () => ({
  createVerilogCircuit: vi.fn(),
  setupCodeMirrorEnvironment: vi.fn(),
  verilogModeGet: () => false,
  verilogModeSet: vi.fn(),
}));

vi.mock("../src/setup", () => ({
  resetup: vi.fn(),
}));

vi.mock("../src/ux", () => ({
  fillSubcircuitElements: vi.fn(),
  prevPropertyObjGet: vi.fn(),
  showProperties: vi.fn(),
}));

const syncFailure = vi.hoisted(() => ({ throwOnSync: false }));
vi.mock("../src/testbench", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/testbench")>();
  return {
    ...actual,
    syncTestbenchWithScope: (...args: Parameters<typeof actual.syncTestbenchWithScope>) => {
      if (syncFailure.throwOnSync && args[0]?.testbenchData) throw new Error("sync failed");
      return actual.syncTestbenchWithScope(...args);
    },
  };
});

vi.mock("../src/engine");
vi.mock("../src/canvasApi");
vi.mock("../src/plotArea");

import { scopeList } from "../src/circuit";
import { colorToRGBA } from "../src/canvasApi";
import { canonicaliseProject } from "../src/data/canonical";
import { backupProject, importCanonical, importWithRollback } from "../src/data/importCanonical";
import { validateCanonicalJson } from "../src/data/validate";
import load from "../src/data/load";
import setupModules from "../src/moduleSetup";
import { simulationArea } from "../src/simulationArea";
import { TestbenchData, runAll } from "../src/testbench";
import { useTestBenchStore } from "#/store/testBenchStore";
import { useState } from "#/store/SimulatorStore/state";
import circuitData from "./circuits/subCircuit-circuitdata.json";
import testData from "./testData/subCircuit-testdata.json";

const HALF_ADDER_ID = "98622262167";
const MAIN_ID = "69980799589";

const halfAdderTest = {
  type: "comb",
  title: "Lab #3: half adder",
  groups: [
    {
      label: "Group 1",
      inputs: [
        { label: "inp1", bitWidth: 1, values: ["0", "0", "1", "1"] },
        { label: "inp2", bitWidth: 1, values: ["0", "1", "0", "1"] },
      ],
      outputs: [
        { label: "sum", bitWidth: 1, values: ["0", "1", "1", "0"] },
        { label: "carry", bitWidth: 1, values: ["0", "0", "0", "1"] },
      ],
      n: 4,
    },
  ],
};

function projectWithTests() {
  const data = JSON.parse(JSON.stringify(circuitData));
  for (const scope of data.scopes) {
    if (String(scope.id) === HALF_ADDER_ID) {
      scope.testbenchData = { testData: halfAdderTest, currentGroup: 0, currentCase: 2 };
    }
    if (String(scope.id) === MAIN_ID) {
      scope.testbenchData = { testData: testData.subCircuit, currentGroup: 0, currentCase: 0 };
    }
  }
  return data;
}

beforeAll(() => {
  setActivePinia(createPinia());
  setupModules();
  vi.mocked(colorToRGBA).mockReturnValue(new Uint8ClampedArray([0, 0, 0, 255]));
  simulationArea.context = {
    measureText: (text: string) => ({ width: text.length * 10 }),
  } as CanvasRenderingContext2D;
});

describe("canonical export keeps attached test benches", () => {
  test("exports, validates and re-imports the test of every circuit", async () => {
    load(projectWithTests());
    const main = scopeList[MAIN_ID];
    runAll(main.testbenchData.testData, main);

    const canonical = await canonicaliseProject(Object.values(scopeList));

    expect(canonical.circuits[HALF_ADDER_ID].testbenchData).toEqual({
      testData: halfAdderTest,
      currentGroup: 0,
      currentCase: 2,
    });
    expect(
      canonical.circuits[MAIN_ID].testbenchData?.testData.groups[0].outputs[0],
    ).not.toHaveProperty("results");
    expect(validateCanonicalJson(JSON.parse(JSON.stringify(canonical))).valid).toBe(true);

    const imported = await importCanonical(JSON.parse(JSON.stringify(canonical)));
    expect(imported).toEqual({ success: true, imported: 2, errors: [] });

    expect(scopeList[HALF_ADDER_ID].testbenchData.testData).toEqual(halfAdderTest);
    expect(scopeList[HALF_ADDER_ID].testbenchData.currentCase).toBe(2);
    expect(scopeList[MAIN_ID].testbenchData.testData.title).toBe("fullAdder");
    expect(useTestBenchStore().testbenchData.testData.title).toBe("fullAdder");
  });

  test("rejects malformed test bench data", async () => {
    load(projectWithTests());
    const canonical = JSON.parse(
      JSON.stringify(await canonicaliseProject(Object.values(scopeList))),
    );
    expect(validateCanonicalJson(canonical).valid).toBe(true);
    canonical.circuits[MAIN_ID].testbenchData.testData.type = "unknown";

    const result = validateCanonicalJson(canonical);
    expect(result.valid).toBe(false);
    expect(result.errors).toContain(
      `/circuits/${MAIN_ID}/testbenchData/testData/type must be equal to one of the allowed values`,
    );
  });

  test("rejects a test with no groups", async () => {
    load(projectWithTests());
    const canonical = JSON.parse(
      JSON.stringify(await canonicaliseProject(Object.values(scopeList))),
    );
    canonical.circuits[MAIN_ID].testbenchData.testData.groups = [];

    expect(validateCanonicalJson(canonical).valid).toBe(false);
  });

  test("tests do not change canonical hashes, and scopes without one omit the key", async () => {
    load(projectWithTests());
    const withTests = await canonicaliseProject(Object.values(scopeList));

    scopeList[MAIN_ID].testbenchData = undefined;
    const mixed = await canonicaliseProject(Object.values(scopeList));
    expect(mixed.circuits[MAIN_ID]).not.toHaveProperty("testbenchData");
    expect(mixed.circuits[HALF_ADDER_ID]).toHaveProperty("testbenchData");
    expect(mixed.canonicalHash).toBe(withTests.canonicalHash);

    for (const scope of Object.values(scopeList)) scope.testbenchData = undefined;
    const withoutTests = await canonicaliseProject(Object.values(scopeList));

    expect(withTests.canonicalHash).toBe(withoutTests.canonicalHash);
    for (const id of [MAIN_ID, HALF_ADDER_ID]) {
      expect(withTests.circuits[id].canonicalHash).toBe(withoutTests.circuits[id].canonicalHash);
      expect(withoutTests.circuits[id]).not.toHaveProperty("testbenchData");
    }
    expect(withTests.circuits[MAIN_ID]).toHaveProperty("testbenchData");
  });

  test("a test without a title exports as an empty title and imports", async () => {
    load(projectWithTests());
    const untitled = JSON.parse(JSON.stringify(halfAdderTest));
    delete untitled.title;
    scopeList[HALF_ADDER_ID].testbenchData = new TestbenchData(untitled);

    const canonical = JSON.parse(
      JSON.stringify(await canonicaliseProject(Object.values(scopeList))),
    );
    expect(canonical.circuits[HALF_ADDER_ID].testbenchData.testData.title).toBe("");
    expect(await importCanonical(canonical)).toEqual({ success: true, imported: 2, errors: [] });
    expect(scopeList[HALF_ADDER_ID].testbenchData.testData.title).toBe("");
  });

  test("a test the importer would reject is left out of the export with a warning", async () => {
    load(projectWithTests());
    const fractional = JSON.parse(JSON.stringify(halfAdderTest));
    fractional.groups[0].inputs[0].bitWidth = 1.5;
    scopeList[HALF_ADDER_ID].testbenchData = new TestbenchData(fractional);
    useState().errorMessages.splice(0);

    const canonical = JSON.parse(
      JSON.stringify(await canonicaliseProject(Object.values(scopeList))),
    );

    expect(canonical.circuits[HALF_ADDER_ID]).not.toHaveProperty("testbenchData");
    expect(canonical.circuits[MAIN_ID].testbenchData.testData.title).toBe("fullAdder");
    expect(validateCanonicalJson(canonical).valid).toBe(true);
    expect(useState().errorMessages).toContain(
      'Testbench: the test on "Half-adder" is invalid and was not exported',
    );
    expect(scopeList[HALF_ADDER_ID].testbenchData.testData.groups[0].inputs[0].bitWidth).toBe(1.5);
  });

  test("a malformed test from an older save does not block the export", async () => {
    load(projectWithTests());
    scopeList[HALF_ADDER_ID].testbenchData = new TestbenchData({ ...halfAdderTest, groups: null });
    useState().errorMessages.splice(0);

    const canonical = JSON.parse(
      JSON.stringify(await canonicaliseProject(Object.values(scopeList))),
    );

    expect(canonical.circuits[HALF_ADDER_ID]).not.toHaveProperty("testbenchData");
    expect(canonical.circuits[MAIN_ID].testbenchData.testData.title).toBe("fullAdder");
    expect(validateCanonicalJson(canonical).valid).toBe(true);
    expect(useState().errorMessages).toContain(
      'Testbench: the test on "Half-adder" is invalid and was not exported',
    );
  });

  test("a group with no inputs is rejected before the current project is replaced", async () => {
    load(projectWithTests());
    const canonical = JSON.parse(
      JSON.stringify(await canonicaliseProject(Object.values(scopeList))),
    );
    const groups = canonical.circuits[MAIN_ID].testbenchData.testData.groups;
    groups[0].inputs.forEach((input: { values: string[] }) => (input.values = []));
    groups.push({ label: "Set 2", inputs: [], outputs: [], n: 0 });

    const before = { ...scopeList };
    const result = await importCanonical(canonical);

    expect(result.success).toBe(false);
    expect(result.errors).toContain(
      `/circuits/${MAIN_ID}/testbenchData/testData/groups/1/inputs must NOT have fewer than 1 items`,
    );
    expect(scopeList).toEqual(before);
  });

  test("an exception while opening the imported project is returned as a failure", async () => {
    load(projectWithTests());
    const canonical = JSON.parse(
      JSON.stringify(await canonicaliseProject(Object.values(scopeList))),
    );

    syncFailure.throwOnSync = true;
    try {
      const result = await importCanonical(canonical);
      expect(result.success).toBe(false);
      expect(result.errors).toContain("Could not open the imported project: sync failed");
    } finally {
      syncFailure.throwOnSync = false;
    }

    expect(await importCanonical(canonical)).toEqual({ success: true, imported: 2, errors: [] });
  });

  test("import keeps its own copy of the test", async () => {
    load(projectWithTests());
    const canonical = JSON.parse(
      JSON.stringify(await canonicaliseProject(Object.values(scopeList))),
    );
    const original = JSON.parse(JSON.stringify(canonical));

    expect(await importCanonical(canonical)).toEqual({ success: true, imported: 2, errors: [] });

    const main = scopeList[MAIN_ID];
    expect(main.testbenchData.testData).not.toBe(
      canonical.circuits[MAIN_ID].testbenchData.testData,
    );
    runAll(main.testbenchData.testData, main);
    expect(main.testbenchData.testData.groups[0].outputs[0]).toHaveProperty("results");
    expect(canonical).toEqual(original);
    expect(validateCanonicalJson(canonical).valid).toBe(true);
  });
});

describe("test benches whose groups use different pins", () => {
  function withSecondGroupInput(test: typeof halfAdderTest, label: string) {
    const data = JSON.parse(JSON.stringify(test));
    const second = JSON.parse(JSON.stringify(data.groups[0]));
    second.label = "Group 2";
    second.inputs[0].label = label;
    data.groups.push(second);
    return data;
  }

  test("are rejected on import and left out of the export", async () => {
    load(projectWithTests());
    const canonical = JSON.parse(
      JSON.stringify(await canonicaliseProject(Object.values(scopeList))),
    );
    canonical.circuits[HALF_ADDER_ID].testbenchData.testData = withSecondGroupInput(
      halfAdderTest,
      "B",
    );

    const result = validateCanonicalJson(canonical);
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual([
      `/circuits/${HALF_ADDER_ID}/testbenchData/testData/groups/1/inputs must have the same labels and bit widths as group 0`,
    ]);

    scopeList[HALF_ADDER_ID].testbenchData = new TestbenchData(
      withSecondGroupInput(halfAdderTest, "B"),
    );
    const exported = await canonicaliseProject(Object.values(scopeList));
    expect(exported.circuits[HALF_ADDER_ID]).not.toHaveProperty("testbenchData");
  });

  test("Run All restarts the clock when a group cannot be run", () => {
    load(projectWithTests());
    simulationArea.clockEnabled = true;

    expect(() =>
      runAll(withSecondGroupInput(halfAdderTest, "B"), scopeList[HALF_ADDER_ID]),
    ).toThrow();
    expect(simulationArea.clockEnabled).toBe(true);
  });

  test("Run All leaves a paused clock paused after a successful run", () => {
    load(projectWithTests());
    simulationArea.clockEnabled = false;

    runAll(halfAdderTest, scopeList[HALF_ADDER_ID]);
    expect(simulationArea.clockEnabled).toBe(false);
    simulationArea.clockEnabled = true;
  });

  test("Run All leaves a paused clock paused when a group cannot be run", () => {
    load(projectWithTests());
    simulationArea.clockEnabled = false;

    expect(() =>
      runAll(withSecondGroupInput(halfAdderTest, "B"), scopeList[HALF_ADDER_ID]),
    ).toThrow();
    expect(simulationArea.clockEnabled).toBe(false);
    simulationArea.clockEnabled = true;
  });
});

describe("import dialog rollback", () => {
  function attachFractionalTest() {
    const fractional = JSON.parse(JSON.stringify(halfAdderTest));
    fractional.groups[0].inputs[0].bitWidth = 1.5;
    const testbench = new TestbenchData(fractional);
    scopeList[HALF_ADDER_ID].testbenchData = testbench;
    return testbench;
  }

  test("a rejected file leaves the open project and its tests alone", async () => {
    load(projectWithTests());
    const testbench = attachFractionalTest();
    const halfAdder = scopeList[HALF_ADDER_ID];
    useState().errorMessages.splice(0);

    const backup = await backupProject();
    const file = JSON.parse(JSON.stringify(backup.project));
    file.formatVersion = "unsupported";
    const result = await importWithRollback(file, backup);

    expect(result.success).toBe(false);
    expect(result.untouched).toBe(true);
    expect(result.restoreFailed).toBeUndefined();
    expect(scopeList[HALF_ADDER_ID]).toBe(halfAdder);
    expect(halfAdder.testbenchData).toBe(testbench);
    expect(useState().errorMessages).toEqual([]);
  });

  test("a file that fails after replacing the project restores every test, including an invalid one", async () => {
    load(projectWithTests());
    attachFractionalTest();
    const halfAdder = scopeList[HALF_ADDER_ID];
    const mainTest = scopeList[MAIN_ID].testbenchData.testData;
    useState().errorMessages.splice(0);

    const backup = await backupProject();
    const file = JSON.parse(JSON.stringify(backup.project));
    file.canonicalHash = "0".repeat(64);
    const result = await importWithRollback(file, backup);

    expect(result.success).toBe(false);
    expect(result.errors[0]).toMatch(/^Project round-trip hash mismatch/);
    expect(result.untouched).toBeUndefined();
    expect(result.restoreFailed).toBeUndefined();
    expect(scopeList[HALF_ADDER_ID]).not.toBe(halfAdder);
    expect(scopeList[HALF_ADDER_ID].testbenchData.testData.groups[0].inputs[0].bitWidth).toBe(1.5);
    expect(scopeList[MAIN_ID].testbenchData.testData).toBe(mainTest);
    expect(globalScope.testbenchData).toBeDefined();
    expect(useTestBenchStore().testbenchData.testData).toEqual(globalScope.testbenchData.testData);
    expect(useState().errorMessages).toEqual([]);
  });

  test("a file that throws while rebuilding a circuit is rolled back", async () => {
    load(projectWithTests());
    attachFractionalTest();
    const halfAdder = scopeList[HALF_ADDER_ID];
    const mainTest = scopeList[MAIN_ID].testbenchData.testData;

    const backup = await backupProject();
    const file = JSON.parse(JSON.stringify(backup.project));
    const circuit = file.circuits[MAIN_ID];
    const input = circuit.netlist.components.find(({ type }) => type === "Input");
    circuit.layout[input.id].portPositions = { bitWidth: { x: 0, y: 0 } };
    expect(validateCanonicalJson(file).valid).toBe(true);
    await expect(importCanonical(JSON.parse(JSON.stringify(file)))).rejects.toThrow(/leftx/);

    load(projectWithTests());
    attachFractionalTest();
    const restoreBackup = await backupProject();
    const result = await importWithRollback(file, restoreBackup);

    expect(result.success).toBe(false);
    expect(result.errors).toEqual([expect.stringMatching(/leftx/)]);
    expect(result.untouched).toBeUndefined();
    expect(result.restoreFailed).toBeUndefined();
    expect(scopeList[HALF_ADDER_ID]).not.toBe(halfAdder);
    expect(Object.keys(scopeList).sort()).toEqual([HALF_ADDER_ID, MAIN_ID].sort());
    expect(scopeList[HALF_ADDER_ID].testbenchData.testData.groups[0].inputs[0].bitWidth).toBe(1.5);
    expect(scopeList[MAIN_ID].testbenchData.testData).toEqual(mainTest);
    expect(useTestBenchStore().testbenchData.testData).toEqual(globalScope.testbenchData.testData);
  });

  test("a file that throws before replacing the project leaves it alone", async () => {
    load(projectWithTests());
    const testbench = attachFractionalTest();
    const halfAdder = scopeList[HALF_ADDER_ID];

    const backup = await backupProject();
    const file = {
      get formatVersion() {
        throw new Error("unreadable file");
      },
    };
    const result = await importWithRollback(file, backup);

    expect(result).toMatchObject({ success: false, untouched: true, errors: ["unreadable file"] });
    expect(scopeList[HALF_ADDER_ID]).toBe(halfAdder);
    expect(halfAdder.testbenchData).toBe(testbench);
  });

  test("a restored test the panel cannot show stays attached and hides the panel", async () => {
    load(projectWithTests());
    const malformed = new TestbenchData({
      type: "seq",
      title: "Older input-less set",
      groups: [
        { label: "Set 1", inputs: [{ label: "A", bitWidth: 1, values: [] }], outputs: [], n: 0 },
        { label: "Set 2", inputs: [], outputs: [], n: 0 },
      ],
    });
    globalScope.testbenchData = malformed;
    const focusedId = String(globalScope.id);
    const store = useTestBenchStore();
    store.showTestbenchUI = true;

    const backup = await backupProject();
    const file = JSON.parse(JSON.stringify(backup.project));
    file.canonicalHash = "0".repeat(64);
    const result = await importWithRollback(file, backup);

    expect(result.success).toBe(false);
    expect(result.restoreFailed).toBeUndefined();
    expect(result.errors[0]).toMatch(/^Project round-trip hash mismatch/);
    expect(result.errors[1]).toMatch(/^Could not show the restored test bench: /);
    expect(String(globalScope.id)).toBe(focusedId);
    expect(globalScope.testbenchData).toBe(malformed);
    expect(store.showTestbenchUI).toBe(false);
    expect(store.testbenchData.testData.title).toBe("");
  });
});
