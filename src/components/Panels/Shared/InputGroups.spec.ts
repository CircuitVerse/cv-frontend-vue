import { mount, type VueWrapper } from "@vue/test-utils";
import $ from "jquery";
import InputGroups from "./InputGroups.vue";
import { simulationArea } from "#/simulator/src/simulationArea";
import { objectPropertyAttributeUpdate } from "#/simulator/src/ux";

// ux.js pulls in the simulator, whose CodeMirror imports load CSS
vi.mock("codemirror", () => ({ default: {} }));
vi.mock("codemirror-editor-vue3", () => ({ defineSimpleMode: vi.fn() }));

let wrapper: VueWrapper | undefined;

// Binds the real legacy listener the way checkPropertiesUpdate does after the panel mounts
function mountWithLegacyListener(props: Record<string, unknown>) {
  wrapper = mount(InputGroups, {
    props: { propertyInputId: "fieldUnderTest", ...props },
    attachTo: document.body,
  });
  const input = wrapper.get("input").element as HTMLInputElement;
  const legacyValues: number[] = [];
  simulationArea.lastSelected = {
    [props.propertyInputName as string]: (value: number) => legacyValues.push(value),
  };
  $(input).on("change keyup paste click", objectPropertyAttributeUpdate);
  return { wrapper, input, legacyValues };
}

function type(input: HTMLInputElement, steps: string[]) {
  for (const text of steps) {
    input.value = text;
    input.dispatchEvent(new Event("keyup"));
  }
  input.dispatchEvent(new Event("change"));
}

const clockProps = {
  propertyValue: 500,
  valueMin: "50",
  stepSize: "10",
  propertyInputName: "changeClockTime",
};
const fontProps = {
  propertyValue: 14,
  valueMin: "14",
  valueMax: "84",
  propertyInputName: "setFontSize",
};

describe("InputGroups (v0) with the legacy listener", () => {
  afterEach(() => {
    // The legacy listener schedules a canvas update; there is no circuit to update here
    vi.clearAllTimers();
    wrapper?.unmount();
    wrapper = undefined;
    simulationArea.lastSelected = undefined;
  });

  test("typing 4.5 into the bit width never passes a fraction to the setter", () => {
    const { input, legacyValues } = mountWithLegacyListener({
      propertyValue: 4,
      valueMin: "1",
      valueMax: "32",
      propertyInputName: "newBitWidth",
    });

    type(input, ["4", "4.5"]);

    expect(legacyValues.length).toBeGreaterThan(0);
    expect(legacyValues.every((value) => value === 4)).toBe(true);
  });

  test("a rejected bit width commit falls back to the last applied width", () => {
    const { input, legacyValues } = mountWithLegacyListener({
      propertyValue: 4,
      valueMin: "1",
      valueMax: "32",
      propertyInputName: "newBitWidth",
    });

    type(input, ["4", "4.5"]);
    expect(input.value).toBe("4");

    type(input, ["99"]);
    expect(input.value).toBe("4");
    expect(legacyValues.every((value) => value === 4)).toBe(true);
  });

  test.each([
    ["clock period", clockProps, "62.5", 62.5],
    ["font size", fontProps, "14.5", 14.5],
    [
      "delay above the field cap",
      {
        propertyValue: 10,
        valueMin: "0",
        valueMax: "100000",
        propertyInputName: "changePropagationDelay",
      },
      "100001",
      100001,
    ],
  ])("typed %s reaches the setter unchanged", (_, props, text, expected) => {
    const { input, legacyValues } = mountWithLegacyListener(props);

    type(input, [text]);

    expect(legacyValues).toEqual([expected, expected]);
  });

  test.each([
    ["clock period", { ...clockProps, propertyValue: 62.5 }, 72],
    ["font size", { ...fontProps, propertyValue: 14.5 }, 15],
  ])("+ on a fractional %s applies the stepped value", async (_, props, expected) => {
    const { wrapper, legacyValues } = mountWithLegacyListener(props);

    await wrapper.get(".btnIncrement").trigger("click");

    // v0's buttons step from parseInt of the field, as before
    expect(legacyValues).toEqual([expected]);
  });
});
