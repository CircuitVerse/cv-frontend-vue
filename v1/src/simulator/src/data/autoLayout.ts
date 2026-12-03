import ELKConstructor from "elkjs/lib/elk-api.js";
import type { ELK, ElkExtendedEdge, ElkNode, ElkPoint, ElkPort } from "elkjs/lib/elk-api.js";
import ELKWorker from "elkjs/lib/elk-worker.min.js?worker";
import type Node from "../node";
import type {
  CanonicalComponent,
  CanonicalLayout,
  CanonicalNet,
  ComponentInstance,
  Direction,
  IntermediateNet,
  RoutingEndpoint,
  SubcircuitSymbol,
} from "../types/canonical.types";
import { resolvePortNode } from "./importCanonical";

export type LayoutInstance = ComponentInstance & {
  objectType: string;
  layoutProperties?: { x?: number; y?: number };
  direction: Direction;
  directionFixed?: boolean;
  overrideDirectionRotation?: boolean;
  leftDimensionX: number;
  rightDimensionX: number;
  upDimensionY: number;
  downDimensionY: number;
  nodeList: Node[];
};

export type Bounds = {
  left: number;
  right: number;
  up: number;
  down: number;
};

export interface VirtualBoundaryTerminal {
  /** Unique synthetic node ID, e.g. "__v_in_net_4". */
  id: string;
  /** Canonical net ID this boundary terminal belongs to. */
  netId: string;
  /** Forces FIRST layer (EAST port) for INPUT, LAST layer (WEST port) for OUTPUT. */
  role: "INPUT" | "OUTPUT";
  /** Average Y coordinate of unselected anchors, used to preserve vertical ordering. */
  anchorY: number;
}

export interface PartialElkLayoutResult {
  layout: CanonicalLayout;
  /** Snapped ELK-space coordinates for each virtual boundary terminal, keyed by terminal.id. */
  virtualTerminalPositions: Map<string, ElkPoint>;
}

type EdgeEndpoint =
  | { kind: "port"; id: string }
  | { kind: "junction"; id: string }
  | { kind: "virtual"; id: string; nodeId: string };

type EdgeInfo = {
  netId: string;
  source: EdgeEndpoint;
  target: EdgeEndpoint;
};

type ElkEdgeData = {
  edges: ElkExtendedEdge[];
  edgeInfo: Map<string, EdgeInfo>;
  junctions: ElkNode[];
};

type RoutingState = {
  routing: IntermediateNet;
  nodeMap: Map<string, number>;
  connectionKeys: Set<string>;
};

type PortSide = "NORTH" | "EAST" | "WEST" | "SOUTH";

function addEdge(
  edges: ElkExtendedEdge[],
  edgeInfo: Map<string, EdgeInfo>,
  id: string,
  info: EdgeInfo,
): void {
  edges.push({
    id,
    sources: [info.source.id],
    targets: [info.target.id],
  });
  edgeInfo.set(id, info);
}

/** Returns component bounds after accounting for its rotation. */
export function getBounds(instance: LayoutInstance): Bounds {
  let left = instance.leftDimensionX ?? 0;
  let right = instance.rightDimensionX ?? 0;
  let up = instance.upDimensionY ?? 0;
  let down = instance.downDimensionY ?? 0;

  if (!instance.directionFixed && !instance.overrideDirectionRotation) {
    if (instance.direction === "LEFT") {
      [left, right] = [right, left];
    } else if (instance.direction === "DOWN") {
      // For DOWN: top extent becomes left edge, bottom extent becomes right edge.
      // Horizontal extents map to vertical: left extent becomes up, right extent becomes down.
      [left, right, up, down] = [up, down, left, right];
    } else if (instance.direction === "UP") {
      // For UP: top extent becomes left edge, bottom extent becomes right edge.
      // Horizontal extents map to vertical: right extent becomes up, left extent becomes down.
      [left, right, up, down] = [up, down, right, left];
    }
  }

  // Include ports that extend beyond the component body.
  for (const node of instance.nodeList ?? []) {
    left = Math.max(left, -node.x);
    right = Math.max(right, node.x);
    up = Math.max(up, -node.y);
    down = Math.max(down, node.y);
  }

  return { left, right, up, down };
}

function virtualPortId(terminalId: string): string {
  return `${terminalId}__port`;
}

