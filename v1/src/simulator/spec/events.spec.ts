import { describe, test, expect, vi, beforeAll, beforeEach } from "vitest";
import { toRaw } from "vue";
import { createPinia, setActivePinia } from "pinia";
import { mount } from "@vue/test-utils";
import { createRouter, createWebHistory } from "vue-router";
import i18n from "#/locales/i18n";
import { routes } from "#/router";
import vuetify from "#/plugins/vuetify";
import simulator from "#/pages/simulator.vue";
import { setup } from "../src/setup";
import { newCircuit } from "../src/circuit";
import { copy, paste } from "../src/events";
import { simulationArea } from "../src/simulationArea";
import { objectPropertyAttributeUpdate } from "../src/ux";
import { showPropertiesPanel } from "#/components/Panels/PropertiesPanel/PropertiesPanel";
import { usePropertiesPanelStore } from "#/store/propertiesPanelStore";
import Input from "../src/modules/Input";
import Output from "../src/modules/Output";
import AndGate from "../src/modules/AndGate";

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

describe("Simulator copy() selection preservation (v1)", () => {
  let pinia: ReturnType<typeof createPinia>;

  beforeAll(() => {
    pinia = createPinia();
    setActivePinia(pinia);

    const router = createRouter({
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

    (global as any).globalScope = (global as any).globalScope || {};

    mount(simulator, {
      global: {
        plugins: [pinia, router, i18n, vuetify],
      },
      attachTo: elem,
    });

    setup();
  });

  beforeEach(() => {
    newCircuit("test-circuit");
    simulationArea.lastSelected = undefined;
    simulationArea.multipleObjectSelections = [];
    simulationArea.copyList = [];
  });

  test("Test 1: property editing after copying updates the live element on the canvas", () => {
    const input = new Input(100, 100, globalScope);
    input.setLabel("hello");
    simulationArea.lastSelected = input;
    showPropertiesPanel();

    const copied = copy([simulationArea.lastSelected]);
    expect(copied).toBeDefined();

    // Simulate editing the label in the Properties panel without reselecting
    objectPropertyAttributeUpdate.call({
      name: "setLabel",
      value: "world",
      type: "text",
    });

    expect(globalScope.Input).toHaveLength(1);
    expect(globalScope.Input[0].label).toBe("world");
  });

  test("Test 2: simulationArea.lastSelected and Properties panel reference the live object after copy", () => {
    const input = new Input(100, 100, globalScope);
    simulationArea.lastSelected = input;
    showPropertiesPanel();

    const propertiesPanelStore = usePropertiesPanelStore();
    expect(toRaw(propertiesPanelStore.propertiesPanelObj)).toBe(input);

    copy([simulationArea.lastSelected]);

    const liveInput = globalScope.Input[0];
    expect(liveInput).toBeDefined();
    expect(liveInput).not.toBe(input);
    expect(simulationArea.lastSelected).toBe(liveInput);

    showPropertiesPanel();
    expect(toRaw(propertiesPanelStore.propertiesPanelObj)).toBe(liveInput);
  });

  test("Test 3: repeated copy operations preserve valid live selection for property updates", () => {
    const input = new Input(100, 100, globalScope);
    input.setLabel("initial");
    simulationArea.lastSelected = input;

    for (let i = 0; i < 3; i++) {
      const copied = copy([simulationArea.lastSelected]);
      expect(copied).toBeDefined();
      expect(simulationArea.lastSelected).toBe(globalScope.Input[0]);
    }

    objectPropertyAttributeUpdate.call({
      name: "setLabel",
      value: "after-repeated-copy",
      type: "text",
    });

    expect(globalScope.Input[0].label).toBe("after-repeated-copy");
  });

  test("Test 4: copy and paste preserves properties and connections", () => {
    const input = new Input(100, 100, globalScope);
    input.setLabel("src");
    const output = new Output(200, 100, globalScope);
    output.setLabel("dst");
    input.output1.connect(output.inp1);

    simulationArea.lastSelected = input;
    simulationArea.multipleObjectSelections = [input, output];
    const copiedData = copy([input, output]);
    expect(copiedData).toBeDefined();

    simulationArea.mouseX = 300;
    simulationArea.mouseY = 300;
    paste(copiedData!);

    expect(globalScope.Input).toHaveLength(2);
    expect(globalScope.Output).toHaveLength(2);
    expect(globalScope.Input[1].label).toBe("src");
    expect(globalScope.Output[1].label).toBe("dst");
    expect(globalScope.Input[1].output1.connections).toContain(globalScope.Output[1].inp1);
  });

  test("Test 5: copying without a selected element does not throw or create invalid selection", () => {
    new Input(100, 100, globalScope);
    simulationArea.lastSelected = undefined;

    const result = copy([]);
    expect(result).toBeUndefined();
    expect(simulationArea.lastSelected).toBeUndefined();
  });

  test("Test 6: copying multiple selected elements preserves clipboard and valid selection state", () => {
    const input = new Input(100, 100, globalScope);
    const gate = new AndGate(200, 100, globalScope);
    simulationArea.multipleObjectSelections = [input, gate];
    simulationArea.lastSelected = gate;

    const copiedData = copy([input, gate]);
    expect(copiedData).toBeDefined();

    const parsed = JSON.parse(copiedData!);
    expect(parsed.Input).toHaveLength(1);
    expect(parsed.AndGate).toHaveLength(1);
    expect(simulationArea.multipleObjectSelections).toEqual([]);
    expect(simulationArea.lastSelected).toBe(globalScope.AndGate[0]);
    expect(globalScope.AndGate).toContain(simulationArea.lastSelected);
  });
});

