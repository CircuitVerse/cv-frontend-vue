/* eslint-disable no-param-reassign */
import { backgroundArea } from "./backgroundArea";
import { simulationArea } from "./simulationArea";
import miniMapArea, { removeMiniMap, updatelastMinimapShown } from "./minimap";
import { colors } from "./themer/themer";
import { updateOrder } from "./metadata";

var unit = 10;

export function findDimensions(scope: any = globalScope) {
  var totalObjects = 0;
  let minWidth: number | undefined;
  let maxWidth: number | undefined;
  let minHeight: number | undefined;
  let maxHeight: number | undefined;
  for (var i = 0; i < updateOrder.length; i++) {
    if (updateOrder[i] !== "wires") {
      for (var j = 0; j < scope[updateOrder[i]].length; j++) {
        totalObjects += 1;
        var obj = scope[updateOrder[i]][j];
        if (totalObjects === 1) {
          minWidth = obj.absX();
          minHeight = obj.absY();
          maxWidth = obj.absX();
          maxHeight = obj.absY();
        }
        if (obj.objectType !== "Node") {
          if (minHeight === undefined || obj.y - obj.upDimensionY < minHeight) {
            minHeight = obj.y - obj.upDimensionY;
          }
          if (maxHeight === undefined || obj.y + obj.downDimensionY > maxHeight) {
            maxHeight = obj.y + obj.downDimensionY;
          }
          if (minWidth === undefined || obj.x - obj.leftDimensionX < minWidth) {
            minWidth = obj.x - obj.leftDimensionX;
          }
          if (maxWidth === undefined || obj.x + obj.rightDimensionX > maxWidth) {
            maxWidth = obj.x + obj.rightDimensionX;
          }
        } else {
          if (minHeight === undefined || obj.absY() < minHeight) {
            minHeight = obj.absY();
          }
          if (maxHeight === undefined || obj.absY() > maxHeight) {
            maxHeight = obj.absY();
          }
          if (minWidth === undefined || obj.absX() < minWidth) {
            minWidth = obj.absX();
          }
          if (maxWidth === undefined || obj.absX() > maxWidth) {
            maxWidth = obj.absX();
          }
        }
      }
    }
  }
  simulationArea.minWidth = minWidth;
  simulationArea.maxWidth = maxWidth;
  simulationArea.minHeight = minHeight;
  simulationArea.maxHeight = maxHeight;
  simulationArea.objectList = updateOrder;
}

/**
 * Creates a derived scope object containing only the selected elements.
 * This scoped object mirrors the engine's updateOrder structure and is
 * used to compute bounding dimensions without mutating global state.
 */
function buildSelectionScope(selectedElements: any[]): { [key: string]: any[] } {
  const scope: { [key: string]: any[] } = {};

  updateOrder.forEach((type) => {
    scope[type] = [];
  });

  selectedElements.forEach((el) => {
    updateOrder.forEach((type) => {
      if (Array.isArray((globalScope as any)[type]) && (globalScope as any)[type].includes(el)) {
        scope[type].push(el);
      }
    });
  });

  return scope;
}

/**
 * Fits the viewport to the bounding box of the given selection.
 * - Uses a derived scope so global circuit state is not mutated
 * - Falls back to Reset View behavior when selection is empty
 * - Viewport-only operation (no simulation logic affected)
 */
export function fitToSelection(selected: any[]) {
  if (!selected || selected.length === 0) {
    globalScope.centerFocus(false);
    return;
  }

  const selectionScope = buildSelectionScope(selected);

  // Compute bounds ONLY for selected elements
  findDimensions(selectionScope);

  // Guard: wire-only or invalid bounds → fallback to Reset View
  if (
    simulationArea.minWidth === undefined ||
    simulationArea.maxWidth === undefined ||
    simulationArea.minHeight === undefined ||
    simulationArea.maxHeight === undefined
  ) {
    globalScope.centerFocus(false);
    return;
  }

  // Let engine handle centering + zoom (preserve selection bounds)
  globalScope.centerFocus(true, 4 * DPR, true);
}

export const SELECTION_BOX_PADDING = 10;

/**
 * Checks whether a canvas-coordinate point falls inside the padded bounding box
 * of the given selected elements.
 */
