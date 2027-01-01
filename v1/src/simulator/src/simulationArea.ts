import { ref } from "vue";
import { EventQueue } from "./eventQueue";
import { SimulationArea } from "./interface/simulationArea";
import { clockTick } from "./utils";
import ContentionPendingData from "./contention";

export const clockTime = ref(500);

const simulationArea: SimulationArea = {
  canvas: document.getElementById("simulationArea") as HTMLCanvasElement,
  context: null,
  selected: false,
  hover: false,
  clockState: 0,
  clockEnabled: true,
  lastSelected: null,
  stack: [],
  prevScale: 0,
  oldx: 0,
  oldy: 0,
  objectList: [],
  maxHeight: 0,
  maxWidth: 0,
  minHeight: 0,
  minWidth: 0,
  multipleObjectSelections: [],
  copyList: [],
  shiftDown: false,
  controlDown: false,
  timePeriod: 500,
  mouseX: 0,
  mouseY: 0,
  mouseDownX: 0,
  mouseDownY: 0,
  mouseRawX: 0,
  mouseRawY: 0,
  mouseDownRawX: 0,
  mouseDownRawY: 0,
  simulationQueue: new EventQueue(10000),
  clickCount: 0,
  lock: "unlocked",
  mouseDown: false,
  ClockInterval: null,
  touch: false,
  contentionPending: new ContentionPendingData(),

  timer() {
    const _clickTimer = setTimeout(() => {
      simulationArea.clickCount = 0;
    }, 600);
  },
  setup() {
    this.canvas = document.getElementById("simulationArea") as HTMLCanvasElement;
    this.canvas.width = width;
    this.canvas.height = height;
    this.simulationQueue = new EventQueue(10000);
    this.context = this.canvas.getContext("2d")!;
    simulationArea.changeClockTime(simulationArea.timePeriod);
    this.mouseDown = false;
  },
  changeClockTime(t: number) {
    const time = Number(t);
    if (!Number.isFinite(time) || time < 50 || time > 2147483647) {
      return;
    }
    if (time === simulationArea.timePeriod && simulationArea.ClockInterval != null) {
      return;
    }
    if (simulationArea.ClockInterval != null) {
      clearInterval(simulationArea.ClockInterval);
    }
    const changed = time !== simulationArea.timePeriod;
    simulationArea.timePeriod = time;
    clockTime.value = time;
    simulationArea.ClockInterval = setInterval(clockTick, time);
    // let the UI show the new period
    if (changed) {
      window.dispatchEvent(new Event("clockPeriodChanged"));
    }
  },
  clear() {
    if (!this.context) {
      return;
    }
    this.context.clearRect(0, 0, this.canvas.width, this.canvas.height);
  },
};
export { simulationArea };
export const { changeClockTime } = simulationArea;
