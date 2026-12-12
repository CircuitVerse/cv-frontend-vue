import { ref } from "vue";
import { changeScale } from "../canvasApi";
import { gridUpdateSet, scheduleUpdate, updateCanvasSet } from "../engine";
import { layoutModeGet } from "../layoutMode";

function getEffectiveDpr(): number {
  const rawDpr = typeof DPR === "number" ? DPR : window.devicePixelRatio || 1;
  return typeof lightMode !== "undefined" && lightMode ? 1 : rawDpr;
}

export function getMaxZoomLevel(dpr: number = getEffectiveDpr()): number {
  return Math.max(0, Math.round((4 * dpr - 0.5) * 10));
}

export const zoomLevel = ref(5);
export const maxZoomLevel = ref(35);
let curLevel = 5;

export function getCurLevel(): number {
  return curLevel;
}

export function setCurLevel(value: number): void {
  curLevel = value;
}

/**
 * Synchronizes the zoom slider UI and internal level with current canvas scale
 * without triggering a canvas rescale.
 */
export function syncZoomSlider(): void {
  if (layoutModeGet()) return;
  syncLevelFromScale();
}

/**
 * Synchronizes zoomLevel and curLevel to match the current canvas scale.
 * Unlike syncZoomSlider, this always runs — even in layout mode — so the
 * wheel path stays accurate after the layout-mode guard would otherwise skip it.
 */
export function syncLevelFromScale(): void {
  const dpr = getEffectiveDpr();
  const maxLevel = getMaxZoomLevel(dpr);
  maxZoomLevel.value = maxLevel;
  const scale = typeof globalScope !== "undefined" ? globalScope.scale : dpr;
  const computedLevel = Math.max(0, Math.min(maxLevel, Math.round((scale - 0.5) * 10)));
  zoomLevel.value = computedLevel;
  curLevel = computedLevel;
}
(window as Window & { syncLevelFromScale?: () => void }).syncLevelFromScale = syncLevelFromScale;

export function increment(): void {
  syncLevelFromScale();
  const dpr = getEffectiveDpr();
  const maxLevel = getMaxZoomLevel(dpr);
  maxZoomLevel.value = maxLevel;
  const maxScale = 4 * dpr;
  if (zoomLevel.value < maxLevel || globalScope.scale < maxScale) {
    const targetLevel = Math.min(maxLevel, zoomLevel.value + 1);
    const changeInScale = zoomLevel.value < maxLevel ? targetLevel - curLevel : 1;
    zoomLevel.value = targetLevel;
    updateCanvasSet(true);
    changeScale(changeInScale * 0.1, "zoomButton", "zoomButton", 3);
    gridUpdateSet(true);
    syncLevelFromScale();
  }
}

export function decrement(): void {
  syncLevelFromScale();
  if (zoomLevel.value > 0 || globalScope.scale > 0.5) {
    const targetLevel = Math.max(0, zoomLevel.value - 1);
    const changeInScale = zoomLevel.value > 0 ? targetLevel - curLevel : -1;
    zoomLevel.value = targetLevel;
    updateCanvasSet(true);
    changeScale(changeInScale * 0.1, "zoomButton", "zoomButton", 3);
    gridUpdateSet(true);
    syncLevelFromScale();
  }
}

/**
 * Changes zoom level by the given direction.
 * @param direction - 1 to zoom in, -1 to zoom out
 */
export function zoomBy(direction: 1 | -1): void {
  const canZoom = direction === 1 ? globalScope.scale < 4 * DPR : globalScope.scale > 0.5;
  if (canZoom) {
    changeScale(direction * 0.1 * DPR);
  }
  gridUpdateSet(true);
  scheduleUpdate();
}

export const ZoomIn = () => zoomBy(1);
export const ZoomOut = () => zoomBy(-1);
