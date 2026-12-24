import { describe, test, expect, vi, beforeAll } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { mount } from "@vue/test-utils";
import { createRouter, createWebHistory } from "vue-router";
import simulator from "#/pages/simulatorHandler.vue";
import i18n from "#/locales/i18n";
import vuetify from "#/plugins/vuetify";
import { routes } from "#/router";
import { setup } from "../src/setup";
import load from "../src/data/load";
import gatesCircuitData from "./circuits/gates-circuitdata.json";
import logixFunction from "../src/data";
import { circuitElementList } from "../src/metadata";
import { simulationArea } from "../src/simulationArea";
import { errorDetectedGet, errorDetectedSet } from "../src/engine";
import { newCircuit, scopeList, switchCircuit } from "../src/circuit";
import modules from "../src/modules";
import Node from "../src/node";
import { canonicaliseProject, canonicaliseScope } from "../src/data/canonical";
import { scheduleBackup } from "../src/data/backupCircuit";
import SubCircuit from "../src/subcircuit";
import {
  buildIntermediateNodes,
  computeCircuitCentroid,
  generateElkLayout,
} from "../src/data/autoLayout";
import { addKeys, checkUpdate } from "../src/hotkey_binder/model/actions";
import type {
  CanonicalComponent,
  CanonicalComponentPosition,
  CanonicalNet,
  ComponentInstance,
} from "../src/types/canonical.types";

vi.hoisted(() => {
  let hasGetItem = false;
  try {
    hasGetItem = typeof globalThis.localStorage?.getItem === "function";
  } catch {
    hasGetItem = false;
  }

  if (!hasGetItem) {
    const store = new Map<string, string>();
    const mockStorage: Storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, String(value));
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      clear: () => {
        store.clear();
      },
      key: (index: number) => Array.from(store.keys())[index] ?? null,
      get length() {
        return store.size;
      },
    };

    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      writable: true,
      value: mockStorage,
    });

    if (typeof window !== "undefined") {
      Object.defineProperty(window, "localStorage", {
        configurable: true,
        writable: true,
        value: mockStorage,
      });
    }
  }
});

vi.mock("codemirror", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    fromTextArea: vi.fn(() => ({ setValue: () => {} })),
  };
});

vi.mock("codemirror-editor-vue3", () => ({
  defineSimpleMode: vi.fn(),
}));

// Use the real bundled ELK engine in-process (ignoring workerFactory, which cannot
// spawn Web Workers in jsdom) so tests exercise real layout and routing behavior.
vi.mock("elkjs/lib/elk-worker.min.js?worker", () => ({
  default: class UnusedWorker {},
}));

vi.mock("elkjs/lib/elk-api.js", async () => {
  const { default: BundledELK } = await import("elkjs/lib/elk.bundled.js");
  return {
    default: class RealTestELK {
      private inner: any;
      private options?: { algorithms?: string[] };

      constructor(options?: { algorithms?: string[] }) {
        this.options = options?.algorithms ? { algorithms: options.algorithms } : undefined;
      }

      async layout(graph: any, ...rest: any[]) {
        const hadFakeTimers = vi.isFakeTimers();
        if (hadFakeTimers) vi.useRealTimers();
        try {
          this.inner ??= new BundledELK(this.options);
          return await this.inner.layout(graph, ...rest);
        } finally {
          if (hadFakeTimers) vi.useFakeTimers();
        }
      }
    },
  };
});

function getScopeInstances(scope: any) {
  return circuitElementList.flatMap((typeName) => scope[typeName] ?? []);
}

function makeFakeInstance(overrides: Record<string, any> = {}) {
  const outPort = { x: 20, y: 0, type: 1, connections: [] };
  const inPort = { x: -20, y: 0, type: 0, connections: [] };
  return {
    objectType: "AndGate",
    label: "",
    propagationDelay: 0,
    labelDirection: "LEFT",
    direction: "RIGHT",
    directionFixed: false,
    overrideDirectionRotation: false,
    leftDimensionX: 20,
    rightDimensionX: 20,
    upDimensionY: 20,
    downDimensionY: 20,
    x: 0,
    y: 0,
    inp: [inPort],
    output1: outPort,
    nodeList: [inPort, outPort],
    ...overrides,
  };
}

