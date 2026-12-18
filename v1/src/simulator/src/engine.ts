/* eslint-disable import/no-cycle */
/* eslint-disable no-use-before-define */
/* eslint-disable no-continue */
/* eslint-disable no-param-reassign */
/* eslint-disable no-bitwise */
import type Scope from "./circuit";
import { layoutModeGet, layoutUpdate } from "./layoutMode";
import plotArea from "./plotArea";
import { simulationArea } from "./simulationArea";
import {
  dots,
  canvasMessage,
  findDimensions,
  getSelectionBounds,
  isPointInSelectionBounds,
  rect2,
  SELECTION_BOX_PADDING,
} from "./canvasApi";
import { colors } from "./themer/themer";
import { showProperties, prevPropertyObjGet } from "./ux";
import { showError } from "./utils";
import miniMapArea from "./minimap";
import { resetup } from "./setup";
import { verilogModeGet } from "./Verilog2CV";
import { renderOrder, updateOrder } from "./metadata";
import ContentionPendingData from "./contention";
import { getActivePinia } from "pinia";
import { usePropertiesPanelStore } from "#/store/propertiesPanelStore";

/**
 * Core of the simulation and rendering algorithm.
 */

/**
 * @type {number} engine
 * @category engine
 */
var wireToBeChecked = 0;

/**
 * Used to set wireChecked boolean which updates wires in UI if true (or 1). 2 if some problem and it is handled.
 * @param {number} param - value of wirechecked
 * @category engine
 */
export function wireToBeCheckedSet(param: number) {
  wireToBeChecked = param;
}

/**
 * scheduleUpdate() will be called if true
 * @type {boolean}
 * @category engine
 */
var willBeUpdated = false;

/**
 * used to set willBeUpdated variable
 * @type {boolean}
 * @category engine
 * @category engine
 */
export function willBeUpdatedSet(param: boolean) {
  willBeUpdated = param;
}

/**
 * true if we have an element selected and
 * is used when we are paning the grid.
 * @type {boolean}
 * @category engine
 */
var objectSelection = false;

/**
 * used to set the value of object selection,
 * @param {boolean} param
 * @category engine
 */
export function objectSelectionSet(param: boolean) {
  objectSelection = param;
}

var draggingSelectionBox = false;
var selectionBoxInteracted = false;
var pendingShiftToggle: unknown = undefined;

/**
 * Clears any active or pending selection-box drag state.
 */
export function resetSelectionBoxDrag(): void {
  draggingSelectionBox = false;
  selectionBoxInteracted = false;
  pendingShiftToggle = undefined;
}

/**
 * Records an element for deferred Shift-click deselection on mouseup
 * unless the gesture turns into a selection-box drag.
 */
export function deferShiftToggle(element: unknown): void {
  pendingShiftToggle = element;
}

/**
 * Consumes and returns any pending Shift-click deselection target.
 */
export function consumePendingShiftToggle(): unknown {
  const target = pendingShiftToggle;
  pendingShiftToggle = undefined;
  return target;
}

/**
 * Consumes and resets the flag indicating the last pointer interaction
 * pressed inside an active selection bounding box.
 */
export function consumeSelectionBoxDrag(): boolean {
  const interacted = selectionBoxInteracted;
  selectionBoxInteracted = false;
  return interacted;
}

/**
 * Captures a drag gesture inside an active selection bounding box once the
 * pointer has moved past the click threshold.
 */
