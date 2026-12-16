import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createRouter, createWebHistory } from "vue-router";
import i18n from "#/locales/i18n";
import vuetify from "#/plugins/vuetify";
import { routes } from "#/router";
import simulator from "#/pages/simulator.vue";
import { simulationArea } from "#/simulator/src/simulationArea";
import { objectSelectionSet } from "#/simulator/src/engine";
import { useSimulatorMobileStore } from "#/store/simulatorMobileStore";
import * as pointerCommands from "#/simulator/src/commands/pointer";

vi.mock("codemirror", () => {
  const cm = { fromTextArea: vi.fn(() => ({ setValue: vi.fn() })), commands: {} };
  return { default: cm, ...cm };
});
vi.mock("codemirror-editor-vue3", () => ({ defineSimpleMode: vi.fn() }));

type Pt = { clientX: number; clientY: number };
const p = (clientX: number, clientY: number): Pt => ({ clientX, clientY });
const scope = () =>
  (globalThis as any).globalScope as {
    ox: number;
    oy: number;
    restrictedCircuitElementsUsed: string[];
  };

const makeRestrictedTarget = (objectType = "RestrictedGate") => {
  let writes = 0;
  const target = {
    objectType,
    _newElement: true,
    get newElement() {
      return this._newElement;
    },
    set newElement(val: boolean) {
      writes += 1;
      this._newElement = val;
    },
  };
  return { target, getWrites: () => writes };
};

const mouse = (target: EventTarget, type: string, clientX: number, clientY: number, buttons = 0) =>
  target.dispatchEvent(
    new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, buttons }),
  );

const touch = (
  target: EventTarget,
  type: string,
  touches: Pt[],
  changedTouches: Pt[] = touches,
) => {
  const ev = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(ev, {
    touches: { value: touches, configurable: true },
    targetTouches: { value: touches, configurable: true },
    changedTouches: { value: changedTouches, configurable: true },
  });
  return target.dispatchEvent(ev);
};

