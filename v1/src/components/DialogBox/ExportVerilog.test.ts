import { describe, it, expect, vi, beforeEach } from "vitest";
import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { createPinia, setActivePinia } from "pinia";
import vuetify from "#/plugins/vuetify";

vi.mock("codemirror", () => ({
  default: { fromTextArea: vi.fn(() => ({ setValue: vi.fn() })) },
  fromTextArea: vi.fn(() => ({ setValue: vi.fn() })),
}));
vi.mock("codemirror-editor-vue3", () => ({
  default: { name: "Codemirror", template: "<div />" },
  defineSimpleMode: vi.fn(),
}));
vi.mock("codemirror/mode/javascript/javascript.js", () => ({}));
vi.mock("codemirror/mode/verilog/verilog.js", () => ({}));
vi.mock("codemirror/theme/dracula.css", () => ({}));
vi.mock("codemirror/theme/eclipse.css", () => ({}));

const copyToClipboard = vi.fn();
vi.mock("#/simulator/src/utils", () => ({
  copyToClipboard: (...args: unknown[]) => copyToClipboard(...args),
  downloadFile: vi.fn(),
  openInNewTab: vi.fn(),
  showMessage: vi.fn(),
}));

vi.mock("#/simulator/src/verilog", () => ({
  verilog: { exportVerilog: vi.fn(() => "module m; endmodule") },
}));
vi.mock("#/simulator/src/data/save", () => ({ getProjectName: vi.fn(() => "Untitled") }));

import ExportVerilogDialog from "./ExportVerilog.vue";
import { useState } from "#/store/SimulatorStore/state";
import { showMessage } from "#/simulator/src/utils";

describe("ExportVerilog copy-to-clipboard", () => {
  let pinia: ReturnType<typeof createPinia>;

  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    copyToClipboard.mockReset();
    (showMessage as ReturnType<typeof vi.fn>).mockReset();
    document.body.innerHTML = "";
  });

  const openAndMountDialog = async () => {
    const simulatorState = useState();
    mount(ExportVerilogDialog, {
      attachTo: document.body,
      global: { plugins: [pinia, vuetify] },
    });
    await nextTick();
    await nextTick();
    // onMounted resets the dialog flag; open it after mount, like the real
    // navbar action does when the user clicks "Export Verilog".
    simulatorState.dialogBox.exportverilog_dialog = true;
    await nextTick();
    return simulatorState;
  };

  it("shows success and closes the dialog when copying succeeds", async () => {
    copyToClipboard.mockReturnValue(true);
    const simulatorState = await openAndMountDialog();

    const copyBtn = Array.from(document.body.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Copy to Clipboard"),
    );
    expect(copyBtn).toBeDefined();
    copyBtn?.click();
    await nextTick();

    expect(showMessage).toHaveBeenCalledWith("Code has been copied");
    expect(simulatorState.dialogBox.exportverilog_dialog).toBe(false);
  });

  it("shows an error and keeps the dialog open when copying fails", async () => {
    copyToClipboard.mockReturnValue(false);
    const simulatorState = await openAndMountDialog();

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
    expect(simulatorState.dialogBox.exportverilog_dialog).toBe(true);
  });
});
