import { setup } from '../src/setup';
import { newCircuit, switchCircuit } from '../src/circuit';
import { copy, paste } from '../src/events';
import SubCircuit from '../src/subcircuit';
import Input from '../src/modules/Input';
import Output from '../src/modules/Output';
import load from '../src/data/load';
import circuitData from './circuits/subCircuit-circuitdata.json';
import { runAll } from '../src/testbench';
import testData from './testData/subCircuit-testdata.json';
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

    test('pasting a subcircuit into a circuit it contains is rejected', () => {
        // C: Input -> Output
        const c = newCircuit('C', undefined);
        const input = new Input(0, 0, c, 'RIGHT', 1);
        const output = new Output(100, 0, c, 'LEFT', 1);
        input.output1.connect(output.inp1);
        // B contains C, A contains B
        const b = newCircuit('B', undefined);
        new SubCircuit(100, 100, b, c.id);
        new Input(0, 0, b, 'RIGHT', 1);
        const a = newCircuit('A', undefined);
        const bInA = new SubCircuit(100, 100, a, b.id);

        // Copy B from A and paste it into C
        const data = copy([bInA]);
        switchCircuit(c.id);
        paste(data);

        expect(c.SubCircuit.length).toBe(0);
        expect(() => c.getDependencies()).not.toThrow();
    });
});
