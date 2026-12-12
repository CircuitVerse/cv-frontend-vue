import Node from "../node";
import type Scope from "../circuit";
import { annotationList } from "../metadata";
import { simulationArea } from "../simulationArea";
import type {
  CanonicalComponent,
  CanonicalNet,
  ComponentInstance,
  CanonicalComponentPosition,
  IntermediateNet,
} from "../types/canonical.types";
import {
  generateElkLayoutWithBoundaries,
  getBounds,
  type LayoutInstance,
  type VirtualBoundaryTerminal,
} from "./autoLayout";
import { resolvePortNode, restoreIntermediateRouting } from "./importCanonical";
import {
  scheduleUpdate,
  updateCanvasSet,
  updateSimulationSet,
  wireToBeCheckedSet,
  forceResetNodesSet,
} from "../engine";

type CVComponent = LayoutInstance & {
  x: number;
  y: number;
  bitWidth: number;
  update?: () => void;
  [key: string]: unknown;
};

type CVAnnotation = {
  x: number;
  y: number;
  update?: () => void;
};

interface BoundingBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

const GRID = 10;
const ROUTING_GUTTER = 30;
const ASTAR_MARGIN = 120;
const ASTAR_MAX_EXPANSIONS = 15_000;

function snap(v: number): number {
  return Math.round(v / GRID) * GRID;
}

function ceilGrid(v: number): number {
  return v <= 0 ? 0 : Math.ceil(v / GRID) * GRID;
}

function getComponentBox(inst: CVComponent, x = inst.x, y = inst.y): BoundingBox {
  const b = getBounds(inst);
  return {
    minX: x - b.left,
    maxX: x + b.right,
    minY: y - b.up,
    maxY: y + b.down,
  };
}

function unionBoxes(boxes: BoundingBox[]): BoundingBox {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const b of boxes) {
    if (b.minX < minX) minX = b.minX;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return { minX, maxX, minY, maxY };
}

function boxesOverlap(a: BoundingBox, b: BoundingBox): boolean {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
}

function disconnectNodes(scope: Scope, nodeA: Node, nodeB: Node): void {
  if (nodeA.connections) {
    nodeA.connections = nodeA.connections.filter((n: Node) => n !== nodeB);
  }
  if (nodeB.connections) {
    nodeB.connections = nodeB.connections.filter((n: Node) => n !== nodeA);
  }
  if (scope.wires) {
    scope.wires = scope.wires.filter(
      (w: { node1: Node; node2: Node }) =>
        !((w.node1 === nodeA && w.node2 === nodeB) || (w.node1 === nodeB && w.node2 === nodeA)),
    );
  }
}

function deleteIntermediateNode(scope: Scope, node: Node): void {
  if (node.type !== 2) return;
  node.deleted = true;
  for (const neighbor of (node.connections ?? []).slice()) {
    disconnectNodes(scope, node, neighbor);
  }
  if (scope.allNodes) {
    scope.allNodes = scope.allNodes.filter((n: Node) => n !== node);
  }
  if (scope.nodes) {
    scope.nodes = scope.nodes.filter((n: Node) => n !== node);
  }
  if (scope.root?.nodeList) {
    scope.root.nodeList = scope.root.nodeList.filter((n: Node) => n !== node);
  }
  if (simulationArea.lastSelected === node) {
    simulationArea.lastSelected = undefined;
  }
}

/** Connects two nodes orthogonally (used as a fallback and for off-grid 5px port stubs). */
function connectOrthogonal(
  scope: Scope,
  nodeA: Node,
  nodeB: Node,
  bitWidth: number | undefined,
  netNodeMap: Map<string, Node>,
  touchedNodes?: Set<Node>,
): void {
  if (nodeA === nodeB) return;
  if (nodeA.connections?.includes(nodeB)) return;

  const x1 = nodeA.absX();
  const y1 = nodeA.absY();
  const x2 = nodeB.absX();
  const y2 = nodeB.absY();

  if (x1 === x2 || y1 === y2) {
    nodeA.connect(nodeB);
    return;
  }

  const getOrCreateBend = (x: number, y: number): Node => {
    const key = `${x},${y}`;
    let bend = netNodeMap.get(key);
    if (!bend || bend.deleted) {
      if (nodeA.absX() === x && nodeA.absY() === y) return nodeA;
      if (nodeB.absX() === x && nodeB.absY() === y) return nodeB;
      bend = Reflect.construct(Node, [x, y, 2, scope.root, bitWidth ?? 1]) as Node;
      netNodeMap.set(key, bend);
      touchedNodes?.add(bend);
    }
    return bend;
  };

  const horizFirst = Math.abs(x2 - x1) >= Math.abs(y2 - y1);
  const bend = getOrCreateBend(horizFirst ? x2 : x1, horizFirst ? y1 : y2);
  if (!nodeA.connections?.includes(bend)) nodeA.connect(bend);
  if (!bend.connections?.includes(nodeB)) bend.connect(nodeB);
}

function cleanInternalNet(scope: Scope, portNodes: Node[], preserve: Set<Node> = new Set()): void {
  const netNodes = new Set<Node>(portNodes);
  const queue: Node[] = [...portNodes];

  while (queue.length > 0) {
    const curr = queue.shift()!;
    for (const neighbor of curr.connections ?? []) {
      if (!netNodes.has(neighbor)) {
        netNodes.add(neighbor);
        queue.push(neighbor);
      }
    }
  }

  for (const port of portNodes) {
    for (const neighbor of (port.connections ?? []).slice()) {
      disconnectNodes(scope, port, neighbor);
    }
  }

  for (const node of netNodes) {
    if (node.type === 2 && !preserve.has(node)) {
      deleteIntermediateNode(scope, node);
    }
  }
}

function cleanBoundaryNet(
  scope: Scope,
  netSelectedPorts: Node[],
  netUnselectedPorts: Node[],
): Node[] {
  const selectedPortSet = new Set(netSelectedPorts);
  const unselectedReachable = new Set<Node>(netUnselectedPorts);
  const queue: Node[] = [...netUnselectedPorts];

  while (queue.length > 0) {
    const curr = queue.shift()!;
    for (const neighbor of curr.connections ?? []) {
      if (!unselectedReachable.has(neighbor) && !selectedPortSet.has(neighbor)) {
        unselectedReachable.add(neighbor);
        queue.push(neighbor);
      }
    }
  }

  const selectedReachable = new Set<Node>(netSelectedPorts);
  const sQueue: Node[] = [...netSelectedPorts];
  while (sQueue.length > 0) {
    const curr = sQueue.shift()!;
    for (const neighbor of curr.connections ?? []) {
      if (!selectedReachable.has(neighbor) && !unselectedReachable.has(neighbor)) {
        selectedReachable.add(neighbor);
        sQueue.push(neighbor);
      }
    }
  }

  const cutNeighbors: Node[] = [];
  for (const selPort of netSelectedPorts) {
    for (const neighbor of (selPort.connections ?? []).slice()) {
      if (unselectedReachable.has(neighbor)) {
        cutNeighbors.push(neighbor);
      }
      disconnectNodes(scope, selPort, neighbor);
    }
  }

  for (const node of selectedReachable) {
    if (node.type === 2) {
      deleteIntermediateNode(scope, node);
    }
  }

  // Peel dead-end intermediate branches back to either an unselected component port
  // or a degree >= 2 junction serving other unselected wiring.
  const pruneQueue: Node[] = [...cutNeighbors];
  const anchors = new Set<Node>();

  while (pruneQueue.length > 0) {
    const node = pruneQueue.shift()!;
    if (node.deleted) continue;

    if (node.type !== 2) {
      anchors.add(node);
      continue;
    }

    const conns = node.connections ?? [];
    if (conns.length === 0) {
      anchors.delete(node);
      deleteIntermediateNode(scope, node);
    } else if (conns.length === 1) {
      const parentNode = conns[0];
      anchors.delete(node);
      deleteIntermediateNode(scope, node);
      pruneQueue.push(parentNode);
    } else {
      // Degree >= 2 connects other unselected wiring: keep as stable anchor.
      anchors.add(node);
    }
  }

  const liveAnchors = Array.from(anchors).filter((a) => !a.deleted);
  if (liveAnchors.length === 0 && netUnselectedPorts.length > 0) {
    liveAnchors.push(netUnselectedPorts[0]);
  }

  return liveAnchors;
}

