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
import ZoomControls from '#/components/Navbar/QuickButton/ZoomControls.vue';

const confirmSingleOptionMock = vi.fn();
vi.mock('#/utils/confirm', async (importOriginal) => {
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

describe('setup regression tests (v1)', () => {
    let pinia;
    let router;
    let appWrapper;
    const defaultDevicePixelRatio = window.devicePixelRatio;
    const defaultDPR = window.DPR;
    const defaultInnerWidth = window.innerWidth;

    beforeEach(() => {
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

    const getSlider = () => document.querySelector('.zoom-slider input.custom-range');
    const getSimArea = () => document.getElementById('simulationArea');

    async function clickPlus() {
        document.querySelector('.zoom-slider-increment').click();
        await nextTick();
    }

    async function clickMinus() {
        document.querySelector('.zoom-slider-decrement').click();
        await nextTick();
    }

    async function clickPlusTimes(n) { for (let i = 0; i < n; i++) await clickPlus(); }
    async function clickMinusTimes(n) { for (let i = 0; i < n; i++) await clickMinus(); }

    function expectZoom(level, scale) {
        expect(getSlider().value).toBe(String(level));
        expect(globalScope.scale).toBeCloseTo(scale, 5);
    }

    async function dragSliderTo(level) {
        const slider = getSlider();
        slider.value = String(level);
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        slider.dispatchEvent(new Event('change', { bubbles: true }));
        await nextTick();
    }

    async function wheelOnCanvas(deltaY) {
        getSimArea().dispatchEvent(new WheelEvent('wheel', { deltaY, cancelable: true }));
        await nextTick();
    }

    async function clickFitToScreen() {
        document.querySelector('.quick-btn-zoom-fit').click();
        await nextTick();
    }

    async function rightClickCentreFocus() {
        document.querySelector('#contextMenu li[data-index="7"]').click();
        await nextTick();
    }

    async function enterLayoutMode() {
        document.querySelector('button.panelButton.custom-btn--primary').click();
        await nextTick();
    }

    async function toggleLightModeViaUi(enabled) {
        vi.advanceTimersByTime(100);
        const checkbox = document.querySelector('input[name="changeLightMode"]');
        checkbox.checked = enabled;
        checkbox.dispatchEvent(new Event('change'));
        await nextTick();
    }

    async function swapControls(width) {
        window.innerWidth = width;
        window.dispatchEvent(new Event('resize'));
        await nextTick();
    }

    async function reloadAtDpr2() {
        Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 2 });
        setup();
        setup();
        await nextTick();
    }

    function withLayoutUpdateMock(fn) {
        const spy = vi.spyOn(layoutMode, 'layoutUpdate').mockImplementation(() => {});
        try {
            return fn();
        } finally {
            spy.mockRestore();
        }
    }

    test('clicking + and - updates scale, rendered slider, redraw, curLevel symmetry, and DPR 1 bounds', async () => {
        const slider = getSlider();
        expect(slider).not.toBeNull();
        const initialScale = globalScope.scale;
        expectZoom(5, initialScale);
        simulationArea.context.clearRect.mockClear();

        await clickPlusTimes(3);
        expectZoom(8, initialScale + 0.3);
        vi.runOnlyPendingTimers();
        expect(simulationArea.context.clearRect).toHaveBeenCalled();

        await dragSliderTo(9);
        expect(globalScope.scale).toBeCloseTo(initialScale + 0.4, 5);
        await clickMinusTimes(4);
        expectZoom(5, initialScale);

        await dragSliderTo(0);
        await clickMinus();
        expectZoom(0, 0.5);
        await dragSliderTo(35);
        await clickPlus();
        expectZoom(35, 4.0);
    });

    test('Fit to Screen and right-click Centre Focus sync slider cleanly and zoom about viewport centre', async () => {
        window.width = 1000;
        window.height = 1000;
        await clickPlusTimes(2);
        expect(getSlider().value).toBe('7');

        await clickFitToScreen();
        expectZoom(5, 1);

        // Next button and slider steps stay smooth and zoom around viewport centre, ignoring mouse position
        const oxBefore = globalScope.ox;
        const oyBefore = globalScope.oy;
        const scaleBefore = globalScope.scale;
        const expectedCenterX = (window.width / 2 - oxBefore) / scaleBefore;
        const expectedCenterY = (window.height / 2 - oyBefore) / scaleBefore;
        simulationArea.mouseX = 9999;
        simulationArea.mouseY = 9999;

        await clickPlus();
        expectZoom(6, 1.1);
        expect(globalScope.ox).toBe(oxBefore - Math.round(expectedCenterX * (globalScope.scale - scaleBefore)));
        expect(globalScope.oy).toBe(oyBefore - Math.round(expectedCenterY * (globalScope.scale - scaleBefore)));

        await clickMinus();
        expect(globalScope.scale).toBeCloseTo(scaleBefore, 5);
        expect(globalScope.ox).toBeCloseTo(oxBefore, 0);
        expect(globalScope.oy).toBeCloseTo(oyBefore, 0);

        await dragSliderTo(7);
        expect(globalScope.scale).toBeCloseTo(1.2, 5);
        expect(globalScope.ox).toBe(oxBefore - Math.round(expectedCenterX * (globalScope.scale - scaleBefore)));
        await rightClickCentreFocus();
        expectZoom(5, 1);

        await clickPlus();
        expect(getSlider().value).toBe('6');
        globalScope.centerFocus(false);
        await nextTick();
        expect(getSlider().value).toBe('6');
    });

    test('wheel zoom at DPR 1 bounds keeps next button step accurate', async () => {
        await dragSliderTo(1);
        await wheelOnCanvas(120);
        expect(getSlider().value).toBe('0');
        const scaleAtMin = globalScope.scale;
        await clickPlus();
        expectZoom(1, scaleAtMin + 0.1);

        await dragSliderTo(35);
        await wheelOnCanvas(-120);
        expect(getSlider().value).toBe('35');
        const scaleAtMax = globalScope.scale;
        await clickMinus();
        expectZoom(34, scaleAtMax - 0.1);
    });

    test('desktop and mobile zoom controls share live zoom state across viewport resizes', async () => {
        await dragSliderTo(0);
        await swapControls(500);
        expect(document.querySelector('.quick-btn-mobile')).not.toBeNull();
        expect(getSlider().value).toBe('0');

        await swapControls(1024);
        expect(document.querySelector('.quick-btn')).not.toBeNull();
        expect(getSlider().value).toBe('0');

        await dragSliderTo(7);
        expect(globalScope.scale).toBeCloseTo(1.2, 5);
        await swapControls(500);
        expect(getSlider().value).toBe('7');

        await clickPlus();
        expectZoom(8, 1.3);
        await swapControls(1024);
        expect(getSlider().value).toBe('8');
    });

    test('DPR 2 supports full [0.5, 8.0] range and wheel sync, while lightMode enforces DPR 1 limits', async () => {
        await reloadAtDpr2();
        const slider = getSlider();
        expect(slider.max).toBe('75');
        expectZoom(15, 2.0);

        await wheelOnCanvas(-120);
        expectZoom(17, 2.2);

        await clickMinusTimes(17);
        expectZoom(0, 0.5);
        await clickMinus();
        expectZoom(0, 0.5);

        await clickPlusTimes(75);
        expectZoom(75, 8.0);
        await clickPlus();
        expectZoom(75, 8.0);

        await dragSliderTo(74);
        expect(globalScope.scale).toBeCloseTo(7.9, 5);

        await toggleLightModeViaUi(true);
        await nextTick();
        expect(slider.max).toBe('35');
        expectZoom(35, 3.95);

        await toggleLightModeViaUi(false);
        await nextTick();
        expect(slider.max).toBe('75');
        expectZoom(74, 7.9);

        await toggleLightModeViaUi(true);
        await nextTick();
        expect(slider.max).toBe('35');
        expectZoom(35, 3.95);

        await dragSliderTo(35);
        expect(globalScope.scale).toBeCloseTo(4.0, 5);
        await clickPlus();
        expectZoom(35, 4.0);
    });

    test('layout mode syncs slider on enter and exit, leaves it unchanged on Fit to Screen and Centre Focus, and keeps wheel synced', async () => {
        await dragSliderTo(35);
        expect(globalScope.scale).toBeCloseTo(4.0, 5);
        await enterLayoutMode();
        expectZoom(8, 1.3);

        await clickPlus();
        expectZoom(9, 1.4);
        await clickPlus();
        expectZoom(10, 1.5);

        globalScope.scale = 3.0;
        await clickFitToScreen();
        expect(getSlider().value).toBe('10');
        await rightClickCentreFocus();
        expect(getSlider().value).toBe('10');

        await withLayoutUpdateMock(() => wheelOnCanvas(-120));
        expectZoom(26, 3.1);

        window.width = 1000;
        window.height = 1000;
        await enterLayoutMode();
        expectZoom(5, 1.0);
    });

    test('switching circuits or simulator re-entry syncs slider immediately in both directions and on + click', async () => {
        const firstId = globalScope.id;
        await dragSliderTo(35);
        expectZoom(35, 4.0);

        newCircuit('Circuit 2');
        await nextTick();
        expectZoom(5, 1.0);
        const tabs = document.querySelectorAll('#tabsBar .circuits.toolbarButton');
        expect(tabs.length).toBeGreaterThanOrEqual(2);

        await dragSliderTo(0);
        expect(getSlider().value).toBe('0');

        tabs[0].click();
        await nextTick();
        expect(globalScope.id).toBe(firstId);
        expectZoom(35, 4.0);

        tabs[1].click();
        await nextTick();
        expect(globalScope.id).not.toBe(firstId);
        expectZoom(0, 0.5);

        await clickPlus();
        expectZoom(1, 0.6);

        await dragSliderTo(35);
        setup();
        await nextTick();
        expectZoom(5, 1.0);

        const zoomMod = await import('../src/commands/zoom');
        expect(typeof zoomMod.setCurLevel).toBe('function');
        expect(zoomMod.zoomLevel).toBeDefined();
        zoomMod.zoomLevel.value = 10;
        zoomMod.setCurLevel(35);
        await nextTick();
        await clickPlus();
        expectZoom(6, 1.1);
    });

    test('clamped + from sub-minimum fitted scale 0.2 reconciles slider, and fractional endpoints 3.96/0.54 complete final step', async () => {
        await dragSliderTo(0);
        globalScope.scale = 0.2;
        await clickPlus();
        expectZoom(0, 0.5);
        await clickPlusTimes(35);
        expectZoom(35, 4.0);

        await dragSliderTo(0);
        globalScope.scale = 0.2;
        await dragSliderTo(35);
        expectZoom(35, 4.0);

        await dragSliderTo(5);
        await dragSliderTo(6);
        expectZoom(6, 1.1);

        await dragSliderTo(35);
        globalScope.scale = 3.96;
        await clickPlus();
        expectZoom(35, 4.0);

        await dragSliderTo(0);
        globalScope.scale = 0.54;
        await clickMinus();
        expectZoom(0, 0.5);
    });

    test.each([
        { label: 'Ctrl++', key: '=', keyCode: 187, expectedScale: 1.1, expectedLevel: '6' },
        { label: 'Ctrl+-', key: '-', keyCode: 189, expectedScale: 0.9, expectedLevel: '4' },
    ])('keyboard shortcut $label updates scale and syncs slider immediately', async ({ key, keyCode, expectedScale, expectedLevel }) => {
        await dragSliderTo(5);
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        window.width = 1000;
        window.height = 1000;
        simulationArea.mouseRawX = 100;
        simulationArea.mouseRawY = 100;

        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', bubbles: true }));
        window.dispatchEvent(new KeyboardEvent('keydown', { key, keyCode, ctrlKey: true, bubbles: true }));
        window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control', bubbles: true }));
        await nextTick();

        expectZoom(expectedLevel, expectedScale);
    });

    test('load() syncs slider to fitted scale when focussedCircuit is missing and when focussedCircuit is set', async () => {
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

        await dragSliderTo(20);
        load(dataNoFocus);
        await nextTick();
        const fittedScale = globalScope.scale;
        expect(fittedScale).toBeLessThan(0.95);
        const expectedFittedLevel = String(Math.max(0, Math.min(35, Math.round((fittedScale - 0.5) * 10))));
        expect(expectedFittedLevel).not.toBe('5');
        expect(getSlider().value).toBe(expectedFittedLevel);

        const dataWithFocus = JSON.parse(JSON.stringify(dataNoFocus));
        dataWithFocus.focussedCircuit = String(dataWithFocus.scopes[0].id);
        await dragSliderTo(20);
        load(dataWithFocus);
        await nextTick();
        expect(globalScope.scale).toBeCloseTo(fittedScale, 5);
        expect(globalScope.scale).not.toBeCloseTo(2.5, 5);
        expect(globalScope.scale).not.toBeCloseTo(1, 5);
        expect(getSlider().value).toBe(expectedFittedLevel);
    });

    test('ZoomControls cold-mount at DPR 2 updates maxZoomLevel to 75 before setup()', async () => {
        Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 2 });
        window.DPR = 2;

        const controls = mount(ZoomControls);
        await nextTick();
        expect(controls.find('input[type="range"]').attributes('max')).toBe('75');
        controls.unmount();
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

    async function pinchOnCanvas(distances) {
        dispatchTouch('touchstart', [[100, 100], [100 + distances[0], 100]]);
        for (const d of distances) {
            dispatchTouch('touchmove', [[100, 100], [100 + d, 100]]);
        }
        dispatchTouch('touchend', []);
        await nextTick();
    }

    test.each([
        { label: 'pinch out', layout: false, distances: [100, 120, 140, 160], expectedScale: 1.2, expectedLevel: '7' },
        { label: 'pinch in', layout: false, distances: [200, 180, 160, 140], expectedScale: 0.8, expectedLevel: '3' },
        { label: 'pinch in layout mode', layout: true, distances: [100, 120, 140, 160], expectedScale: 1.5, expectedLevel: '10' },
        { label: 'pinch hitting high limit', layout: false, distances: Array.from({ length: 60 }, (_, i) => 100 + i * 5), expectedScale: 4.0, expectedLevel: '35' },
        { label: 'pinch hitting low limit', layout: false, distances: Array.from({ length: 70 }, (_, i) => 500 - i * 5), expectedScale: 0.5, expectedLevel: '0' },
    ])('two-finger $label updates scale and syncs slider', async ({ layout, distances, expectedScale, expectedLevel }) => {
        if (layout) await enterLayoutMode();
        await pinchOnCanvas(distances);
        expect(getSlider().max).toBe('35');
        expectZoom(expectedLevel, expectedScale);
    });
});

