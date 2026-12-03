import { describe, test, expect, vi, beforeAll, afterEach } from "vitest";
import { setup } from "../src/setup";
import load from "../src/data/load";
import gatesCircuitData from "./circuits/gates-circuitdata.json";
import { createPinia, setActivePinia } from "pinia";
import { mount } from "@vue/test-utils";
import simulator from "#/pages/simulatorHandler.vue";
import { createRouter, createWebHistory } from "vue-router";
import i18n from "#/locales/i18n";
import vuetify from "#/plugins/vuetify";
import { routes } from "#/router";
import logixFunction from "../src/data";
import { simulationArea } from "../src/simulationArea";
import { canonicaliseScope } from "../src/data/canonical";
import { getBounds, type LayoutInstance } from "../src/data/autoLayout";
import modules from "../src/modules";
import Node from "../src/node";

// Runs above all static imports so Node 25's uninitialized localStorage does not
// crash themes.ts during module evaluation when --localstorage-file is omitted.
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

// ELK cannot spawn web workers in vitest/jsdom. This deterministic mock lays out
// FIRST/middle/LAST layers and emits orthogonal edge sections so buildIntermediateNodes,
// virtual boundary terminals, hypernode junctions, and perimeter routing all run for real.
const elkRecorder: { lastGraph: any } = { lastGraph: null };

vi.mock("elkjs/lib/elk-worker.min.js?worker", () => ({
  default: class FakeELKWorker {},
}));