// ── Orthogonal Split-Plane Space Making ────────────────────────────────────

function getScopeAnnotations(scope: Scope): CVAnnotation[] {
  const annotations: CVAnnotation[] = [];
  for (const typeName of annotationList) {
    const list = Reflect.get(scope, typeName) as CVAnnotation[] | undefined;
    if (Array.isArray(list)) annotations.push(...list);
  }
  return annotations;
}

export type PartialBeautifyResult = { status: "applied" } | { status: "skipped"; reason: string };

interface SpacePlan {
  safe: boolean;
  blockedByLocked?: boolean;
  perComponentShift: Map<CVComponent, { dx: number; dy: number }>;
  dxLeft: number;
  dxRight: number;
  dyUp: number;
  dyDown: number;
}

/**
 * Re-routes any non-orthogonal wire segments (e.g. after split-plane shifts or
 * when a locked/nudged component kept a position offset from ELK's bend nodes).
 */
function repairDiagonalWires(scope: Scope, touchedNodes: Set<Node>): void {
  for (const wire of (scope.wires ?? []).slice()) {
    const a = wire.node1;
    const b = wire.node2;
    if (a.deleted || b.deleted) continue;
    if (a.absX() !== b.absX() && a.absY() !== b.absY()) {
      disconnectNodes(scope, a, b);
      connectOrthogonal(scope, a, b, a.bitWidth, new Map(), touchedNodes);
    }
  }
}

/**
 * Computes non-overlapping grid-aligned displacements for unselected components
 * around `clearanceBox`. Reports `safe: false` if any proposed displacement would
 * introduce a new overlap with `selectionBox`, a locked obstacle, or another
 * unselected component.
 */
function planSpaceForSelection(
  selectedOldBox: BoundingBox,
  selectionBox: BoundingBox,
  clearanceBox: BoundingBox,
  unselectedComponents: CVComponent[],
  stationaryObstacles: CVComponent[],
  unselectedLocked: CVComponent[] = [],
): SpacePlan {
  const targetBox: BoundingBox = {
    minX: clearanceBox.minX - ROUTING_GUTTER,
    maxX: clearanceBox.maxX + ROUTING_GUTTER,
    minY: clearanceBox.minY - ROUTING_GUTTER,
    maxY: clearanceBox.maxY + ROUTING_GUTTER,
  };

  for (const locked of unselectedLocked) {
    if (boxesOverlap(getComponentBox(locked), targetBox)) {
      return {
        safe: false,
        blockedByLocked: true,
        perComponentShift: new Map(),
        dxLeft: 0,
        dxRight: 0,
        dyUp: 0,
        dyDown: 0,
      };
    }
  }

  let dxLeft = 0;
  let dxRight = 0;
  let dyUp = 0;
  let dyDown = 0;

  for (const comp of unselectedComponents) {
    const uBox = getComponentBox(comp);
    if (!boxesOverlap(uBox, targetBox)) continue;

    // Classify relative to the original selection box to pick a natural push axis.
    const pushLeft = uBox.maxX - targetBox.minX;
    const pushRight = targetBox.maxX - uBox.minX;
    const pushUp = uBox.maxY - targetBox.minY;
    const pushDown = targetBox.maxY - uBox.minY;

    if (uBox.maxX <= selectedOldBox.minX + GRID) {
      dxLeft = Math.max(dxLeft, pushLeft);
    } else if (uBox.minX >= selectedOldBox.maxX - GRID) {
      dxRight = Math.max(dxRight, pushRight);
    } else if (uBox.maxY <= selectedOldBox.minY + GRID) {
      dyUp = Math.max(dyUp, pushUp);
    } else if (uBox.minY >= selectedOldBox.maxY - GRID) {
      dyDown = Math.max(dyDown, pushDown);
    } else {
      // Unselected component sat inside the original selection bounds: push along min penetration.
      const candidates = [
        { dir: "L" as const, cost: Math.max(0, pushLeft) },
        { dir: "R" as const, cost: Math.max(0, pushRight) },
        { dir: "U" as const, cost: Math.max(0, pushUp) },
        { dir: "D" as const, cost: Math.max(0, pushDown) },
      ].sort((a, b) => a.cost - b.cost);

      const best = candidates[0];
      if (best.dir === "L") dxLeft = Math.max(dxLeft, best.cost);
      else if (best.dir === "R") dxRight = Math.max(dxRight, best.cost);
      else if (best.dir === "U") dyUp = Math.max(dyUp, best.cost);
      else dyDown = Math.max(dyDown, best.cost);
    }
  }

  dxLeft = ceilGrid(dxLeft);
  dxRight = ceilGrid(dxRight);
  dyUp = ceilGrid(dyUp);
  dyDown = ceilGrid(dyDown);

  const perComponentShift = new Map<CVComponent, { dx: number; dy: number }>();

  if (dxLeft === 0 && dxRight === 0 && dyUp === 0 && dyDown === 0) {
    return { safe: true, perComponentShift, dxLeft, dxRight, dyUp, dyDown };
  }

  for (const comp of unselectedComponents) {
    const uBox = getComponentBox(comp);
    if (!boxesOverlap(uBox, targetBox)) continue;

    // Re-evaluate push direction for this specific component
    const pushLeft = uBox.maxX - targetBox.minX;
    const pushRight = targetBox.maxX - uBox.minX;
    const pushUp = uBox.maxY - targetBox.minY;
    const pushDown = targetBox.maxY - uBox.minY;

    let dx = 0;
    let dy = 0;

    if (uBox.maxX <= selectedOldBox.minX + GRID) {
      dx = -ceilGrid(pushLeft);
    } else if (uBox.minX >= selectedOldBox.maxX - GRID) {
      dx = ceilGrid(pushRight);
    } else if (uBox.maxY <= selectedOldBox.minY + GRID) {
      dy = -ceilGrid(pushUp);
    } else if (uBox.minY >= selectedOldBox.maxY - GRID) {
      dy = ceilGrid(pushDown);
    } else {
      // Inside original bounds: use the min-penetration direction chosen earlier
      const candidates = [
        { dir: "L" as const, cost: Math.max(0, pushLeft), dx: -ceilGrid(pushLeft), dy: 0 },
        { dir: "R" as const, cost: Math.max(0, pushRight), dx: ceilGrid(pushRight), dy: 0 },
        { dir: "U" as const, cost: Math.max(0, pushUp), dx: 0, dy: -ceilGrid(pushUp) },
        { dir: "D" as const, cost: Math.max(0, pushDown), dx: 0, dy: ceilGrid(pushDown) },
      ].sort((a, b) => a.cost - b.cost);
      dx = candidates[0].dx;
      dy = candidates[0].dy;
    }

    if (dx !== 0 || dy !== 0) {
      perComponentShift.set(comp, { dx, dy });
    }
  }

  if (perComponentShift.size === 0) {
    return { safe: true, perComponentShift, dxLeft, dxRight, dyUp, dyDown };
  }

  // ── Guard: refuse any shift that would create a NEW overlap ──
  const originalBoxes = new Map<CVComponent, BoundingBox>();
  const proposedBoxes = new Map<CVComponent, BoundingBox>();
  for (const comp of unselectedComponents) {
    const oBox = getComponentBox(comp);
    originalBoxes.set(comp, oBox);
    const shift = perComponentShift.get(comp);
    const dx = shift ? shift.dx : 0;
    const dy = shift ? shift.dy : 0;
    proposedBoxes.set(comp, getComponentBox(comp, comp.x + dx, comp.y + dy));
  }
  for (const comp of unselectedComponents) {
    const pBox = proposedBoxes.get(comp)!;
    // Must not overlap the selection's new location.
    if (boxesOverlap(pBox, selectionBox)) {
      return { safe: false, perComponentShift, dxLeft, dxRight, dyUp, dyDown };
    }
    // Must not overlap any stationary (locked) obstacle.
    for (const locked of stationaryObstacles) {
      if (boxesOverlap(pBox, getComponentBox(locked))) {
        return { safe: false, perComponentShift, dxLeft, dxRight, dyUp, dyDown };
      }
    }
    // Must not overlap any other unselected component unless that pair already
    // overlapped originally and neither component shifted into a new collision.
    for (const other of unselectedComponents) {
      if (other === comp) continue;
      const pOther = proposedBoxes.get(other)!;
      if (
        boxesOverlap(pBox, pOther) &&
        !boxesOverlap(originalBoxes.get(comp)!, originalBoxes.get(other)!)
      ) {
        return { safe: false, perComponentShift, dxLeft, dxRight, dyUp, dyDown };
      }
    }
  }

  return { safe: true, perComponentShift, dxLeft, dxRight, dyUp, dyDown };
}