export function isPointInSelectionBounds(x: number, y: number, elements: any[]): boolean {
  const bounds = getSelectionBounds(elements);
  if (!bounds) return false;
  return (
    x >= bounds.minX - SELECTION_BOX_PADDING &&
    x <= bounds.maxX + SELECTION_BOX_PADDING &&
    y >= bounds.minY - SELECTION_BOX_PADDING &&
    y <= bounds.maxY + SELECTION_BOX_PADDING
  );
}

/**
 * Computes the bounding box of the given selected elements in canvas coordinates
 * without mutating `simulationArea` dimension globals.
 */
export function getSelectionBounds(
  elements: any[],
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (!elements || elements.length === 0) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const obj of elements) {
    if (!obj) continue;
    if (obj.objectType === "Node") {
      const x = obj.absX();
      const y = obj.absY();
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    } else if (obj.objectType !== "Wire") {
      let left = obj.leftDimensionX ?? 0;
      let right = obj.rightDimensionX ?? 0;
      let up = obj.upDimensionY ?? 0;
      let down = obj.downDimensionY ?? 0;
      if (!obj.directionFixed && !obj.overrideDirectionRotation) {
        if (obj.direction === "LEFT") {
          [left, right] = [right, left];
        } else if (obj.direction === "DOWN") {
          [left, right, up, down] = [down, up, left, right];
        } else if (obj.direction === "UP") {
          [left, right, up, down] = [down, up, right, left];
        }
      }
      minX = Math.min(minX, obj.x - left);
      maxX = Math.max(maxX, obj.x + right);
      minY = Math.min(minY, obj.y - up);
      maxY = Math.max(maxY, obj.y + down);
      if (Array.isArray(obj.nodeList)) {
        for (const node of obj.nodeList) {
          minX = Math.min(minX, node.absX());
          maxX = Math.max(maxX, node.absX());
          minY = Math.min(minY, node.absY());
          maxY = Math.max(maxY, node.absY());
        }
      }
    }
  }

  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

// Function used to change the zoom level wrt to a point
// fn to change scale (zoom) - It also shifts origin so that the position
// of the object in focus doesn't change
export function changeScale(delta: number, xx?: any, yy?: any, method: number = 1) {
  // method = 3/2 - Zoom wrt center of screen
  // method = 1 - Zoom wrt position of mouse
  // Otherwise zoom wrt to selected object

  if (method === 3) {
    xx = (width / 2 - globalScope.ox) / globalScope.scale;
    yy = (height / 2 - globalScope.oy) / globalScope.scale;
  } else if (xx === undefined || yy === undefined || xx === "zoomButton" || yy === "zoomButton") {
    if (
      simulationArea.lastSelected &&
      simulationArea.lastSelected.objectType !== "Wire" &&
      "x" in simulationArea.lastSelected &&
      "y" in simulationArea.lastSelected
    ) {
      // selected object
      xx = simulationArea.lastSelected.x;
      yy = simulationArea.lastSelected.y;
    } else {
      // mouse location
      // eslint-disable-next-line no-lonely-if
      if (method === 1) {
        xx = simulationArea.mouseX;
        yy = simulationArea.mouseY;
      } else if (method === 2) {
        xx = (width / 2 - globalScope.ox) / globalScope.scale;
        yy = (height / 2 - globalScope.oy) / globalScope.scale;
      }
    }
  }

  var oldScale = globalScope.scale;
  globalScope.scale = Math.max(0.5, Math.min(4 * DPR, globalScope.scale + delta));
  globalScope.scale = Math.round(globalScope.scale * 10) / 10;
  globalScope.ox -= Math.round(xx * (globalScope.scale - oldScale)); // Shift accordingly, so that we zoom wrt to the selected point
  globalScope.oy -= Math.round(yy * (globalScope.scale - oldScale));
  // dots(true,false);

  // MiniMap
  if (!embed && !lightMode) {
    findDimensions(globalScope);
    miniMapArea.setup();
    const miniMap = document.querySelector("#miniMap") as HTMLElement | null;
    if (miniMap) miniMap.style.display = "block";
    updatelastMinimapShown();
    if (miniMap) miniMap.style.display = "block";
    setTimeout(removeMiniMap, 2000);
  }
}
// fn to draw Dots on screen
// the function is called only when the zoom level or size of screen changes.
// Otherwise for normal panning, the canvas itself is moved to give the illusion of movement

