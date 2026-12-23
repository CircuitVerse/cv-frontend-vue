import { describe, test, expect, beforeEach, afterEach, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { createPinia, setActivePinia } from "pinia";

vi.mock("codemirror-editor-vue3", () => ({
  default: { name: "Codemirror", template: "<textarea />" },
}));
vi.mock("codemirror/mode/javascript/javascript.js", () => ({}));
vi.mock("codemirror/mode/verilog/verilog.js", () => ({}));
vi.mock("codemirror/theme/dracula.css", () => ({}));
vi.mock("codemirror/theme/eclipse.css", () => ({}));

import "../src/setup";
import ExportVerilog from "#/components/DialogBox/ExportVerilog.vue";
import { verilog } from "#/simulator/src/verilog";
import { useState } from "#/store/SimulatorStore/state";
import { errorDetectedGet, errorDetectedSet } from "#/simulator/src/engine";

const vuetifyStubs = {
  "v-dialog": { template: "<div><slot /></div>" },
  "v-card": { template: "<div><slot /></div>" },
  "v-card-text": { template: "<div><slot /></div>" },
  "v-card-actions": { template: "<div><slot /></div>" },
  "v-btn": { template: '<button type="button"><slot /></button>' },
  "v-icon": { template: "<span />" },
};

async function mountExportVerilog() {
  const wrapper = mount(ExportVerilog, {
    global: { stubs: vuetifyStubs },
  });
  await nextTick();
  const state = useState();
  state.dialogBox.exportverilog_dialog = true;
  return { wrapper, state };
}

function findCopyButton(wrapper: ReturnType<typeof mount>) {
  const btn = wrapper.findAll("button").find((b) => b.text().includes("Copy to Clipboard"));
  if (!btn) throw new Error("Copy to Clipboard button not found");
  return btn;
}

describe("ExportVerilog clipboard copy handling (v0)", () => {
  const origExecCommand = document.execCommand;
  const origError = console.error;

  beforeEach(() => {
    setActivePinia(createPinia());
    errorDetectedSet(false);
    vi.spyOn(verilog, "exportVerilog").mockReturnValue("module top(); endmodule");
  });

  afterEach(() => {
    document.execCommand = origExecCommand;
    console.error = origError;
    errorDetectedSet(false);
    vi.restoreAllMocks();
  });

  test("shows error message and keeps dialog open when execCommand returns false", async () => {
    document.execCommand = vi.fn(() => false);
    const { wrapper, state } = await mountExportVerilog();

    await findCopyButton(wrapper).trigger("click");

    expect(state.dialogBox.exportverilog_dialog).toBe(true);
    expect(state.successMessages).toHaveLength(0);
    expect(state.errorMessages).toHaveLength(1);
    expect(errorDetectedGet()).toBe(false);
  });

  test("shows error message and keeps dialog open when execCommand throws", async () => {
    console.error = vi.fn();
    document.execCommand = vi.fn(() => {
      throw new Error("copy blocked");
    });
    const { wrapper, state } = await mountExportVerilog();

    await findCopyButton(wrapper).trigger("click");

    expect(state.dialogBox.exportverilog_dialog).toBe(true);
    expect(state.successMessages).toHaveLength(0);
    expect(state.errorMessages).toHaveLength(1);
    expect(errorDetectedGet()).toBe(false);
  });

  test("shows error message again on retry after toast expiry", async () => {
    document.execCommand = vi.fn(() => false);
    const { wrapper, state } = await mountExportVerilog();
    const copyBtn = findCopyButton(wrapper);

    await copyBtn.trigger("click");
    expect(state.errorMessages).toHaveLength(1);

    vi.advanceTimersByTime(1500);
    expect(state.errorMessages).toHaveLength(0);

    await copyBtn.trigger("click");
    expect(state.errorMessages).toHaveLength(1);
    expect(state.dialogBox.exportverilog_dialog).toBe(true);
  });

  test("shows success message and closes dialog when copy succeeds", async () => {
    document.execCommand = vi.fn(() => true);
    const { wrapper, state } = await mountExportVerilog();

    await findCopyButton(wrapper).trigger("click");

    expect(state.dialogBox.exportverilog_dialog).toBe(false);
    expect(state.errorMessages).toHaveLength(0);
    expect(state.successMessages).toEqual(["Code has been copied"]);
  });
});