/**
 * Applies a validated `SpacePlan` to unselected components, annotations, and
 * surviving unselected intermediate wire nodes, then repairs any straddling wires.
 */
function applySpacePlan(
  scope: Scope,
  selectedOldBox: BoundingBox,
  plan: SpacePlan,
  unselectedComponents: CVComponent[],
  touchedNodes: Set<Node>,
): void {
  if (!plan.safe || plan.perComponentShift.size === 0) return;

  const { dxLeft, dxRight, dyUp, dyDown, perComponentShift } = plan;

  function shiftForPoint(x: number, y: number): { dx: number; dy: number } {
    let dx = 0;
    let dy = 0;
    if (x <= selectedOldBox.minX + GRID) {
      dx = -dxLeft;
    } else if (x >= selectedOldBox.maxX - GRID) {
      dx = dxRight;
    }
    if (y <= selectedOldBox.minY + GRID) {
      dy = -dyUp;
    } else if (y >= selectedOldBox.maxY - GRID) {
      dy = dyDown;
    }
    return { dx, dy };
  }

  for (const comp of unselectedComponents) {
    const shift = perComponentShift.get(comp);
    if (shift) {
      comp.x += shift.dx;
      comp.y += shift.dy;
      comp.update?.();
    }
  }

  for (const ann of getScopeAnnotations(scope)) {
    const { dx, dy } = shiftForPoint(ann.x, ann.y);
    if (dx !== 0 || dy !== 0) {
      ann.x += dx;
      ann.y += dy;
      ann.update?.();
    }
  }

  for (const node of scope.allNodes ?? []) {
    if (node.type !== 2 || node.deleted) continue;
    const { dx, dy } = shiftForPoint(node.x, node.y);
    if (dx !== 0 || dy !== 0) {
      node.x += dx;
      node.y += dy;
    }
  }

  repairDiagonalWires(scope, touchedNodes);
}

// ── Obstacle-Aware Orthogonal Grid A* Boundary Router ──────────────────────

interface HeapEntry {
  state: number;
  f: number;
}

class MinHeap {
  private data: HeapEntry[] = [];

  get size(): number {
    return this.data.length;
  }

  push(entry: HeapEntry): void {
    this.data.push(entry);
    let idx = this.data.length - 1;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.data[parent].f <= this.data[idx].f) break;
      [this.data[parent], this.data[idx]] = [this.data[idx], this.data[parent]];
      idx = parent;
    }
  }

  pop(): HeapEntry | undefined {
    const top = this.data[0];
    const last = this.data.pop();
    if (this.data.length > 0 && last) {
      this.data[0] = last;
      let idx = 0;
      while (true) {
        const left = (idx << 1) + 1;
        const right = left + 1;
        let smallest = idx;
        if (left < this.data.length && this.data[left].f < this.data[smallest].f) {
          smallest = left;
        }
        if (right < this.data.length && this.data[right].f < this.data[smallest].f) {
          smallest = right;
        }
        if (smallest === idx) break;
        [this.data[idx], this.data[smallest]] = [this.data[smallest], this.data[idx]];
        idx = smallest;
      }
    }
    return top;
  }
}

interface GridRouterContext {
  minGx: number;
  maxGx: number;
  minGy: number;
  maxGy: number;
  stride: number;
  blocked: Set<number>;
  occupiedH: Set<number>;
  occupiedV: Set<number>;
}

function cellIndex(ctx: GridRouterContext, gx: number, gy: number): number {
  return (gy - ctx.minGy) * ctx.stride + (gx - ctx.minGx);
}

function markBoxBlocked(ctx: GridRouterContext, box: BoundingBox): void {
  // Block strict interior cells so ports lying on the component perimeter remain enterable.
  const gx0 = Math.floor(box.minX / GRID) + 1;
  const gx1 = Math.ceil(box.maxX / GRID) - 1;
  const gy0 = Math.floor(box.minY / GRID) + 1;
  const gy1 = Math.ceil(box.maxY / GRID) - 1;

  for (let gy = Math.max(ctx.minGy, gy0); gy <= Math.min(ctx.maxGy, gy1); gy++) {
    for (let gx = Math.max(ctx.minGx, gx0); gx <= Math.min(ctx.maxGx, gx1); gx++) {
      ctx.blocked.add(cellIndex(ctx, gx, gy));
    }
  }
}