export function tryStartSelectionBoxDrag(scope: Scope | any = globalScope): boolean {
  if (draggingSelectionBox) return true;
  const moved =
    Math.hypot(
      simulationArea.mouseRawX - simulationArea.mouseDownRawX,
      simulationArea.mouseRawY - simulationArea.mouseDownRawY,
    ) > 4;
  if (
    moved &&
    simulationArea.mouseDown &&
    simulationArea.multipleObjectSelections.length > 0 &&
    simulationArea.lastSelected !== scope.root &&
    (!simulationArea.selected ||
      !simulationArea.lastSelected ||
      !simulationArea.multipleObjectSelections.includes(simulationArea.lastSelected) ||
      simulationArea.shiftDown ||
      pendingShiftToggle !== undefined)
  ) {
    const downX = (simulationArea.mouseDownRawX - globalScope.ox) / globalScope.scale;
    const downY = (simulationArea.mouseDownRawY - globalScope.oy) / globalScope.scale;
    if (isPointInSelectionBounds(downX, downY, simulationArea.multipleObjectSelections)) {
      const prevSelected = simulationArea.lastSelected as
        | {
            objectType?: string;
            clicked?: boolean;
            wasClicked?: boolean;
            x?: number;
            y?: number;
            oldx?: number;
            oldy?: number;
          }
        | null
        | undefined;
      const groupAlreadyDragging =
        pendingShiftToggle !== undefined ||
        (simulationArea.lastSelected != null &&
          prevSelected?.objectType !== "Node" &&
          simulationArea.multipleObjectSelections.includes(simulationArea.lastSelected)) ||
        simulationArea.multipleObjectSelections.some(
          (obj) => obj.objectType !== "Node" && Boolean((obj as { clicked?: boolean }).clicked),
        );
      if (prevSelected && "clicked" in prevSelected) {
        prevSelected.clicked = false;
        prevSelected.wasClicked = false;
        if (
          !groupAlreadyDragging &&
          prevSelected.objectType !== "Node" &&
          typeof prevSelected.oldx === "number" &&
          typeof prevSelected.oldy === "number"
        ) {
          prevSelected.x = prevSelected.oldx;
          prevSelected.y = prevSelected.oldy;
        }
      }
      simulationArea.selected = true;
      simulationArea.lastSelected = scope.root;
      simulationArea.hover = scope.root;
      draggingSelectionBox = true;
      selectionBoxInteracted = true;
      pendingShiftToggle = undefined;
      for (const obj of simulationArea.multipleObjectSelections) {
        if (obj.objectType === "Node") {
          const nodeObj = obj as { clicked?: boolean; wasClicked?: boolean };
          nodeObj.clicked = false;
          nodeObj.wasClicked = false;
        }
        if (
          !groupAlreadyDragging &&
          "startDragging" in obj &&
          typeof obj.startDragging === "function"
        ) {
          obj.startDragging();
        }
      }
      return true;
    }
  }
  return false;
}

/**
 * Flag for updating position
 * @type {boolean}
 * @category engine
 */
var updatePosition = true;

/**
 * used to set the value of updatePosition.
 * @param {boolean} param
 * @category engine
 */
export function updatePositionSet(param: boolean) {
  updatePosition = param;
}

/**
 * Flag for updating simulation
 * @type {boolean}
 * @category engine
 */
var updateSimulation = true;

/**
 * used to set the value of updateSimulation.
 * @param {boolean} param
 * @category engine
 */
export function updateSimulationSet(param: boolean) {
  updateSimulation = param;
}
/**
 * Flag for rendering
 * @type {boolean}
 * @category engine
 */
var updateCanvas = true;

/**
 * used to set the value of updateCanvas.
 * @param {boolean} param
 * @category engine
 */
export function updateCanvasSet(param: boolean) {
  updateCanvas = param;
}

/**
 *  Flag for updating grid
 * @type {boolean}
 * @category engine
 */
var gridUpdate = true;

/**
 * used to set gridUpdate
 * @param {boolean} param
 * @category engine
 */
export function gridUpdateSet(param: boolean) {
  gridUpdate = param;
}

/**
 * used to get gridUpdate
 * @return {boolean}
 * @category engine
 */
export function gridUpdateGet() {
  return gridUpdate;
}
/**
 *  Flag for updating grid
 * @type {boolean}
 * @category engine
 */
var forceResetNodes = true;

/**
 * used to set forceResetNodes
 * @param {boolean} param
 * @category engine
 */
export function forceResetNodesSet(param: boolean) {
  forceResetNodes = param;
}
/**
 *  Flag for updating grid
 * @type {boolean}
 * @category engine
 */
var errorDetected = false;

/**
 * used to set errorDetected
 * @param {boolean} param
 * @category engine
 */