describe("Canvas pointer release outside #simulationArea (v1)", () => {
  let wrapper: VueWrapper;
  let canvas: HTMLCanvasElement;
  let navbar: HTMLElement;

  const tap = (el: EventTarget = canvas, x = 100, y = 100) => {
    touch(el, "touchstart", [p(x, y)]);
    touch(el, "touchend", [], [p(x, y)]);
  };

  const startPan = (mode: "mouse" | "touch", x2 = 160, y2 = 140, buttons = 1) => {
    if (mode === "mouse") {
      mouse(canvas, "mousedown", 100, 100, buttons);
      vi.advanceTimersByTime(120);
      mouse(canvas, "mousemove", x2, y2, buttons);
    } else {
      touch(canvas, "touchstart", [p(100, 100)]);
      vi.advanceTimersByTime(120);
      touch(canvas, "touchmove", [p(x2, y2)]);
    }
    vi.advanceTimersByTime(50);
  };

  const assertNoGhostPan = (mode: "mouse" | "touch") => {
    const { ox, oy } = scope();
    if (mode === "mouse") mouse(canvas, "mousemove", 260, 240, 0);
    else touch(canvas, "touchmove", [p(260, 240)]);
    vi.advanceTimersByTime(250);
    expect(scope().ox).toBe(ox);
    expect(scope().oy).toBe(oy);
    expect(simulationArea.mouseDown).toBe(false);
    expect(canvas.style.cursor).not.toBe("grabbing");
  };

  beforeAll(() => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const router = createRouter({ history: createWebHistory(), routes });
    const elem = document.createElement("div");
    document.body.appendChild(elem);

    const emptyRect = { x: 0, y: 0, width: 0, height: 0, top: 0, right: 0, bottom: 0, left: 0 };
    document.createRange = vi.fn(() => ({
      setEnd: vi.fn(),
      setStart: vi.fn(),
      getBoundingClientRect: vi.fn(() => emptyRect),
      getClientRects: vi.fn(() => ({
        item: vi.fn(() => null),
        length: 0,
        [Symbol.iterator]: vi.fn(() => []),
      })),
    })) as unknown as typeof document.createRange;

    localStorage.setItem("tutorials_tour_done", "true");
    (window as any).logixProjectId = 0;
    (globalThis as any).globalScope = (globalThis as any).globalScope || {};

    wrapper = mount(simulator, {
      global: { plugins: [pinia, router, i18n, vuetify] },
      attachTo: elem,
    });
    canvas = document.getElementById("simulationArea") as HTMLCanvasElement;
    navbar = document.querySelector(".navbar") as HTMLElement;
  });

  beforeEach(() => {
    vi.useFakeTimers();
    simulationArea.mouseDown = false;
    simulationArea.touch = false;
    simulationArea.shiftDown = false;
    objectSelectionSet(false);
    simulationArea.selected = false;
    simulationArea.lastSelected = undefined;
    simulationArea.multipleObjectSelections = [];
    (simulationArea as { hover: unknown }).hover = undefined;
    scope().ox = 0;
    scope().oy = 0;
    scope().restrictedCircuitElementsUsed = [];
    (window as any).restrictedElements = [];
    document.getElementById("restrictedElementsDiv--list")?.remove();
    canvas.style.cursor = "default";
    vi.restoreAllMocks();
  });

  afterAll(() => wrapper.unmount());

  // Behaviour 1: ghost mouse pan on .navbar and window (immediate state covers window mouseup)
  it.each([
    [".navbar", () => navbar, 200, 10, false, 0, true],
    ["window", () => window, -20, -20, false, 0, false],
    [".navbar (shift held)", () => navbar, 200, 10, true, 2, false],
  ])(
    "stops panning, resets cursor, and finalizes release when mouseup occurs on %s",
    (_label, getTarget, rx, ry, shiftDown, expectedSelLen, checkRestricted) => {
      simulationArea.shiftDown = shiftDown;
      simulationArea.multipleObjectSelections = [{ id: "el1" }, { id: "el2" }] as any;
      startPan("mouse", 200, 200);
      expect(scope()).toMatchObject(shiftDown ? { ox: 0, oy: 0 } : { ox: 100, oy: 100 });
      expect(canvas.style.cursor).toBe("grabbing");

      let restricted: ReturnType<typeof makeRestrictedTarget> | undefined;
      if (checkRestricted) {
        const listEl = document.createElement("span");
        listEl.id = "restrictedElementsDiv--list";
        document.body.appendChild(listEl);
        (window as any).restrictedElements = ["RestrictedGate"];
        restricted = makeRestrictedTarget();
        simulationArea.lastSelected = restricted.target as any;
      }

      mouse(getTarget(), "mouseup", rx, ry, 0);
      vi.advanceTimersByTime(50);

      // Immediate state before mouse returns to canvas
      expect(simulationArea.mouseDown).toBe(false);
      expect(simulationArea.touch).toBe(false);
      expect(canvas.style.cursor).toBe("default");
      expect(simulationArea.multipleObjectSelections).toHaveLength(expectedSelLen);
      if (restricted) {
        expect(restricted.target.newElement).toBe(false);
        expect(restricted.getWrites()).toBe(1);
        expect(scope().restrictedCircuitElementsUsed).toEqual(["RestrictedGate"]);
      }
      assertNoGhostPan("mouse");
    },
  );

  // Behaviour 9: lost release after blur/focus -> mousemove with buttons: 0
  it("ends stale mouse gesture on buttonless mousemove after focus loss without mouseup", () => {
    simulationArea.multipleObjectSelections = [{ id: "el1" }, { id: "el2" }] as any;
    startPan("mouse", 180, 150);
    expect(scope()).toMatchObject({ ox: 80, oy: 50 });

    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
    assertNoGhostPan("mouse");
    expect(simulationArea.multipleObjectSelections).toHaveLength(0);
  });

  // Behaviour 10 (mouse): held buttons (1, 2, 4) keep panning
  it.each([1, 2, 4])(
    "continues panning during mousemove when buttons === %i is held",
    (buttons) => {
      startPan("mouse", 150, 130, buttons);
      expect(simulationArea.mouseDown).toBe(true);
      expect(scope()).toMatchObject({ ox: 50, oy: 30 });
      expect(canvas.style.cursor).toBe("grabbing");
    },
  );

  // Behaviour 1 (touch) & 10 (touch): touch pan is not ended by panMove guard, ends on navbar touchend
  it("stops touch panning when touchend occurs on .navbar outside canvas", () => {
    startPan("touch", 160, 140);
    expect(simulationArea.mouseDown).toBe(true);
    expect(scope()).toMatchObject({ ox: 60, oy: 40 });

    touch(navbar, "touchend", [], [p(160, 10)]);
    vi.advanceTimersByTime(50);

    expect(simulationArea.mouseDown).toBe(false);
    expect(simulationArea.touch).toBe(true);
    assertNoGhostPan("touch");
  });

  // Behaviour 2: normal canvas release control
  it("ends pan on normal canvas mouseup without invoking panStop or bookkeeping twice", () => {
    const panStopSpy = vi.spyOn(pointerCommands, "panStop");
    const listEl = document.createElement("span");
    listEl.id = "restrictedElementsDiv--list";
    document.body.appendChild(listEl);
    (window as any).restrictedElements = ["RestrictedGate"];
    const restricted = makeRestrictedTarget();

    simulationArea.multipleObjectSelections = [{ id: "el1" }, { id: "el2" }] as any;
    startPan("mouse", 180, 150);
    simulationArea.lastSelected = restricted.target as any;

    mouse(canvas, "mouseup", 180, 150, 0);
    vi.advanceTimersByTime(50);

    expect(panStopSpy).toHaveBeenCalledTimes(1);
    expect(restricted.target.newElement).toBe(false);
    expect(restricted.getWrites()).toBe(1);
    expect(scope().restrictedCircuitElementsUsed).toEqual(["RestrictedGate"]);
    expect(simulationArea.multipleObjectSelections).toHaveLength(0);
    expect(canvas.style.cursor).toBe("default");
    assertNoGhostPan("mouse");
  });

  // Behaviour 3: unrelated UI clicks while mouseDown is false
  it("ignores unrelated clicks on .navbar or side panels when mouseDown is false", () => {
    const panStopSpy = vi.spyOn(pointerCommands, "panStop");
    simulationArea.touch = true;

    mouse(navbar, "mousedown", 50, 10, 1);
    mouse(navbar, "mouseup", 50, 10, 0);
    const panel = document.querySelector(".side") as HTMLElement | null;
    if (panel) mouse(panel, "mouseup", 30, 100, 0);

    expect(panStopSpy).not.toHaveBeenCalled();
    expect(simulationArea.touch).toBe(true);
  });

  // Behaviour 4 & 6: multi-touch finger B touchend/touchcancel on .navbar does not end finger A
  it.each(["touchend", "touchcancel"])(
    "keeps finger A touch pan active when finger B on .navbar receives %s, then ends on A release",
    (bEvent) => {
      startPan("touch", 150, 130);
      touch(navbar, "touchstart", [p(150, 130), p(200, 10)], [p(200, 10)]);
      touch(navbar, bEvent, bEvent === "touchend" ? [p(150, 130)] : [], [p(200, 10)]);
      vi.advanceTimersByTime(50);

      expect(simulationArea.mouseDown).toBe(true);
      touch(canvas, "touchmove", [p(210, 170)]);
      vi.advanceTimersByTime(50);
      expect(scope()).toMatchObject({ ox: 110, oy: 70 });

      touch(canvas, "touchend", [], [p(210, 170)]);
      vi.advanceTimersByTime(50);
      expect(simulationArea.mouseDown).toBe(false);
    },
  );

  // Behaviour 5: canvas touchcancel ends gesture with B in touches, preserves selection, prevents dblclick
  it("ends canvas gesture on canvas touchcancel with B in touches, preserves selection, and prevents dblclick", () => {
    const panStopSpy = vi.spyOn(pointerCommands, "panStop");
    const dblclickSpy = vi.fn();
    simulationArea.multipleObjectSelections = [{ id: "keep-me" }] as any;

    tap();
    vi.advanceTimersByTime(100);
    panStopSpy.mockClear();

    touch(canvas, "touchstart", [p(100, 100)]);
    touch(navbar, "touchstart", [p(100, 100), p(200, 10)], [p(200, 10)]);
    simulationArea.lastSelected = { dblclick: dblclickSpy } as any;
    touch(canvas, "touchcancel", [p(200, 10)], [p(100, 100)]);
    vi.advanceTimersByTime(50);

    expect(simulationArea.mouseDown).toBe(false);
    expect(canvas.style.cursor).toBe("default");
    expect(panStopSpy).toHaveBeenCalledTimes(1);
    expect(dblclickSpy).not.toHaveBeenCalled();
    expect(simulationArea.multipleObjectSelections).toHaveLength(1);

    panStopSpy.mockClear();
    simulationArea.lastSelected = { dblclick: dblclickSpy } as any;
    touch(navbar, "touchend", [], [p(200, 10)]);
    vi.advanceTimersByTime(50);
    expect(panStopSpy).not.toHaveBeenCalled();
    expect(dblclickSpy).not.toHaveBeenCalled();

    simulationArea.lastSelected = { dblclick: dblclickSpy } as any;
    tap();
    expect(dblclickSpy).not.toHaveBeenCalled();

    startPan("touch", 160, 140);
    touch(canvas, "touchcancel", [], [p(160, 140)]);
    vi.advanceTimersByTime(50);
    expect(simulationArea.mouseDown).toBe(false);
    expect(simulationArea.multipleObjectSelections).toHaveLength(1);
  });

  // Behaviour 5 (copy mode) & 7 (double-tap control)
  it.each([
    ["skips double-tap after touchcancel during copy mode", "touchcancel", true, 0],
    ["still triggers double-tap on two normal touchend taps within 500ms", "touchend", false, 1],
  ])("%s", (_label, secondEvent, useCopyMode, expectedDblclicks) => {
    const mobileStore = useSimulatorMobileStore();
    const dblclickSpy = vi.fn();
    mobileStore.isCopy = false;
    vi.advanceTimersByTime(600);

    tap();
    vi.advanceTimersByTime(150);

    if (useCopyMode) mobileStore.isCopy = true;
    touch(canvas, "touchstart", [p(100, 100)]);
    simulationArea.lastSelected = { dblclick: dblclickSpy } as any;
    touch(canvas, secondEvent, [], [p(100, 100)]);

    if (useCopyMode) {
      mobileStore.isCopy = false;
      vi.advanceTimersByTime(100);
      simulationArea.lastSelected = { dblclick: dblclickSpy } as any;
      tap();
    }

    expect(dblclickSpy).toHaveBeenCalledTimes(expectedDblclicks);
  });

  // Behaviour 8: listener cleanup on unmount
  it("removes window listeners on unmount without leaving a leak", () => {
    const panStopSpy = vi.spyOn(pointerCommands, "panStop");
    const trigger = (isTouch: boolean) => {
      simulationArea.mouseDown = true;
      simulationArea.touch = isTouch;
      if (isTouch) touch(window, "touchend", []);
      else mouse(window, "mouseup", 10, 10, 0);
    };

    // Positive control: both window listeners call panStop while mounted
    trigger(false);
    expect(panStopSpy).toHaveBeenCalledTimes(1);
    panStopSpy.mockClear();
    trigger(true);
    expect(panStopSpy).toHaveBeenCalledTimes(1);

    wrapper.unmount();

    panStopSpy.mockClear();
    trigger(false);
    expect(panStopSpy).not.toHaveBeenCalled();
    expect(simulationArea.mouseDown).toBe(true);

    panStopSpy.mockClear();
    trigger(true);
    expect(panStopSpy).not.toHaveBeenCalled();
    expect(simulationArea.mouseDown).toBe(true);
  });
});