function markSegmentOccupied(
  ctx: GridRouterContext,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): void {
  const gx1 = Math.round(x1 / GRID);
  const gy1 = Math.round(y1 / GRID);
  const gx2 = Math.round(x2 / GRID);
  const gy2 = Math.round(y2 / GRID);

  if (gy1 === gy2 && gy1 >= ctx.minGy && gy1 <= ctx.maxGy) {
    const start = Math.max(ctx.minGx, Math.min(gx1, gx2));
    const end = Math.min(ctx.maxGx, Math.max(gx1, gx2));
    for (let gx = start; gx < end; gx++) {
      ctx.occupiedH.add(cellIndex(ctx, gx, gy1));
    }
  } else if (gx1 === gx2 && gx1 >= ctx.minGx && gx1 <= ctx.maxGx) {
    const start = Math.max(ctx.minGy, Math.min(gy1, gy2));
    const end = Math.min(ctx.maxGy, Math.max(gy1, gy2));
    for (let gy = start; gy < end; gy++) {
      ctx.occupiedV.add(cellIndex(ctx, gx1, gy));
    }
  }
}

function buildGridRouterContext(
  scope: Scope,
  newSelectionBox: BoundingBox,
  unselectedComponents: CVComponent[],
  stationaryObstacles: CVComponent[],
  boundaryAnchors: Node[],
  boundaryTargets: Node[],
): GridRouterContext {
  const boxes: BoundingBox[] = [newSelectionBox];
  for (const comp of unselectedComponents) boxes.push(getComponentBox(comp));
  for (const comp of stationaryObstacles) boxes.push(getComponentBox(comp));

  const bounds = unionBoxes(boxes);
  for (const node of [...boundaryAnchors, ...boundaryTargets]) {
    bounds.minX = Math.min(bounds.minX, node.absX());
    bounds.maxX = Math.max(bounds.maxX, node.absX());
    bounds.minY = Math.min(bounds.minY, node.absY());
    bounds.maxY = Math.max(bounds.maxY, node.absY());
  }

  const minGx = Math.floor((bounds.minX - ASTAR_MARGIN) / GRID);
  const maxGx = Math.ceil((bounds.maxX + ASTAR_MARGIN) / GRID);
  const minGy = Math.floor((bounds.minY - ASTAR_MARGIN) / GRID);
  const maxGy = Math.ceil((bounds.maxY + ASTAR_MARGIN) / GRID);

  const ctx: GridRouterContext = {
    minGx,
    maxGx,
    minGy,
    maxGy,
    stride: maxGx - minGx + 1,
    blocked: new Set(),
    occupiedH: new Set(),
    occupiedV: new Set(),
  };

  // Block the interior of the newly laid-out selection box, every unselected
  // component, and every stationary (locked) obstacle so routing avoids them.
  markBoxBlocked(ctx, newSelectionBox);
  for (const comp of unselectedComponents) {
    markBoxBlocked(ctx, getComponentBox(comp));
  }
  for (const comp of stationaryObstacles) {
    markBoxBlocked(ctx, getComponentBox(comp));
  }

  // Record existing wires for soft overlap/crossing avoidance.
  for (const wire of scope.wires ?? []) {
    if (wire.node1.deleted || wire.node2.deleted) continue;
    markSegmentOccupied(
      ctx,
      wire.node1.absX(),
      wire.node1.absY(),
      wire.node2.absX(),
      wire.node2.absY(),
    );
  }

  return ctx;
}

const DX = [1, -1, 0, 0];
const DY = [0, 0, 1, -1];

function runGridAStar(
  ctx: GridRouterContext,
  startGx: number,
  startGy: number,
  goalCells: Map<number, Node>,
  allowSoftObstacles: boolean,
): { waypoints: Array<{ x: number; y: number }>; reachedNode: Node } | null {
  const startCell = cellIndex(ctx, startGx, startGy);
  const immediateGoal = goalCells.get(startCell);
  if (immediateGoal) {
    return { waypoints: [], reachedNode: immediateGoal };
  }

  const goalCoords: Array<{ gx: number; gy: number }> = [];
  for (const cell of goalCells.keys()) {
    const gy = Math.floor(cell / ctx.stride) + ctx.minGy;
    const gx = (cell % ctx.stride) + ctx.minGx;
    goalCoords.push({ gx, gy });
  }

  const heuristic = (gx: number, gy: number): number => {
    let best = Infinity;
    for (const g of goalCoords) {
      const d = Math.abs(gx - g.gx) + Math.abs(gy - g.gy);
      if (d < best) best = d;
    }
    return best;
  };

  const gScore = new Map<number, number>();
  const cameFrom = new Map<number, number>();
  const heap = new MinHeap();

  // State encoding: cell * 5 + dir (dir 4 = start with no previous direction).
  const startState = startCell * 5 + 4;
  gScore.set(startState, 0);
  heap.push({ state: startState, f: heuristic(startGx, startGy) });

  let expansions = 0;

  while (heap.size > 0 && expansions < ASTAR_MAX_EXPANSIONS) {
    const current = heap.pop()!;
    const currG = gScore.get(current.state);
    if (currG === undefined) continue;
    expansions++;

    const currDir = current.state % 5;
    const currCell = Math.floor(current.state / 5);
    const currGy = Math.floor(currCell / ctx.stride) + ctx.minGy;
    const currGx = (currCell % ctx.stride) + ctx.minGx;

    const reachedGoal = goalCells.get(currCell);
    if (reachedGoal) {
      // Reconstruct grid path and collapse into corner waypoints.
      const cells: Array<{ gx: number; gy: number }> = [];
      let trace: number | undefined = current.state;
      while (trace !== undefined) {
        const c = Math.floor(trace / 5);
        cells.push({
          gx: (c % ctx.stride) + ctx.minGx,
          gy: Math.floor(c / ctx.stride) + ctx.minGy,
        });
        trace = cameFrom.get(trace);
      }
      cells.reverse();

      const waypoints: Array<{ x: number; y: number }> = [];
      for (let i = 1; i < cells.length - 1; i++) {
        const prev = cells[i - 1];
        const curr = cells[i];
        const next = cells[i + 1];
        const sameX = prev.gx === curr.gx && curr.gx === next.gx;
        const sameY = prev.gy === curr.gy && curr.gy === next.gy;
        if (!sameX && !sameY) {
          waypoints.push({ x: curr.gx * GRID, y: curr.gy * GRID });
        }
      }
      return { waypoints, reachedNode: reachedGoal };
    }

    for (let dir = 0; dir < 4; dir++) {
      const nx = currGx + DX[dir];
      const ny = currGy + DY[dir];
      if (nx < ctx.minGx || nx > ctx.maxGx || ny < ctx.minGy || ny > ctx.maxGy) continue;

      const nextCell = cellIndex(ctx, nx, ny);
      const isGoal = goalCells.has(nextCell);
      const isBlocked = !isGoal && nextCell !== startCell && ctx.blocked.has(nextCell);
      if (isBlocked && !allowSoftObstacles) continue;

      let stepCost = 1;
      if (isBlocked) stepCost += 250;
      if (currDir !== 4 && currDir !== dir) stepCost += 5;

      // Penalize collinear overlap and perpendicular wire crossings.
      if (dir === 0 || dir === 1) {
        const edgeCell = cellIndex(ctx, Math.min(currGx, nx), currGy);
        if (ctx.occupiedH.has(edgeCell)) stepCost += 60;
        if (ctx.occupiedV.has(nextCell)) stepCost += 8;
      } else {
        const edgeCell = cellIndex(ctx, currGx, Math.min(currGy, ny));
        if (ctx.occupiedV.has(edgeCell)) stepCost += 60;
        if (ctx.occupiedH.has(nextCell)) stepCost += 8;
      }

      const nextState = nextCell * 5 + dir;
      const tentativeG = currG + stepCost;
      if (tentativeG < (gScore.get(nextState) ?? Infinity)) {
        gScore.set(nextState, tentativeG);
        cameFrom.set(nextState, current.state);
        heap.push({ state: nextState, f: tentativeG + heuristic(nx, ny) });
      }
    }
  }

  return null;
}

