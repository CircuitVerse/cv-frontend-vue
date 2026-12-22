import { describe, it, expect, vi, beforeEach } from "vitest";
import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { createPinia, setActivePinia } from "pinia";
import vuetify from "#/plugins/vuetify";
import i18n from "#/locales/i18n";

vi.mock("codemirror", () => ({
  default: { fromTextArea: vi.fn(() => ({ setValue: vi.fn() })) },
  fromTextArea: vi.fn(() => ({ setValue: vi.fn() })),
}));
vi.mock("codemirror-editor-vue3", () => ({
  default: { name: "Codemirror", template: "<div />" },
  defineSimpleMode: vi.fn(),
}));
vi.mock("codemirror/mode/javascript/javascript.js", () => ({}));
vi.mock("codemirror/theme/dracula.css", () => ({}));

const copyToClipboard = vi.fn();
vi.mock("#/simulator/src/utils", () => ({
  copyToClipboard: (...args: unknown[]) => copyToClipboard(...args),
  downloadFile: vi.fn(),
  showMessage: vi.fn(),
}));

vi.mock("#/simulator/src/data/canonical", () => ({
  canonicaliseProject: vi.fn().mockResolvedValue({ scopes: [] }),
}));
vi.mock("#/simulator/src/circuit", () => ({ scopeList: {} }));

import { ExportProject } from "./ExportProject.vue";
import ExportProjectDialog from "./ExportProject.vue";
import { useState } from "#/store/SimulatorStore/state";
import { showMessage } from "#/simulator/src/utils";

describe("ExportProject copy-to-clipboard", () => {
  let pinia: ReturnType<typeof createPinia>;

  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    copyToClipboard.mockReset();
    (showMessage as ReturnType<typeof vi.fn>).mockReset();
    document.body.innerHTML = "";
  });

  const openAndMountDialog = async () => {
    ExportProject();
    mount(ExportProjectDialog, {
      attachTo: document.body,
      global: { plugins: [pinia, vuetify, i18n] },
    });
    await nextTick();
    await nextTick();
  };

  it("shows success and closes the dialog when copying succeeds", async () => {
    copyToClipboard.mockReturnValue(true);
    await openAndMountDialog();
    const simulatorState = useState();

    const copyBtn = Array.from(document.body.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Copy to Clipboard"),
    );
    expect(copyBtn).toBeDefined();
    copyBtn?.click();
    await nextTick();

    expect(showMessage).toHaveBeenCalledWith("Project data copied to clipboard");
    expect(simulatorState.dialogBox.export_project_dialog).toBe(false);
  });

  it("shows an error and keeps the dialog open when copying fails", async () => {
    copyToClipboard.mockReturnValue(false);
    await openAndMountDialog();
    const simulatorState = useState();

    const copyBtn = Array.from(document.body.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Copy to Clipboard"),
    );
    expect(copyBtn).toBeDefined();
    copyBtn?.click();
    await nextTick();

    expect(showMessage).toHaveBeenCalledWith(
      "Failed to copy to clipboard. Please try again or copy manually.",
      "error",
    );
    expect(simulatorState.dialogBox.export_project_dialog).toBe(true);
  });
});
