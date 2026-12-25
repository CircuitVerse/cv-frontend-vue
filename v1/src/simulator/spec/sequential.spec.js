import { setup } from '../src/setup';
import load from '../src/data/load';
import circuitData from './circuits/sequential-circuitdata.json';
import testData from './testData/sequential-testdata.json';
import { runAll } from '../src/testbench';
import { play } from '../src/engine';
import * as engine from '../src/engine';
import { simulationArea } from '../src/simulationArea';
import { stepClockCycle } from '../src/utils';
import plotArea from '../src/plotArea';
import Input from '../src/modules/Input';
import DflipFlop from '../src/sequential/DflipFlop';
import Counter from '../src/modules/Counter';
import Flag from '../src/modules/Flag';
import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';
import { createRouter, createWebHistory } from 'vue-router';
import i18n from '#/locales/i18n';
import { routes } from '#/router';
import vuetify from '#/plugins/vuetify';
import simulator from '#/pages/simulator.vue';

vi.mock('codemirror', async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        fromTextArea: vi.fn(() => ({ setValue: () => { } })),
    };
});

vi.mock('codemirror-editor-vue3', () => ({
    defineSimpleMode: vi.fn(),
}));

describe('Simulator Sequential Element Testing', () => {
    let pinia;
    let router;
    let simulatorWrapper;

    beforeAll(async () => {
        pinia = createPinia();
        setActivePinia(pinia);

        router = createRouter({
            history: createWebHistory(),
            routes,
        });

        const elem = document.createElement('div')

        if (document.body) {
            document.body.appendChild(elem)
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

        simulatorWrapper = mount(simulator, {
            global: {
                plugins: [pinia, router, i18n, vuetify],
            },
            attachTo: elem,
        });

        setup();
    });

    test('load circuitData', () => {
        expect(() => load(circuitData)).not.toThrow();
    });

    test('D Flip Flop working', () => {
        const result = runAll(testData.DFlipFlop);
        expect(result.summary.passed).toBe(2);
    });

    test('D latch working', () => {
        const result = runAll(testData.DLatch);
        expect(result.summary.passed).toBe(2);
    });

    test('JK Flip Flop working', () => {
        const result = runAll(testData.JkFlipFlop);
        expect(result.summary.passed).toBe(4);
    });

    test('SR Flip Flop working', () => {
        const result = runAll(testData.SRFlipFlop);
        expect(result.summary.passed).toBe(4);
    });

    test('T Flip Flop working', () => {
        const result = runAll(testData.TFlipFlop);
        expect(result.summary.passed).toBe(4);
    });

    test('manual clock step advances two timeline positions while preserving paused state', () => {
        load(circuitData);

        const clocks = globalScope.Clock;
        expect(clocks.length).toBeGreaterThan(0);

        const previousClockEnabled = false;
        simulationArea.clockEnabled = previousClockEnabled;
        const interval = simulationArea.ClockInterval;
        const initialCycleCount = plotArea.cycleCount;
        const toggleSpy = vi.spyOn(clocks[0], 'toggleState');
        const cycleSpy = vi.spyOn(plotArea, 'nextCycle');

        stepClockCycle();

        expect(toggleSpy).toHaveBeenCalledTimes(2);
        expect(cycleSpy).toHaveBeenCalledTimes(2);
        expect(plotArea.cycleCount).toBe(initialCycleCount + 2);
        expect(simulationArea.clockEnabled).toBe(previousClockEnabled);
        expect(simulationArea.ClockInterval).toBe(interval);

        toggleSpy.mockRestore();
        cycleSpy.mockRestore();
    });

    test('manual clock step stops after the first propagation error', () => {
        load(circuitData);

        const clocks = globalScope.Clock;
        expect(clocks.length).toBeGreaterThan(0);

        const previousClockEnabled = true;
        simulationArea.clockEnabled = previousClockEnabled;
        engine.errorDetectedSet(false);

        const toggleSpy = vi.spyOn(clocks[0], 'toggleState').mockImplementationOnce(() => {
            engine.errorDetectedSet(true);
        });
        const cycleSpy = vi.spyOn(plotArea, 'nextCycle');

        stepClockCycle();

        expect(toggleSpy).toHaveBeenCalledTimes(1);
        expect(cycleSpy).toHaveBeenCalledTimes(1);
        expect(simulationArea.clockEnabled).toBe(previousClockEnabled);

        toggleSpy.mockRestore();
        cycleSpy.mockRestore();
        engine.errorDetectedSet(false);
    });

    test('manual clock step preserves the automatic timer phase and enabled state', () => {
        load(circuitData);

        const previousClockEnabled = simulationArea.clockEnabled;
        const previousTimePeriod = simulationArea.timePeriod;
        const previousInterval = simulationArea.ClockInterval;
        let controlledInterval = null;
        let clearSpy = null;
        let setSpy = null;

        try {
            if (previousInterval != null) {
                clearInterval(previousInterval);
            }

            simulationArea.clockEnabled = true;
            clearSpy = vi.spyOn(globalThis, 'clearInterval');
            setSpy = vi.spyOn(globalThis, 'setInterval');
            const automaticTick = vi.fn();
            simulationArea.timePeriod = 500;
            controlledInterval = setInterval(automaticTick, simulationArea.timePeriod);
            simulationArea.ClockInterval = controlledInterval;

            clearSpy.mockClear();
            setSpy.mockClear();

            vi.advanceTimersByTime(250);
            stepClockCycle();

            expect(clearSpy).not.toHaveBeenCalled();
            expect(setSpy).not.toHaveBeenCalled();
            expect(simulationArea.ClockInterval).toBe(controlledInterval);
            expect(simulationArea.clockEnabled).toBe(true);

            vi.advanceTimersByTime(249);
            expect(automaticTick).not.toHaveBeenCalled();
            vi.advanceTimersByTime(1);
            expect(automaticTick).toHaveBeenCalledTimes(1);
        } finally {
            clearSpy?.mockRestore();
            setSpy?.mockRestore();

            if (controlledInterval != null) {
                clearInterval(controlledInterval);
            }

            simulationArea.clockEnabled = previousClockEnabled;
            simulationArea.timePeriod = previousTimePeriod;

            if (previousInterval != null) {
                simulationArea.changeClockTime(previousTimePeriod);
            } else {
                simulationArea.ClockInterval = null;
            }
        }
    });

    test('Counter fed by a flip-flop does not count on a forced reset', () => {
        const clk = new Input(0, 0, globalScope, 'RIGHT', 1);
        const high = new Input(0, 100, globalScope, 'RIGHT', 1);
        const dff = new DflipFlop(100, 50, globalScope);
        const counter = new Counter(200, 50, globalScope);
        clk.output1.connect(dff.clockInp);
        high.output1.connect(dff.dInp);
        dff.qOutput.connect(counter.clock);

        high.state = 1;
        play(globalScope, true);
        clk.state = 1;
        play(globalScope);
        expect(counter.value).toBe(1);

        // Edits force a reset while the clock is still high
        play(globalScope, true);
        play(globalScope, true);
        expect(counter.value).toBe(1);
    });

    test('paused manual stepping keeps waveform timestamps ordered after a timeline reset', () => {
        const previousClockEnabled = simulationArea.clockEnabled;

        try {
            load(circuitData);

            plotArea.executionStartTime = plotArea.cycleTime - 100000;
            plotArea.reset();

            expect(plotArea.executionStartTime).toBe(plotArea.cycleTime);

            const flag = new Flag(0, 0, globalScope);
            expect(globalScope.Flag).toContain(flag);

            flag.plotValues = [[0, flag.inp1.value]];
            simulationArea.clockEnabled = false;
            const initialCycleCount = plotArea.cycleCount;
            stepClockCycle();

            expect(plotArea.cycleCount).toBe(initialCycleCount + 2);

            flag.inp1.value = flag.inp1.value === 0 ? 1 : 0;
            flag.resolve();

            const timestamps = flag.plotValues.map((sample) => sample[0]);
            expect(timestamps.length).toBeGreaterThanOrEqual(2);
            expect(timestamps[0]).toBe(0);
            expect(timestamps.every((time, index) => index === 0 || time >= timestamps[index - 1])).toBe(true);
        } finally {
            simulationArea.clockEnabled = previousClockEnabled;
        }
    });

    test('Step button stops Space keydown propagation without preventing activation', () => {
        const stepButton = simulatorWrapper.findAll('button').find((button) => button.text().trim() === 'Step');
        expect(stepButton).toBeDefined();

        const windowSpy = vi.fn();
        try {
            window.addEventListener('keydown', windowSpy);

            const event = new KeyboardEvent('keydown', {
                key: ' ',
                code: 'Space',
                keyCode: 32,
                bubbles: true,
                cancelable: true,
            });
            stepButton.element.dispatchEvent(event);

            expect(event.defaultPrevented).toBe(false);
            expect(windowSpy).not.toHaveBeenCalled();
        } finally {
            window.removeEventListener('keydown', windowSpy);
        }
    });
});