function routeBoundaryNet(
  scope: Scope,
  ctx: GridRouterContext,
  anchors: Node[],
  initialTargets: Node[],
  bitWidth: number | undefined,
  touchedNodes: Set<Node>,
): void {
  const netNodeMap = new Map<string, Node>();
  const goalCells = new Map<number, Node>();
  const addedSegments: Array<[number, number, number, number]> = [];

  for (const target of initialTargets) {
    const tx = target.absX();
    const ty = target.absY();
    netNodeMap.set(`${tx},${ty}`, target);
    goalCells.set(cellIndex(ctx, Math.round(tx / GRID), Math.round(ty / GRID)), target);
  }

  // Route closest anchors first so farther anchors can branch cleanly off the trunk.
  const ref = initialTargets[0];
  const orderedAnchors = [...anchors].sort(
    (a, b) =>
      Math.abs(a.absX() - ref.absX()) +
      Math.abs(a.absY() - ref.absY()) -
      (Math.abs(b.absX() - ref.absX()) + Math.abs(b.absY() - ref.absY())),
  );

  for (const anchor of orderedAnchors) {
    const startGx = Math.round(anchor.absX() / GRID);
    const startGy = Math.round(anchor.absY() / GRID);

    const route =
      runGridAStar(ctx, startGx, startGy, goalCells, false) ??
      runGridAStar(ctx, startGx, startGy, goalCells, true);

    if (!route) {
      // Final safety fallback guarantees electrical reachability.
      let bestTarget = initialTargets[0];
      let bestDist = Infinity;
      for (const t of initialTargets) {
        const d = Math.abs(t.absX() - anchor.absX()) + Math.abs(t.absY() - anchor.absY());
        if (d < bestDist) {
          bestDist = d;
          bestTarget = t;
        }
      }
      connectOrthogonal(scope, anchor, bestTarget, bitWidth, netNodeMap, touchedNodes);
      continue;
    }

    const chain: Node[] = [anchor];
    for (const pt of route.waypoints) {
      const key = `${pt.x},${pt.y}`;
      let bend = netNodeMap.get(key);
      if (!bend || bend.deleted) {
        bend = Reflect.construct(Node, [pt.x, pt.y, 2, scope.root, bitWidth ?? 1]) as Node;
        netNodeMap.set(key, bend);
        touchedNodes.add(bend);
      }
      chain.push(bend);
      // Add waypoint as potential join point for later fan-out branches
      goalCells.set(cellIndex(ctx, Math.round(pt.x / GRID), Math.round(pt.y / GRID)), bend);
    }

    // Check if reachedNode is already part of an existing trunk (allows later fan-out to join straight trunks)
    const reachedCell = cellIndex(
      ctx,
      Math.round(route.reachedNode.absX() / GRID),
      Math.round(route.reachedNode.absY() / GRID),
    );
    const existingTrunkNode = goalCells.get(reachedCell);
    if (existingTrunkNode && existingTrunkNode !== route.reachedNode) {
      // Join existing trunk instead of creating parallel wire
      chain.push(existingTrunkNode);
    } else {
      chain.push(route.reachedNode);
    }

    for (let i = 1; i < chain.length; i++) {
      const a = chain[i - 1];
      const b = chain[i];
      connectOrthogonal(scope, a, b, bitWidth, netNodeMap, touchedNodes);
      addedSegments.push([a.absX(), a.absY(), b.absX(), b.absY()]);
    }

    // Mark all grid cells along connected trunk segments as join points for later fan-out branches.
    // This lets a later anchor join the interior of a straight trunk instead of stacking a parallel wire.
    for (let i = 1; i < chain.length; i++) {
      const a = chain[i - 1];
      const b = chain[i];
      const x1 = a.absX();
      const y1 = a.absY();
      const x2 = b.absX();
      const y2 = b.absY();
      if (x1 === x2) {
        const g1 = Math.round(y1 / GRID);
        const g2 = Math.round(y2 / GRID);
        const step = g2 > g1 ? 1 : -1;
        for (let gy = g1 + step; step > 0 ? gy < g2 : gy > g2; gy += step) {
          goalCells.set(cellIndex(ctx, Math.round(x1 / GRID), gy), b);
        }
      } else if (y1 === y2) {
        const g1 = Math.round(x1 / GRID);
        const g2 = Math.round(x2 / GRID);
        const step = g2 > g1 ? 1 : -1;
        for (let gx = g1 + step; step > 0 ? gx < g2 : gx > g2; gx += step) {
          goalCells.set(cellIndex(ctx, gx, Math.round(y1 / GRID)), b);
        }
      }
    }
  }

  // Register finished net segments so subsequent boundary nets space around them.
  for (const [x1, y1, x2, y2] of addedSegments) {
    markSegmentOccupied(ctx, x1, y1, x2, y2);
  }
}

// ── Main Entry Point ───────────────────────────────────────────────────────

function findClearPosition(
  inst: CVComponent,
  candX: number,
  candY: number,
  obstacles: BoundingBox[],
): { x: number; y: number } | null {
  const initialBox = getComponentBox(inst, candX, candY);
  if (!obstacles.some((obs) => boxesOverlap(initialBox, obs))) {
    return { x: candX, y: candY };
  }

  for (let radius = GRID; radius <= 300; radius += GRID) {
    for (let dx = -radius; dx <= radius; dx += GRID) {
      const rem = radius - Math.abs(dx);
      const dyCandidates = rem === 0 ? [0] : [-rem, rem];
      for (const dy of dyCandidates) {
        const nx = candX + dx;
        const ny = candY + dy;
        const box = getComponentBox(inst, nx, ny);
        if (!obstacles.some((obs) => boxesOverlap(box, obs))) {
          return { x: nx, y: ny };
        }
      }
    }
  }
  return null;
}

function collectStubBranch(
  startIntermediate: Node,
  originPort: Node,
  portSet: Set<Node>,
): Set<Node> | null {
  const branch = new Set<Node>([startIntermediate]);
  const queue: Node[] = [startIntermediate];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    for (const nb of curr.connections ?? []) {
      if (nb === originPort || nb.deleted) continue;
      if (nb.type !== 2 || portSet.has(nb)) {
        return null;
      }
      if (!branch.has(nb)) {
        branch.add(nb);
        queue.push(nb);
      }
    }
  }
  return branch;
}

interface TopologySnapshot {
  wireCount: number;
  nodeCount: number;
  portConnections: Map<Node, Node[]>;
  componentPositions: Map<CVComponent, { x: number; y: number }>;
}

