import { describe, test, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { mount } from "@vue/test-utils";
import { createRouter, createWebHistory } from "vue-router";
import i18n from "#/locales/i18n";
import { routes } from "#/router";
import vuetify from "#/plugins/vuetify";
import simulator from "#/pages/simulator.vue";
import { setup } from "../src/setup";
import { simulationArea } from "../src/simulationArea";
import AndGate from "../src/modules/AndGate";
import { onCanvasMouseUp, panStart } from "../src/commands/pointer";
import { useSimulatorMobileStore } from "#/store/simulatorMobileStore";

const undoSpy = vi.fn();
vi.mock("../src/data/undo", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/data/undo")>();
  return {
    default: (...args: Parameters<typeof actual.default>) => {
      undoSpy(...args);
      return actual.default(...args);
    },
  };
});

vi.mock("codemirror", async (importOriginal) => {
  const actual = await importOriginal<typeof import("codemirror")>();
  return {
    ...actual,
    fromTextArea: vi.fn(() => ({ setValue: () => {} })),
  };
});

vi.mock("codemirror-editor-vue3", () => ({
  defineSimpleMode: vi.fn(),
}));

function simulateCanvasClick(element: InstanceType<typeof AndGate>): void {
  simulationArea.hover = undefined;
  simulationArea.mouseDown = true;
  simulationArea.mouseX = element.x;
  simulationArea.mouseY = element.y;
  simulationArea.mouseXf = element.x;
  simulationArea.mouseYf = element.y;
  simulationArea.mouseDownX = element.x;
  simulationArea.mouseDownY = element.y;
  element.update();

  simulationArea.mouseDown = false;
  onCanvasMouseUp();
  element.update();
}