export function dots(dots = true, transparentBackground = false, force = false) {
  const scale = unit * globalScope.scale;
  const ox = globalScope.ox % scale; // offset
  const oy = globalScope.oy % scale; // offset

  const backgroundCtx = backgroundArea.context;
  const backgroundCanvas = backgroundArea.canvas;
  if (!backgroundCtx || !backgroundCanvas) return;

  const canvasWidth = backgroundCanvas.width; // max X distance
  const canvasHeight = backgroundCanvas.height; // max Y distance

  backgroundCanvas.style.left = `${(ox - scale) / DPR}px`; // adjust left position of canvas
  backgroundCanvas.style.top = `${(oy - scale) / DPR}px`; // adjust top position of canvas

  if (globalScope.scale === simulationArea.prevScale && !force) return;

  simulationArea.prevScale = globalScope.scale; // set the previous scale to current scale

  backgroundCtx.beginPath();
  backgroundArea.clear();

  if (!transparentBackground) {
    backgroundCtx.fillStyle = colors["canvas_fill"];
    backgroundCtx.fillRect(0, 0, canvasWidth, canvasHeight);
  }

  if (dots) {
    const radius = scale / 10;
    backgroundCtx.fillStyle = colors["dot_fill"];
    backgroundCtx.beginPath();
    for (let i = 0; i < canvasWidth; i += scale) {
      for (let j = 0; j < canvasHeight; j += scale) {
        backgroundCtx.moveTo(i + radius, j);
        backgroundCtx.arc(i, j, radius, 0, Math.PI * 2);
      }
    }
    backgroundCtx.fill();
    backgroundCtx.beginPath();
  }

  backgroundCtx.strokeStyle = colors["canvas_stroke"];
  backgroundCtx.lineWidth = 1;

  if (!embed) {
    const correction = 0.5 * (backgroundCtx.lineWidth % 2);
    for (let i = 0; i < canvasWidth; i += scale) {
      backgroundCtx.moveTo(Math.round(i + correction) - correction, 0);
      backgroundCtx.lineTo(Math.round(i + correction) - correction, canvasHeight);
    }
    for (let j = 0; j < canvasHeight; j += scale) {
      backgroundCtx.moveTo(0, Math.round(j + correction) - correction);
      backgroundCtx.lineTo(canvasWidth, Math.round(j + correction) - correction);
    }
    backgroundCtx.stroke();
  }

  // Old Code
  // function drawPixel(x, y, r, g, b, a) {
  //     var index = (x + y * canvasWidth) * 4;
  //     canvasData.data[index + 0] = r;
  //     canvasData.data[index + 1] = g;
  //     canvasData.data[index + 2] = b;
  //     canvasData.data[index + 3] = a;
  // }
  // if (dots) {
  //     var canvasData = ctx.getImageData(0, 0, canvasWidth, canvasHeight);
  //
  //
  //
  //     for (var i = 0 + ox; i < canvasWidth; i += scale)
  //         for (var j = 0 + oy; j < canvasHeight; j += scale)
  //             drawPixel(i, j, 0, 0, 0, 255);
  //     ctx.putImageData(canvasData, 0, 0);
  // }
}

// Helper canvas API starts here
// All canvas functions are wrt to a center point (xx,yy),
// direction is used to abstract rotation of everything by a certain angle
// Possible values for direction = "RIGHT" (default), "LEFT", "UP", "DOWN"

export function bezierCurveTo(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  xx: number,
  yy: number,
  dir: string,
) {
  [x1, y1] = rotate(x1, y1, dir);
  [x2, y2] = rotate(x2, y2, dir);
  [x3, y3] = rotate(x3, y3, dir);
  var { ox } = globalScope;
  var { oy } = globalScope;
  x1 *= globalScope.scale;
  y1 *= globalScope.scale;
  x2 *= globalScope.scale;
  y2 *= globalScope.scale;
  x3 *= globalScope.scale;
  y3 *= globalScope.scale;
  xx *= globalScope.scale;
  yy *= globalScope.scale;
  var ctx = simulationArea.context;
  if (!ctx) return;
  ctx.bezierCurveTo(
    Math.round(xx + ox + x1),
    Math.round(yy + oy + y1),
    Math.round(xx + ox + x2),
    Math.round(yy + oy + y2),
    Math.round(xx + ox + x3),
    Math.round(yy + oy + y3),
  );
}

