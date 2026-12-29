import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { openDocumentation } from "./actions";
import { shortcut } from "./shortcuts.plugin";

const { simulationArea } = vi.hoisted(() => ({
  simulationArea: {
    lastSelected: undefined as { helplink?: unknown } | null | undefined,
  },
}));

vi.mock("../../simulationArea", () => ({ simulationArea }));
vi.mock("../../engine", () => ({}));
vi.mock("./addShortcut", () => ({}));
vi.mock("../view/panel.ui", () => ({}));

function pressDocumentationShortcut() {
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "F1", keyCode: 112 }));
}

describe("Open Documentation shortcut", () => {
  beforeEach(() => {
    simulationArea.lastSelected = undefined;
    vi.spyOn(window, "open").mockReturnValue(null);
    shortcut.add("F1", openDocumentation);
  });

  afterEach(() => {
    shortcut.removeAll();
    vi.restoreAllMocks();
  });

  test.each([
    [
      "https://docs.circuitverse.org/chapter4/chapter4-input#input-1",
      "https://docs.circuitverse.org/chapter4/chapter4-input#input-1",
    ],
    ["http://docs.circuitverse.org/", "http://docs.circuitverse.org/"],
    [
      "https://example.com:8443/path?query=1#section",
      "https://example.com:8443/path?query=1#section",
    ],
    ["http://[::1]:8080/help", "http://[::1]:8080/help"],
    ["  HTTPS://docs.circuitverse.org  ", "https://docs.circuitverse.org/"],
  ])("opens a valid help URL with browser isolation: %s", (helplink, expected) => {
    simulationArea.lastSelected = { helplink };

    pressDocumentationShortcut();

    expect(window.open).toHaveBeenCalledExactlyOnceWith(expected, "_blank", "noopener,noreferrer");
  });

  test.each([
    "javascript:void(0)",
    "  JaVaScRiPt:void(0)",
    "java\nscript:void(0)",
    "data:text/html,<p>help</p>",
    "file:///tmp/help.html",
    "ftp://example.com/help",
    "//docs.circuitverse.org/",
    "/help",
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
    42,
    false,
    {},
  ])("does not open a rejected help URL: %s", (helplink) => {
    simulationArea.lastSelected = { helplink };

    pressDocumentationShortcut();

    expect(window.open).not.toHaveBeenCalled();
  });

  test.each([undefined, null, {}, { helplink: undefined }, { helplink: null }])(
    "opens default documentation when no help link is available: %s",
    (selected) => {
      simulationArea.lastSelected = selected;

      pressDocumentationShortcut();

      expect(window.open).toHaveBeenCalledExactlyOnceWith(
        "https://docs.circuitverse.org/",
        "_blank",
        "noopener,noreferrer",
      );
    },
  );

  test("revalidates the selected component on each shortcut press", () => {
    const selected = { helplink: "https://docs.circuitverse.org/" };
    simulationArea.lastSelected = selected;
    pressDocumentationShortcut();
    expect(window.open).toHaveBeenCalledExactlyOnceWith(
      selected.helplink,
      "_blank",
      "noopener,noreferrer",
    );
    vi.mocked(window.open).mockClear();

    selected.helplink = "https://docs.circuitverse.org/chapter4/";
    pressDocumentationShortcut();
    expect(window.open).toHaveBeenCalledExactlyOnceWith(
      selected.helplink,
      "_blank",
      "noopener,noreferrer",
    );
    vi.mocked(window.open).mockClear();

    selected.helplink = "javascript:void(0)";
    pressDocumentationShortcut();
    expect(window.open).not.toHaveBeenCalled();

    simulationArea.lastSelected = undefined;
    pressDocumentationShortcut();
    expect(window.open).toHaveBeenCalledExactlyOnceWith(
      "https://docs.circuitverse.org/",
      "_blank",
      "noopener,noreferrer",
    );
  });
});
