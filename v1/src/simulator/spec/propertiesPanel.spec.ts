import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { createPinia, setActivePinia } from "pinia";

vi.mock("codemirror", () => ({
  default: { fromTextArea: vi.fn(() => ({ setValue: vi.fn() })) },
  fromTextArea: vi.fn(() => ({ setValue: vi.fn() })),
}));

vi.mock("codemirror-editor-vue3", () => ({
  defineSimpleMode: vi.fn(),
}));

import * as ux from "#/simulator/src/ux";
import { simulationArea } from "#/simulator/src/simulationArea";
import { useState } from "#/store/SimulatorStore/state";
import { showPropertiesPanel } from "#/components/Panels/PropertiesPanel/PropertiesPanel";
import PropertiesPanel from "#/components/Panels/PropertiesPanel/PropertiesPanel.vue";

describe("PropertiesPanel update gating", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.spyOn(ux, "setupPanelListeners").mockImplementation(() => {});
    simulationArea.lastSelected = undefined;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("skips checkPropertiesUpdate when selection and layout mode are unchanged", async () => {
    const checkSpy = vi.spyOn(ux, "checkPropertiesUpdate").mockImplementation(() => {});

    showPropertiesPanel();
    showPropertiesPanel();
    showPropertiesPanel();
    await nextTick();
    expect(checkSpy).not.toHaveBeenCalled();

    simulationArea.lastSelected = { objectType: "AndGate" } as any;
    showPropertiesPanel();
    showPropertiesPanel();
    await nextTick();
    expect(checkSpy).toHaveBeenCalledTimes(1);

    simulationArea.lastSelected = undefined;
    showPropertiesPanel();
    await nextTick();
    expect(checkSpy).toHaveBeenCalledTimes(2);

    const simulatorState = useState();
    simulatorState.activeCircuit = { id: "circuit-2", name: "Sub" } as any;
    showPropertiesPanel();
    showPropertiesPanel();
    await nextTick();
    expect(checkSpy).toHaveBeenCalledTimes(3);
  });

  it("does not re-run checkPropertiesUpdate on every animation frame while idle", async () => {
    const checkSpy = vi.spyOn(ux, "checkPropertiesUpdate").mockImplementation(() => {});

    const wrapper = mount(PropertiesPanel, {
      global: {
        plugins: [createPinia()],
        stubs: {
          ModuleProperty: true,
          LayoutProperty: true,
        },
      },
    });

    await nextTick();
    expect(checkSpy).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(200);
    expect(checkSpy).toHaveBeenCalledTimes(1);

    wrapper.unmount();
  });
});
