import { setup } from '../src/setup';
import load from '../src/data/load';
import circuitData from './circuits/subCircuit-circuitdata.json';
import { runAll } from '../src/testbench';
import testData from './testData/subCircuit-testdata.json';
import { simulationArea } from '../src/simulationArea';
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

describe('SubCircuit Testing', () => {
    let pinia;
    let router;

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

        mount(simulator, {
            global: {
                plugins: [pinia, router, i18n, vuetify],
            },
            attachTo: elem,
        });

        setup();
    });

    test('load subCircuit data without throwing error', () => {
        expect(() => load(circuitData)).not.toThrow();
    });

    test('subCircuit working', () => {
        const result = runAll(testData.subCircuit);
        expect(result.summary.passed).toBe(8);
    });

    test('runAll restarts the clock when a group cannot be run', () => {
        const data = JSON.parse(JSON.stringify(testData.subCircuit));
        const second = JSON.parse(JSON.stringify(data.groups[0]));
        second.inputs[0].label = 'missing';
        data.groups.push(second);
        simulationArea.clockEnabled = true;

        expect(() => runAll(data)).toThrow();
        expect(simulationArea.clockEnabled).toBe(true);
    });

    test('runAll leaves a paused clock paused when a group cannot be run', () => {
        const data = JSON.parse(JSON.stringify(testData.subCircuit));
        const second = JSON.parse(JSON.stringify(data.groups[0]));
        second.inputs[0].label = 'missing';
        data.groups.push(second);
        simulationArea.clockEnabled = false;

        expect(() => runAll(data)).toThrow();
        expect(simulationArea.clockEnabled).toBe(false);
        simulationArea.clockEnabled = true;
    });
});
