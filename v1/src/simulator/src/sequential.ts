import { ref } from "vue";
import { simulationArea } from "./simulationArea";

/** Reactive copy of simulationArea.clockEnabled (default true) for the Properties panel. Update it only through changeClockEnable. */
export const clockEnabled = ref(true);

/**
 * a global function as a helper for simulationArea.changeClockEnable
 * @category sequential
 * @param val - boolean value to enable/disable clock
 */
export function changeClockEnable(val: boolean): void {
  simulationArea.clockEnabled = val;
  clockEnabled.value = val;
}
