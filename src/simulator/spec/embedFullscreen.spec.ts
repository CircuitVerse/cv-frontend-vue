import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";

const mocks = vi.hoisted(() => ({
  useRoute: vi.fn(() => ({ query: {}, params: {} })),
  simulationArea: {
    timePeriod: 500,
    clockEnabled: true,
    lastSelected: undefined,
  },
  scheduleUpdate: vi.fn(),
  gridUpdateSet: vi.fn(),
  scopeList: {} as Record<string, { centerFocus: (zoom: boolean) => void }>,
  requestAnimationFrame: vi.fn(),
  cancelAnimationFrame: vi.fn(),
}));

vi.mock("vue-router", () => ({
  useRoute: mocks.useRoute,
}));

vi.mock("#/simulator/src/simulationArea", () => ({
  simulationArea: mocks.simulationArea,
  changeClockTime: vi.fn(),
}));

vi.mock("#/simulator/src/engine", () => ({
  scheduleUpdate: mocks.scheduleUpdate,
  updateCanvasSet: vi.fn(),
  wireToBeCheckedSet: vi.fn(),
  gridUpdateSet: mocks.gridUpdateSet,
}));

vi.mock("#/simulator/src/ux", () => ({
  prevPropertyObjSet: vi.fn(),
  prevPropertyObjGet: vi.fn(),
}));

vi.mock("#/simulator/src/circuit", () => ({
  circuitProperty: { changeClockEnable: vi.fn() },
  scopeList: mocks.scopeList,
}));

vi.mock("#/simulator/src/listeners", () => ({
  ZoomIn: vi.fn(),
  ZoomOut: vi.fn(),
}));

vi.mock("#/simulator/src/setup", () => ({
  setup: vi.fn(),
}));

vi.mock("#/simulator/src/embedListeners", () => ({
  default: vi.fn(),
}));

vi.mock("#/simulator/src/themer/themer", () => ({
  updateThemeForStyle: vi.fn(),
}));

vi.mock("#/components/TabsBar/TabsBar.vue", () => ({
  default: {
    name: "TabsBar",
    render: () => null,
  },
}));

import Embed from "#/pages/embed.vue";

const fullscreenEvents = [
  "fullscreenchange",
  "webkitfullscreenchange",
  "mozfullscreenchange",
  "MSFullscreenChange",
] as const;

let frameCallbacks: Map<number, FrameRequestCallback>;
let nextFrameId: number;
let previousEmbedValue: unknown;
let mountedWrapper: ReturnType<typeof mount> | undefined;

function mountEmbed() {
  mountedWrapper = mount(Embed);
  return mountedWrapper;
}

function unmountEmbed() {
  mountedWrapper?.unmount();
  mountedWrapper = undefined;
}

function dispatchFullscreenEvents(events: readonly string[]) {
  events.forEach((event) => document.dispatchEvent(new Event(event)));
}

function runNextAnimationFrame() {
  const pendingFrame = frameCallbacks.entries().next().value;
  if (!pendingFrame) throw new Error("No animation frame is pending");

  const [id, callback] = pendingFrame;
  frameCallbacks.delete(id);
  callback(0);
}

function getFullscreenListenerCalls(
  calls: Array<[string, EventListenerOrEventListenerObject, (boolean | EventListenerOptions)?]>,
) {
  return calls.filter(([event]) =>
    fullscreenEvents.includes(event as (typeof fullscreenEvents)[number]),
  );
}

describe("embed fullscreen listeners", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    previousEmbedValue = Reflect.get(window, "embed");

    Object.keys(mocks.scopeList).forEach((id) => delete mocks.scopeList[id]);
    mocks.scopeList.first = { centerFocus: vi.fn() };
    mocks.scopeList.second = { centerFocus: vi.fn() };

    frameCallbacks = new Map();
    nextFrameId = 1;
    mocks.requestAnimationFrame.mockImplementation((callback: FrameRequestCallback) => {
      const id = nextFrameId++;
      frameCallbacks.set(id, callback);
      return id;
    });
    mocks.cancelAnimationFrame.mockImplementation((id: number) => {
      frameCallbacks.delete(id);
    });
    vi.stubGlobal("requestAnimationFrame", mocks.requestAnimationFrame);
    vi.stubGlobal("cancelAnimationFrame", mocks.cancelAnimationFrame);
  });

  afterEach(() => {
    unmountEmbed();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (previousEmbedValue === undefined) {
      Reflect.deleteProperty(window, "embed");
    } else {
      Reflect.set(window, "embed", previousEmbedValue);
    }
  });

  it("registers every supported fullscreen event on mount", () => {
    const addEventListener = vi.spyOn(document, "addEventListener");
    mountEmbed();
    const registrations = getFullscreenListenerCalls(addEventListener.mock.calls);

    expect(registrations.map(([event]) => event)).toEqual(fullscreenEvents);
    expect(new Set(registrations.map(([, listener]) => listener)).size).toBe(1);
  });

  it("removes every fullscreen listener on unmount", () => {
    const addEventListener = vi.spyOn(document, "addEventListener");
    const removeEventListener = vi.spyOn(document, "removeEventListener");
    mountEmbed();
    const registrations = getFullscreenListenerCalls(addEventListener.mock.calls);

    unmountEmbed();

    for (const [event, listener] of registrations) {
      expect(removeEventListener).toHaveBeenCalledWith(event, listener, false);
    }
    expect(getFullscreenListenerCalls(removeEventListener.mock.calls)).toHaveLength(
      fullscreenEvents.length,
    );
  });

  it("coalesces multiple fullscreen events into one animation frame", () => {
    mountEmbed();

    dispatchFullscreenEvents(fullscreenEvents);

    expect(mocks.requestAnimationFrame).toHaveBeenCalledTimes(1);
    expect(mocks.scopeList.first.centerFocus).not.toHaveBeenCalled();
    runNextAnimationFrame();

    expect(mocks.scopeList.first.centerFocus).toHaveBeenCalledExactlyOnceWith(true);
    expect(mocks.scopeList.second.centerFocus).toHaveBeenCalledExactlyOnceWith(true);
    expect(mocks.gridUpdateSet).toHaveBeenCalledExactlyOnceWith(true);
    expect(mocks.scheduleUpdate).toHaveBeenCalledOnce();
  });

  it("schedules another update for events after the previous frame completes", () => {
    mountEmbed();

    dispatchFullscreenEvents(["fullscreenchange"]);
    runNextAnimationFrame();
    dispatchFullscreenEvents(["fullscreenchange"]);

    expect(mocks.requestAnimationFrame).toHaveBeenCalledTimes(2);
    runNextAnimationFrame();

    expect(mocks.scopeList.first.centerFocus).toHaveBeenCalledTimes(2);
    expect(mocks.scopeList.second.centerFocus).toHaveBeenCalledTimes(2);
    expect(mocks.gridUpdateSet).toHaveBeenCalledTimes(2);
    expect(mocks.scheduleUpdate).toHaveBeenCalledTimes(2);
  });

  it("cancels a pending animation frame on unmount", () => {
    mountEmbed();
    dispatchFullscreenEvents(["fullscreenchange"]);
    const pendingFrame = frameCallbacks.keys().next().value;

    expect(pendingFrame).toBeDefined();
    unmountEmbed();

    expect(mocks.cancelAnimationFrame).toHaveBeenCalledWith(pendingFrame);
    expect(frameCallbacks.size).toBe(0);
    expect(mocks.scopeList.first.centerFocus).not.toHaveBeenCalled();
    expect(mocks.scopeList.second.centerFocus).not.toHaveBeenCalled();
  });
});
