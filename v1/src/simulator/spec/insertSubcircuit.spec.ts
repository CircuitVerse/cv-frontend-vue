import { describe, it, expect, beforeEach, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { createPinia, setActivePinia } from "pinia";
import vuetify from "#/plugins/vuetify";

const mockState = vi.hoisted(() => {
  const scopeList: Record<
    string,
    {
      id: string;
      name: string;
      checkDependency: (id: number | string) => boolean;
      isVisible: () => boolean;
    }
  > = {};
  return { scopeList };
});

vi.mock("#/simulator/src/circuit", () => ({
  scopeList: mockState.scopeList,
  createNewCircuitScope: vi.fn(),
}));

vi.mock("#/simulator/src/subcircuit", () => ({
  default: vi.fn(),
}));

vi.mock("#/simulator/src/simulationArea", () => ({
  simulationArea: { lastSelected: undefined },
}));

import InsertSubcircuit from "#/components/DialogBox/InsertSubcircuit.vue";
import { useState } from "#/store/SimulatorStore/state";

function makeScope(id: string, name: string, dependsOnMain = false) {
  return {
    id,
    name,
    checkDependency: (targetId: number | string) => `${targetId}` === id || dependsOnMain,
    isVisible: () => true,
  };
}

describe("InsertSubcircuit dialog (v1)", () => {
  let pinia: ReturnType<typeof createPinia>;

  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    document.body.innerHTML = "";
    for (const key of Object.keys(mockState.scopeList)) {
      delete mockState.scopeList[key];
    }
  });

  it("resets empty state cleanly when closed via close button and other circuits are removed", async () => {
    const mainScope = makeScope("1", "Main");
    const subScope = makeScope("2", "Sub1");
    mockState.scopeList["1"] = mainScope;
    mockState.scopeList["2"] = subScope;
    (globalThis as Record<string, unknown>).globalScope = mainScope;

    const wrapper = mount(InsertSubcircuit, {
      attachTo: document.body,
      global: { plugins: [pinia, vuetify] },
    });
    const simulatorState = useState();

    // 1. Open dialog while Sub1 is available
    simulatorState.dialogBox.insertsubcircuit_dialog = true;
    await nextTick();
    await nextTick();

    expect(document.body.textContent).toContain("Sub1");
    expect(document.body.textContent).toContain("Insert SubCircuit");
    expect(document.body.textContent).not.toContain("New Circuit +");

    // 2. Close via the X button without inserting
    const closeBtn = document.body.querySelector(".dialogClose") as HTMLButtonElement | null;
    expect(closeBtn).not.toBeNull();
    closeBtn?.click();
    await nextTick();
    expect(simulatorState.dialogBox.insertsubcircuit_dialog).toBe(false);

    // 3. Remove Sub1 so zero subcircuits remain, then reopen
    delete mockState.scopeList["2"];
    simulatorState.dialogBox.insertsubcircuit_dialog = true;
    await nextTick();
    await nextTick();

    expect(document.body.textContent).toContain(
      "Looks like there are no other circuits which doesn't have this circuit as a dependency.",
    );
    expect(document.body.textContent).toContain("New Circuit +");
    expect(document.body.textContent).not.toContain("Insert SubCircuit");

    // 4. Close again, add a new valid subcircuit, and reopen
    simulatorState.dialogBox.insertsubcircuit_dialog = false;
    await nextTick();
    mockState.scopeList["3"] = makeScope("3", "Sub2");
    simulatorState.dialogBox.insertsubcircuit_dialog = true;
    await nextTick();
    await nextTick();

    expect(document.body.textContent).toContain("Sub2");
    expect(document.body.textContent).toContain("Insert SubCircuit");
    expect(document.body.textContent).not.toContain("New Circuit +");

    wrapper.unmount();
  });
});