function buildVirtualElkNodes(terminals: VirtualBoundaryTerminal[]): {
  inputNodes: ElkNode[];
  outputNodes: ElkNode[];
} {
  const inputs = terminals.filter((t) => t.role === "INPUT").sort((a, b) => a.anchorY - b.anchorY);
  const outputs = terminals
    .filter((t) => t.role === "OUTPUT")
    .sort((a, b) => a.anchorY - b.anchorY);

  const makeNode = (terminal: VirtualBoundaryTerminal): ElkNode => ({
    id: terminal.id,
    width: 0,
    height: 0,
    ports: [
      {
        id: virtualPortId(terminal.id),
        x: 0,
        y: 0,
        layoutOptions: {
          "elk.port.side": terminal.role === "INPUT" ? "EAST" : "WEST",
        },
      },
    ],
    layoutOptions: {
      "elk.portConstraints": "FIXED_POS",
      "elk.layered.layering.layerConstraint": terminal.role === "INPUT" ? "FIRST" : "LAST",
    },
  });

  return {
    inputNodes: inputs.map(makeNode),
    outputNodes: outputs.map(makeNode),
  };
}

/** Chooses the ELK side nearest to a component-relative port. */
function getPortDir(node: Node, bounds: Bounds): PortSide {
  if (node.x < -bounds.left) return "WEST";
  if (node.x > bounds.right) return "EAST";
  if (node.y < -bounds.up) return "NORTH";
  if (node.y > bounds.down) return "SOUTH";

  const distances = [
    {
      side: "WEST" as const,
      distance: Math.abs(node.x + bounds.left),
    },
    {
      side: "EAST" as const,
      distance: Math.abs(bounds.right - node.x),
    },
    {
      side: "NORTH" as const,
      distance: Math.abs(node.y + bounds.up),
    },
    {
      side: "SOUTH" as const,
      distance: Math.abs(bounds.down - node.y),
    },
  ];

  distances.sort((a, b) => a.distance - b.distance);
  return distances[0].side;
}

function buildElkNodes(
  components: CanonicalComponent[],
  instanceMap: Map<string, ComponentInstance>,
  portRefsByComponent: Map<string, Set<string>>,
): ElkNode[] {
  return components.map((component) => {
    const instance = instanceMap.get(component.id) as LayoutInstance | undefined;

    if (!instance) {
      throw new Error(`Cannot build ELK node for component "${component.id}"`);
    }

    const bounds = getBounds(instance);

    const ports: ElkPort[] = [];

    for (const portRef of portRefsByComponent.get(component.id) ?? []) {
      const node = resolvePortNode(portRef, instanceMap);

      if (!node) {
        throw new Error(`Cannot resolve ELK port "${portRef}"`);
      }

      ports.push({
        id: portRef,
        x: node.x + bounds.left,
        y: node.y + bounds.up,
        layoutOptions: {
          "elk.port.side": getPortDir(node, bounds),
        },
      });
    }

    const compLayoutOptions: Record<string, string> = {
      "elk.portConstraints": "FIXED_POS",
    };

    if (component.type === "Input") {
      compLayoutOptions["elk.layered.layering.layerConstraint"] = "FIRST";
    }

    if (component.type === "Output") {
      compLayoutOptions["elk.layered.layering.layerConstraint"] = "LAST";
    }

    return {
      id: component.id,
      width: bounds.left + bounds.right,
      height: bounds.up + bounds.down,
      ports,
      layoutOptions: compLayoutOptions,
    };
  });
}

let elk: ELK | undefined;

function getElk(): ELK {
  elk ??= new ELKConstructor({
    algorithms: ["layered"],
    workerFactory: () => new ELKWorker(),
  });

  return elk;
}

