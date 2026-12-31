import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const { writeFileMock, downloadDirMock, joinMock, isTauriMock } = vi.hoisted(() => ({
  writeFileMock: vi.fn(),
  downloadDirMock: vi.fn(),
  joinMock: vi.fn(),
  isTauriMock: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-fs", () => ({
  writeFile: writeFileMock,
}));

vi.mock("@tauri-apps/api/path", () => ({
  downloadDir: downloadDirMock,
  join: joinMock,
}));

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: isTauriMock,
}));

vi.mock("../src/simulationArea", () => ({
  simulationArea: {},
}));

vi.mock("../src/utils", () => ({
  convertors: { dec2hex: (v: number) => v.toString(16) },
}));

vi.mock("#/store/simulatorMobileStore", () => ({
  useSimulatorMobileStore: () => ({ showCanvas: false }),
}));

import plotArea from "../src/plotArea";

describe("plotArea desktop download", () => {
  const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const dataUrl = "data:image/png;base64,iVBORw0KGgo=";
  const originalFetch = globalThis.fetch;

  let originalCanvas: HTMLCanvasElement | null;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();

    originalCanvas = plotArea.canvas;
    const canvas = document.createElement("canvas");
    canvas.toDataURL = vi.fn(() => dataUrl);
    plotArea.canvas = canvas;

    isTauriMock.mockReturnValue(true);
    downloadDirMock.mockResolvedValue("/downloads");
    joinMock.mockImplementation((dir: string, file: string) => Promise.resolve(`${dir}/${file}`));
    writeFileMock.mockResolvedValue(undefined);

    globalThis.fetch = vi.fn().mockResolvedValue({
      blob: () => Promise.resolve(new Blob([pngBytes], { type: "image/png" })),
    }) as typeof fetch;
  });

  afterEach(() => {
    plotArea.canvas = originalCanvas;
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    vi.useFakeTimers();
  });

  it("calls Tauri v2 writeFile with positional (path, Uint8Array) args via download()", async () => {
    plotArea.download();

    await vi.waitFor(() => {
      expect(writeFileMock).toHaveBeenCalledTimes(1);
    });

    expect(downloadDirMock).toHaveBeenCalledTimes(1);
    expect(joinMock).toHaveBeenCalledWith(
      "/downloads",
      expect.stringMatching(/^waveform-[a-z0-9]*\.png$/),
    );
    const args = writeFileMock.mock.calls[0];
    expect(args).toHaveLength(2);
    expect(typeof args[0]).toBe("string");
    expect(args[0]).toMatch(/^\/downloads\/waveform-[a-z0-9]*\.png$/);
    expect(args[1]).toBeInstanceOf(Uint8Array);
    expect(Array.from(args[1] as Uint8Array)).toEqual(Array.from(pngBytes));
    expect(globalThis.fetch).toHaveBeenCalledWith(dataUrl);
  });

  it("calls Tauri v2 writeFile with positional (path, Uint8Array) args via downloadImageDesktop()", async () => {
    await plotArea.downloadImageDesktop();

    expect(downloadDirMock).toHaveBeenCalledTimes(1);
    expect(joinMock).toHaveBeenCalledWith(
      "/downloads",
      expect.stringMatching(/^waveform-[a-z0-9]*\.png$/),
    );
    expect(writeFileMock).toHaveBeenCalledTimes(1);
    const [pathArg, dataArg] = writeFileMock.mock.calls[0];
    expect(pathArg).toMatch(/^\/downloads\/waveform-[a-z0-9]*\.png$/);
    expect(dataArg).toBeInstanceOf(Uint8Array);
    expect(Array.from(dataArg as Uint8Array)).toEqual(Array.from(pngBytes));
    expect(writeFileMock.mock.calls[0]).toHaveLength(2);
  });

  it("logs and resolves without throwing when writeFile rejects", async () => {
    const err = new Error("disk full");
    writeFileMock.mockRejectedValueOnce(err);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(plotArea.downloadImageDesktop()).resolves.toBeUndefined();

    expect(errorSpy).toHaveBeenCalledWith("Error during download:", err);
  });

  it("uses browser anchor download when not running in Tauri", () => {
    isTauriMock.mockReturnValue(false);
    let capturedDownload = "";
    let capturedHref = "";
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      capturedDownload = this.download;
      capturedHref = this.href;
    });

    plotArea.download();

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(capturedDownload).toBe("waveform.png");
    expect(capturedHref).toBe(dataUrl);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(downloadDirMock).not.toHaveBeenCalled();
    expect(joinMock).not.toHaveBeenCalled();
    expect(writeFileMock).not.toHaveBeenCalled();
  });
});
