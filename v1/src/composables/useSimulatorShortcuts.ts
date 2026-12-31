import { onMounted, onUnmounted } from "vue";
import {
  handleSimulatorKeyDown,
  handleSimulatorKeyUp,
  handleSimulatorVisibilityChange,
  handleSimulatorWindowBlur,
} from "#/simulator/src/commands/keyboard";

/**
 * Binds the simulator's global keyboard shortcuts (undo/redo, zoom, delete,
 * select-all, per-element keys, ...) and focus-loss modifier resets to
 * `window` / `document` for the lifetime of the calling component.
 */
export function useSimulatorShortcuts(): void {
  onMounted(() => {
    // keydown is captured so element key handlers win over other listeners
    window.addEventListener("keydown", handleSimulatorKeyDown, true);
    window.addEventListener("keyup", handleSimulatorKeyUp);
    window.addEventListener("blur", handleSimulatorWindowBlur);
    document.addEventListener("visibilitychange", handleSimulatorVisibilityChange);
  });

  onUnmounted(() => {
    window.removeEventListener("keydown", handleSimulatorKeyDown, true);
    window.removeEventListener("keyup", handleSimulatorKeyUp);
    window.removeEventListener("blur", handleSimulatorWindowBlur);
    document.removeEventListener("visibilitychange", handleSimulatorVisibilityChange);
  });
}