/** Converts canonical nets into direct ELK edges or synthetic fan-out junctions. */
function buildElkEdges(
  nets: CanonicalNet[],
  instanceMap: Map<string, ComponentInstance>,
  virtualByNet: Map<string, VirtualBoundaryTerminal> = new Map(),
): ElkEdgeData {
  const edges: ElkExtendedEdge[] = [];
  const edgeInfo = new Map<string, EdgeInfo>();
  const junctions: ElkNode[] = [];

  for (const net of nets) {
    const virtualTerminal = virtualByNet.get(net.id);
    const totalEndpoints = net.connections.length + (virtualTerminal ? 1 : 0);
    if (totalEndpoints < 2) continue;

    let source: EdgeEndpoint;
    let targets: EdgeEndpoint[];

    if (virtualTerminal?.role === "INPUT") {
      // External driver enters the selection: virtual terminal is the authoritative source.
      // Multi-fanout selected inputs now share a hypernode instead of chaining in series.
      source = {
        kind: "virtual",
        id: virtualPortId(virtualTerminal.id),
        nodeId: virtualTerminal.id,
      };
      targets = net.connections.map((portRef) => ({ kind: "port", id: portRef }));
    } else {
      const sourceId =
        net.connections.find((portRef) => resolvePortNode(portRef, instanceMap)?.type === 1) ??
        net.connections[0];
      source = { kind: "port", id: sourceId };
      targets = net.connections
        .filter((portRef) => portRef !== sourceId)
        .map((portRef) => ({ kind: "port", id: portRef }));

      if (virtualTerminal?.role === "OUTPUT") {
        targets.push({
          kind: "virtual",
          id: virtualPortId(virtualTerminal.id),
          nodeId: virtualTerminal.id,
        });
      }
    }

    const firstEdgeId = `${net.id}_0`;

    if (targets.length === 1) {
      addEdge(edges, edgeInfo, firstEdgeId, {
        netId: net.id,
        source,
        target: targets[0],
      });
      continue;
    }

    const junctionId = `junction_${net.id}`;
    const junction: EdgeEndpoint = { kind: "junction", id: junctionId };

    junctions.push({
      id: junctionId,
      width: 0,
      height: 0,
      layoutOptions: { "elk.hypernode": "true" },
    });

    addEdge(edges, edgeInfo, firstEdgeId, {
      netId: net.id,
      source,
      target: junction,
    });

    for (let i = 0; i < targets.length; i++) {
      addEdge(edges, edgeInfo, `${net.id}_${i + 1}`, {
        netId: net.id,
        source: junction,
        target: targets[i],
      });
    }
  }

  return { edges, edgeInfo, junctions };
}

/** Groups each canonical port reference by its component ID. */
function groupPortRefsByComponent(nets: CanonicalNet[]): Map<string, Set<string>> {
  const portRefsByComponent = new Map<string, Set<string>>();

  for (const net of nets) {
    for (const portRef of net.connections) {
      const separator = portRef.indexOf(".");
      if (separator < 1) continue;

      const componentId = portRef.slice(0, separator);
      let portRefs = portRefsByComponent.get(componentId);
      if (!portRefs) {
        portRefs = new Set();
        portRefsByComponent.set(componentId, portRefs);
      }
      portRefs.add(portRef);
    }
  }

  return portRefsByComponent;
}

function buildElkGraph(
  components: CanonicalComponent[],
  nets: CanonicalNet[],
  instanceMap: Map<string, ComponentInstance>,
  virtualTerminals: VirtualBoundaryTerminal[] = [],
) {
  const portRefsByComponent = groupPortRefsByComponent(nets);
  const children = buildElkNodes(components, instanceMap, portRefsByComponent);
  const virtualByNet = new Map(virtualTerminals.map((t) => [t.netId, t]));
  const { inputNodes, outputNodes } = buildVirtualElkNodes(virtualTerminals);
  const { edges, edgeInfo, junctions } = buildElkEdges(nets, instanceMap, virtualByNet);

  const layoutOptions: Record<string, string> = {
    "elk.algorithm": "layered",
    "elk.direction": "RIGHT",
    "elk.edgeRouting": "ORTHOGONAL",
    "elk.padding": "[top=40,left=40,bottom=40,right=40]",
    "elk.spacing.nodeNode": "40",
    "elk.layered.spacing.nodeNodeBetweenLayers": "60",
    "elk.spacing.edgeNode": "20",
    "elk.layered.spacing.edgeNodeBetweenLayers": "20",
    "elk.spacing.edgeEdge": "15",
    "elk.layered.spacing.edgeEdgeBetweenLayers": "15",
  };

  if (virtualTerminals.length > 0) {
    // Preserve vertical anchor ordering of virtual boundary inputs/outputs.
    layoutOptions["elk.layered.considerModelOrder.strategy"] = "NODES_AND_EDGES";
  }

  const graph: ElkNode = {
    id: "root",
    children: [...inputNodes, ...children, ...junctions, ...outputNodes],
    edges,
    layoutOptions,
  };

  return { graph, edgeInfo, junctions };
}

