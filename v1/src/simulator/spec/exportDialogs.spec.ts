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
vi.mock("#/simulator/src/data/canonical", () => ({
  canonicaliseProject: vi.fn(async () => ({ name: "demo", scopes: [] })),
}));

import ExportProject from "#/components/DialogBox/ExportProject.vue";
import ExportVerilog from "#/components/DialogBox/ExportVerilog.vue";
import i18n from "#/locales/i18n";
import { canonicaliseProject } from "#/simulator/src/data/canonical";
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

async function mountExportProject() {
  const wrapper = mount(ExportProject, {
    global: { plugins: [i18n], stubs: vuetifyStubs },
  });
  await Promise.resolve();
  await nextTick();
  const state = useState();
  state.dialogBox.export_project_dialog = true;
  return { wrapper, state };
}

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

describe("Export dialog clipboard copy handling (v1)", () => {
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

  describe("ExportProject", () => {
    test("shows error message and keeps dialog open when execCommand returns false", async () => {
      document.execCommand = vi.fn(() => false);
      const { wrapper, state } = await mountExportProject();

      await findCopyButton(wrapper).trigger("click");

      expect(state.dialogBox.export_project_dialog).toBe(true);
      expect(state.successMessages).toHaveLength(0);
      expect(state.errorMessages).toHaveLength(1);
      expect(errorDetectedGet()).toBe(false);
    });

    test("shows error message and keeps dialog open when execCommand throws", async () => {
      console.error = vi.fn();
      document.execCommand = vi.fn(() => {
        throw new Error("copy blocked");
      });
      const { wrapper, state } = await mountExportProject();

      await findCopyButton(wrapper).trigger("click");

      expect(state.dialogBox.export_project_dialog).toBe(true);
      expect(state.successMessages).toHaveLength(0);
      expect(state.errorMessages).toHaveLength(1);
      expect(errorDetectedGet()).toBe(false);
    });

    test("shows error message again on retry after toast expiry", async () => {
      document.execCommand = vi.fn(() => false);
      const { wrapper, state } = await mountExportProject();
      const copyBtn = findCopyButton(wrapper);

      await copyBtn.trigger("click");
      expect(state.errorMessages).toHaveLength(1);

      vi.advanceTimersByTime(1500);
      expect(state.errorMessages).toHaveLength(0);

      await copyBtn.trigger("click");
      expect(state.errorMessages).toHaveLength(1);
      expect(state.dialogBox.export_project_dialog).toBe(true);
    });

    test("shows success message and closes dialog when copy succeeds", async () => {
      document.execCommand = vi.fn(() => true);
      const { wrapper, state } = await mountExportProject();

      await findCopyButton(wrapper).trigger("click");

      expect(state.dialogBox.export_project_dialog).toBe(false);
      expect(state.errorMessages).toHaveLength(0);
      expect(state.successMessages).toEqual([i18n.global.t("simulator.export.copy_success")]);
    });

    test("disables copy and skips clipboard call while export preview is empty", async () => {
      document.execCommand = vi.fn(() => true);
      let resolveExport!: (value: {
        formatVersion: "v1";
        canonicalHash: string;
        projectMetadata: Record<string, never>;
        circuits: Record<string, never>;
      }) => void;
      vi.mocked(canonicaliseProject).mockReturnValueOnce(
        new Promise((resolve) => {
          resolveExport = resolve as typeof resolveExport;
        }) as ReturnType<typeof canonicaliseProject>,
      );

      const wrapper = mount(ExportProject, {
        global: { plugins: [i18n], stubs: vuetifyStubs },
      });
      await nextTick();
      const state = useState();
      state.dialogBox.export_project_dialog = true;

      const copyBtn = findCopyButton(wrapper);
      expect(copyBtn.attributes("disabled")).toBeDefined();

      await copyBtn.trigger("click");
      expect(document.execCommand).not.toHaveBeenCalled();
      expect(state.dialogBox.export_project_dialog).toBe(true);
      expect(state.successMessages).toHaveLength(0);
      expect(state.errorMessages).toHaveLength(0);

      resolveExport({
        formatVersion: "v1",
        canonicalHash: "",
        projectMetadata: {},
        circuits: {},
      });
      await Promise.resolve();
      await nextTick();
      await Promise.resolve();
      await nextTick();
      expect(copyBtn.attributes("disabled")).toBeUndefined();
    });
  });

  describe("ExportVerilog", () => {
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
});
