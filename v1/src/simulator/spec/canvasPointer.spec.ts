import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createRouter, createWebHistory } from 'vue-router';
import i18n from '#/locales/i18n';
import vuetify from '#/plugins/vuetify';
import { routes } from '#/router';
import simulator from '#/pages/simulator.vue';
import { simulationArea } from '#/simulator/src/simulationArea';
import { useSimulatorMobileStore } from '#/store/simulatorMobileStore';
import * as pointerCommands from '#/simulator/src/commands/pointer';

vi.mock('codemirror', async (importOriginal) => {
    const actual = await importOriginal<typeof import('codemirror')>();
    return { ...actual, fromTextArea: vi.fn(() => ({ setValue: () => {} })) };
});
vi.mock('codemirror-editor-vue3', () => ({ defineSimpleMode: vi.fn() }));

type Pt = { clientX: number; clientY: number };

const mouse = (target: EventTarget, type: string, clientX: number, clientY: number, buttons = 0) =>
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, buttons }));

const touch = (target: EventTarget, type: string, touches: Pt[], changedTouches: Pt[] = touches) => {
    const ev = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(ev, {
        touches: { value: touches, configurable: true },
        targetTouches: { value: touches, configurable: true },
        changedTouches: { value: changedTouches, configurable: true },
    });
    return target.dispatchEvent(ev);
};

