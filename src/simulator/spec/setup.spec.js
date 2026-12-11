import { nextTick } from 'vue';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { setup } from '../src/setup';
import { generateSaveData } from '../src/data/save';
import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';
import simulator from '#/pages/simulatorHandler.vue';
import { createRouter, createWebHistory } from 'vue-router';
import i18n from '#/locales/i18n';
import vuetify from '#/plugins/vuetify';
import { routes } from '#/router';
import { useProjectStore } from '#/store/projectStore';
import { layoutModeGet, layoutModeSet } from '../src/layoutMode';
import * as layoutMode from '../src/layoutMode';
import { simulationArea } from '../src/simulationArea';
import { changeLightMode } from '../src/engine';
import { newCircuit } from '../src/circuit';
import load from '../src/data/load';

const confirmSingleOptionMock = vi.fn();
vi.mock('#/components/helpers/confirmComponent/ConfirmComponent.vue', async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        confirmSingleOption: (...args) => confirmSingleOptionMock(...args),
    };
});

vi.mock('codemirror', async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        fromTextArea: vi.fn(() => ({ setValue: () => {} })),
    };
});

vi.mock('codemirror-editor-vue3', () => ({
    defineSimpleMode: vi.fn(),
}));

describe('setup regression tests', () => {
    let pinia;
    let router;
    let appWrapper;
    const defaultDevicePixelRatio = window.devicePixelRatio;
    const defaultDPR = window.DPR;
    const defaultInnerWidth = window.innerWidth;
    let trackedWindowListeners = [];
    const originalWindowAddEventListener = window.addEventListener.bind(window);

    beforeEach(() => {
        trackedWindowListeners = [];
        window.addEventListener = (type, listener, options) => {
            if (type === 'keydown' || type === 'keyup') {
                trackedWindowListeners.push([type, listener, options]);
            }
            return originalWindowAddEventListener(type, listener, options);
        };
        pinia = createPinia();
        setActivePinia(pinia);

        router = createRouter({
            history: createWebHistory(),
            routes,
        });

        const elem = document.createElement('div');
        if (document.body) {
            document.body.appendChild(elem);
        }

        global.document.createRange = vi.fn(() => ({
            setEnd: vi.fn(),
            setStart: vi.fn(),
            getBoundingClientRect: vi.fn(() => ({
                x: 0,
                y: 0,
                width: 0,
                height: 0,
                top: 0,
                right: 0,
                bottom: 0,
                left: 0,
            })),
            getClientRects: vi.fn(() => ({
                item: vi.fn(() => null),
                length: 0,
                [Symbol.iterator]: vi.fn(() => []),
            })),
        }));

        global.globalScope = global.globalScope || {};

        global.fetch = vi.fn().mockImplementation(() =>
            Promise.resolve({
                ok: true,
                json: () =>
                    Promise.resolve({
                        data: {
                            id: '1',
                            attributes: {
                                name: 'User',
                                profile_picture: 'original/Default.jpg',
                                locale: 'en',
                                admin: false,
                            },
                        },
                    }),
            })
        );

        window.logixProjectId = 0;

        appWrapper = mount(simulator, {
            global: {
                plugins: [pinia, router, i18n, vuetify],
            },
            attachTo: elem,
        });

        confirmSingleOptionMock.mockClear();
    });

    afterEach(() => {
        vi.runOnlyPendingTimers();
        vi.clearAllTimers();
        window.logixProjectId = 0;
        if (layoutModeGet()) layoutModeSet(false);
        if (window.lightMode) changeLightMode(false);
        Object.defineProperty(window, 'devicePixelRatio', {
            configurable: true,
            value: defaultDevicePixelRatio,
        });
        window.DPR = defaultDPR;
        window.innerWidth = defaultInnerWidth;
        window.dispatchEvent(new Event('resize'));
        $(document).off('input change', '#customRange1');
        trackedWindowListeners.forEach(([type, listener, options]) => {
            window.removeEventListener(type, listener, options);
        });
        window.addEventListener = originalWindowAddEventListener;
        appWrapper?.unmount();
        document.body.innerHTML = '';
    });

    test('null circuit_data should load cleanly with no error popup', async () => {
        // Stub fetch to return null (simulating a new assignment)
        global.fetch = vi.fn().mockImplementation((url) => {
            if (typeof url === 'string' && url.includes('circuit_data')) {
                return Promise.resolve({
                    ok: true,
                    json: () => Promise.resolve(null),
                });
            }
            return Promise.resolve({
                ok: true,
                json: () => Promise.resolve({ data: { id: 1, attributes: { name: 'Assignment' } } }),
            });
        });

        window.logixProjectId = 123;

        setup();

        const projectStore = useProjectStore();
        await vi.waitFor(() => expect(projectStore.getProjectName).toBe('Assignment'));

        // Assert that the error popup ('Error: Could not load.') was NOT shown
        expect(confirmSingleOptionMock).not.toHaveBeenCalled();
    });

    test('null circuit_data preserves assignment project name from project endpoint', async () => {
        global.fetch = vi.fn().mockImplementation((url) => {
            if (typeof url === 'string' && url.includes('circuit_data')) {
                return Promise.resolve({
                    ok: true,
                    json: () => Promise.resolve(null),
                });
            }
            if (typeof url === 'string' && url.includes('/api/v1/projects/123')) {
                return Promise.resolve({
                    ok: true,
                    json: () => Promise.resolve({
                        data: {
                            id: '123',
                            type: 'project',
                            attributes: {
                                name: 'Student/Assignment 1',
                            },
                        },
                    }),
                });
            }
            return Promise.resolve({
                ok: true,
                json: () =>
                    Promise.resolve({
                        data: {
                            id: '1',
                            attributes: {
                                name: 'User',
                                profile_picture: 'original/Default.jpg',
                                locale: 'en',
                                admin: false,
                            },
                        },
                    }),
            });
        });

        window.logixProjectId = 123;

        setup();

        const projectStore = useProjectStore();
        await vi.waitFor(() => expect(projectStore.getProjectName).toBe('Student/Assignment 1'));

        expect(confirmSingleOptionMock).not.toHaveBeenCalled();
        expect(projectStore.getProjectNameDefined).toBe(true);

        const savedData = await generateSaveData();
        const savedName = typeof savedData === 'string' ? JSON.parse(savedData).name : savedData.name;
        expect(savedName).toBe('Student/Assignment 1');
    });

    const getSlider = () => document.querySelector('#customRange1');
    const getSimArea = () => document.getElementById('simulationArea');
    const clickPlus = () => document.querySelector('.zoom-slider-increment').click();
    const clickMinus = () => document.querySelector('.zoom-slider-decrement').click();
    const clickPlusTimes = (n) => { for (let i = 0; i < n; i++) clickPlus(); };
    const clickMinusTimes = (n) => { for (let i = 0; i < n; i++) clickMinus(); };
    const clickFitToScreen = () => document.querySelector('.quick-btn-zoom-fit').click();
    const rightClickCentreFocus = () => document.querySelector('#contextMenu li[data-index="7"]').click();
    const enterLayoutMode = () => document.querySelector('button.panelButton.custom-btn--primary').click();

    function expectZoom(level, scale) {
        expect(getSlider().value).toBe(String(level));
        expect(globalScope.scale).toBeCloseTo(scale, 5);
    }

    function dragSliderTo(level) {
        const slider = getSlider();
        slider.value = String(level);
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        slider.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function wheelOnCanvas(delta, eventType = 'mousewheel') {
        const simArea = getSimArea();
        const event = new Event(eventType);
        if (eventType === 'DOMMouseScroll') event.detail = delta;
        else event.wheelDelta = delta;
        simArea.dispatchEvent(event);
    }

    function toggleLightModeViaUi(enabled) {
        vi.advanceTimersByTime(100);
        const checkbox = document.querySelector('input[name="changeLightMode"]');
        checkbox.checked = enabled;
        checkbox.dispatchEvent(new Event('change'));
    }

    async function swapControls(width) {
        window.innerWidth = width;
        window.dispatchEvent(new Event('resize'));
        await nextTick();
    }

    function reloadAtDpr2() {
        Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 2 });
        setup();
        const staleSimArea = getSimArea();
        staleSimArea.parentNode.replaceChild(staleSimArea.cloneNode(true), staleSimArea);
        $(document).off('input change', '#customRange1');
        setup();
    }

    test('embedded setup tolerates a missing zoom slider', () => {
        const previousEmbed = window.embed;
        window.embed = true;
        getSlider()?.remove();

        try {
            expect(() => setup()).not.toThrow();
        } finally {
            if (previousEmbed === undefined) delete window.embed;
            else window.embed = previousEmbed;
        }
    });

    function withLayoutUpdateMock(fn) {
        const spy = vi.spyOn(layoutMode, 'layoutUpdate').mockImplementation(() => {});
        try {
            fn();
        } finally {
            spy.mockRestore();
        }
    }

    test('clicking + and - updates scale, slider thumb, redraw, curLevel symmetry, and DPR 1 bounds', () => {
        const slider = getSlider();
        expect(slider).not.toBeNull();
        const initialScale = globalScope.scale;
        expectZoom(5, initialScale);
        simulationArea.context.clearRect.mockClear();

        clickPlusTimes(3);
        expectZoom(8, initialScale + 0.3);
        vi.runOnlyPendingTimers();
        expect(simulationArea.context.clearRect).toHaveBeenCalled();

        dragSliderTo(9);
        expect(globalScope.scale).toBeCloseTo(initialScale + 0.4, 5);
        clickMinusTimes(4);
        expectZoom(5, initialScale);

        dragSliderTo(0);
        clickMinus();
        expectZoom(0, 0.5);
        dragSliderTo(35);
        clickPlus();
        expectZoom(35, 4.0);
    });

    test('Fit to Screen and right-click Centre Focus sync slider cleanly and zoom about viewport centre', () => {
        window.width = 1000;
        window.height = 1000;
        clickPlusTimes(2);
        expect(getSlider().value).toBe('7');

        clickFitToScreen();
        expectZoom(5, 1);

        // Next button and slider steps stay smooth and zoom around viewport centre, ignoring mouse position
        const oxBefore = globalScope.ox;
        const oyBefore = globalScope.oy;
        const scaleBefore = globalScope.scale;
        const expectedCenterX = (window.width / 2 - oxBefore) / scaleBefore;
        const expectedCenterY = (window.height / 2 - oyBefore) / scaleBefore;
        simulationArea.mouseX = 9999;
        simulationArea.mouseY = 9999;

        clickPlus();
        expectZoom(6, 1.1);
        expect(globalScope.ox).toBe(oxBefore - Math.round(expectedCenterX * (globalScope.scale - scaleBefore)));
        expect(globalScope.oy).toBe(oyBefore - Math.round(expectedCenterY * (globalScope.scale - scaleBefore)));

        clickMinus();
        expect(globalScope.scale).toBeCloseTo(scaleBefore, 5);
        expect(globalScope.ox).toBeCloseTo(oxBefore, 0);
        expect(globalScope.oy).toBeCloseTo(oyBefore, 0);

        dragSliderTo(7);
        expect(globalScope.scale).toBeCloseTo(1.2, 5);
        rightClickCentreFocus();
        expectZoom(5, 1);

        // Direct internal centerFocus call does not touch slider
        clickPlus();
        expect(getSlider().value).toBe('6');
        globalScope.centerFocus(false);
        expect(getSlider().value).toBe('6');
    });

    test('wheel zoom at DPR 1 bounds (including DOMMouseScroll) keeps next button step accurate', () => {
        dragSliderTo(1);
        wheelOnCanvas(-120);
        expect(getSlider().value).toBe('0');
        const scaleAtMin = globalScope.scale;
        clickPlus();
        expectZoom(1, scaleAtMin + 0.1);

        dragSliderTo(35);
        wheelOnCanvas(-3, 'DOMMouseScroll');
        expect(getSlider().value).toBe('35');
        const scaleAtMax = globalScope.scale;
        clickMinus();
        expectZoom(34, scaleAtMax - 0.1);
    });

    test('DPR 2 supports full [0.5, 8.0] range and wheel sync, while lightMode enforces DPR 1 limits', () => {
        reloadAtDpr2();
        const slider = getSlider();
        expect(slider.max).toBe('75');
        expectZoom(15, 2.0);

        wheelOnCanvas(120);
        expectZoom(17, 2.2);

        clickMinusTimes(17);
        expectZoom(0, 0.5);
        clickMinus();
        expectZoom(0, 0.5);

        clickPlusTimes(75);
        expectZoom(75, 8.0);
        clickPlus();
        expectZoom(75, 8.0);

        dragSliderTo(74);
        expect(globalScope.scale).toBeCloseTo(7.9, 5);

        toggleLightModeViaUi(true);
        expect(slider.max).toBe('35');
        expectZoom(35, 3.95);

        toggleLightModeViaUi(false);
        expect(slider.max).toBe('75');
        expectZoom(74, 7.9);

        toggleLightModeViaUi(true);
        expect(slider.max).toBe('35');
        expectZoom(35, 3.95);

        dragSliderTo(35);
        expect(globalScope.scale).toBeCloseTo(4.0, 5);
        clickPlus();
        expectZoom(35, 4.0);
    });

    test('layout mode syncs slider on enter and exit, leaves it unchanged on Fit to Screen and Centre Focus, and keeps wheel synced', () => {
        dragSliderTo(35);
        expect(globalScope.scale).toBeCloseTo(4.0, 5);
        enterLayoutMode();
        expectZoom(8, 1.3);

        clickPlus();
        expectZoom(9, 1.4);
        clickPlus();
        expectZoom(10, 1.5);

        globalScope.scale = 3.0;
        clickFitToScreen();
        expect(getSlider().value).toBe('10');
        rightClickCentreFocus();
        expect(getSlider().value).toBe('10');

        dragSliderTo(35);
        withLayoutUpdateMock(() => wheelOnCanvas(-120));
        expectZoom(34, 3.9);
        clickPlus();
        expectZoom(35, 4.0);

        window.width = 1000;
        window.height = 1000;
        enterLayoutMode();
        expectZoom(5, 1.0);
    });

    test.each([
        { label: 'normal mode', layout: false },
        { label: 'layout mode', layout: true },
    ])('desktop<->mobile control swap in $label clamps - at 0.5 and steps + at 1.0', async ({ layout }) => {
        if (layout) enterLayoutMode();
        dragSliderTo(0);
        await swapControls(500);
        expect(document.querySelector('.quick-btn-mobile')).not.toBeNull();
        expect(getSlider().value).toBe('0');
        clickMinus();
        expectZoom(0, 0.5);

        await swapControls(1024);
        expect(document.querySelector('.quick-btn')).not.toBeNull();
        expect(getSlider().value).toBe('0');

        dragSliderTo(5);
        await swapControls(500);
        expect(getSlider().value).toBe('5');
        clickPlus();
        expectZoom(6, 1.1);

        await swapControls(1024);
        expect(getSlider().value).toBe('6');
    });

    test('switching circuit tabs and simulator re-entry sync slider immediately in both directions', async () => {
        const firstId = globalScope.id;
        dragSliderTo(35);
        expectZoom(35, 4.0);

        newCircuit('Circuit 2');
        await nextTick();
        expect(globalScope.id).not.toBe(firstId);
        expectZoom(5, 1.0);

        dragSliderTo(0);
        expectZoom(0, 0.5);

        const tabs = document.querySelectorAll('#tabsBar .circuits.toolbarButton');
        expect(tabs.length).toBeGreaterThanOrEqual(2);
        tabs[0].click();
        await nextTick();
        expect(globalScope.id).toBe(firstId);
        expectZoom(35, 4.0);

        tabs[1].click();
        await nextTick();
        expectZoom(0, 0.5);

        // Re-entering simulator via setup() resets slider and does not double-step on + click
        setup();
        expectZoom(5, 1.0);
        clickPlus();
        expectZoom(6, 1.1);
    });

    test('endpoint clamping from sub-minimum 0.2, fractional 3.96/0.54, and stale slider value', () => {
        dragSliderTo(0);
        globalScope.scale = 0.2;
        clickPlus();
        expectZoom(1, 0.6);
        clickPlusTimes(34);
        expectZoom(35, 4.0);

        dragSliderTo(0);
        globalScope.scale = 0.2;
        dragSliderTo(35);
        expectZoom(35, 4.0);

        dragSliderTo(5);
        dragSliderTo(6);
        expectZoom(6, 1.1);

        dragSliderTo(35);
        globalScope.scale = 3.96;
        clickPlus();
        expectZoom(35, 4.0);

        dragSliderTo(0);
        globalScope.scale = 0.54;
        clickMinus();
        expectZoom(0, 0.5);

        getSlider().value = '20';
        clickMinus();
        expectZoom(0, 0.5);
    });

    test('zoom buttons, wheel, Fit to Screen without slider, and cold mount with undefined globalScope do not throw', async () => {
        const prevScope = globalThis.globalScope;
        globalThis.globalScope = undefined;
        try {
            await swapControls(500);
            expect(getSlider().value).toBe('5');
        } finally {
            globalThis.globalScope = prevScope;
        }
        await swapControls(1024);

        getSlider().remove();
        simulationArea.mouseX = 100;
        simulationArea.mouseY = 100;
        const initialScale = globalScope.scale;

        expect(() => clickPlus()).not.toThrow();
        expect(globalScope.scale).toBeCloseTo(initialScale + 0.1, 5);
        expect(() => clickMinus()).not.toThrow();
        expect(globalScope.scale).toBeCloseTo(initialScale, 5);
        expect(() => wheelOnCanvas(0)).not.toThrow();
        expect(() => clickFitToScreen()).not.toThrow();
    });

    test.each([
        { label: 'Ctrl++', startLevel: 5, key: '=', keyCode: 187, ctrl: true, expectedScale: 1.1, expectedLevel: '6' },
        { label: 'Ctrl+-', startLevel: 5, key: '-', keyCode: 189, ctrl: true, expectedScale: 0.9, expectedLevel: '4' },
        { label: 'F fit-to-selection', startLevel: 15, key: 'f', keyCode: 70, ctrl: false, expectedScale: 1.0, expectedLevel: '5' },
    ])('keyboard shortcut $label updates scale and syncs slider immediately', ({ startLevel, key, keyCode, ctrl, expectedScale, expectedLevel }) => {
        dragSliderTo(startLevel);
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        window.width = 1000;
        window.height = 1000;
        simulationArea.mouseRawX = 100;
        simulationArea.mouseRawY = 100;

        if (ctrl) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', bubbles: true }));
        window.dispatchEvent(new KeyboardEvent('keydown', { key, keyCode, ctrlKey: ctrl, bubbles: true }));
        if (ctrl) window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control', bubbles: true }));

        expectZoom(expectedLevel, expectedScale);
    });

    test('load() syncs slider to fitted scale when focussedCircuit is missing and when focussedCircuit is set', () => {
        window.width = 1000;
        window.height = 1000;
        const ctx = getSimArea().getContext('2d');
        if (ctx && !ctx.setLineDash) ctx.setLineDash = vi.fn();
        if (simulationArea.context && !simulationArea.context.setLineDash) simulationArea.context.setLineDash = vi.fn();
        const rect = (x) => ({ x, y: 0, objectType: 'Rectangle', label: '', direction: 'RIGHT', labelDirection: 'LEFT', propagationDelay: 0, customData: { constructorParamaters: [2, 2] } });
        const dataNoFocus = {
            name: 'NoFocus', timePeriod: 500, clockEnabled: true, projectId: 0,
            scopes: [{ layout: { width: 100, height: 100, title_x: 50, title_y: 13, titleEnabled: true }, id: 1001, name: 'Main', allNodes: [], Rectangle: [rect(-600), rect(600)] }],
        };

        dragSliderTo(20);
        load(dataNoFocus);
        const fittedScale = globalScope.scale;
        expect(fittedScale).toBeLessThan(0.95);
        const expectedFittedLevel = String(Math.max(0, Math.min(35, Math.round((fittedScale - 0.5) * 10))));
        expect(expectedFittedLevel).not.toBe('5');
        expect(getSlider().value).toBe(expectedFittedLevel);

        const dataWithFocus = JSON.parse(JSON.stringify(dataNoFocus));
        dataWithFocus.focussedCircuit = String(dataWithFocus.scopes[0].id);
        dragSliderTo(20);
        load(dataWithFocus);
        expect(globalScope.scale).toBeCloseTo(fittedScale, 5);
        expect(globalScope.scale).not.toBeCloseTo(2.5, 5);
        expect(globalScope.scale).not.toBeCloseTo(1, 5);
        expect(getSlider().value).toBe(expectedFittedLevel);

        const previousEmbed = window.embed;
        window.embed = true;
        getSlider().remove();
        try {
            expect(() => load(dataWithFocus)).not.toThrow();
        } finally {
            if (previousEmbed === undefined) delete window.embed;
            else window.embed = previousEmbed;
        }
    });

    function dispatchTouch(type, touches) {
        const list = touches.map(([clientX, clientY], identifier) => ({ clientX, clientY, identifier }));
        const ev = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'touches', { value: list });
        Object.defineProperty(ev, 'targetTouches', { value: list });
        Object.defineProperty(ev, 'changedTouches', {
            value: list.length ? list : [{ clientX: 100, clientY: 100, identifier: 0 }],
        });
        getSimArea().dispatchEvent(ev);
    }

    function pinchOnCanvas(distances) {
        dispatchTouch('touchstart', [[100, 100], [100 + distances[0], 100]]);
        for (const d of distances) {
            dispatchTouch('touchmove', [[100, 100], [100 + d, 100]]);
        }
        dispatchTouch('touchend', []);
    }

    test.each([
        { label: 'pinch out', layout: false, mode: 'out' },
        { label: 'pinch in', layout: false, mode: 'in' },
        { label: 'pinch in layout mode', layout: true, mode: 'out' },
        { label: 'pinch hitting limits', layout: false, mode: 'limits' },
    ])('two-finger $label updates scale and syncs slider', ({ layout, mode }) => {
        if (layout) enterLayoutMode();
        else dragSliderTo(5);
        const slider = getSlider();
        const startScale = globalScope.scale;

        if (mode === 'out') {
            pinchOnCanvas([100, 120, 140, 160, 180, 200]);
            expect(globalScope.scale).toBeGreaterThan(startScale);
        } else if (mode === 'in') {
            pinchOnCanvas(Array.from({ length: 20 }, (_, i) => 100 + i * 10));
            const peakScale = globalScope.scale;
            pinchOnCanvas([280, 260, 240, 220, 200, 180]);
            expect(globalScope.scale).toBeLessThan(peakScale);
        } else {
            pinchOnCanvas(Array.from({ length: 80 }, (_, i) => 100 + i * 5));
            expectZoom(35, 4.0);
            pinchOnCanvas(Array.from({ length: 80 }, (_, i) => 500 - i * 5));
            expectZoom(10, 1.5);
        }

        const level = Number(slider.value);
        expect(level).toBeGreaterThanOrEqual(0);
        expect(level).toBeLessThanOrEqual(Number(slider.max));
        expect(slider.value).toBe(String(Math.round((globalScope.scale - 0.5) * 10)));
    });
});