export function errorDetectedSet(param: boolean) {
  errorDetected = param;
}

/**
 * used to set errorDetected
 * @returns {boolean} errorDetected
 * @category engine
 */
export function errorDetectedGet() {
  return errorDetected;
}

/**
 * details of where and what canvas message has to be shown.
 * @type {Object}
 * @property {number} x - x cordinate of message
 * @property {number} y - x cordinate of message
 * @property {number} string - the message
 * @category engine
 */
export var canvasMessageData: {
  x: number | undefined;
  y: number | undefined;
  string: string | undefined;
} = {
  x: undefined,
  y: undefined,
  string: undefined,
};

/**
 *  Flag for updating subCircuits
 * @type {boolean}
 * @category engine
 */
var updateSubcircuit = true;

/**
 * used to set updateSubcircuit
 * @param {boolean} param
 * @category engine
 */
export function updateSubcircuitSet(param: boolean) {
  if (updateSubcircuit != param) {
    updateSubcircuit = param;
    return true;
  }
  updateSubcircuit = param;
  return false;
}

/**
 * turn light mode on
 * @param {boolean} val -- new value for light mode
 * @category engine
 */
export function changeLightMode(val: boolean) {
  if (!val && lightMode) {
    lightMode = false;
    DPR = window.devicePixelRatio || 1;
    globalScope.scale *= DPR;
  } else if (val && !lightMode) {
    lightMode = true;
    globalScope.scale /= DPR;
    DPR = 1;
    // Fade out miniMap using native CSS transition
    const miniMap = document.getElementById("miniMap");
    if (miniMap) {
      miniMap.style.transition = "opacity 0.2s";
      miniMap.style.opacity = "0";
      setTimeout(() => {
        miniMap.style.display = "none";
        miniMap.style.opacity = "1";
      }, 200);
    }
  }
  if (getActivePinia()) {
    usePropertiesPanelStore().lightMode = Boolean(lightMode);
  }
  resetup();
}

/**
 * Function to render Canvas according th renderupdate order
 * @param {Scope} scope - The circuit whose canvas we want to render
 * @category engine
 */
export function renderCanvas(scope: Scope) {
  if (layoutModeGet() || verilogModeGet()) {
    // Different Algorithm
    return;
  }
  var ctx = simulationArea.context;
  if (!ctx) return;
  // Reset canvas
  simulationArea.clear();
  // Update Grid
  if (gridUpdate) {
    gridUpdateSet(false);
    dots();
  }
  canvasMessageData = {
    x: undefined,
    y: undefined,
    string: undefined,
  }; //  Globally set in draw fn ()
  // Render objects
  for (let i = 0; i < renderOrder.length; i++) {
    for (var j = 0; j < (scope as any)[renderOrder[i]].length; j++) {
      (scope as any)[renderOrder[i]][j].draw();
    }
  }
  // Show any message
  if (
    canvasMessageData.string !== undefined &&
    canvasMessageData.x !== undefined &&
    canvasMessageData.y !== undefined
  ) {
    canvasMessage(ctx, canvasMessageData.string, canvasMessageData.x, canvasMessageData.y);
  }
  // Show bounding box around multi-selected / pasted elements
  if (simulationArea.multipleObjectSelections.length > 0) {
    const bounds = getSelectionBounds(simulationArea.multipleObjectSelections);
    if (bounds) {
      ctx.beginPath();
      ctx.lineWidth = 2;
      ctx.strokeStyle = colors["out_rect"] || "blue";
      ctx.fillStyle = colors["color_wire_sel"] || "blue";
      rect2(
        ctx,
        bounds.minX - SELECTION_BOX_PADDING,
        bounds.minY - SELECTION_BOX_PADDING,
        bounds.maxX - bounds.minX + SELECTION_BOX_PADDING * 2,
        bounds.maxY - bounds.minY + SELECTION_BOX_PADDING * 2,
        0,
        0,
        "RIGHT",
      );
      ctx.globalAlpha = 0.1;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.stroke();
    }
  }
  // If multiple object selections are going on, show selected area
  if (objectSelection) {
    ctx.beginPath();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "black";
    ctx.fillStyle = "rgba(0,0,0,0.1)";
    rect2(
      ctx,
      simulationArea.mouseDownX,
      simulationArea.mouseDownY,
      simulationArea.mouseX - simulationArea.mouseDownX,
      simulationArea.mouseY - simulationArea.mouseDownY,
      0,
      0,
      "RIGHT",
    );
    ctx.stroke();
    ctx.fill();
  }
  if (draggingSelectionBox) {
    simulationArea.canvas.style.cursor = "grabbing";
  } else if (simulationArea.hover !== undefined) {
    simulationArea.canvas.style.cursor = "pointer";
  } else if (simulationArea.mouseDown) {
    simulationArea.canvas.style.cursor = "grabbing";
  } else if (
    simulationArea.multipleObjectSelections.length > 0 &&
    simulationArea.mouseXf !== undefined &&
    simulationArea.mouseYf !== undefined &&
    isPointInSelectionBounds(
      simulationArea.mouseXf,
      simulationArea.mouseYf,
      simulationArea.multipleObjectSelections,
    )
  ) {
    simulationArea.canvas.style.cursor = "move";
  } else {
    simulationArea.canvas.style.cursor = "default";
  }
}