describe("Full Beautify Centroid Preservation", () => {
  beforeAll(() => {
    const router = createRouter({ history: createWebHistory(), routes });
    const pinia = createPinia();
    setActivePinia(pinia);
    const elem = document.createElement("div");
    if (document.body) {
      document.body.appendChild(elem);
    }
    global.document.createRange = vi.fn(() => ({
      setEnd: vi.fn(),
      setStart: vi.fn(),
      getBoundingClientRect: vi.fn(() => ({
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
      })),
      getClientRects: vi.fn(() => ({
        item: vi.fn(() => null),
        length: 0,
        [Symbol.iterator]: vi.fn(() => []),
      })),
    })) as any;
    (global as any).globalScope = (global as any).globalScope || {};
    mount(simulator, {
      global: { plugins: [vuetify, pinia, router, i18n] },
      attachTo: elem,
    });
    setup();
    if (simulationArea.context) {
      const ctx = simulationArea.context as any;
      ctx.measureText ??= (text: string) => ({ width: text.length * 8 });
      ctx.bezierCurveTo ??= vi.fn();
      ctx.quadraticCurveTo ??= vi.fn();
    }
  });

  test("computeCircuitCentroid handles empty, invalid, single, and rotated bounds", () => {
    expect(computeCircuitCentroid([])).toBeUndefined();
    expect(
      computeCircuitCentroid([makeFakeInstance({ x: Number.NaN, y: 100 }) as any]),
    ).toBeUndefined();

    // Asymmetric bounds rotated DOWN: rotate(x, y) = [y, x] -> [left, right, up, down] = [up, down, left, right]
    const rotatedDown = makeFakeInstance({
      x: 100,
      y: 200,
      direction: "DOWN",
      leftDimensionX: 10,
      rightDimensionX: 30,
      upDimensionY: 5,
      downDimensionY: 25,
      nodeList: [],
    });
    // left=5, right=25, up=10, down=30 -> box [95..125, 190..230] -> center (110, 210)
    expect(computeCircuitCentroid([rotatedDown as any])).toEqual({ x: 110, y: 210 });

    // Asymmetric bounds rotated UP: rotate(x, y) = [y, -x] -> [left, right, up, down] = [up, down, right, left]
    const rotatedUp = makeFakeInstance({
      x: 100,
      y: 200,
      direction: "UP",
      leftDimensionX: 10,
      rightDimensionX: 30,
      upDimensionY: 5,
      downDimensionY: 25,
      nodeList: [],
    });
    // left=5, right=25, up=30, down=10 -> box [95..125, 170..210] -> center (110, 190)
    expect(computeCircuitCentroid([rotatedUp as any])).toEqual({ x: 110, y: 190 });
  });

  test("generateElkLayout shifts components and intermediate nodes to targetCentroid", async () => {
    const c1 = makeFakeInstance({ objectType: "Input" });
    const c2 = makeFakeInstance({ objectType: "Output" });
    const instanceMap = new Map<string, ComponentInstance>([
      ["c1", c1 as any],
      ["c2", c2 as any],
    ]);
    const components: CanonicalComponent[] = [
      { id: "c1", type: "Input", label: "", properties: { propagationDelay: 0 } },
      { id: "c2", type: "Output", label: "", properties: { propagationDelay: 0 } },
    ];
    const nets: CanonicalNet[] = [
      { id: "n1", bitWidth: 1, connections: ["c1.output1", "c2.inp_0"] },
    ];

    const baseline = await generateElkLayout(components, nets, instanceMap);
    const target = { x: -435, y: 612 };
    const centered = await generateElkLayout(components, nets, instanceMap, target);

    const b1 = baseline.c1 as CanonicalComponentPosition;
    const b2 = baseline.c2 as CanonicalComponentPosition;
    const p1 = centered.c1 as CanonicalComponentPosition;
    const p2 = centered.c2 as CanonicalComponentPosition;

    const dx = p1.x - b1.x;
    const dy = p1.y - b1.y;
    expect(Math.abs(dx % 10)).toBe(0);
    expect(Math.abs(dy % 10)).toBe(0);
    expect(p2.x - b2.x).toBe(dx);
    expect(p2.y - b2.y).toBe(dy);

    const finalCentroid = computeCircuitCentroid([
      { ...c1, x: p1.x, y: p1.y } as any,
      { ...c2, x: p2.x, y: p2.y } as any,
    ])!;
    expect(Math.abs(finalCentroid.x - target.x)).toBeLessThanOrEqual(5);
    expect(Math.abs(finalCentroid.y - target.y)).toBeLessThanOrEqual(5);

    const baseNodes = baseline.intermediateNodes?.n1?.nodes ?? [];
    const centeredNodes = centered.intermediateNodes?.n1?.nodes ?? [];
    expect(centeredNodes.length).toBe(baseNodes.length);
    for (let i = 0; i < baseNodes.length; i++) {
      expect(centeredNodes[i].x - baseNodes[i].x).toBe(dx);
      expect(centeredNodes[i].y - baseNodes[i].y).toBe(dy);
    }
  });

  test("beautifyCircuit preserves translated circuit centroid, grid alignment, viewport, and canonical hash", async () => {
    load(gatesCircuitData);
    const scope = (global as any).globalScope;
    const beforeHash = (await canonicaliseScope(scope)).canonicalHash;

    // Shift the entire circuit far from ELK's (40, 40) origin.
    const shiftX = 500;
    const shiftY = -300;
    for (const inst of getScopeInstances(scope)) {
      inst.x += shiftX;
      inst.y += shiftY;
      inst.update?.();
    }
    for (const node of scope.allNodes ?? []) {
      if (node.type === 2 && node.parent === scope.root) {
        node.x += shiftX;
        node.y += shiftY;
      }
    }

    const beforeViewport = { scale: scope.scale, ox: scope.ox, oy: scope.oy };
    const initialCentroid = computeCircuitCentroid(getScopeInstances(scope))!;
    expect(initialCentroid).toBeDefined();
    const snap10 = (v: number) => Math.round(v / 10) * 10;

    // Add a Text annotation, component-level subcircuitMetadata, and a dangling wire stub.
    if (simulationArea.context && typeof simulationArea.context.measureText !== "function") {
      (simulationArea.context as any).measureText = (text: string) => ({ width: text.length * 8 });
    }
    const textAnn = new (modules as any).Text(
      snap10(initialCentroid.x),
      snap10(initialCentroid.y),
      scope,
      "Keep me",
    );
    expect(scope.Text).toContain(textAnn);
    const button = new (modules as any).Button(
      snap10(initialCentroid.x) + 120,
      snap10(initialCentroid.y) + 80,
      scope,
    );
    button.subcircuitMetadata = {
      ...button.subcircuitMetadata,
      showInSubcircuit: true,
      showLabelInSubcircuit: false,
      x: 30,
      y: 20,
    };
    const isolatedGate = new (modules as any).AndGate(
      snap10(initialCentroid.x) + 200,
      snap10(initialCentroid.y) + 150,
      scope,
    );
    isolatedGate.label = "DanglingStubGate";
    const stubTarget = new Node(
      isolatedGate.output1.absX() + 40,
      isolatedGate.output1.absY(),
      2,
      scope.root,
      1,
    );
    isolatedGate.output1.connect(stubTarget);

    const beforeInstances = getScopeInstances(scope);
    const centroidBefore = computeCircuitCentroid(beforeInstances)!;
    const beforeRelative = beforeInstances.map((inst) => ({
      dx: inst.x - beforeInstances[0].x,
      dy: inst.y - beforeInstances[0].y,
    }));
    const beforeNodeCount = scope.allNodes.filter((n: any) => n.type === 2).length;
    const hashWithExtras = (await canonicaliseScope(scope)).canonicalHash;
    expect(hashWithExtras).not.toBe("");

    simulationArea.multipleObjectSelections = [];
    await logixFunction.beautifyCircuit();

    const rebuiltScope = (global as any).globalScope;
    const afterInstances = getScopeInstances(rebuiltScope);
    const centroidAfter = computeCircuitCentroid(afterInstances)!;

    // Ensure layout actually ran instead of returning a no-op.
    const movedRelative = afterInstances.some((inst, idx) => {
      const prev = beforeRelative[idx];
      if (!prev) return false;
      return inst.x - afterInstances[0].x !== prev.dx || inst.y - afterInstances[0].y !== prev.dy;
    });
    expect(movedRelative).toBe(true);

    // Text annotations, component-level subcircuitMetadata, and dangling wire stubs survive.
    expect(rebuiltScope.Text?.length ?? 0).toBe(1);
    expect(rebuiltScope.Text[0].label).toBe("Keep me");
    const restoredWithMeta = (rebuiltScope.Button ?? []).find(
      (comp: any) => comp.subcircuitMetadata?.showInSubcircuit === true,
    );
    expect(restoredWithMeta).toBeDefined();
    expect(restoredWithMeta.subcircuitMetadata.showLabelInSubcircuit).toBe(false);
    expect(restoredWithMeta.subcircuitMetadata.x).toBe(30);
    expect(restoredWithMeta.subcircuitMetadata.y).toBe(20);
    expect(beforeNodeCount).toBeGreaterThan(0);
    const rebuiltIsolated = (rebuiltScope.AndGate ?? []).find(
      (gate: any) => gate.label === "DanglingStubGate",
    );
    expect(rebuiltIsolated).toBeDefined();
    const stubEndpoint = (rebuiltIsolated.output1?.connections ?? []).find(
      (node: any) => node.type === 2,
    );
    expect(stubEndpoint).toBeDefined();
    expect(stubEndpoint.absX() - rebuiltIsolated.output1.absX()).toBe(40);
    expect(stubEndpoint.absY() - rebuiltIsolated.output1.absY()).toBe(0);

    expect(Math.abs(centroidAfter.x - centroidBefore.x)).toBeLessThanOrEqual(5);
    expect(Math.abs(centroidAfter.y - centroidBefore.y)).toBeLessThanOrEqual(5);

    for (const inst of afterInstances) {
      expect(Math.abs(inst.x % 10)).toBe(0);
      expect(Math.abs(inst.y % 10)).toBe(0);
    }
    for (const node of rebuiltScope.allNodes ?? []) {
      if (node.type === 2 && node.parent === rebuiltScope.root) {
        expect(Math.abs(node.x % 10)).toBe(0);
        expect(Math.abs(node.y % 10)).toBe(0);
      }
    }

    expect(rebuiltScope.scale).toBe(beforeViewport.scale);
    expect(rebuiltScope.ox).toBe(beforeViewport.ox);
    expect(rebuiltScope.oy).toBe(beforeViewport.oy);

    const afterHash = (await canonicaliseScope(rebuiltScope)).canonicalHash;
    expect(afterHash).toBe(hashWithExtras);
    expect(beforeHash).toBeDefined();
  }, 30000);

  test("beautifyCircuit preserves subcircuit symbol and component metadata in parent tab snapshots", async () => {
    load(gatesCircuitData);
    const childScope = (global as any).globalScope;
    const childId = String(childScope.id);
    const customLayout = {
      width: 160,
      height: 120,
      title_x: 80,
      title_y: 16,
      titleEnabled: false,
    };
    childScope.layout = { ...customLayout };

    const button = new (modules as any).Button(200, 200, childScope);
    button.subcircuitMetadata = {
      ...button.subcircuitMetadata,
      showInSubcircuit: true,
      showLabelInSubcircuit: false,
      labelDirection: "UP",
      x: 30,
      y: 20,
    };
    scheduleBackup(childScope);

    const parentScope = newCircuit("ParentTab", "999999", false, false)!;
    const parentId = String(parentScope.id);
    new SubCircuit(100, 100, parentScope, childId);
    switchCircuit(childId);

    const beforeHash = (await canonicaliseProject(Object.values(scopeList))).canonicalHash;

    simulationArea.multipleObjectSelections = [];
    await logixFunction.beautifyCircuit();

    expect(String((global as any).globalScope.id)).toBe(childId);
    const rebuiltChild = scopeList[childId];
    const rebuiltParent = scopeList[parentId];
    expect(rebuiltChild).toBeDefined();
    expect(rebuiltParent).toBeDefined();
    expect(rebuiltChild.layout).toEqual(customLayout);
    expect(rebuiltParent.SubCircuit).toHaveLength(1);

    const rebuiltSub = rebuiltParent.SubCircuit[0];
    expect(rebuiltSub.rightDimensionX).toBe(customLayout.width);
    expect(rebuiltSub.downDimensionY).toBe(customLayout.height);
    expect(rebuiltSub.data.layout).toEqual(customLayout);
    expect(rebuiltSub.localScope.layout).toEqual(customLayout);

    const savedBtn = (rebuiltSub.data.Button ?? []).find(
      (b: any) => b.subcircuitMetadata?.showInSubcircuit === true,
    );
    expect(savedBtn).toBeDefined();
    expect(savedBtn.subcircuitMetadata).toMatchObject({
      showInSubcircuit: true,
      showLabelInSubcircuit: false,
      labelDirection: "UP",
      x: 30,
      y: 20,
    });

    const localBtn = (rebuiltSub.localScope.Button ?? []).find(
      (b: any) => b.subcircuitMetadata?.showInSubcircuit === true,
    );
    expect(localBtn).toBeDefined();
    expect(localBtn.subcircuitMetadata).toMatchObject({
      showInSubcircuit: true,
      showLabelInSubcircuit: false,
      labelDirection: "UP",
      x: 30,
      y: 20,
    });

    const afterHash = (await canonicaliseProject(Object.values(scopeList))).canonicalHash;
    expect(afterHash).toBe(beforeHash);
  }, 30000);

  test("selecting a component warns without halting simulation", async () => {
    load(gatesCircuitData);
    const scope = (global as any).globalScope;
    errorDetectedSet(false);
    simulationArea.multipleObjectSelections = [scope.Input[0]];
    await logixFunction.beautifyCircuit();
    expect(errorDetectedGet()).toBe(false);
    simulationArea.multipleObjectSelections = [];
  });

  test("beautifyCircuit aborts without overwriting an in-place edit during async work", async () => {
    load(gatesCircuitData);
    const scope = (global as any).globalScope;
    const gate = scope.Input[0];
    const beautifyPromise = logixFunction.beautifyCircuit();
    gate.x += 70;
    gate.label = "EditedInFlight";
    gate.update?.();
    await beautifyPromise;

    const afterScope = (global as any).globalScope;
    const edited = (afterScope.Input ?? []).find((inp: any) => inp.label === "EditedInFlight");
    expect(edited).toBeDefined();
    expect(edited.x).toBe(gate.x);
  });

  test("beautifyCircuit aborts without overwriting a circuit created during async work", async () => {
    load(gatesCircuitData);
    const startScope = (global as any).globalScope;
    const startId = String(startScope.id);
    const beautifyPromise = logixFunction.beautifyCircuit();
    const addedScope = newCircuit("ConcurrentTab", "concurrent_tab_id", false, false);
    expect(addedScope).toBeDefined();
    await beautifyPromise;

    expect(scopeList.concurrent_tab_id).toBeDefined();
    expect(scopeList[startId]).toBeDefined();
    switchCircuit("concurrent_tab_id");
  });

  test("generateElkLayout separates overlapping gates in a feedback loop with real ELK", async () => {
    const g1 = makeFakeInstance();
    const g2 = makeFakeInstance();
    const instanceMap = new Map<string, ComponentInstance>([
      ["g1", g1 as any],
      ["g2", g2 as any],
    ]);
    const components: CanonicalComponent[] = [
      { id: "g1", type: "AndGate", label: "", properties: { propagationDelay: 0 } },
      { id: "g2", type: "AndGate", label: "", properties: { propagationDelay: 0 } },
    ];
    const nets: CanonicalNet[] = [
      { id: "n1", bitWidth: 1, connections: ["g1.output1", "g2.inp_0"] },
      { id: "n2", bitWidth: 1, connections: ["g2.output1", "g1.inp_0"] },
    ];

    const layout = await generateElkLayout(components, nets, instanceMap);
    const p1 = layout.g1 as CanonicalComponentPosition;
    const p2 = layout.g2 as CanonicalComponentPosition;

    expect(Math.abs(p1.x % 10)).toBe(0);
    expect(Math.abs(p1.y % 10)).toBe(0);
    expect(Math.abs(p2.x % 10)).toBe(0);
    expect(Math.abs(p2.y % 10)).toBe(0);
    expect(Math.abs(p1.x - p2.x) >= 40 || Math.abs(p1.y - p2.y) >= 40).toBe(true);
  });

  test("buildIntermediateNodes prunes collinear degree-two bends accurately", () => {
    const edgeInfo = new Map<string, any>([
      [
        "n1_0",
        {
          netId: "n1",
          source: { kind: "port", id: "c1.output1" },
          target: { kind: "junction", id: "j1" },
        },
      ],
      [
        "n1_1",
        {
          netId: "n1",
          source: { kind: "junction", id: "j1" },
          target: { kind: "port", id: "c2.inp_0" },
        },
      ],
    ]);
    const routing = buildIntermediateNodes(
      [
        {
          id: "n1_0",
          sources: ["c1.output1"],
          targets: ["j1"],
          sections: [
            {
              id: "s0",
              startPoint: { x: 0, y: 0 },
              endPoint: { x: 100, y: 0 },
              bendPoints: [
                { x: 20, y: 0 },
                { x: 50, y: 0 },
                { x: 80, y: 0 },
              ],
            },
          ],
        },
        {
          id: "n1_1",
          sources: ["j1"],
          targets: ["c2.inp_0"],
          sections: [
            {
              id: "s1",
              startPoint: { x: 100, y: 0 },
              endPoint: { x: 200, y: 0 },
              bendPoints: [
                { x: 130, y: 0 },
                { x: 160, y: 0 },
              ],
            },
          ],
        },
      ],
      edgeInfo,
      new Map([["j1", { x: 100, y: 0 }]]),
    );
    expect(routing.n1.nodes.length).toBeLessThanOrEqual(2);
    expect(routing.n1.connections.length).toBeGreaterThanOrEqual(1);
  });

  test("hotkey sync preserves existing bindings, adds missing Mac defaults, and leaves conflicts unbound", () => {
    const originalUserAgent = navigator.userAgent;
    const targetProto = Object.getPrototypeOf(localStorage);
    const hadProtoGet = typeof targetProto.get === "function";
    const originalProtoGet = targetProto.get;
    try {
      Object.defineProperty(navigator, "userAgent", {
        value: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
        configurable: true,
      });
      if (!hadProtoGet) {
        Object.defineProperty(targetProto, "get", {
          value(key: string) {
            const item = this.getItem(key);
            return item ? JSON.parse(item) : null;
          },
          configurable: true,
          writable: true,
        });
      }

      localStorage.setItem(
        "userKeys",
        JSON.stringify({
          "Save Online": "Meta + Shift + B",
          "Save Offline": "Ctrl + Alt + S",
        }),
      );
      checkUpdate();
      const migrated = JSON.parse(localStorage.getItem("userKeys") || "{}");
      // Existing user binding is preserved rather than overwritten during sync.
      expect(migrated["Save Offline"]).toBe("Ctrl + Alt + S");
      // Missing shortcut receives the platform-adjusted Mac default.
      expect(migrated["Open Offline"]).toBe("Meta + O");
      // Conflicting missing default is stored explicitly as unbound.
      expect(migrated["Beautify Circuit"]).toBe("");
      expect(() => addKeys("user")).not.toThrow();
    } finally {
      Object.defineProperty(navigator, "userAgent", {
        value: originalUserAgent,
        configurable: true,
      });
      if (!hadProtoGet) {
        delete targetProto.get;
      } else {
        targetProto.get = originalProtoGet;
      }
      localStorage.removeItem("userKeys");
    }
  });
});