function captureTopologySnapshot(
  scope: Scope,
  selectedComponents: CVComponent[],
  nets: CanonicalNet[],
  selectedIds: Set<string>,
  instanceMap: Map<string, ComponentInstance>,
): TopologySnapshot {
  const portConnections = new Map<Node, Node[]>();
  const recordPort = (node: Node | null | undefined) => {
    if (!node || portConnections.has(node)) return;
    portConnections.set(node, [...(node.connections ?? [])]);
  };

  for (const inst of selectedComponents) {
    for (const node of inst.nodeList ?? []) {
      recordPort(node);
    }
  }
  for (const net of nets) {
    for (const conn of net.connections) {
      const compId = conn.slice(0, conn.indexOf("."));
      if (selectedIds.has(compId)) {
        recordPort(resolvePortNode(conn, instanceMap));
      }
    }
  }

  const componentPositions = new Map<CVComponent, { x: number; y: number }>();
  for (const inst of selectedComponents) {
    componentPositions.set(inst, { x: inst.x, y: inst.y });
  }

  return {
    wireCount: scope.wires?.length ?? 0,
    nodeCount: scope.allNodes?.length ?? 0,
    portConnections,
    componentPositions,
  };
}

function hasTopologyChanged(scope: Scope, snapshot: TopologySnapshot): boolean {
  if ((scope.wires?.length ?? 0) !== snapshot.wireCount) return true;
  if ((scope.allNodes?.length ?? 0) !== snapshot.nodeCount) return true;

  for (const [inst, pos] of snapshot.componentPositions) {
    if (inst.x !== pos.x || inst.y !== pos.y) return true;
  }

  for (const [port, savedConns] of snapshot.portConnections) {
    if (port.deleted) return true;
    const liveConns = port.connections ?? [];
    if (liveConns.length !== savedConns.length) return true;
    for (let i = 0; i < savedConns.length; i++) {
      if (liveConns[i] !== savedConns[i] || liveConns[i]?.deleted) return true;
    }
  }

  return false;
}

