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
import { canonicaliseScope } from "../src/data/canonical";
import { computeCircuitCentroid, generateElkLayout } from "../src/data/autoLayout";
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

vi.mock("elkjs/lib/elk-worker.min.js?worker", () => ({
  default: class FakeELKWorker {},
}));

vi.mock("elkjs/lib/elk-api.js", () => ({
  default: class FakeELK {
    async layout(graph: any) {
      const children: any[] = graph.children || [];
      const edges: any[] = graph.edges || [];
      const snap10 = (v: number) => Math.round(v / 10) * 10;
      const regularChildren = children.filter(
        (child) => child.layoutOptions?.["elk.hypernode"] !== "true",
      );
      const junctions = children.filter(
        (child) => child.layoutOptions?.["elk.hypernode"] === "true",
      );

      const endpointPos = new Map<string, { x: number; y: number }>();
      regularChildren.forEach((child, idx) => {
        child.x = 40 + idx * 140;
        child.y = 40 + (idx % 2) * 80;
        endpointPos.set(child.id, { x: child.x, y: child.y });
        for (const port of child.ports || []) {
          endpointPos.set(port.id, {
            x: child.x + (port.x || 0),
            y: child.y + (port.y || 0),
          });
        }
      });

      for (const junction of junctions) {
        const pts: Array<{ x: number; y: number }> = [];
        for (const edge of edges) {
          const src = edge.sources?.[0];
          const tgt = edge.targets?.[0];
          if (src === junction.id && endpointPos.has(tgt)) pts.push(endpointPos.get(tgt)!);
          if (tgt === junction.id && endpointPos.has(src)) pts.push(endpointPos.get(src)!);
        }
        junction.x = pts.length > 0 ? snap10(pts.reduce((s, p) => s + p.x, 0) / pts.length) : 40;
        junction.y = pts.length > 0 ? snap10(pts.reduce((s, p) => s + p.y, 0) / pts.length) : 40;
        endpointPos.set(junction.id, { x: junction.x, y: junction.y });
      }

      const routedEdges = edges.map((edge: any) => {
        const startPoint = endpointPos.get(edge.sources?.[0]);
        const endPoint = endpointPos.get(edge.targets?.[0]);
        if (!startPoint || !endPoint) return edge;
        const bendPoints: Array<{ x: number; y: number }> = [];
        if (
          Math.abs(startPoint.x - endPoint.x) >= 0.001 &&
          Math.abs(startPoint.y - endPoint.y) >= 0.001
        ) {
          const midX = snap10((startPoint.x + endPoint.x) / 2);
          bendPoints.push({ x: midX, y: startPoint.y }, { x: midX, y: endPoint.y });
        }
        return {
          ...edge,
          sections: [
            {
              id: `${edge.id}_s0`,
              startPoint: { ...startPoint },
              endPoint: { ...endPoint },
              bendPoints,
            },
          ],
        };
      });

      return { ...graph, children, edges: routedEdges };
    }
  },
}));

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
  });

  test("computeCircuitCentroid handles empty, invalid, single, and rotated bounds", () => {
    expect(computeCircuitCentroid([])).toBeUndefined();
    expect(
      computeCircuitCentroid([makeFakeInstance({ x: Number.NaN, y: 100 }) as any]),
    ).toBeUndefined();

    // Asymmetric bounds rotated DOWN: [left, right, up, down] = [up, down, left, right]
    const rotated = makeFakeInstance({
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
    expect(computeCircuitCentroid([rotated as any])).toEqual({ x: 110, y: 210 });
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
    const centroidBefore = computeCircuitCentroid(getScopeInstances(scope))!;
    expect(centroidBefore).toBeDefined();

    simulationArea.multipleObjectSelections = [];
    await logixFunction.beautifyCircuit();

    const rebuiltScope = (global as any).globalScope;
    const afterInstances = getScopeInstances(rebuiltScope);
    const centroidAfter = computeCircuitCentroid(afterInstances)!;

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
    expect(afterHash).toBe(beforeHash);
  }, 30000);
});