/**
 * Function to move multiple objects and panes window
 * deselected using dblclick right now (PR open for esc key)
 * @param {Scope=} scope - the circuit in which we are selecting stuff
 * @category engine
 */
export function updateSelectionsAndPane(scope: Scope | any = globalScope) {
  if (!simulationArea.selected && simulationArea.mouseDown) {
    simulationArea.selected = true;
    simulationArea.lastSelected = scope.root;
    simulationArea.hover = scope.root;
    selectionBoxInteracted = false;
    const downX = (simulationArea.mouseDownRawX - globalScope.ox) / globalScope.scale;
    const downY = (simulationArea.mouseDownRawY - globalScope.oy) / globalScope.scale;
    if (
      simulationArea.multipleObjectSelections.length > 0 &&
      isPointInSelectionBounds(downX, downY, simulationArea.multipleObjectSelections)
    ) {
      draggingSelectionBox = true;
      selectionBoxInteracted = true;
      for (const obj of simulationArea.multipleObjectSelections) {
        if ("startDragging" in obj && typeof obj.startDragging === "function") {
          obj.startDragging();
        }
      }
    } else if (simulationArea.shiftDown) {
      objectSelectionSet(true);
    } else if (!embed) {
      findDimensions(scope);
      miniMapArea.setup();
      const miniMap = document.getElementById("miniMap");
      if (miniMap) miniMap.style.display = "block";
    }
  } else if (simulationArea.lastSelected === scope.root && simulationArea.mouseDown) {
    // Drag entire multi-selection or pane canvas to give an idea of grid moving
    if (draggingSelectionBox) {
      for (const obj of simulationArea.multipleObjectSelections) {
        if ("drag" in obj && typeof obj.drag === "function") {
          obj.drag();
        }
      }
      updatePositionSet(true);
      updateCanvasSet(true);
    } else if (!objectSelection) {
      globalScope.ox =
        simulationArea.mouseRawX - simulationArea.mouseDownRawX + simulationArea.oldx;
      globalScope.oy =
        simulationArea.mouseRawY - simulationArea.mouseDownRawY + simulationArea.oldy;
      globalScope.ox = Math.round(globalScope.ox);
      globalScope.oy = Math.round(globalScope.oy);
      gridUpdateSet(true);
      if (!embed && !lightMode) miniMapArea.setup();
    } else {
      // idea: kind of empty
    }
  } else if (simulationArea.lastSelected === scope.root) {
    /*
        Select multiple objects by adding them to the array
        simulationArea.multipleObjectSelections when we select
        using shift + mouse movement to select an area but
        not shift + click
        */
    if (draggingSelectionBox) {
      for (const obj of simulationArea.multipleObjectSelections) {
        if ("drag" in obj && typeof obj.drag === "function") {
          obj.drag();
        }
      }
    }
    simulationArea.lastSelected = undefined;
    simulationArea.selected = false;
    simulationArea.hover = undefined;
    draggingSelectionBox = false;
    if (objectSelection) {
      objectSelectionSet(false);
      selectionBoxInteracted = true;
      var x1 = simulationArea.mouseDownX;
      var x2 = simulationArea.mouseX;
      var y1 = simulationArea.mouseDownY;
      var y2 = simulationArea.mouseY;
      // Sort those four points to make a selection pane
      if (x1 > x2) {
        const temp = x1;
        x1 = x2;
        x2 = temp;
      }
      if (y1 > y2) {
        const temp = y1;
        y1 = y2;
        y2 = temp;
      }
      // Select the objects, push them into a list
      for (let i = 0; i < updateOrder.length; i++) {
        for (var j = 0; j < scope[updateOrder[i]].length; j++) {
          var obj = scope[updateOrder[i]][j];
          if (simulationArea.multipleObjectSelections.includes(obj)) continue;
          var x;
          var y;
          if (obj.objectType === "Node") {
            x = obj.absX();
            y = obj.absY();
          } else if (obj.objectType !== "Wire") {
            x = obj.x;
            y = obj.y;
          } else {
            continue;
          }
          if (x > x1 && x < x2 && y > y1 && y < y2) {
            simulationArea.multipleObjectSelections.push(obj);
          }
        }
      }
    }
  }
}

