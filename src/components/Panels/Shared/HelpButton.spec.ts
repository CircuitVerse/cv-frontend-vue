import { mount } from "@vue/test-utils";
import { beforeEach, afterEach, describe, expect, test, vi } from "vitest";
import HelpButton from "./HelpButton.vue";
import { isTauri } from "@tauri-apps/api/core";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: vi.fn(() => false) }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({ WebviewWindow: vi.fn() }));

const once = vi.fn<WebviewWindow["once"]>().mockResolvedValue(() => {});
WebviewWindow.prototype.once = once;

describe("Help link safety", () => {
  beforeEach(() => {
    vi.mocked(isTauri).mockReturnValue(false);
    vi.mocked(WebviewWindow).mockReset();
    vi.spyOn(window, "open").mockReturnValue(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test.each([
    "javascript:void(0)",
    "  JaVaScRiPt:void(0)",
    "java\nscript:void(0)",
    "data:text/html,<p>help</p>",
    "file:///tmp/help.html",
    "https:///guide",
    "http:/guide",
    "https:guide",
    "https:////guide",
    "https://?guide",
    "https://#guide",
    "https://:443",
    "https://user@",
    "https://\\guide",
    "https://gui\tde",
    "https://guide/path\\section",
    "https://guide/path\nsection",
    "not a URL",
    "",
    undefined,
    42,
  ])("hides the help button for an unsafe or invalid URL: %s", (helplink) => {
    const wrapper = mount(HelpButton, { props: { obj: { helplink } } });
    try {
      expect(wrapper.find("#HelpButton").exists()).toBe(false);
      expect(window.open).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  test("opens a valid documentation URL without opener access", async () => {
    const helplink = "https://docs.circuitverse.org/chapter4/chapter4-input#input-1";
    const wrapper = mount(HelpButton, { props: { obj: { helplink } } });
    try {
      await wrapper.get("#HelpButton").trigger("click");
      await Promise.resolve();
      expect(window.open).toHaveBeenCalledExactlyOnceWith(
        helplink,
        "_blank",
        "noopener,noreferrer",
      );
    } finally {
      wrapper.unmount();
    }
  });

  test("revalidates the URL when the selected component changes", async () => {
    const wrapper = mount(HelpButton, {
      props: { obj: { helplink: "https://docs.circuitverse.org/" } },
    });
    try {
      expect(wrapper.find("#HelpButton").exists()).toBe(true);

      const replacementLink = "https://docs.circuitverse.org/chapter4/";
      await wrapper.setProps({ obj: { helplink: replacementLink } });
      await wrapper.get("#HelpButton").trigger("click");
      await Promise.resolve();
      expect(window.open).toHaveBeenCalledExactlyOnceWith(
        replacementLink,
        "_blank",
        "noopener,noreferrer",
      );
      vi.mocked(window.open).mockClear();

      await wrapper.setProps({ obj: { helplink: "javascript:void(0)" } });
      expect(wrapper.find("#HelpButton").exists()).toBe(false);
      expect(window.open).not.toHaveBeenCalled();

      const recoveredLink = "http://docs.circuitverse.org/";
      await wrapper.setProps({ obj: { helplink: recoveredLink } });
      await wrapper.get("#HelpButton").trigger("click");
      await Promise.resolve();
      expect(window.open).toHaveBeenCalledExactlyOnceWith(
        recoveredLink,
        "_blank",
        "noopener,noreferrer",
      );
    } finally {
      wrapper.unmount();
    }
  });
});

describe("Desktop help links", () => {
  const helplink = "https://docs.circuitverse.org/";

  test("preserves the documentation webview", async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(WebviewWindow).mockReset();
    once.mockClear();
    const opener = vi.spyOn(window, "open").mockReturnValue(null);
    const wrapper = mount(HelpButton, { props: { obj: { helplink } } });
    try {
      await wrapper.get("#HelpButton").trigger("click");
      await Promise.resolve();
      expect(WebviewWindow).toHaveBeenCalledWith(
        expect.stringMatching(/^help-/),
        expect.objectContaining({ url: helplink }),
      );
      expect(opener).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
      opener.mockRestore();
      vi.mocked(isTauri).mockReturnValue(false);
    }
  });

  test("opens an isolated browser fallback on an asynchronous creation error", async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(WebviewWindow).mockReset();
    once.mockClear();
    const opener = vi.spyOn(window, "open").mockReturnValue(null);
    const wrapper = mount(HelpButton, { props: { obj: { helplink } } });
    try {
      await wrapper.get("#HelpButton").trigger("click");
      await Promise.resolve();
      expect(once).toHaveBeenCalledWith("tauri://error", expect.any(Function));
      expect(opener).not.toHaveBeenCalled();
      const handler = once.mock.calls[0][1];
      handler({ event: "tauri://error", id: 0, payload: "Webview unavailable" });
      expect(opener).toHaveBeenCalledExactlyOnceWith(helplink, "_blank", "noopener,noreferrer");
    } finally {
      wrapper.unmount();
      opener.mockRestore();
      vi.mocked(isTauri).mockReturnValue(false);
      vi.mocked(WebviewWindow).mockReset();
    }
  });

  test("isolates the browser fallback if the webview constructor throws", async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(WebviewWindow).mockImplementation(function () {
      throw new Error("Webview unavailable");
    });
    const opener = vi.spyOn(window, "open").mockReturnValue(null);
    const wrapper = mount(HelpButton, { props: { obj: { helplink } } });
    try {
      await wrapper.get("#HelpButton").trigger("click");
      await Promise.resolve();
      expect(opener).toHaveBeenCalledWith(helplink, "_blank", "noopener,noreferrer");
    } finally {
      wrapper.unmount();
      opener.mockRestore();
      vi.mocked(isTauri).mockReturnValue(false);
      vi.mocked(WebviewWindow).mockReset();
    }
  });
});
