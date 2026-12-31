import { afterEach, describe, expect, it, vi } from "vitest";
import { KeyCode } from "../src/hotkey_binder/model/normalize/normalizer.plugin";
import { shortcut } from "../src/hotkey_binder/model/shortcuts.plugin";

const keyCases = [
  { keyCode: 186, expected: ";", unshiftedKey: ";", shiftedKey: ":" },
  { keyCode: 187, expected: "=", unshiftedKey: "=", shiftedKey: "+" },
  { keyCode: 188, expected: ",", unshiftedKey: ",", shiftedKey: "<" },
  { keyCode: 189, expected: "-", unshiftedKey: "-", shiftedKey: "_" },
  { keyCode: 190, expected: ".", unshiftedKey: ".", shiftedKey: ">" },
  { keyCode: 191, expected: "/", unshiftedKey: "/", shiftedKey: "?" },
  { keyCode: 192, expected: "`", unshiftedKey: "`", shiftedKey: "~" },
  { keyCode: 219, expected: "[", unshiftedKey: "[", shiftedKey: "{" },
  { keyCode: 220, expected: "\\", unshiftedKey: "\\", shiftedKey: "|" },
  { keyCode: 221, expected: "]", unshiftedKey: "]", shiftedKey: "}" },
  { keyCode: 222, expected: "'", unshiftedKey: "'", shiftedKey: '"' },
  { keyCode: 173, expected: "-", unshiftedKey: "-", shiftedKey: "_" },
  { keyCode: 65, expected: "A", unshiftedKey: "a", shiftedKey: "A" },
];

const legacySavedCases = [
  { saved: "alt+_", keyCode: 189, key: "-", shiftKey: false },
  { saved: "alt+>", keyCode: 190, key: ".", shiftKey: false },
  { saved: "alt+~", keyCode: 192, key: "`", shiftKey: false },
  { saved: "alt+\u00ad", keyCode: 173, key: "-", shiftKey: false },
  { saved: "alt+shift+\u00ad", keyCode: 173, key: "_", shiftKey: true },
];

describe("custom punctuation shortcuts", () => {
  afterEach(() => {
    shortcut.removeAll();
  });

  it.each(keyCases)(
    "records and matches keyCode $keyCode ($expected) with Alt and Alt+Shift",
    ({ keyCode, expected, unshiftedKey, shiftedKey }) => {
      const altEvent = new KeyboardEvent("keydown", {
        keyCode,
        key: unshiftedKey,
        altKey: true,
        shiftKey: false,
        bubbles: true,
        cancelable: true,
      });
      const altRecorded = KeyCode.hot_key(KeyCode.translate_event(altEvent)).replace(/\s+/g, "");
      expect(altRecorded).toBe(`Alt+${expected}`);

      const altCallback = vi.fn();
      shortcut.add(altRecorded, altCallback);
      document.dispatchEvent(altEvent);
      expect(altCallback).toHaveBeenCalledTimes(1);

      shortcut.removeAll();

      const altShiftEvent = new KeyboardEvent("keydown", {
        keyCode,
        key: shiftedKey,
        altKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      const altShiftRecorded = KeyCode.hot_key(KeyCode.translate_event(altShiftEvent)).replace(
        /\s+/g,
        "",
      );
      expect(altShiftRecorded).toBe(`Alt+Shift+${expected}`);

      const altShiftCallback = vi.fn();
      shortcut.add(altShiftRecorded, altShiftCallback);
      document.dispatchEvent(altShiftEvent);
      expect(altShiftCallback).toHaveBeenCalledTimes(1);
    },
  );

  it.each(legacySavedCases)(
    "matches legacy $saved when pressing keyCode $keyCode ($key)",
    ({ saved, keyCode, key, shiftKey }) => {
      const callback = vi.fn();
      shortcut.add(saved, callback);
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          keyCode,
          key,
          altKey: true,
          shiftKey,
          bubbles: true,
          cancelable: true,
        }),
      );
      expect(callback).toHaveBeenCalledTimes(1);
    },
  );
});