/** Reuses or creates a canonical routing point without snapping it again. */
function getOrAddNode(
  routing: IntermediateNet,
  nodeMap: Map<string, number>,
  point: ElkPoint,
): number {
  const { x, y } = point;
  const key = `${x},${y}`;

  const existing = nodeMap.get(key);
  if (existing !== undefined) return existing;

  const index = routing.nodes.length;

  routing.nodes.push({ x, y });
  nodeMap.set(key, index);

  return index;
}

function syntheticPointKey(endpoint: EdgeEndpoint): string | undefined {
  if (endpoint.kind === "junction") return endpoint.id;
  if (endpoint.kind === "virtual") return endpoint.nodeId;
  return undefined;
}

function resolveEndpoint(
  endpoint: EdgeEndpoint,
  syntheticPoints: Map<string, ElkPoint>,
  routing: IntermediateNet,
  nodeMap: Map<string, number>,
): RoutingEndpoint {
  if (endpoint.kind === "port") return endpoint.id;

  const key = syntheticPointKey(endpoint)!;
  const point = syntheticPoints.get(key);
  if (!point) {
    throw new Error(`ELK did not position synthetic node "${key}"`);
  }

  return getOrAddNode(routing, nodeMap, {
    x: snap(point.x),
    y: snap(point.y),
  });
}

/** Returns how far an endpoint moves when its owner is snapped to the grid. */
function getEndpointSnapDelta(
  endpoint: EdgeEndpoint,
  componentSnapDeltas: Map<string, ElkPoint>,
  syntheticPoints: Map<string, ElkPoint>,
): ElkPoint {
  if (endpoint.kind === "port") {
    const componentId = endpoint.id.slice(0, endpoint.id.indexOf("."));
    return componentSnapDeltas.get(componentId) ?? { x: 0, y: 0 };
  }

  const point = syntheticPoints.get(syntheticPointKey(endpoint)!);
  if (!point) return { x: 0, y: 0 };

  return {
    x: snap(point.x) - point.x,
    y: snap(point.y) - point.y,
  };
}

function addConnection(
  routing: IntermediateNet,
  connectionKeys: Set<string>,
  first: RoutingEndpoint,
  second: RoutingEndpoint,
): void {
  if (first === second) return;

  const firstKey = typeof first === "number" ? `node:${first}` : `port:${first}`;
  const secondKey = typeof second === "number" ? `node:${second}` : `port:${second}`;
  const key = firstKey < secondKey ? `${firstKey}|${secondKey}` : `${secondKey}|${firstKey}`;

  if (connectionKeys.has(key)) return;

  connectionKeys.add(key);
  routing.connections.push([first, second]);
}

/** Removes degree-two bends which do not change an orthogonal route. */
function removeCollinearNodes(routing: IntermediateNet): void {
  let changed = true;
  while (changed) {
    changed = false;
    for (let nodeIndex = 0; nodeIndex < routing.nodes.length; nodeIndex++) {
      const links = routing.connections
        .map((connection, index) => ({ connection, index }))
        .filter(({ connection }) => connection[0] === nodeIndex || connection[1] === nodeIndex);
      if (links.length !== 2) continue;

      const other = links.map(({ connection }) =>
        connection[0] === nodeIndex ? connection[1] : connection[0],
      );
      if (typeof other[0] === "number" && typeof other[1] === "number") {
        const first = routing.nodes[other[0]];
        const middle = routing.nodes[nodeIndex];
        const last = routing.nodes[other[1]];
        if (
          (first.x === middle.x && middle.x === last.x) ||
          (first.y === middle.y && middle.y === last.y)
        ) {
          routing.connections = routing.connections.filter(
            (_, index) => !links.some((link) => link.index === index),
          );
          addConnection(routing, new Set(), other[0], other[1]);
          routing.nodes.splice(nodeIndex, 1);
          routing.connections = routing.connections.map(([source, target]) => [
            typeof source === "number" && source > nodeIndex ? source - 1 : source,
            typeof target === "number" && target > nodeIndex ? target - 1 : target,
          ]);
          changed = true;
          break;
        }
      }
    }
  }
}