/**
 * Main fn that resolves circuit using event driven simulation
 * All inputs are added to a scope using scope.addinput() and
 * the simulation starts to play.
 * @param {Scope=} scope - the circuit we want to simulate
 * @param {boolean} resetNodes - boolean to reset all nodes
 * @category engine
 */
export function play(scope: Scope | any = globalScope, resetNodes: boolean = false) {
  if (errorDetected) return; // Don't simulate until error is fixed
  if (loading === true) return; // Don't simulate until loaded

  simulationArea.simulationQueue.reset();
  plotArea.setExecutionTime(); // Waveform thing
  resetNodeHighlights(scope);
  // Reset Nodes if required
  if (resetNodes || forceResetNodes) {
    scope.reset();
    simulationArea.simulationQueue.reset();
    forceResetNodesSet(false);
  }

  // To store set of Nodes that have shown contention but kept temporarily
  simulationArea.contentionPending = new ContentionPendingData();
  // add inputs to the simulation queue
  scope.addInputs();
  // to check if we have infinite loop in circuit
  let stepCount = 0;
  let elem;
  while (!simulationArea.simulationQueue.isEmpty()) {
    if (errorDetected) {
      simulationArea.simulationQueue.reset();
      return;
    }
    elem = simulationArea.simulationQueue.pop();

    if ("resolve" in elem && typeof elem.resolve === "function") {
      elem.resolve();
    }

    stepCount++;
    if (stepCount > 1000000) {
      // Cyclic or infinite Circuit Detection
      showError("Simulation Stack limit exceeded: maybe due to cyclic paths or contention");
      forceResetNodesSet(true);
    }
  }
  // Check for Contentions
  if (simulationArea.contentionPending.size() > 0) {
    for (const [ourNode, theirNode] of simulationArea.contentionPending.nodes()) {
      if ("highlighted" in ourNode) ourNode.highlighted = true;
      if ("highlighted" in theirNode) theirNode.highlighted = true;
    }

    forceResetNodesSet(true);
    showError(
      "Contention Error: One or more bus contentions in the circuit (check highlighted nodes)",
    );
  }
}

export function resetNodeHighlights(scope: Scope | any) {
  for (const node of scope.allNodes) node.highlighted = false;
}

/**
 * Function to check for any UI update, it is throttled by time
 * @param {number=} count - this is used to force update
 * @param {number=} time - the time throttling parameter
 * @param {function} fn - function to run before updating UI
 * @category engine
 */