describe("v1 keyboard modifier-key synchronization and focus reset", () => {
  let pinia: ReturnType<typeof createPinia>;
  let router: ReturnType<typeof createRouter>;
  let simulatorWrapper: ReturnType<typeof mount>;

  beforeAll(() => {
    pinia = createPinia();
    setActivePinia(pinia);

    router = createRouter({
      history: createWebHistory(),
      routes,
    });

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
        [Symbol.iterator]: vi.fn(() => [][Symbol.iterator]()),
      })),
    })) as unknown as typeof document.createRange;

    global.globalScope = global.globalScope || {};

    simulatorWrapper = mount(simulator, {
      global: {
        plugins: [pinia, router, i18n, vuetify],
      },
      attachTo: elem,
    });

    setup();
  });

  beforeEach(() => {
    undoSpy.mockClear();
    simulationArea.controlDown = false;
    simulationArea.shiftDown = false;
    simulationArea.multipleObjectSelections = [];
    simulationArea.lastSelected = undefined;
    simulationArea.selected = false;
    simulationArea.hover = undefined;
    simulationArea.mouseDown = false;
    if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
      document.activeElement.blur();
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("Ctrl keydown -> window blur -> plain z with ctrlKey:false and metaKey:false does not trigger undo", () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Control", ctrlKey: true }));
    expect(simulationArea.controlDown).toBe(true);

    window.dispatchEvent(new Event("blur"));
    expect(simulationArea.controlDown).toBe(false);

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "z", ctrlKey: false, metaKey: false }),
    );
    expect(simulationArea.controlDown).toBe(false);
    expect(undoSpy).not.toHaveBeenCalled();
  });

  test("Shift keydown -> window blur -> unshifted mouse selection does not perform stale additive selection", () => {
    const gate1 = new AndGate(100, 100, globalScope, "RIGHT", 2, 1);
    const gate2 = new AndGate(200, 100, globalScope, "RIGHT", 2, 1);
    const gate3 = new AndGate(300, 100, globalScope, "RIGHT", 2, 1);

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Shift", keyCode: 16, shiftKey: true }),
    );
    expect(simulationArea.shiftDown).toBe(true);

    simulateCanvasClick(gate1);
    simulateCanvasClick(gate2);
    expect(simulationArea.multipleObjectSelections).toEqual([gate1, gate2]);

    window.dispatchEvent(new Event("blur"));
    expect(simulationArea.shiftDown).toBe(false);

    simulateCanvasClick(gate3);
    expect(simulationArea.multipleObjectSelections).toEqual([]);
    expect(simulationArea.lastSelected).toBe(gate3);
  });

  test("hidden-document visibilitychange resets both modifier flags", () => {
    simulationArea.controlDown = true;
    simulationArea.shiftDown = true;

    const hiddenSpy = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(simulationArea.controlDown).toBe(true);
    expect(simulationArea.shiftDown).toBe(true);

    hiddenSpy.mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(simulationArea.controlDown).toBe(false);
    expect(simulationArea.shiftDown).toBe(false);
  });

  test("subsequent key event with no modifiers clears stale flags even without blur", () => {
    simulationArea.controlDown = true;
    simulationArea.shiftDown = true;

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "z", ctrlKey: false, metaKey: false, shiftKey: false }),
    );
    expect(simulationArea.controlDown).toBe(false);
    expect(simulationArea.shiftDown).toBe(false);
    expect(undoSpy).not.toHaveBeenCalled();

    simulationArea.controlDown = true;
    simulationArea.shiftDown = true;
    window.dispatchEvent(
      new KeyboardEvent("keyup", { key: "a", ctrlKey: false, metaKey: false, shiftKey: false }),
    );
    expect(simulationArea.controlDown).toBe(false);
    expect(simulationArea.shiftDown).toBe(false);
  });

  test("normal Ctrl+Z / Cmd+Z still calls undo and held-Shift selection still works", () => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "z", ctrlKey: true, shiftKey: false }),
    );
    expect(undoSpy).toHaveBeenCalledTimes(1);

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "z", metaKey: true, shiftKey: false }),
    );
    expect(undoSpy).toHaveBeenCalledTimes(2);

    const gate1 = new AndGate(100, 200, globalScope, "RIGHT", 2, 1);
    const gate2 = new AndGate(200, 200, globalScope, "RIGHT", 2, 1);

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Shift", keyCode: 16, shiftKey: true }),
    );
    expect(simulationArea.shiftDown).toBe(true);

    simulateCanvasClick(gate1);
    simulateCanvasClick(gate2);
    expect(simulationArea.multipleObjectSelections).toEqual([gate1, gate2]);
  });

  test("modifier state still synchronizes when an INPUT element is focused while blocking shortcuts", () => {
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    expect(document.activeElement).toBe(input);

    simulationArea.controlDown = true;
    simulationArea.shiftDown = true;

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "z", ctrlKey: false, metaKey: false, shiftKey: false }),
    );
    expect(simulationArea.controlDown).toBe(false);
    expect(simulationArea.shiftDown).toBe(false);
    expect(undoSpy).not.toHaveBeenCalled();

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "z", ctrlKey: true, shiftKey: false }),
    );
    expect(simulationArea.controlDown).toBe(true);
    expect(undoSpy).not.toHaveBeenCalled();

    input.remove();
  });

  test("panStart restores held Shift on mouse gesture after blur and keeps it false if released", () => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Shift", keyCode: 16, shiftKey: true }),
    );
    expect(simulationArea.shiftDown).toBe(true);

    window.dispatchEvent(new Event("blur"));
    expect(simulationArea.shiftDown).toBe(false);

    simulationArea.touch = false;
    panStart(new MouseEvent("mousedown", { clientX: 50, clientY: 50, shiftKey: true }));
    expect(simulationArea.shiftDown).toBe(true);

    window.dispatchEvent(new Event("blur"));
    expect(simulationArea.shiftDown).toBe(false);

    panStart(new MouseEvent("mousedown", { clientX: 50, clientY: 50, shiftKey: false }));
    expect(simulationArea.shiftDown).toBe(false);
  });

  test("mobile multi-select button clears its active state when focus is lost", async () => {
    const mobileStore = useSimulatorMobileStore();
    mobileStore.showMobileButtons = true;
    mobileStore.showMobileView = true;
    mobileStore.isVerilog = false;
    await simulatorWrapper.vm.$nextTick();

    const multiSelectBtn = simulatorWrapper.find(".cir-btn");
    expect(multiSelectBtn.exists()).toBe(true);

    await multiSelectBtn.trigger("mousedown");
    expect(simulationArea.shiftDown).toBe(true);
    expect((multiSelectBtn.element as HTMLElement).style.backgroundColor).toContain(
      "var(--primary)",
    );

    window.dispatchEvent(new Event("blur"));
    await simulatorWrapper.vm.$nextTick();
    expect(simulationArea.shiftDown).toBe(false);
    expect((multiSelectBtn.element as HTMLElement).style.backgroundColor).toContain(
      "var(--bg-toggle-btn-primary)",
    );
  });

  test("unmounting simulator page cleans up blur and visibilitychange listeners", () => {
    simulatorWrapper.unmount();
    simulationArea.controlDown = true;
    simulationArea.shiftDown = true;

    window.dispatchEvent(new Event("blur"));
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));

    expect(simulationArea.controlDown).toBe(true);
    expect(simulationArea.shiftDown).toBe(true);
  });
});