/** Treats nearly equal ELK coordinates as aligned. */
function sameCoordinate(first: number, second: number): boolean {
  return Math.abs(first - second) < 0.001;
}

/** Converts ELK routes into canonical orthogonal routing. */
export function buildIntermediateNodes(
  edges: ElkExtendedEdge[],
  edgeInfo: Map<string, EdgeInfo>,
  syntheticPoints: Map<string, ElkPoint>,
  componentSnapDeltas: Map<string, ElkPoint> = new Map(),
): Record<string, IntermediateNet> {
  const result: Record<string, IntermediateNet> = {};

  const routingStateByNet = new Map<string, RoutingState>();

  // Build the actual canonical routing for each ELK edge.
  for (const edge of edges) {
    const info = edgeInfo.get(edge.id);
    if (!info) continue;

    const hasSynthetic = info.source.kind !== "port" || info.target.kind !== "port";
    const section = edge.sections?.[0];
    const sourceDelta = getEndpointSnapDelta(info.source, componentSnapDeltas, syntheticPoints);
    const targetDelta = getEndpointSnapDelta(info.target, componentSnapDeltas, syntheticPoints);
    const rawBendPoints = section?.bendPoints ?? [];
    let bendPoints = rawBendPoints.map((point) => ({
      x: snap(point.x),
      y: snap(point.y),
    }));

    // ELK may omit route data, so only adjust edges with a section.
    if (section) {
      if (bendPoints.length > 0) {
        const first = rawBendPoints[0];
        const last = rawBendPoints[rawBendPoints.length - 1];

        if (sameCoordinate(section.startPoint.x, first.x)) {
          bendPoints[0].x = section.startPoint.x + sourceDelta.x;
        } else if (sameCoordinate(section.startPoint.y, first.y)) {
          bendPoints[0].y = section.startPoint.y + sourceDelta.y;
        }

        if (sameCoordinate(section.endPoint.x, last.x)) {
          bendPoints[bendPoints.length - 1].x = section.endPoint.x + targetDelta.x;
        } else if (sameCoordinate(section.endPoint.y, last.y)) {
          bendPoints[bendPoints.length - 1].y = section.endPoint.y + targetDelta.y;
        }
      } else {
        // A straight ELK edge can become diagonal when its endpoints snap differently.
        const sourcePoint = {
          x: section.startPoint.x + sourceDelta.x,
          y: section.startPoint.y + sourceDelta.y,
        };
        const targetPoint = {
          x: section.endPoint.x + targetDelta.x,
          y: section.endPoint.y + targetDelta.y,
        };

        // Add bends only when the snapped endpoints no longer share an axis.
        if (
          !sameCoordinate(sourcePoint.x, targetPoint.x) &&
          !sameCoordinate(sourcePoint.y, targetPoint.y)
        ) {
          if (sameCoordinate(section.startPoint.y, section.endPoint.y)) {
            const x = snap((sourcePoint.x + targetPoint.x) / 2);
            bendPoints = [
              { x, y: sourcePoint.y },
              { x, y: targetPoint.y },
            ];
          } else if (sameCoordinate(section.startPoint.x, section.endPoint.x)) {
            const y = snap((sourcePoint.y + targetPoint.y) / 2);
            bendPoints = [
              { x: sourcePoint.x, y },
              { x: targetPoint.x, y },
            ];
          }
        }
      }
    }

    if (!hasSynthetic && bendPoints.length === 0) continue;

    let state = routingStateByNet.get(info.netId);
    if (!state) {
      state = {
        routing: { nodes: [], connections: [] },
        nodeMap: new Map(),
        connectionKeys: new Set(),
      };
      routingStateByNet.set(info.netId, state);
      result[info.netId] = state.routing;
    }

    const { routing, nodeMap, connectionKeys } = state;
    const source = resolveEndpoint(info.source, syntheticPoints, routing, nodeMap);
    const target = resolveEndpoint(info.target, syntheticPoints, routing, nodeMap);

    // If ELK returned no section, connect the two known endpoints directly.
    if (!section) {
      addConnection(routing, connectionKeys, source, target);
      continue;
    }

    const path: (string | number)[] = [
      source,
      ...bendPoints.map((point) => getOrAddNode(routing, nodeMap, point)),
      target,
    ];

    for (let i = 1; i < path.length; i++) {
      addConnection(routing, connectionKeys, path[i - 1], path[i]);
    }
  }

  for (const routing of Object.values(result)) removeCollinearNodes(routing);
  return result;
}