export function scheduleUpdate(count: number = 0, time: number = 100, fn: any = undefined) {
  if (lightMode) time *= 5;
  var updateFn = layoutModeGet() ? layoutUpdate : update;
  if (count) {
    // Force update
    updateFn();
    for (let i = 0; i < count; i++) {
      setTimeout(updateFn, 10 + 50 * i);
    }
  }
  if (willBeUpdated) return; // Throttling
  willBeUpdatedSet(true);
  // Call a function before update ..
  if (fn) {
    setTimeout(() => {
      fn();
      updateFn();
    }, time);
  } else setTimeout(updateFn, time);
}

/**
 * fn that calls update on everything else. If any change
 * is there, it resolves the circuit and draws it again.
 * Also updates simulations, selection, minimap, resolves
 * circuit and redraws canvas if required.
 * @param {Scope=} scope - the circuit to be updated
 * @param {boolean=} updateEverything - if true we update the wires, nodes and modules
 * @category engine
 */
export function update(scope: Scope | any = globalScope, updateEverything: boolean = false) {
  willBeUpdatedSet(false);
  if (loading === true || layoutModeGet()) return;
  var updated = false;
  simulationArea.hover = undefined;
  // Update wires
  if (wireToBeChecked || updateEverything) {
    if (wireToBeChecked === 2) wireToBeChecked = 0; // this required due to timing issues
    else wireToBeChecked++;
    // WHY IS THIS REQUIRED ???? we are checking inside wire ALSO
    // Idea: we can just call length again instead of doing it during loop.
    var prevLength = scope.wires.length;
    for (let i = 0; i < scope.wires.length; i++) {
      scope.wires[i].checkConnections();
      if (scope.wires.length !== prevLength) {
        prevLength--;
        i--;
      }
    }
    scheduleUpdate();
  }
  // Update subcircuits
  if (updateSubcircuit || updateEverything) {
    for (let i = 0; i < scope.SubCircuit.length; i++) {
      scope.SubCircuit[i].reset();
    }
    updateSubcircuitSet(false);
  }
  // Update UI position
  if (updatePosition || updateEverything) {
    // Defer claiming group drag until pointer moves so clicks on elements inside the box still work
    tryStartSelectionBoxDrag(scope);
    for (let i = 0; i < updateOrder.length; i++) {
      for (let j = 0; j < (scope as any)[updateOrder[i]].length; j++) {
        const elementUpdated = Boolean((scope as any)[updateOrder[i]][j].update());
        updated = updated || elementUpdated;
      }
    }
  }

  // Hover fallback
  if (!simulationArea.hover) {
    for (let i = 0; i < scope.wires.length; i++) {
      if (scope.wires[i].checkWithin(simulationArea.mouseX, simulationArea.mouseY)) {
        simulationArea.hover = scope.wires[i];
        break;
      }
    }
  }

  // Updates multiple objectselections and panes window
  if (updatePosition || updateEverything) {
    updateSelectionsAndPane(scope);
  }
  // Update MiniMap
  if (
    !embed &&
    simulationArea.mouseDown &&
    simulationArea.lastSelected &&
    simulationArea.lastSelected !== globalScope.root
  ) {
    if (!lightMode) {
      // Fade out miniMap using native CSS transition
      const miniMapEl = document.getElementById("miniMap");
      if (miniMapEl) {
        miniMapEl.style.transition = "opacity 0.2s";
        miniMapEl.style.opacity = "0";
        setTimeout(() => {
          miniMapEl.style.display = "none";
          miniMapEl.style.opacity = "1";
        }, 200);
      }
    }
  }
  // Run simulation
  if (updateSimulation) {
    play();
  }
  // Show properties of selected element
  if (!embed && prevPropertyObjGet() !== simulationArea.lastSelected) {
    if (simulationArea.lastSelected && simulationArea.lastSelected.objectType !== "Wire") {
      // ideas: why show properties of project in Nodes but not wires?
      showProperties(simulationArea.lastSelected);
    } else {
      // hideProperties();
    }
  }
  // Draw, render everything
  if (updateCanvas) {
    renderCanvas(scope);
  }
  updateSimulationSet(false);
  updateCanvas = false;
  updatePositionSet(false);
}