export function moveTo(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  xx: number,
  yy: number,
  dir: string,
  bypass: boolean = false,
) {
  var correction = 0.5 * (ctx.lineWidth % 2);
  let newX;
  let newY;
  [newX, newY] = rotate(x1, y1, dir);
  newX *= globalScope.scale;
  newY *= globalScope.scale;
  xx *= globalScope.scale;
  yy *= globalScope.scale;
  if (bypass) {
    ctx.moveTo(Math.round(xx + globalScope.ox + newX), Math.round(yy + globalScope.oy + newY));
  } else {
    ctx.moveTo(
      Math.round(xx + globalScope.ox + newX - correction) + correction,
      Math.round(yy + globalScope.oy + newY - correction) + correction,
    );
  }
}

export function lineTo(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  xx: number,
  yy: number,
  dir: string,
) {
  let newX;
  let newY;

  var correction = 0.5 * (ctx.lineWidth % 2);
  [newX, newY] = rotate(x1, y1, dir);
  newX *= globalScope.scale;
  newY *= globalScope.scale;
  xx *= globalScope.scale;
  yy *= globalScope.scale;
  ctx.lineTo(
    Math.round(xx + globalScope.ox + newX - correction) + correction,
    Math.round(yy + globalScope.oy + newY - correction) + correction,
  );
}

export function arc(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  radius: number,
  start: number,
  stop: number,
  xx: number,
  yy: number,
  dir: string,
) {
  // ox-x of origin, xx- x of element , sx - shift in x from element
  let Sx;
  let Sy;
  let newStart;
  let newStop;
  let counterClock;
  var correction = 0.5 * (ctx.lineWidth % 2);
  [Sx, Sy] = rotate(sx, sy, dir);
  Sx *= globalScope.scale;
  Sy *= globalScope.scale;
  xx *= globalScope.scale;
  yy *= globalScope.scale;
  radius *= globalScope.scale;
  [newStart, newStop, counterClock] = rotateAngle(start, stop, dir);
  ctx.arc(
    Math.round(xx + globalScope.ox + Sx + correction) - correction,
    Math.round(yy + globalScope.oy + Sy + correction) - correction,
    Math.round(radius),
    newStart,
    newStop,
    counterClock,
  );
}

export function arc2(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  radius: number,
  start: number,
  stop: number,
  xx: number,
  yy: number,
  dir: string,
) {
  // ox-x of origin, xx- x of element , sx - shift in x from element
  let Sx;
  let Sy;
  let newStart;
  let newStop;
  let counterClock;
  var correction = 0.5 * (ctx.lineWidth % 2);
  [Sx, Sy] = rotate(sx, sy, dir);
  Sx *= globalScope.scale;
  Sy *= globalScope.scale;
  xx *= globalScope.scale;
  yy *= globalScope.scale;
  radius *= globalScope.scale;
  [newStart, newStop, counterClock] = rotateAngle(start, stop, dir);
  var pi = 0;
  if (counterClock) {
    pi = Math.PI;
  }
  ctx.arc(
    Math.round(xx + globalScope.ox + Sx + correction) - correction,
    Math.round(yy + globalScope.oy + Sy + correction) - correction,
    Math.round(radius),
    newStart + pi,
    newStop + pi,
  );
}

export function drawCircle2(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  radius: number,
  xx: number,
  yy: number,
  dir: string,
) {
  // ox-x of origin, xx- x of element , sx - shift in x from element
  let Sx;
  let Sy;
  [Sx, Sy] = rotate(sx, sy, dir);
  Sx *= globalScope.scale;
  Sy *= globalScope.scale;
  xx *= globalScope.scale;
  yy *= globalScope.scale;
  radius *= globalScope.scale;
  ctx.arc(
    Math.round(xx + globalScope.ox + Sx),
    Math.round(yy + globalScope.oy + Sy),
    Math.round(radius),
    0,
    2 * Math.PI,
  );
}

export function rect(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
) {
  var correction = 0.5 * (ctx.lineWidth % 2);
  x1 *= globalScope.scale;
  y1 *= globalScope.scale;
  x2 *= globalScope.scale;
  y2 *= globalScope.scale;
  ctx.rect(
    Math.round(globalScope.ox + x1 - correction) + correction,
    Math.round(globalScope.oy + y1 - correction) + correction,
    Math.round(x2),
    Math.round(y2),
  );
}

