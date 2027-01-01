import { describe, it, expect } from "vitest";
import { mount, type VueWrapper } from "@vue/test-utils";
import $ from "jquery";
import InputGroups from "./InputGroups.vue";
import { simulationArea } from "#/simulator/src/simulationArea";
import { objectPropertyAttributeUpdate } from "#/simulator/src/ux";

// ux.js pulls in the simulator, whose CodeMirror imports load CSS
vi.mock("codemirror", () => ({ default: {} }));
vi.mock("codemirror-editor-vue3", () => ({ defineSimpleMode: vi.fn() }));

describe("InputGroups clock field", () => {
  it.each(["2147483648", "40", ""])(
    'restores the last value after rejecting "%s"',
    async (typed) => {
      const wrapper = mount(InputGroups, {
        props: {
          propertyName: "Clock Time (ms):",
          propertyValue: 800,
          propertyValueType: "number",
          propertyInputId: "clockTime",
          valueMin: "50",
          valueMax: "2147483647",
        },
      });
      const input = wrapper.find("input");

      input.element.value = typed;
      await input.trigger("change");

      expect(input.element.value).toBe("800");
    },
  );
});

let wrapper: VueWrapper | undefined;

const bitWidthProps = {
  propertyValue: 4,
  valueMin: "1",
  valueMax: "32",
  propertyInputName: "newBitWidth",
};

// Binds the real legacy listener the way checkPropertiesUpdate does after the panel mounts
function mountWithLegacyListener(props: Record<string, unknown> = bitWidthProps) {
  wrapper = mount(InputGroups, { props, attachTo: document.body });
  const input = wrapper.get("input").element as HTMLInputElement;
  const legacyValues: number[] = [];
  simulationArea.lastSelected = {
    [props.propertyInputName as string]: (value: number) => legacyValues.push(value),
  };
  $(input).on("change keyup paste click", objectPropertyAttributeUpdate);
  return { wrapper, input, legacyValues };
}

function commitTyped(input: HTMLInputElement, text: string) {
  input.value = text;
  input.dispatchEvent(new Event("change"));
}

describe("InputGroups", () => {
  afterEach(() => {
    // The legacy listener schedules a canvas update; there is no circuit to update here
    vi.clearAllTimers();
    wrapper?.unmount();
    wrapper = undefined;
    simulationArea.lastSelected = undefined;
  });

  test.each([
    [".btnIncrement", 5],
    [".btnDecrement", 3],
  ])("%s sends one change without recursing", async (button, expected) => {
    const { wrapper, input, legacyValues } = mountWithLegacyListener();

    await wrapper.get(button).trigger("click");

    expect(wrapper.emitted("update:propertyValue")).toEqual([[expected]]);
    expect(wrapper.emitted("change")).toEqual([[expected]]);
    expect(legacyValues).toEqual([expected]);
    expect(input.value).toBe(String(expected));
  });

  test.each([
    ["7", 7],
    ["99", 32],
    ["0", 1],
    ["1e1", 10],
    ["4.5", 4],
  ])("typed %s commits %i to both listeners", (text, expected) => {
    const { wrapper, input, legacyValues } = mountWithLegacyListener();

    commitTyped(input, text);

    expect(wrapper.emitted("update:propertyValue")).toEqual([[expected]]);
    expect(wrapper.emitted("change")).toEqual([[expected]]);
    expect(legacyValues).toEqual([expected]);
    expect(input.value).toBe(String(expected));
  });

  test("keyup while typing 4.5 never passes a fraction to the setter", () => {
    const { wrapper, input, legacyValues } = mountWithLegacyListener();

    for (const text of ["4", "4.5"]) {
      input.value = text;
      input.dispatchEvent(new Event("keyup"));
    }
    // checkValidBitWidth puts back the last valid width as soon as the fraction is typed
    expect(input.value).toBe("4");
    input.dispatchEvent(new Event("change"));

    expect(legacyValues.length).toBeGreaterThan(0);
    expect(legacyValues.every((value) => value === 4)).toBe(true);
    expect(wrapper.emitted("change")).toEqual([[4]]);
    expect(input.value).toBe("4");
  });

  test("+ after typing 1e1 continues from 10", async () => {
    const { wrapper, input, legacyValues } = mountWithLegacyListener();

    commitTyped(input, "1e1");
    await wrapper.get(".btnIncrement").trigger("click");

    expect(legacyValues).toEqual([10, 11]);
    expect(input.value).toBe("11");
  });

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

  test.each([
    ["clock period", clockProps, "62.5", 62.5],
    ["font size", fontProps, "14.5", 14.5],
  ])("typed fractional %s is applied as is", (_, props, text, expected) => {
    const { wrapper, input, legacyValues } = mountWithLegacyListener(props);

    input.value = text;
    input.dispatchEvent(new Event("keyup"));
    input.dispatchEvent(new Event("change"));

    expect(legacyValues).toEqual([expected, expected]);
    expect(wrapper.emitted("change")).toEqual([[expected]]);
    expect(input.value).toBe(text);
  });

  test.each([
    ["clock period", { ...clockProps, propertyValue: 62.5 }, [72.5, 82.5]],
    ["font size", { ...fontProps, propertyValue: 14.5 }, [15.5, 16.5]],
  ])("+ steps a fractional %s and applies each step", async (_, props, expected) => {
    const { wrapper, input, legacyValues } = mountWithLegacyListener(props);

    await wrapper.get(".btnIncrement").trigger("click");
    await wrapper.get(".btnIncrement").trigger("click");

    expect(legacyValues).toEqual(expected);
    expect(input.value).toBe(String(expected[1]));
  });

  test("delay above the field cap reaches the setter on keyup and commits the cap", () => {
    const { input, legacyValues } = mountWithLegacyListener({
      propertyValue: 10,
      valueMin: "0",
      valueMax: "100000",
      propertyInputName: "changePropagationDelay",
    });

    input.value = "100001";
    input.dispatchEvent(new Event("keyup"));
    input.dispatchEvent(new Event("change"));

    expect(legacyValues).toEqual([100001, 100000]);
    expect(input.value).toBe("100000");
  });

  test("+ on a fractional bit width never passes a fraction to the setter", async () => {
    const { wrapper, legacyValues } = mountWithLegacyListener({
      ...bitWidthProps,
      propertyValue: 4.5,
    });

    await wrapper.get(".btnIncrement").trigger("click");

    expect(legacyValues).toEqual([]);
  });

  test("an empty value restores the last valid value and never passes NaN", () => {
    const { wrapper, input, legacyValues } = mountWithLegacyListener({
      propertyValue: 10,
      valueMin: "0",
      valueMax: "100000",
      propertyInputName: "changePropagationDelay",
    });

    commitTyped(input, "");

    expect(wrapper.emitted("update:propertyValue")).toBeUndefined();
    expect(wrapper.emitted("change")).toBeUndefined();
    expect(input.value).toBe("10");
    expect(legacyValues).toEqual([10]);
  });
});