describe('Canvas pointer release outside #simulationArea (v1)', () => {
    let wrapper: VueWrapper;
    let canvas: HTMLCanvasElement;
    let navbar: HTMLElement;

    const startPan = (mode: 'mouse' | 'touch', x1 = 100, y1 = 100, x2 = 160, y2 = 140) => {
        if (mode === 'mouse') {
            mouse(canvas, 'mousedown', x1, y1, 1);
            vi.advanceTimersByTime(120);
            mouse(canvas, 'mousemove', x2, y2, 1);
        } else {
            touch(canvas, 'touchstart', [{ clientX: x1, clientY: y1 }]);
            vi.advanceTimersByTime(120);
            touch(canvas, 'touchmove', [{ clientX: x2, clientY: y2 }]);
        }
        vi.advanceTimersByTime(50);
    };

    const assertNoGhostPan = (mode: 'mouse' | 'touch') => {
        const ox = globalScope.ox;
        const oy = globalScope.oy;
        if (mode === 'mouse') mouse(canvas, 'mousemove', 260, 240, 0);
        else touch(canvas, 'touchmove', [{ clientX: 260, clientY: 240 }]);
        vi.advanceTimersByTime(250);
        expect(globalScope.ox).toBe(ox);
        expect(globalScope.oy).toBe(oy);
        expect(simulationArea.mouseDown).toBe(false);
        expect(canvas.style.cursor).not.toBe('grabbing');
    };

    beforeAll(() => {
        const pinia = createPinia();
        setActivePinia(pinia);
        const router = createRouter({ history: createWebHistory(), routes });
        const elem = document.createElement('div');
        document.body.appendChild(elem);

        const emptyRect = { x: 0, y: 0, width: 0, height: 0, top: 0, right: 0, bottom: 0, left: 0 };
        global.document.createRange = vi.fn(() => ({
            setEnd: vi.fn(),
            setStart: vi.fn(),
            getBoundingClientRect: vi.fn(() => emptyRect),
            getClientRects: vi.fn(() => ({ item: vi.fn(() => null), length: 0, [Symbol.iterator]: vi.fn(() => []) })),
        })) as unknown as typeof document.createRange;

        localStorage.setItem('tutorials_tour_done', 'true');
        (window as any).logixProjectId = 0;
        (global as any).globalScope = (global as any).globalScope || {};

        wrapper = mount(simulator, { global: { plugins: [pinia, router, i18n, vuetify] }, attachTo: elem });
        canvas = document.getElementById('simulationArea') as HTMLCanvasElement;
        navbar = document.querySelector('.navbar') as HTMLElement;
    });

    beforeEach(() => {
        vi.useFakeTimers();
        simulationArea.mouseDown = false;
        simulationArea.touch = false;
        simulationArea.selected = false;
        simulationArea.lastSelected = undefined;
        simulationArea.hover = undefined;
        globalScope.ox = 0;
        globalScope.oy = 0;
        canvas.style.cursor = 'default';
        vi.restoreAllMocks();
    });

    afterAll(() => {
        wrapper.unmount();
    });

    // Behaviour 1: ghost mouse pan on .navbar and window
    it.each([
        ['.navbar', () => navbar, 200, 10],
        ['window', () => window, -20, -20],
    ])('stops panning and resets cursor when mouseup occurs on %s', (_label, getTarget, rx, ry) => {
        startPan('mouse', 100, 100, 200, 200);
        expect(globalScope.ox).toBe(100);
        expect(globalScope.oy).toBe(100);
        expect(canvas.style.cursor).toBe('grabbing');

        mouse(getTarget(), 'mouseup', rx, ry, 0);
        vi.advanceTimersByTime(50);

        expect(simulationArea.mouseDown).toBe(false);
        expect(simulationArea.touch).toBe(false);
        expect(canvas.style.cursor).toBe('default');
        assertNoGhostPan('mouse');
    });

    // Behaviour 1 (touch): single-finger touchend outside canvas
    it('stops touch panning when touchend occurs on .navbar outside canvas', () => {
        startPan('touch', 100, 100, 160, 140);
        expect(globalScope.ox).toBe(60);
        expect(globalScope.oy).toBe(40);

        touch(navbar, 'touchend', [], [{ clientX: 160, clientY: 10 }]);
        vi.advanceTimersByTime(50);

        expect(simulationArea.mouseDown).toBe(false);
        expect(simulationArea.touch).toBe(true);
        assertNoGhostPan('touch');
    });

    // Behaviour 2: normal canvas release control
    it('ends pan on normal canvas mouseup without invoking panStop twice', () => {
        const panStopSpy = vi.spyOn(pointerCommands, 'panStop');
        startPan('mouse', 100, 100, 180, 150);

        mouse(canvas, 'mouseup', 180, 150, 0);
        vi.advanceTimersByTime(50);

        expect(panStopSpy).toHaveBeenCalledTimes(1);
        expect(canvas.style.cursor).toBe('default');
        assertNoGhostPan('mouse');
    });

    // Behaviour 3: unrelated UI clicks while mouseDown is false
    it('ignores unrelated clicks on .navbar or side panels when mouseDown is false', () => {
        const panStopSpy = vi.spyOn(pointerCommands, 'panStop');
        simulationArea.touch = true;

        mouse(navbar, 'mousedown', 50, 10, 1);
        mouse(navbar, 'mouseup', 50, 10, 0);
        const panel = document.querySelector('.side') as HTMLElement | null;
        if (panel) mouse(panel, 'mouseup', 30, 100, 0);

        expect(panStopSpy).not.toHaveBeenCalled();
        expect(simulationArea.touch).toBe(true);
    });

    // Behaviour 4: multi-touch navbar tap does not end canvas pan; A's release does
    it('keeps finger A touch pan active when finger B releases on .navbar, then ends on A release', () => {
        startPan('touch', 100, 100, 150, 130);
        touch(navbar, 'touchstart', [{ clientX: 150, clientY: 130 }, { clientX: 200, clientY: 10 }], [{ clientX: 200, clientY: 10 }]);
        touch(navbar, 'touchend', [{ clientX: 150, clientY: 130 }], [{ clientX: 200, clientY: 10 }]);
        vi.advanceTimersByTime(50);

        expect(simulationArea.mouseDown).toBe(true);
        touch(canvas, 'touchmove', [{ clientX: 210, clientY: 170 }]);
        vi.advanceTimersByTime(50);
        expect(globalScope.ox).toBe(110);
        expect(globalScope.oy).toBe(70);

        touch(canvas, 'touchend', [], [{ clientX: 210, clientY: 170 }]);
        vi.advanceTimersByTime(50);
        expect(simulationArea.mouseDown).toBe(false);
    });

    // Behaviour 5: canvas touchcancel ends gesture with B in touches, skips tap & clears lastTap
    it('ends canvas gesture on canvas touchcancel with B in touches, preserves selection, and prevents dblclick', () => {
        const panStopSpy = vi.spyOn(pointerCommands, 'panStop');
        const dblclickSpy = vi.fn();
        simulationArea.multipleObjectSelections = [{ id: 'keep-me' }] as any;

        // Arm lastTap within 500ms
        touch(canvas, 'touchstart', [{ clientX: 100, clientY: 100 }]);
        touch(canvas, 'touchend', [], [{ clientX: 100, clientY: 100 }]);
        vi.advanceTimersByTime(100);
        panStopSpy.mockClear();

        // Start A on canvas and B on .navbar, then cancel A
        touch(canvas, 'touchstart', [{ clientX: 100, clientY: 100 }]);
        touch(navbar, 'touchstart', [{ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 10 }], [{ clientX: 200, clientY: 10 }]);
        simulationArea.lastSelected = { dblclick: dblclickSpy } as any;
        touch(canvas, 'touchcancel', [{ clientX: 200, clientY: 10 }], [{ clientX: 100, clientY: 100 }]);
        vi.advanceTimersByTime(50);

        expect(simulationArea.mouseDown).toBe(false);
        expect(canvas.style.cursor).toBe('default');
        expect(panStopSpy).toHaveBeenCalledTimes(1);
        expect(dblclickSpy).not.toHaveBeenCalled();
        expect(simulationArea.multipleObjectSelections).toHaveLength(1);

        // B releases on .navbar: must not call panStop or trigger dblclick
        panStopSpy.mockClear();
        simulationArea.lastSelected = { dblclick: dblclickSpy } as any;
        touch(navbar, 'touchend', [], [{ clientX: 200, clientY: 10 }]);
        vi.advanceTimersByTime(50);
        expect(panStopSpy).not.toHaveBeenCalled();
        expect(dblclickSpy).not.toHaveBeenCalled();

        // Subsequent single tap within 500ms must not double-tap (lastTap was reset)
        touch(canvas, 'touchstart', [{ clientX: 100, clientY: 100 }]);
        simulationArea.lastSelected = { dblclick: dblclickSpy } as any;
        touch(canvas, 'touchend', [], [{ clientX: 100, clientY: 100 }]);
        expect(dblclickSpy).not.toHaveBeenCalled();
    });

    // Behaviour 6: touchcancel on unrelated finger B does not end A
    it('keeps finger A canvas gesture active when unrelated finger B receives touchcancel on .navbar', () => {
        startPan('touch', 100, 100, 140, 130);
        touch(navbar, 'touchstart', [{ clientX: 140, clientY: 130 }, { clientX: 200, clientY: 10 }], [{ clientX: 200, clientY: 10 }]);
        touch(navbar, 'touchcancel', [], [{ clientX: 200, clientY: 10 }]);
        vi.advanceTimersByTime(50);

        expect(simulationArea.mouseDown).toBe(true);
        touch(canvas, 'touchmove', [{ clientX: 190, clientY: 170 }]);
        vi.advanceTimersByTime(50);
        expect(globalScope.ox).toBe(90);
        expect(globalScope.oy).toBe(70);

        touch(canvas, 'touchend', [], [{ clientX: 190, clientY: 170 }]);
        vi.advanceTimersByTime(50);
        expect(simulationArea.mouseDown).toBe(false);
    });

    // Behaviour 7: double-tap control & touchcancel in copy mode resets lastTap
    it.each([
        ['skips double-tap after touchcancel during copy mode', 'touchcancel', true, 0],
        ['still triggers double-tap on two normal touchend taps within 500ms', 'touchend', false, 1],
    ])('%s', (_label, secondEvent, useCopyMode, expectedDblclicks) => {
        const mobileStore = useSimulatorMobileStore();
        const dblclickSpy = vi.fn();
        mobileStore.isCopy = false;
        vi.advanceTimersByTime(600);

        // First tap arms lastTap
        touch(canvas, 'touchstart', [{ clientX: 100, clientY: 100 }]);
        touch(canvas, 'touchend', [], [{ clientX: 100, clientY: 100 }]);
        vi.advanceTimersByTime(150);

        if (useCopyMode) mobileStore.isCopy = true;
        touch(canvas, 'touchstart', [{ clientX: 100, clientY: 100 }]);
        simulationArea.lastSelected = { dblclick: dblclickSpy } as any;
        touch(canvas, secondEvent, [], [{ clientX: 100, clientY: 100 }]);

        if (useCopyMode) {
            mobileStore.isCopy = false;
            vi.advanceTimersByTime(100);
            touch(canvas, 'touchstart', [{ clientX: 100, clientY: 100 }]);
            simulationArea.lastSelected = { dblclick: dblclickSpy } as any;
            touch(canvas, 'touchend', [], [{ clientX: 100, clientY: 100 }]);
        }

        expect(dblclickSpy).toHaveBeenCalledTimes(expectedDblclicks);
    });

    // Behaviour 8: listener cleanup on unmount
    it('removes window listeners on unmount without leaving a leak', () => {
        const panStopSpy = vi.spyOn(pointerCommands, 'panStop');
        wrapper.unmount();
        simulationArea.mouseDown = true;

        mouse(window, 'mouseup', 10, 10, 0);
        touch(window, 'touchend', []);

        expect(panStopSpy).not.toHaveBeenCalled();
        expect(simulationArea.mouseDown).toBe(true);
    });
});