const GRID_SIZE = 10;

function snap(value: number): number {
  return Math.round(value / GRID_SIZE) * GRID_SIZE;
}

function defaultSubcircuitSymbol(instanceMap: Map<string, ComponentInstance>): SubcircuitSymbol {
  let width = 100;
  let height = 40;

  for (const value of instanceMap.values()) {
    const instance = value as LayoutInstance;
    if (instance.objectType !== "Input" && instance.objectType !== "Output") continue;

    const x = instance.layoutProperties?.x;
    const y = instance.layoutProperties?.y;

    if (typeof x === "number" && Number.isFinite(x)) width = Math.max(width, x);
    if (typeof y === "number" && Number.isFinite(y)) {
      height = Math.max(height, y + GRID_SIZE * 2);
    }
  }

  width = snap(width);
  height = snap(height);

  return {
    width,
    height,
    titleX: width / 2,
    titleY: 13,
    titleEnabled: true,
  };
}

/** Generates ELK layout for a subset of components with optional virtual boundary I/O terminals. */
export async function generateElkLayoutWithBoundaries(
  components: CanonicalComponent[],
  nets: CanonicalNet[],
  instanceMap: Map<string, ComponentInstance>,
  virtualTerminals: VirtualBoundaryTerminal[] = [],
): Promise<PartialElkLayoutResult> {
  const { graph, edgeInfo, junctions } = buildElkGraph(
    components,
    nets,
    instanceMap,
    virtualTerminals,
  );

  const laidOut = await getElk().layout(graph);
  const layout: CanonicalLayout = {
    subcircuitSymbol: defaultSubcircuitSymbol(instanceMap),
  };

  const junctionIds = new Set(junctions.map((j) => j.id));
  const virtualIds = new Set(virtualTerminals.map((t) => t.id));
  const syntheticPoints = new Map<string, ElkPoint>();
  const virtualTerminalPositions = new Map<string, ElkPoint>();
  const componentSnapDeltas = new Map<string, ElkPoint>();

  for (const child of laidOut.children ?? []) {
    if (junctionIds.has(child.id) || virtualIds.has(child.id)) {
      if (
        child.x === undefined ||
        child.y === undefined ||
        !Number.isFinite(child.x) ||
        !Number.isFinite(child.y)
      ) {
        throw new Error(`ELK did not position synthetic node "${child.id}"`);
      }

      syntheticPoints.set(child.id, { x: child.x, y: child.y });
      if (virtualIds.has(child.id)) {
        virtualTerminalPositions.set(child.id, {
          x: snap(child.x),
          y: snap(child.y),
        });
      }
      continue;
    }

    const instance = instanceMap.get(child.id) as LayoutInstance | undefined;
    if (!instance) continue;

    if (
      child.x === undefined ||
      child.y === undefined ||
      !Number.isFinite(child.x) ||
      !Number.isFinite(child.y)
    ) {
      throw new Error(`ELK did not position component "${child.id}"`);
    }

    const bounds = getBounds(instance);
    const x = child.x + bounds.left;
    const y = child.y + bounds.up;
    const X = snap(x);
    const Y = snap(y);

    layout[child.id] = {
      x: X,
      y: Y,
      labelDirection: instance.labelDirection,
    };
    componentSnapDeltas.set(child.id, { x: X - x, y: Y - y });
  }

  const intermediateNodes = buildIntermediateNodes(
    laidOut.edges ?? [],
    edgeInfo,
    syntheticPoints,
    componentSnapDeltas,
  );
  if (Object.keys(intermediateNodes).length > 0) {
    layout.intermediateNodes = intermediateNodes;
  }

  return { layout, virtualTerminalPositions };
}

/** Generates component positions and canonical routing for a layoutless scope. */
export async function generateElkLayout(
  components: CanonicalComponent[],
  nets: CanonicalNet[],
  instanceMap: Map<string, ComponentInstance>,
): Promise<CanonicalLayout> {
  const { layout } = await generateElkLayoutWithBoundaries(components, nets, instanceMap);
  return layout;
}