export async function partialBeautifyCircuit(
  selectedInstances: CVComponent[],
  components: CanonicalComponent[],
  nets: CanonicalNet[],
  instanceMap: Map<string, ComponentInstance>,
  instanceToId: Map<ComponentInstance, string>,
  scope: Scope,
  shouldAbort?: () => boolean,
  onBeforeMutate?: () => void,
): Promise<PartialBeautifyResult> {
  // ── 1. Identify selected vs unselected canonical components ──────────────
  const selectedIds = new Set<string>();
  for (const inst of selectedInstances) {
    const id = instanceToId.get(inst);
    if (id) selectedIds.add(id);
  }

  const selectedCanonicalComponents = components.filter((c) => selectedIds.has(c.id));
  const selectedComponents = selectedCanonicalComponents
    .map((c) => instanceMap.get(c.id) as CVComponent | undefined)
    .filter((inst): inst is CVComponent => inst !== undefined);

  if (selectedComponents.length === 0) {
    return { status: "skipped", reason: "No selected components to beautify." };
  }

  const unselectedComponents: CVComponent[] = [];
  const unselectedLocked: CVComponent[] = [];
  for (const comp of components) {
    if (selectedIds.has(comp.id)) continue;
    const inst = instanceMap.get(comp.id) as CVComponent | undefined;
    if (!inst) continue;
    if (inst.isPositionLocked) unselectedLocked.push(inst);
    else unselectedComponents.push(inst);
  }
  // Stationary (locked) components—both selected and unselected—keep their
  // current positions and act as immovable obstacles for space-making and routing.
  const stationaryObstacles: CVComponent[] = [
    ...selectedComponents.filter((inst) => inst.isPositionLocked),
    ...unselectedLocked,
  ];

  // ── 2. Record true pre-beautify bounding box & centroid ──────────────────
  const selectedOldBox = unionBoxes(selectedComponents.map((inst) => getComponentBox(inst)));
  const centerBefore = {
    x: (selectedOldBox.minX + selectedOldBox.maxX) / 2,
    y: (selectedOldBox.minY + selectedOldBox.maxY) / 2,
  };

  // ── 3. Partition nets & build virtual boundary terminals ─────────────────
  const internalNets: CanonicalNet[] = [];
  const boundaryNets: CanonicalNet[] = [];
  const subgraphNets: CanonicalNet[] = [];
  const virtualTerminals: VirtualBoundaryTerminal[] = [];
  const virtualTerminalByNet = new Map<string, VirtualBoundaryTerminal>();

  for (const net of nets) {
    const selectedConns: string[] = [];
    const unselectedConns: string[] = [];

    for (const conn of net.connections) {
      const compId = conn.slice(0, conn.indexOf("."));
      if (selectedIds.has(compId)) {
        selectedConns.push(conn);
      } else {
        unselectedConns.push(conn);
      }
    }

    if (selectedConns.length > 0 && unselectedConns.length === 0) {
      internalNets.push(net);
      if (selectedConns.length >= 2) {
        subgraphNets.push({ id: net.id, bitWidth: net.bitWidth, connections: selectedConns });
      }
    } else if (selectedConns.length > 0 && unselectedConns.length > 0) {
      boundaryNets.push(net);
      subgraphNets.push({ id: net.id, bitWidth: net.bitWidth, connections: selectedConns });

      // Classify signal direction relative to the selection.
      const unselectedNodes = unselectedConns
        .map((c) => resolvePortNode(c, instanceMap))
        .filter((n): n is Node => n !== null);
      const selectedNodes = selectedConns
        .map((c) => resolvePortNode(c, instanceMap))
        .filter((n): n is Node => n !== null);

      const hasUnselectedDriver = unselectedNodes.some((n) => n.type === 1);
      const hasSelectedDriver = selectedNodes.some((n) => n.type === 1);

      const avgUnselectedX =
        unselectedNodes.length > 0
          ? unselectedNodes.reduce((sum, n) => sum + n.absX(), 0) / unselectedNodes.length
          : centerBefore.x;
      const avgUnselectedY =
        unselectedNodes.length > 0
          ? unselectedNodes.reduce((sum, n) => sum + n.absY(), 0) / unselectedNodes.length
          : centerBefore.y;

      const role: "INPUT" | "OUTPUT" = hasUnselectedDriver
        ? "INPUT"
        : hasSelectedDriver
          ? "OUTPUT"
          : avgUnselectedX <= centerBefore.x
            ? "INPUT"
            : "OUTPUT";

      const terminal: VirtualBoundaryTerminal = {
        id: `__v_${role === "INPUT" ? "in" : "out"}_${net.id}`,
        netId: net.id,
        role,
        anchorY: avgUnselectedY,
      };
      virtualTerminals.push(terminal);
      virtualTerminalByNet.set(net.id, terminal);
    }
  }

  // ── 4. Run full ELK layout with virtual boundary I/O terminals ───────────
  const topologySnapshot = captureTopologySnapshot(
    scope,
    selectedComponents,
    nets,
    selectedIds,
    instanceMap,
  );

  const { layout: elkLayout, virtualTerminalPositions } = await generateElkLayoutWithBoundaries(
    selectedCanonicalComponents,
    subgraphNets,
    instanceMap,
    virtualTerminals,
  );

  if (shouldAbort?.()) {
    return { status: "skipped", reason: "Scope changed during layout." };
  }
  if (hasTopologyChanged(scope, topologySnapshot)) {
    return { status: "skipped", reason: "Circuit was modified during layout." };
  }

  // ── 5. Compute ELK bounding box, offset, and final obstacle-safe placements ─
  const elkComponentBoxes: BoundingBox[] = [];
  for (const comp of selectedCanonicalComponents) {
    const inst = instanceMap.get(comp.id) as CVComponent | undefined;
    const pos = elkLayout[comp.id] as CanonicalComponentPosition | undefined;
    if (!inst || !pos) continue;
    elkComponentBoxes.push(getComponentBox(inst, pos.x, pos.y));
  }

  const elkBox = unionBoxes(elkComponentBoxes);
  const centerAfter = {
    x: (elkBox.minX + elkBox.maxX) / 2,
    y: (elkBox.minY + elkBox.maxY) / 2,
  };

  const offset = {
    x: snap(centerBefore.x - centerAfter.x),
    y: snap(centerBefore.y - centerAfter.y),
  };

  // Resolve final candidate positions upfront, keeping locked components at
  // their real positions and nudging any unlocked component that would land on
  // a stationary (locked) obstacle before any wires are deleted.
  // Keep `obstacleBoxes` (locked selected + locked unselected + placed selected)
  // separate from `selectedBoxes` so unselected locked obstacles never inflate
  // `actualSelectionBox` / `clearanceBox`.
  const lockedBoxes = stationaryObstacles.map((locked) => getComponentBox(locked));
  const obstacleBoxes: BoundingBox[] = [...lockedBoxes];
  const selectedBoxes: BoundingBox[] = selectedComponents
    .filter((inst) => inst.isPositionLocked)
    .map((inst) => getComponentBox(inst));
  const plannedPlacements = new Map<CVComponent, { x: number; y: number }>();
  let anyNudged = false;

  for (const comp of selectedCanonicalComponents) {
    const inst = instanceMap.get(comp.id) as CVComponent | undefined;
    const pos = elkLayout[comp.id] as CanonicalComponentPosition | undefined;
    if (!inst || !pos) continue;

    if (inst.isPositionLocked) {
      plannedPlacements.set(inst, { x: inst.x, y: inst.y });
      continue;
    }

    const candX = pos.x + offset.x;
    const candY = pos.y + offset.y;
    const candBox = getComponentBox(inst, candX, candY);

    if (stationaryObstacles.length > 0 && lockedBoxes.some((b) => boxesOverlap(candBox, b))) {
      const clear = findClearPosition(inst, candX, candY, obstacleBoxes);
      if (!clear) {
        // No collision-free placement around locked obstacles: leave circuit unchanged.
        return {
          status: "skipped",
          reason: "Could not place components clear of locked obstacles.",
        };
      }
      plannedPlacements.set(inst, clear);
      const box = getComponentBox(inst, clear.x, clear.y);
      obstacleBoxes.push(box);
      selectedBoxes.push(box);
      anyNudged = true;
    } else if (anyNudged && obstacleBoxes.some((b) => boxesOverlap(candBox, b))) {
      const clear = findClearPosition(inst, candX, candY, obstacleBoxes);
      if (!clear) {
        return {
          status: "skipped",
          reason: "Could not place components clear of locked obstacles.",
        };
      }
      plannedPlacements.set(inst, clear);
      const box = getComponentBox(inst, clear.x, clear.y);
      obstacleBoxes.push(box);
      selectedBoxes.push(box);
    } else {
      plannedPlacements.set(inst, { x: candX, y: candY });
      obstacleBoxes.push(candBox);
      selectedBoxes.push(candBox);
    }
  }

  const actualSelectionBox =
    selectedBoxes.length > 0
      ? unionBoxes(selectedBoxes)
      : {
          minX: elkBox.minX + offset.x,
          maxX: elkBox.maxX + offset.x,
          minY: elkBox.minY + offset.y,
          maxY: elkBox.maxY + offset.y,
        };

  const clearanceBox: BoundingBox = { ...actualSelectionBox };
  for (const pt of virtualTerminalPositions.values()) {
    const vx = pt.x + offset.x;
    const vy = pt.y + offset.y;
    clearanceBox.minX = Math.min(clearanceBox.minX, vx);
    clearanceBox.maxX = Math.max(clearanceBox.maxX, vx);
    clearanceBox.minY = Math.min(clearanceBox.minY, vy);
    clearanceBox.maxY = Math.max(clearanceBox.maxY, vy);
  }

  // Validate space-making BEFORE mutating any wires or components. If shifting
  // surrounding components would create a new overlap AND the planned selection
  // overlaps an unselected component, abort cleanly leaving the circuit untouched.
  const spacePlan = planSpaceForSelection(
    selectedOldBox,
    actualSelectionBox,
    clearanceBox,
    unselectedComponents,
    stationaryObstacles,
    unselectedLocked,
  );
  if (!spacePlan.safe) {
    const overlapsUnselected =
      spacePlan.blockedByLocked ||
      unselectedComponents.some((u) => {
        const uBox = getComponentBox(u);
        return Array.from(plannedPlacements.entries()).some(([inst, pt]) =>
          boxesOverlap(getComponentBox(inst, pt.x, pt.y), uBox),
        );
      });
    if (overlapsUnselected) {
      return {
        status: "skipped",
        reason: spacePlan.blockedByLocked
          ? "Cannot make space without moving a locked component."
          : "Surrounding components could not move without overlapping.",
      };
    }
  }

  onBeforeMutate?.();

  // ── 6. Clean obsolete internal & boundary wires BEFORE moving ────────────
  // Capture full stub branches (single or multi-hop dead-end wire chains from a
  // component port into intermediate nodes) before destructive cleanup — even
  // when ELK routes the inter-port part of the net — so dangling branches are
  // preserved and reconnected while old inter-port routes are still removed.
  const stubsByNet = new Map<string, Map<Node, Node>>(); // net.id -> entryStubNode -> portNode
  for (const net of internalNets) {
    const portNodes = net.connections
      .map((conn) => resolvePortNode(conn, instanceMap))
      .filter((n): n is Node => n !== null);
    const portSet = new Set(portNodes);
    const stubEntries = new Map<Node, Node>();
    const preserveNodes = new Set<Node>();
    for (const portNode of portNodes) {
      for (const conn of portNode.connections ?? []) {
        if (conn.type === 2 && !conn.deleted) {
          const branch = collectStubBranch(conn, portNode, portSet);
          if (branch) {
            stubEntries.set(conn, portNode);
            for (const n of branch) preserveNodes.add(n);
          }
        }
      }
    }
    cleanInternalNet(scope, portNodes, preserveNodes);
    if (stubEntries.size > 0) stubsByNet.set(net.id, stubEntries);
  }

  type BoundaryInfo = {
    net: CanonicalNet;
    anchors: Node[];
    selectedPorts: Node[];
  };
  const boundaryInfos: BoundaryInfo[] = [];
  const touchedNodes = new Set<Node>();

  for (const net of boundaryNets) {
    const selectedPorts: Node[] = [];
    const unselectedPorts: Node[] = [];

    for (const conn of net.connections) {
      const compId = conn.slice(0, conn.indexOf("."));
      const node = resolvePortNode(conn, instanceMap);
      if (!node) continue;
      if (selectedIds.has(compId)) selectedPorts.push(node);
      else unselectedPorts.push(node);
    }

    if (selectedPorts.length === 0 || unselectedPorts.length === 0) continue;

    const anchors = cleanBoundaryNet(scope, selectedPorts, unselectedPorts);
    for (const a of anchors) {
      if (a.type === 2) touchedNodes.add(a);
    }
    boundaryInfos.push({ net, anchors, selectedPorts });
  }

  // ── 7. Make space in surrounding circuit if colliding ────────────────────
  applySpacePlan(scope, selectedOldBox, spacePlan, unselectedComponents, touchedNodes);

  // ── 8. Place selected components at resolved coordinates ─────────────────
  for (const [inst, target] of plannedPlacements) {
    if (inst.isPositionLocked) continue;
    inst.x = target.x;
    inst.y = target.y;
    inst.update?.();
  }

  // ── 9. Materialize ELK internal + perimeter routing (NO re-snapping) ─────
  const netById = new Map(nets.map((n) => [n.id, n]));
  const perimeterNodeByNet = new Map<string, Node>();

  if (elkLayout.intermediateNodes) {
    const elkRouting = elkLayout.intermediateNodes as Record<string, IntermediateNet>;

    for (const [netId, routing] of Object.entries(elkRouting)) {
      const net = netById.get(netId);
      if (!net) continue;

      // Preserve exact sub-grid port alignment computed by autoLayout.ts (offset is already grid-snapped).
      const offsetRouting: IntermediateNet = {
        nodes: routing.nodes.map((pt) => ({
          x: pt.x + offset.x,
          y: pt.y + offset.y,
        })),
        connections: routing.connections,
      };

      const prevCount = scope.allNodes?.length ?? 0;
      restoreIntermediateRouting(scope, net, offsetRouting, instanceMap);
      const createdNodes = (scope.allNodes ?? []).slice(prevCount);

      for (const created of createdNodes) {
        if (created.type === 2) touchedNodes.add(created);
      }

      const terminal = virtualTerminalByNet.get(netId);
      const rawVirtualPos = terminal ? virtualTerminalPositions.get(terminal.id) : undefined;
      if (rawVirtualPos) {
        const targetX = rawVirtualPos.x + offset.x;
        const targetY = rawVirtualPos.y + offset.y;
        const perimeterNode = createdNodes.find(
          (n) => !n.deleted && Math.abs(n.x - targetX) < 0.01 && Math.abs(n.y - targetY) < 0.01,
        );
        if (perimeterNode) {
          perimeterNodeByNet.set(netId, perimeterNode);
        }
      }
    }

    // If any selected component stayed stationary (locked) or was nudged away
    // from ELK's target, repair any diagonal segment to its moved/locked ports.
    if (stationaryObstacles.length > 0 || anyNudged) {
      repairDiagonalWires(scope, touchedNodes);
    }
  }

  // Fallback for internal nets that ELK routed directly (no intermediate bends) or mocked ELK.
  for (const net of internalNets) {
    const hasElkRouting = Boolean(elkLayout.intermediateNodes?.[net.id]);
    const netNodeMap = new Map<string, Node>();

    if (!hasElkRouting) {
      const portNodes = net.connections
        .map((conn) => resolvePortNode(conn, instanceMap))
        .filter((n): n is Node => n !== null);

      for (let i = 1; i < portNodes.length; i++) {
        connectOrthogonal(
          scope,
          portNodes[i - 1],
          portNodes[i],
          net.bitWidth,
          netNodeMap,
          touchedNodes,
        );
      }
    }

    // Reconnect preserved dangling stub branches for both ELK-routed and fallback nets.
    const stubIntermediates = stubsByNet.get(net.id);
    if (stubIntermediates) {
      for (const [stubNode, portNode] of stubIntermediates) {
        if (!stubNode.deleted && !portNode.deleted) {
          touchedNodes.add(stubNode);
          connectOrthogonal(scope, portNode, stubNode, net.bitWidth, netNodeMap, touchedNodes);
        }
      }
    }
  }

  // ── 10. Route boundary nets via obstacle-aware orthogonal Grid A* ────────
  // Skip boundary grid setup and routing when there are no boundary nets.
  if (boundaryInfos.length > 0) {
    const allAnchors: Node[] = [];
    const allTargets: Node[] = [];
    for (const { net, anchors, selectedPorts } of boundaryInfos) {
      allAnchors.push(...anchors);
      const perimeter = perimeterNodeByNet.get(net.id);
      if (perimeter) allTargets.push(perimeter);
      else allTargets.push(...selectedPorts);
    }

    const routerCtx = buildGridRouterContext(
      scope,
      actualSelectionBox,
      unselectedComponents,
      stationaryObstacles,
      allAnchors,
      allTargets,
    );

    for (const { net, anchors, selectedPorts } of boundaryInfos) {
      const perimeter = perimeterNodeByNet.get(net.id);

      // If ELK returned no intermediate routing (e.g. unit-test FakeELK), ensure multiple selected ports connect.
      if (!perimeter && selectedPorts.length > 1) {
        const netNodeMap = new Map<string, Node>();
        for (let i = 1; i < selectedPorts.length; i++) {
          connectOrthogonal(
            scope,
            selectedPorts[i - 1],
            selectedPorts[i],
            net.bitWidth,
            netNodeMap,
            touchedNodes,
          );
        }
      }

      const targets = perimeter ? [perimeter] : selectedPorts;
      routeBoundaryNet(scope, routerCtx, anchors, targets, net.bitWidth, touchedNodes);
    }
  }

  // ── 11. Scoped collinear merge (touched/new nodes only) ──────────────────
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of touchedNodes) {
      if (node.type !== 2 || node.deleted) {
        touchedNodes.delete(node);
        continue;
      }
      const conns = node.connections ?? [];
      if (conns.length !== 2) continue;

      const [a, b] = conns;
      const nx = node.absX();
      const ny = node.absY();
      const ax = a.absX();
      const ay = a.absY();
      const bx = b.absX();
      const by = b.absY();

      if ((ax === nx && nx === bx) || (ay === ny && ny === by)) {
        disconnectNodes(scope, node, a);
        disconnectNodes(scope, node, b);
        if (!a.connections?.includes(b)) a.connect(b);
        deleteIntermediateNode(scope, node);
        touchedNodes.delete(node);
        changed = true;
        break;
      }
    }
  }

  // ── 12. Clean wire array and trigger engine updates ──────────────────────
  if (scope.wires) {
    scope.wires = scope.wires.filter(
      (w: { node1: Node; node2: Node }) =>
        !w.node1.deleted &&
        !w.node2.deleted &&
        w.node1.connections?.includes(w.node2) &&
        w.node2.connections?.includes(w.node1),
    );
    for (const w of scope.wires) {
      w.updateData();
    }
  }

  wireToBeCheckedSet(1);
  forceResetNodesSet(true);
  updateCanvasSet(true);
  updateSimulationSet(true);
  scheduleUpdate(1);

  return { status: "applied" };
}