export function drawImage(
  ctx: CanvasRenderingContext2D,
  img: any,
  x1: number,
  y1: number,
  w_canvas: number,
  h_canvas: number,
) {
  x1 *= globalScope.scale;
  y1 *= globalScope.scale;
  x1 += globalScope.ox;
  y1 += globalScope.oy;

  w_canvas *= globalScope.scale;
  h_canvas *= globalScope.scale;
  ctx.drawImage(img, x1, y1, w_canvas, h_canvas);
}

export function rect2(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  xx: number,
  yy: number,
  dir: string = "RIGHT",
) {
  var correction = 0.5 * (ctx.lineWidth % 2);
  [x1, y1] = rotate(x1, y1, dir);
  [x2, y2] = rotate(x2, y2, dir);
  x1 *= globalScope.scale;
  y1 *= globalScope.scale;
  x2 *= globalScope.scale;
  y2 *= globalScope.scale;
  xx *= globalScope.scale;
  yy *= globalScope.scale;
  ctx.rect(
    Math.round(globalScope.ox + xx + x1 - correction) + correction,
    Math.round(globalScope.oy + yy + y1 - correction) + correction,
    Math.round(x2),
    Math.round(y2),
  );
}

export function rotate(x1: number, y1: number, dir: string) {
  if (dir === "LEFT") {
    return [-x1, y1];
  }
  if (dir === "DOWN") {
    return [y1, x1];
  }
  if (dir === "UP") {
    return [y1, -x1];
  }
  return [x1, y1];
}

export function correctWidth(w: any) {
  return Math.max(1, Math.round(w * globalScope.scale));
}

function rotateAngle(start: number, stop: number, dir: string): [number, number, boolean] {
  if (dir === "LEFT") {
    return [start, stop, true];
  }
  if (dir === "DOWN") {
    return [start - Math.PI / 2, stop - Math.PI / 2, true];
  }
  if (dir === "UP") {
    return [start - Math.PI / 2, stop - Math.PI / 2, false];
  }
  return [start, stop, false];
}

export function drawLine(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  width: number,
) {
  x1 *= globalScope.scale;
  y1 *= globalScope.scale;
  x2 *= globalScope.scale;
  y2 *= globalScope.scale;
  ctx.beginPath();
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  ctx.lineWidth = correctWidth(width); //* globalScope.scale;
  var correction = 0.5 * (ctx.lineWidth % 2);
  var hCorrection = 0;
  var vCorrection = 0;
  if (y1 === y2) vCorrection = correction;
  if (x1 === x2) hCorrection = correction;
  ctx.moveTo(
    Math.round(x1 + globalScope.ox + hCorrection) - hCorrection,
    Math.round(y1 + globalScope.oy + vCorrection) - vCorrection,
  );
  ctx.lineTo(
    Math.round(x2 + globalScope.ox + hCorrection) - hCorrection,
    Math.round(y2 + globalScope.oy + vCorrection) - vCorrection,
  );
  ctx.stroke();
}

// Checks if string color is a valid color using a hack
export function validColor(color: string) {
  let newDiv = document.createElement("div");
  newDiv.style.border = `1px solid ${color}`;
  return newDiv.style.borderColor !== "";
}

// Helper function to color "RED" to RGBA
export function colorToRGBA(color: string) {
  var cvs;
  var ctx;
  cvs = document.createElement("canvas");
  cvs.height = 1;
  cvs.width = 1;
  ctx = cvs.getContext("2d");
  if (!ctx) return new Uint8ClampedArray(4);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  return ctx.getImageData(0, 0, 1, 1).data;
}

export function drawCircle(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  r: number,
  color: string,
) {
  x1 *= globalScope.scale;
  y1 *= globalScope.scale;
  ctx.beginPath();
  ctx.fillStyle = color;
  ctx.arc(
    Math.round(x1 + globalScope.ox),
    Math.round(y1 + globalScope.oy),
    Math.round(r * globalScope.scale),
    0,
    Math.PI * 2,
    false,
  );
  ctx.closePath();
  ctx.fill();
}