vi.mock("elkjs/lib/elk-api.js", () => ({
  default: class FakeELK {
    async layout(graph: any) {
      elkRecorder.lastGraph = structuredClone(graph);

      const children: any[] = graph.children || [];
      const edges: any[] = graph.edges || [];
      const snap10 = (v: number) => Math.round(v / 10) * 10;

      const firstLayer: any[] = [];
      const middleLayer: any[] = [];
      const lastLayer: any[] = [];
      const junctions: any[] = [];

      for (const child of children) {
        const opts = child.layoutOptions || {};
        if (opts["elk.hypernode"] === "true") {
          junctions.push(child);
        } else if (opts["elk.layered.layering.layerConstraint"] === "FIRST") {
          firstLayer.push(child);
        } else if (opts["elk.layered.layering.layerConstraint"] === "LAST") {
          lastLayer.push(child);
        } else {
          middleLayer.push(child);
        }
      }

      // Position FIRST-layer nodes (virtual inputs & Input blocks) on the left.
      firstLayer.forEach((child, idx) => {
        child.x = 40;
        child.y = 40 + idx * 80;
      });

      // Position middle components left-to-right.
      const middleStartX = firstLayer.length > 0 ? 180 : 40;
      let maxMiddleRight = middleStartX;
      middleLayer.forEach((child, idx) => {
        child.x = middleStartX + idx * 140;
        child.y = 40 + (idx % 2) * 80;
        maxMiddleRight = Math.max(maxMiddleRight, child.x + (child.width || 0));
      });

      // Position LAST-layer nodes (virtual outputs & Output blocks) on the right.
      const lastX = snap10(maxMiddleRight + 100);
      lastLayer.forEach((child, idx) => {
        child.x = lastX;
        child.y = 40 + idx * 80;
      });

      // Resolve port and node coordinates for non-junction nodes first.
      const endpointPos = new Map<string, { x: number; y: number }>();
      const registerChild = (child: any) => {
        endpointPos.set(child.id, { x: child.x, y: child.y });
        for (const port of child.ports || []) {
          endpointPos.set(port.id, {
            x: child.x + (port.x || 0),
            y: child.y + (port.y || 0),
          });
        }
      };

      for (const child of [...firstLayer, ...middleLayer, ...lastLayer]) {
        registerChild(child);
      }

      // Position hypernode junctions between their connected source and targets.
      for (const junction of junctions) {
        const pts: Array<{ x: number; y: number }> = [];
        for (const edge of edges) {
          const src = edge.sources?.[0];
          const tgt = edge.targets?.[0];
          if (src === junction.id && endpointPos.has(tgt)) pts.push(endpointPos.get(tgt)!);
          if (tgt === junction.id && endpointPos.has(src)) pts.push(endpointPos.get(src)!);
        }
        if (pts.length > 0) {
          junction.x = snap10(pts.reduce((s, p) => s + p.x, 0) / pts.length);
          junction.y = snap10(pts.reduce((s, p) => s + p.y, 0) / pts.length);
        } else {
          junction.x = middleStartX;
          junction.y = 40;
        }
        registerChild(junction);
      }

      // Generate strictly orthogonal edge sections matching ELK's schema.
      const routedEdges = edges.map((edge: any) => {
        const startPoint = endpointPos.get(edge.sources?.[0]);
        const endPoint = endpointPos.get(edge.targets?.[0]);
        if (!startPoint || !endPoint) return edge;

        const bendPoints: Array<{ x: number; y: number }> = [];
        const sameX = Math.abs(startPoint.x - endPoint.x) < 0.001;
        const sameY = Math.abs(startPoint.y - endPoint.y) < 0.001;

        if (!sameX && !sameY) {
          let midX = snap10((startPoint.x + endPoint.x) / 2);
          if (Math.abs(midX - startPoint.x) < 1 || Math.abs(midX - endPoint.x) < 1) {
            midX = snap10(Math.max(startPoint.x, endPoint.x)) + 20;
          }
          bendPoints.push({ x: midX, y: startPoint.y });
          bendPoints.push({ x: midX, y: endPoint.y });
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

      return { children, edges: routedEdges };
    }
  },
}));

// ── Test Helpers & Invariant Assertions ─────────────────────────────────────

interface Box {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function getComponentBox(comp: LayoutInstance & { x: number; y: number }): Box {
  const b = getBounds(comp);
  return {
    minX: comp.x - b.left,
    maxX: comp.x + b.right,
    minY: comp.y - b.up,
    maxY: comp.y + b.down,
  };
}

function getSelectionBounds(comps: Array<LayoutInstance & { x: number; y: number }>): Box {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const c of comps) {
    const b = getComponentBox(c);
    minX = Math.min(minX, b.minX);
    maxX = Math.max(maxX, b.maxX);
    minY = Math.min(minY, b.minY);
    maxY = Math.max(maxY, b.maxY);
  }
  return { minX, maxX, minY, maxY };
}

function boxesOverlap(a: Box, b: Box): boolean {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
}

// `any` is used because `scope` comes from the dynamically-typed `globalScope` test global.
function getPortReachability(scope: any): Map<any, Set<any>> {
  const portNodes = (scope.allNodes || []).filter((n: any) => n.type !== 2);
  const reachability = new Map<any, Set<any>>();
  for (const port of portNodes) {
    const visited = new Set<any>([port]);
    const queue: any[] = [port];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const nb of curr.connections || []) {
        if (!visited.has(nb)) {
          visited.add(nb);
          queue.push(nb);
        }
      }
    }
    reachability.set(port, new Set([...visited].filter((n: any) => n.type !== 2)));
  }
  return reachability;
}

function assertPortReachabilityPreserved(
  beforeReach: Map<any, Set<any>>,
  afterReach: Map<any, Set<any>>,
): void {
  expect(afterReach.size).toBe(beforeReach.size);
  for (const [port, beforePorts] of beforeReach) {
    const afterPorts = afterReach.get(port);
    expect(afterPorts).toBeDefined();
    expect(afterPorts!.size).toBe(beforePorts.size);
    for (const p of beforePorts) {
      expect(afterPorts!.has(p)).toBe(true);
    }
  }
}

function assertAllWiresValidAndOrthogonal(scope: any): void {
  const seenPairs = new Set<string>();
  const nodeIds = new Map<any, number>();
  let nextId = 1;
  const idOf = (n: any) => {
    if (!nodeIds.has(n)) nodeIds.set(n, nextId++);
    return nodeIds.get(n)!;
  };

  for (const wire of scope.wires || []) {
    const { node1, node2 } = wire;
    expect(node1.deleted).toBeFalsy();
    expect(node2.deleted).toBeFalsy();
    expect(node1.connections).toContain(node2);
    expect(node2.connections).toContain(node1);

    const x1 = node1.absX();
    const y1 = node1.absY();
    const x2 = node2.absX();
    const y2 = node2.absY();
    expect(x1 === x2 || y1 === y2).toBe(true);

    const a = idOf(node1);
    const b = idOf(node2);
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    expect(seenPairs.has(key)).toBe(false);
    seenPairs.add(key);
  }
}

function assertNoDanglingIntermediates(scope: any): void {
  for (const node of scope.allNodes || []) {
    if (node.type !== 2 || node.deleted) continue;
    expect((node.connections || []).length).toBeGreaterThanOrEqual(2);
  }
}

function assertNoSelectionOverlaps(
  selected: Array<LayoutInstance & { x: number; y: number }>,
  unselected: Array<LayoutInstance & { x: number; y: number }>,
): void {
  for (const sel of selected) {
    const sBox = getComponentBox(sel);
    for (const unsel of unselected) {
      const uBox = getComponentBox(unsel);
      expect(boxesOverlap(sBox, uBox)).toBe(false);
    }
  }
}

function assertGridAligned(comps: Array<{ x: number; y: number }>): void {
  for (const comp of comps) {
    expect(Math.abs(comp.x % 10)).toBe(0);
    expect(Math.abs(comp.y % 10)).toBe(0);
  }
}

/** Loads a clean, schema-valid empty CircuitVerse scope using gatesCircuitData as template. */
function loadEmptyScope(): any {
  const cloned = structuredClone(gatesCircuitData) as any;
  const templateScope = cloned.scopes[0];
  const emptyScope: Record<string, any> = {};

  for (const [key, value] of Object.entries(templateScope)) {
    emptyScope[key] = Array.isArray(value) ? [] : value;
  }
  emptyScope.allNodes = [];
  emptyScope.nodes = [];
  emptyScope.restrictedCircuitElementsUsed = [];

  cloned.scopes = [emptyScope];
  cloned.focussedCircuit = emptyScope.id;
  if (Array.isArray(cloned.orderedTabs)) {
    cloned.orderedTabs = [String(emptyScope.id)];
  }

  load(cloned);
  return (global as any).globalScope;
}

function getInputPorts(comp: any): any[] {
  return (comp.nodeList || []).filter((n: any) => n.type === 0);
}

function getOutputPort(comp: any): any {
  return (comp.nodeList || []).find((n: any) => n.type === 1);
}

/** Connects two ports with strictly orthogonal segments (L-bend if non-collinear). */
function wireOrthogonal(scope: any, nodeA: any, nodeB: any, bitWidth = 1): any[] {
  const x1 = nodeA.absX();
  const y1 = nodeA.absY();
  const x2 = nodeB.absX();
  const y2 = nodeB.absY();

  if (x1 === x2 || y1 === y2) {
    nodeA.connect(nodeB);
    return [];
  }

  const bend = Reflect.construct(Node, [x2, y1, 2, scope.root, bitWidth]) as any;
  nodeA.connect(bend);
  bend.connect(nodeB);
  return [bend];
}

// ── Suite ───────────────────────────────────────────────────────────────────

describe("Partial Beautify Circuit", () => {
  let pinia: any;
  let router: any;

  beforeAll(async () => {
    pinia = createPinia();
    setActivePinia(pinia);

    router = createRouter({
      history: createWebHistory(),
      routes,
    });

    global.fetch = vi.fn().mockImplementation(() =>
      Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({
            data: {
              id: "1",
              attributes: {
                name: "User",
                profile_picture: "original/Default.jpg",
                locale: "en",
                admin: false,
              },
            },
          }),
      }),
    );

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
      global: {
        plugins: [pinia, router, i18n, vuetify],
      },
      attachTo: elem,
    });

    setup();

    if (
      simulationArea.context &&
      typeof (simulationArea.context as any).measureText !== "function"
    ) {
      (simulationArea.context as any).measureText = (text: string) => ({
        width: (text?.length ?? 0) * 8,
      });
    }
  });

  afterEach(() => {
    simulationArea.multipleObjectSelections = [];
    elkRecorder.lastGraph = null;
  });

  test("1. Real fixture (gatesCircuitData): preserves canonical hash, reachability, centroid, orthogonality, and avoids overlaps", async () => {
    load(gatesCircuitData);

    const scope = (global as any).globalScope;
    expect(scope).toBeDefined();

    const beforeHash = (await canonicaliseScope(scope)).canonicalHash;
    const beforeReach = getPortReachability(scope);

    const andGates = scope.AndGate || [];
    const orGates = scope.OrGate || [];
    expect(andGates.length).toBeGreaterThan(0);
    expect(orGates.length).toBeGreaterThan(0);

    const selectedComponents = [andGates[0], orGates[0]];
    const unselectedComponents = [
      ...(scope.Input || []),
      ...(scope.Output || []),
      ...andGates.slice(1),
      ...orGates.slice(1),
    ];

    const boundsBefore = getSelectionBounds(selectedComponents);
    const centroidBefore = {
      x: (boundsBefore.minX + boundsBefore.maxX) / 2,
      y: (boundsBefore.minY + boundsBefore.maxY) / 2,
    };

    simulationArea.multipleObjectSelections = [...selectedComponents];
    await logixFunction.beautifyCircuit();

    const boundsAfter = getSelectionBounds(selectedComponents);
    const centroidAfter = {
      x: (boundsAfter.minX + boundsAfter.maxX) / 2,
      y: (boundsAfter.minY + boundsAfter.maxY) / 2,
    };

    expect(Math.abs(centroidAfter.x - centroidBefore.x)).toBeLessThanOrEqual(10);
    expect(Math.abs(centroidAfter.y - centroidBefore.y)).toBeLessThanOrEqual(10);

    assertGridAligned([...selectedComponents, ...unselectedComponents]);
    assertNoSelectionOverlaps(selectedComponents, unselectedComponents);
    assertAllWiresValidAndOrthogonal(scope);
    assertPortReachabilityPreserved(beforeReach, getPortReachability(scope));

    const afterHash = (await canonicaliseScope(scope)).canonicalHash;
    expect(afterHash).toBe(beforeHash);
  }, 30000);

  test("2. Spacious surrounding circuit: leaves all unselected components at exact original coordinates", async () => {
    const scope = loadEmptyScope();
    const { Input, Output, AndGate, OrGate } = modules as Record<string, any>;

    // Place unselected I/O well outside the selection + routing gutter.
    const inA = new Input(-320, 0, scope);
    const inB = new Input(-320, 120, scope);
    const out = new Output(560, 60, scope);

    // Selected pair in the center.
    const andG = new AndGate(60, 10, scope);
    const orG = new OrGate(160, 110, scope);

    wireOrthogonal(scope, getOutputPort(inA), getInputPorts(andG)[0]);
    wireOrthogonal(scope, getOutputPort(inB), getInputPorts(andG)[1]);
    wireOrthogonal(scope, getOutputPort(andG), getInputPorts(orG)[0]);
    wireOrthogonal(scope, getOutputPort(inB), getInputPorts(orG)[1]);
    wireOrthogonal(scope, getOutputPort(orG), getInputPorts(out)[0]);

    const beforeHash = (await canonicaliseScope(scope)).canonicalHash;
    const beforeReach = getPortReachability(scope);
    const unselected = [inA, inB, out];
    const unselectedBefore = unselected.map((c) => ({ comp: c, x: c.x, y: c.y }));

    simulationArea.multipleObjectSelections = [andG, orG];
    await logixFunction.beautifyCircuit();

    for (const item of unselectedBefore) {
      expect(item.comp.x).toBe(item.x);
      expect(item.comp.y).toBe(item.y);
    }

    assertGridAligned([andG, orG, ...unselected]);
    assertNoSelectionOverlaps([andG, orG], unselected);
    assertAllWiresValidAndOrthogonal(scope);
    assertNoDanglingIntermediates(scope);
    assertPortReachabilityPreserved(beforeReach, getPortReachability(scope));
    expect((await canonicaliseScope(scope)).canonicalHash).toBe(beforeHash);
  }, 30000);

  test("3. Cramped surrounding circuit: split-plane push-out clears collisions, shifts annotations, and keeps unselected wires orthogonal", async () => {
    const scope = loadEmptyScope();
    const { Input, Output, AndGate, OrGate, Text } = modules as Record<string, any>;

    // Tightly packed selected gates.
    const selAnd = new AndGate(100, 100, scope);
    const selOr = new OrGate(120, 120, scope);

    // Unselected neighbors crowded tightly on left, right, top, and bottom.
    const leftIn = new Input(40, 100, scope);
    const rightOut = new Output(180, 120, scope);
    const topGate = new AndGate(110, 40, scope);
    const bottomGate = new OrGate(110, 180, scope);
    const note = new Text(170, 110, scope);

    // Wire selected cluster.
    wireOrthogonal(scope, getOutputPort(leftIn), getInputPorts(selAnd)[0]);
    wireOrthogonal(scope, getOutputPort(selAnd), getInputPorts(selOr)[0]);
    wireOrthogonal(scope, getOutputPort(selOr), getInputPorts(rightOut)[0]);

    // Wire purely unselected components across the horizontal split plane.
    wireOrthogonal(scope, getOutputPort(topGate), getInputPorts(bottomGate)[0]);

    const beforeHash = (await canonicaliseScope(scope)).canonicalHash;
    const beforeReach = getPortReachability(scope);
    const unselected = [leftIn, rightOut, topGate, bottomGate];
    const unselectedBefore = unselected.map((c) => ({ x: c.x, y: c.y }));
    const noteBefore = { x: note.x, y: note.y };

    simulationArea.multipleObjectSelections = [selAnd, selOr];
    await logixFunction.beautifyCircuit();

    // At least one crowded neighbor must have shifted outward to clear collisions.
    const anyNeighborMoved = unselected.some(
      (c, i) => c.x !== unselectedBefore[i].x || c.y !== unselectedBefore[i].y,
    );
    expect(anyNeighborMoved).toBe(true);

    // Annotation inside the right half-plane should have shifted with the circuit.
    expect(note.x !== noteBefore.x || note.y !== noteBefore.y).toBe(true);
    expect(Math.abs(note.x % 10)).toBe(0);
    expect(Math.abs(note.y % 10)).toBe(0);

    assertGridAligned([selAnd, selOr, ...unselected]);
    assertNoSelectionOverlaps([selAnd, selOr], unselected);
    assertAllWiresValidAndOrthogonal(scope);
    assertNoDanglingIntermediates(scope);
    assertPortReachabilityPreserved(beforeReach, getPortReachability(scope));
    expect((await canonicaliseScope(scope)).canonicalHash).toBe(beforeHash);
  }, 30000);

  test("4. Virtual boundary terminals & multi-fanout external input: builds FIRST/LAST constraints and hypernode junction instead of chaining", async () => {
    const scope = loadEmptyScope();
    const { Input, Output, AndGate } = modules as Record<string, any>;

    // Single external Input fans out to TWO selected AndGates.
    const sharedIn = new Input(-240, 80, scope);
    const auxIn = new Input(-240, 200, scope);
    const gateA = new AndGate(80, 40, scope);
    const gateB = new AndGate(80, 160, scope);
    const outA = new Output(440, 40, scope);
    const outB = new Output(440, 160, scope);

    wireOrthogonal(scope, getOutputPort(sharedIn), getInputPorts(gateA)[0]);
    wireOrthogonal(scope, getOutputPort(sharedIn), getInputPorts(gateB)[0]);
    wireOrthogonal(scope, getOutputPort(auxIn), getInputPorts(gateA)[1]);
    wireOrthogonal(scope, getOutputPort(auxIn), getInputPorts(gateB)[1]);
    wireOrthogonal(scope, getOutputPort(gateA), getInputPorts(outA)[0]);
    wireOrthogonal(scope, getOutputPort(gateB), getInputPorts(outB)[0]);

    const beforeHash = (await canonicaliseScope(scope)).canonicalHash;
    const beforeReach = getPortReachability(scope);

    simulationArea.multipleObjectSelections = [gateA, gateB];
    await logixFunction.beautifyCircuit();

    const graph = elkRecorder.lastGraph;
    expect(graph).toBeTruthy();
    expect(graph.layoutOptions["elk.layered.considerModelOrder.strategy"]).toBe("NODES_AND_EDGES");

    const virtualInputs = (graph.children || []).filter((c: any) => c.id.startsWith("__v_in_"));
    const virtualOutputs = (graph.children || []).filter((c: any) => c.id.startsWith("__v_out_"));
    const hypernodes = (graph.children || []).filter(
      (c: any) => c.layoutOptions?.["elk.hypernode"] === "true",
    );

    // 2 external input nets (sharedIn, auxIn) and 2 external output nets (outA, outB).
    expect(virtualInputs.length).toBe(2);
    expect(virtualOutputs.length).toBe(2);

    for (const vIn of virtualInputs) {
      expect(vIn.layoutOptions["elk.layered.layering.layerConstraint"]).toBe("FIRST");
      expect(vIn.ports[0].layoutOptions["elk.port.side"]).toBe("EAST");
    }
    for (const vOut of virtualOutputs) {
      expect(vOut.layoutOptions["elk.layered.layering.layerConstraint"]).toBe("LAST");
      expect(vOut.ports[0].layoutOptions["elk.port.side"]).toBe("WEST");
    }

    // Both multi-fanout external input nets must produce hypernode junctions driven by their virtual terminal.
    expect(hypernodes.length).toBe(2);
    for (const hNode of hypernodes) {
      const incoming = (graph.edges || []).filter((e: any) => e.targets.includes(hNode.id));
      const outgoing = (graph.edges || []).filter((e: any) => e.sources.includes(hNode.id));
      expect(incoming.length).toBe(1);
      expect(incoming[0].sources[0]).toMatch(/^__v_in_.*__port$/);
      expect(outgoing.length).toBe(2);
    }

    assertNoSelectionOverlaps([gateA, gateB], [sharedIn, auxIn, outA, outB]);
    assertAllWiresValidAndOrthogonal(scope);
    assertNoDanglingIntermediates(scope);
    assertPortReachabilityPreserved(beforeReach, getPortReachability(scope));
    expect((await canonicaliseScope(scope)).canonicalHash).toBe(beforeHash);
  }, 30000);

  test("5. Virtual boundary ordering: sorts external INPUT terminals top-to-bottom by unselected anchor Y", async () => {
    const scope = loadEmptyScope();
    const { Input, Output, AndGate } = modules as Record<string, any>;

    // Deliberately construct bottom Input BEFORE top Input to verify sorting isn't creation-order luck.
    const bottomIn = new Input(-260, 300, scope);
    const topIn = new Input(-260, -100, scope);
    const gate = new AndGate(80, 100, scope);
    const out = new Output(420, 100, scope);

    wireOrthogonal(scope, getOutputPort(bottomIn), getInputPorts(gate)[0]);
    wireOrthogonal(scope, getOutputPort(topIn), getInputPorts(gate)[1]);
    wireOrthogonal(scope, getOutputPort(gate), getInputPorts(out)[0]);

    const { canonicalScope, instanceToId } = await (
      await import("../src/data/canonical")
    ).canonicaliseScopeWithInstanceMap(scope);
    const topInId = instanceToId.get(topIn)!;
    const bottomInId = instanceToId.get(bottomIn)!;

    const topNetId = canonicalScope.netlist.nets.find((n) =>
      n.connections.some((c) => c.startsWith(`${topInId}.`)),
    )!.id;
    const bottomNetId = canonicalScope.netlist.nets.find((n) =>
      n.connections.some((c) => c.startsWith(`${bottomInId}.`)),
    )!.id;

    simulationArea.multipleObjectSelections = [gate];
    await logixFunction.beautifyCircuit();

    const graph = elkRecorder.lastGraph;
    const childIds = (graph.children || []).map((c: any) => c.id);
    const topVirtualIdx = childIds.indexOf(`__v_in_${topNetId}`);
    const bottomVirtualIdx = childIds.indexOf(`__v_in_${bottomNetId}`);

    expect(topVirtualIdx).toBeGreaterThanOrEqual(0);
    expect(bottomVirtualIdx).toBeGreaterThanOrEqual(0);
    expect(topVirtualIdx).toBeLessThan(bottomVirtualIdx);

    assertAllWiresValidAndOrthogonal(scope);
  }, 30000);

  test("6. Reversed-side feedback boundary wires: A* routes cleanly around selection without breaking topology", async () => {
    const scope = loadEmptyScope();
    const { Input, Output, AndGate, OrGate } = modules as Record<string, any>;

    // Place external Input on the FAR RIGHT feeding back into the left side of the selected block,
    // and external Output on the FAR LEFT driven by the right side of the selected block.
    const feedbackIn = new Input(500, 100, scope);
    const leftOut = new Output(-300, 100, scope);
    const selAnd = new AndGate(60, 80, scope);
    const selOr = new OrGate(180, 120, scope);

    wireOrthogonal(scope, getOutputPort(feedbackIn), getInputPorts(selAnd)[0]);
    wireOrthogonal(scope, getOutputPort(feedbackIn), getInputPorts(selAnd)[1]);
    wireOrthogonal(scope, getOutputPort(selAnd), getInputPorts(selOr)[0]);
    wireOrthogonal(scope, getOutputPort(selAnd), getInputPorts(selOr)[1]);
    wireOrthogonal(scope, getOutputPort(selOr), getInputPorts(leftOut)[0]);

    const beforeHash = (await canonicaliseScope(scope)).canonicalHash;
    const beforeReach = getPortReachability(scope);

    simulationArea.multipleObjectSelections = [selAnd, selOr];
    await logixFunction.beautifyCircuit();

    assertNoSelectionOverlaps([selAnd, selOr], [feedbackIn, leftOut]);
    assertAllWiresValidAndOrthogonal(scope);
    assertNoDanglingIntermediates(scope);
    assertPortReachabilityPreserved(beforeReach, getPortReachability(scope));
    expect((await canonicaliseScope(scope)).canonicalHash).toBe(beforeHash);
  }, 30000);

  test("7. Box-selection resilience: ignores wire Nodes and annotations mixed into multipleObjectSelections", async () => {
    const scope = loadEmptyScope();
    const { Input, Output, AndGate, OrGate, Text } = modules as Record<string, any>;

    const inA = new Input(-260, 40, scope);
    const inB = new Input(-260, 140, scope);
    const andG = new AndGate(40, 60, scope);
    const orG = new OrGate(160, 120, scope);
    const out = new Output(480, 120, scope);
    const label = new Text(100, 20, scope);

    const bends1 = wireOrthogonal(scope, getOutputPort(inA), getInputPorts(andG)[0]);
    const bends2 = wireOrthogonal(scope, getOutputPort(inB), getInputPorts(andG)[1]);
    const bends3 = wireOrthogonal(scope, getOutputPort(andG), getInputPorts(orG)[0]);
    wireOrthogonal(scope, getOutputPort(inB), getInputPorts(orG)[1]);
    wireOrthogonal(scope, getOutputPort(orG), getInputPorts(out)[0]);

    const beforeHash = (await canonicaliseScope(scope)).canonicalHash;
    const beforeReach = getPortReachability(scope);

    // Simulate canvas lasso selection containing intermediate wire Nodes and a Text annotation.
    const wireNodes = [...bends1, ...bends2, ...bends3];
    expect(wireNodes.length).toBeGreaterThan(0);

    simulationArea.multipleObjectSelections = [andG, orG, ...wireNodes, label];
    // Assert that partial layout completed successfully (not just promise resolution).
    // triggerPartialBeautifyCircuit catches layout errors and returns undefined after attempting restoration.
    // This assertion ensures the test rejects a caught error followed by restoration.
    await expect(logixFunction.beautifyCircuit()).resolves.toBeUndefined();
    // Verify we're still on the same scope and layout actually changed
    expect(globalScope.id).toBe(scope.id);
    // Verify selected components moved (layout actually ran)
    expect(andG.x).not.toBe(40);
    expect(orG.x).not.toBe(160);

    assertNoSelectionOverlaps([andG, orG], [inA, inB, out]);
    assertAllWiresValidAndOrthogonal(scope);
    assertNoDanglingIntermediates(scope);
    assertPortReachabilityPreserved(beforeReach, getPortReachability(scope));
    expect((await canonicaliseScope(scope)).canonicalHash).toBe(beforeHash);
  }, 30000);

  test("8. Single-gate selection and repeated partial beautification remain idempotent and leak-free", async () => {
    const scope = loadEmptyScope();
    const { Input, Output, AndGate, OrGate } = modules as Record<string, any>;

    const inA = new Input(-280, 40, scope);
    const inB = new Input(-280, 140, scope);
    const andG = new AndGate(60, 90, scope);
    const orG = new OrGate(220, 140, scope);
    const out = new Output(540, 140, scope);

    wireOrthogonal(scope, getOutputPort(inA), getInputPorts(andG)[0]);
    wireOrthogonal(scope, getOutputPort(inB), getInputPorts(andG)[1]);
    wireOrthogonal(scope, getOutputPort(andG), getInputPorts(orG)[0]);
    wireOrthogonal(scope, getOutputPort(inB), getInputPorts(orG)[1]);
    wireOrthogonal(scope, getOutputPort(orG), getInputPorts(out)[0]);

    const beforeHash = (await canonicaliseScope(scope)).canonicalHash;
    const beforeReach = getPortReachability(scope);

    // Pass 1: single-gate partial beautify.
    simulationArea.multipleObjectSelections = [andG];
    await logixFunction.beautifyCircuit();

    assertAllWiresValidAndOrthogonal(scope);
    assertNoDanglingIntermediates(scope);
    assertPortReachabilityPreserved(beforeReach, getPortReachability(scope));
    expect((await canonicaliseScope(scope)).canonicalHash).toBe(beforeHash);

    // Pass 2 & Pass 3: repeated partial beautify on the pair [andG, orG].
    simulationArea.multipleObjectSelections = [andG, orG];
    await logixFunction.beautifyCircuit();
    const intermediateCountAfterPass2 = (scope.allNodes || []).filter(
      (n: any) => n.type === 2 && !n.deleted,
    ).length;

    simulationArea.multipleObjectSelections = [andG, orG];
    await logixFunction.beautifyCircuit();
    const intermediateCountAfterPass3 = (scope.allNodes || []).filter(
      (n: any) => n.type === 2 && !n.deleted,
    ).length;

    // Repeated beautification should not leak or accumulate intermediate nodes.
    expect(intermediateCountAfterPass3).toBeLessThanOrEqual(intermediateCountAfterPass2);
    assertGridAligned([andG, orG, inA, inB, out]);
    assertNoSelectionOverlaps([andG, orG], [inA, inB, out]);
    assertAllWiresValidAndOrthogonal(scope);
    assertNoDanglingIntermediates(scope);
    assertPortReachabilityPreserved(beforeReach, getPortReachability(scope));
    expect((await canonicaliseScope(scope)).canonicalHash).toBe(beforeHash);
  }, 30000);
});
