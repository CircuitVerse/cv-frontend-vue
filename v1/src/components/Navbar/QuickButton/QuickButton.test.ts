import { describe, it, expect, vi, beforeEach } from "vitest";
import { mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { createPinia, setActivePinia } from "pinia";
import en from "#/locales/en.json";
import hi from "#/locales/hi.json";

vi.mock("./QuickButton", () => ({
  saveOnline: vi.fn(),
  saveOffline: vi.fn(),
  deleteSelectedItem: vi.fn(),
  createSaveAsImgPrompt: vi.fn(),
  zoomToFit: vi.fn(),
  undoit: vi.fn(),
  redoit: vi.fn(),
  view: vi.fn(),
}));

vi.mock("./ZoomControls.vue", () => ({
  default: { name: "ZoomControls", template: "<div />" },
}));

vi.mock("../Hamburger/Hamburger2.vue", () => ({
  default: { name: "Hamburger2", template: "<div />" },
}));

import QuickButton from "./QuickButton.vue";
import QuickButtonMobile from "./QuickButtonMobile.vue";

describe("Quick toolbar tooltips follow the active locale", () => {
  let pinia: ReturnType<typeof createPinia>;
  let i18n: ReturnType<typeof createI18n>;

  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    i18n = createI18n({
      legacy: false,
      locale: "en",
      fallbackLocale: "en",
      messages: { en, hi },
    });
  });

  it("renders English tooltips by default on the desktop toolbar", () => {
    const wrapper = mount(QuickButton, {
      global: { plugins: [pinia, i18n], stubs: { ZoomControls: true } },
    });

    expect(wrapper.find(".quick-btn-save-online").attributes("title")).toBe(
      en.simulator.save_online,
    );
    expect(wrapper.find(".quick-btn-undo").attributes("title")).toBe(en.simulator.undo);
    expect(wrapper.find(".quick-btn-delete").attributes("title")).toBe(
      en.simulator.tooltip.delete_selected,
    );
  });

  it("switches the desktop toolbar tooltips to Hindi when the locale changes", async () => {
    const wrapper = mount(QuickButton, {
      global: { plugins: [pinia, i18n], stubs: { ZoomControls: true } },
    });

    (i18n.global.locale as any).value = "hi";
    await wrapper.vm.$nextTick();

    expect(wrapper.find(".quick-btn-save-online").attributes("title")).toBe(
      hi.simulator.save_online,
    );
    expect(wrapper.find(".quick-btn-save").attributes("title")).toBe(hi.simulator.save_offline);
    expect(wrapper.find(".quick-btn-delete").attributes("title")).toBe(
      hi.simulator.tooltip.delete_selected,
    );
    expect(wrapper.find(".quick-btn-download").attributes("title")).toBe(
      hi.simulator.tooltip.download_as_image,
    );
    expect(wrapper.find(".quick-btn-zoom-fit").attributes("title")).toBe(
      hi.simulator.tooltip.fit_to_screen,
    );
    expect(wrapper.find(".quick-btn-undo").attributes("title")).toBe(hi.simulator.undo);
    expect(wrapper.find(".quick-btn-redo").attributes("title")).toBe(hi.simulator.tooltip.redo);
    expect(wrapper.find(".quick-btn-view").attributes("title")).toBe(hi.simulator.preview_circuit);
  });

  it("switches the mobile toolbar tooltips to Hindi when the locale changes", async () => {
    const wrapper = mount(QuickButtonMobile, {
      global: { plugins: [pinia, i18n], stubs: { ZoomControls: true, Hamburger2: true } },
    });

    (i18n.global.locale as any).value = "hi";
    await wrapper.vm.$nextTick();

    expect(wrapper.find(".quick-btn-save-online").attributes("title")).toBe(
      hi.simulator.save_online,
    );
    expect(wrapper.find(".quick-btn-redo").attributes("title")).toBe(hi.simulator.tooltip.redo);
    expect(wrapper.find(".quick-btn-view").attributes("title")).toBe(hi.simulator.preview_circuit);
  });
});