// To show message like values, node name etc
export function canvasMessage(
  ctx: CanvasRenderingContext2D,
  str: any,
  x1: number,
  y1: number,
  fontSize: number = 10,
) {
  if (!str || !str.length) return;

  ctx.font = `${Math.round(fontSize * globalScope.scale)}px Raleway`;
  ctx.textAlign = "center";
  var width = ctx.measureText(str).width / globalScope.scale + 8;
  var height = 13;
  ctx.strokeStyle = "black";
  ctx.lineWidth = correctWidth(1);
  ctx.fillStyle = "yellow";
  ctx.save();
  ctx.beginPath();
  rect(ctx, x1 - width / 2, y1 - height / 2 - 3, width, height);
  ctx.shadowColor = "#999";
  ctx.shadowBlur = 10;
  ctx.shadowOffsetX = 3;
  ctx.shadowOffsetY = 3;
  ctx.stroke();
  ctx.fill();
  ctx.restore();
  x1 *= globalScope.scale;
  y1 *= globalScope.scale;
  ctx.beginPath();
  ctx.fillStyle = "black";
  ctx.fillText(str, Math.round(x1 + globalScope.ox), Math.round(y1 + globalScope.oy));
  ctx.fill();
}

export function fillText(
  ctx: CanvasRenderingContext2D,
  str: any,
  x1: number,
  y1: number,
  fontSize: number = 20,
) {
  x1 *= globalScope.scale;
  y1 *= globalScope.scale;
  ctx.font = `${Math.round(fontSize * globalScope.scale)}px Raleway`;
  ctx.fillText(str, Math.round(x1 + globalScope.ox), Math.round(y1 + globalScope.oy));
}

export function fillText2(
  ctx: CanvasRenderingContext2D,
  str: any,
  x1: number,
  y1: number,
  xx: number,
  yy: number,
  dir: string,
) {
  var angle: Record<string, number> = {
    RIGHT: 0,
    LEFT: 0,
    DOWN: Math.PI / 2,
    UP: -Math.PI / 2,
  };
  x1 *= globalScope.scale;
  y1 *= globalScope.scale;
  [x1, y1] = rotate(x1, y1, dir);
  xx *= globalScope.scale;
  yy *= globalScope.scale;

  ctx.font = `${Math.round(14 * globalScope.scale)}px Raleway`;
  ctx.save();
  ctx.translate(Math.round(xx + x1 + globalScope.ox), Math.round(yy + y1 + globalScope.oy));
  ctx.rotate(angle[dir]);
  ctx.textAlign = "center";
  ctx.fillText(str, 0, Math.round(4 * globalScope.scale));
  ctx.restore();
}

export function fillText4(
  ctx: CanvasRenderingContext2D,
  str: string,
  x1: number,
  y1: number,
  xx: number,
  yy: number,
  dir: string,
  fontSize: number = 14,
  textAlign: CanvasTextAlign = "center",
) {
  x1 *= globalScope.scale;
  y1 *= globalScope.scale;
  [x1, y1] = rotate(x1, y1, dir);
  xx *= globalScope.scale;
  yy *= globalScope.scale;

  ctx.font = `${Math.round(fontSize * globalScope.scale)}px Raleway`;
  // ctx.font = 20+"px Raleway";
  ctx.textAlign = textAlign;
  ctx.fillText(
    str,
    xx + x1 + globalScope.ox,
    yy + y1 + globalScope.oy + Math.round((fontSize / 3) * globalScope.scale),
  );
}

export function fillText3(
  ctx: CanvasRenderingContext2D,
  str: string,
  x1: number,
  y1: number,
  xx: number = 0,
  yy: number = 0,
  fontSize: number = 14,
  font: string = "Raleway",
  textAlign: CanvasTextAlign = "center",
) {
  x1 *= globalScope.scale;
  y1 *= globalScope.scale;
  xx *= globalScope.scale;
  yy *= globalScope.scale;

  ctx.font = `${Math.round(fontSize * globalScope.scale)}px ${font}`;
  ctx.textAlign = textAlign;
  ctx.fillText(str, Math.round(xx + x1 + globalScope.ox), Math.round(yy + y1 + globalScope.oy));
}

export const oppositeDirection = {
  RIGHT: "LEFT",
  LEFT: "RIGHT",
  DOWN: "UP",
  UP: "DOWN",
};
export const fixDirection = {
  right: "LEFT",
  left: "RIGHT",
  down: "UP",
  up: "DOWN",
  LEFT: "LEFT",
  RIGHT: "RIGHT",
  UP: "UP",
  DOWN: "DOWN",
};
