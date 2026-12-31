import { setup } from '../src/setup';
import load from '../src/data/load';
import { scopeList } from '../src/circuit';
import { canonicaliseProject } from '../src/data/canonical';
import { importCanonical } from '../src/data/importCanonical';
import { runAll } from '../src/testbench';
import circuitData from './circuits/subCircuit-circuitdata.json';
import testData from './testData/subCircuit-testdata.json';
import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';
import { createRouter, createWebHistory } from 'vue-router';
import i18n from '#/locales/i18n';
import { routes } from '#/router';
import vuetify from '#/plugins/vuetify';
import simulator from '#/pages/simulator.vue';
import { useTestBenchStore } from '#/store/testBenchStore';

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

const HALF_ADDER_ID = '98622262167';
const MAIN_ID = '69980799589';

const halfAdderTest = {
    type: 'comb',
    title: 'Lab #3 & 100% + half adder',
    groups: [{
        label: 'Group 1',
        inputs: [
            { label: 'inp1', bitWidth: 1, values: ['0', '0', '1', '1'] },
            { label: 'inp2', bitWidth: 1, values: ['0', '1', '0', '1'] },
        ],
        outputs: [
            { label: 'sum', bitWidth: 1, values: ['0', '1', '1', '0'] },
            { label: 'carry', bitWidth: 1, values: ['0', '0', '0', '1'] },
        ],
        n: 4,
    }],
};

describe('Test benches imported from a canonical file', () => {
    beforeAll(async () => {
        const pinia = createPinia();
        setActivePinia(pinia);

        const router = createRouter({
            history: createWebHistory(),
            routes,
        });

        const elem = document.createElement('div');
        document.body.appendChild(elem);

        global.document.createRange = vi.fn(() => ({
            setEnd: vi.fn(),
            setStart: vi.fn(),
            getBoundingClientRect: vi.fn(() => ({
                x: 0, y: 0, width: 0, height: 0, top: 0, right: 0, bottom: 0, left: 0,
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

    test('both circuits run their own test after export and import', async () => {
        const data = JSON.parse(JSON.stringify(circuitData));
        for (const scope of data.scopes) {
            if (String(scope.id) === HALF_ADDER_ID) {
                scope.testbenchData = { testData: halfAdderTest, currentGroup: 0, currentCase: 0 };
            }
            if (String(scope.id) === MAIN_ID) {
                scope.testbenchData = { testData: testData.subCircuit, currentGroup: 0, currentCase: 0 };
            }
        }
        load(data);

        const canonical = JSON.parse(JSON.stringify(await canonicaliseProject(Object.values(scopeList))));
        expect(await importCanonical(canonical)).toEqual({ success: true, imported: 2, errors: [] });

        const main = scopeList[MAIN_ID];
        const halfAdder = scopeList[HALF_ADDER_ID];
        expect(useTestBenchStore().testbenchData.testData.title).toBe('fullAdder');
        expect(runAll(main.testbenchData.testData, main).summary).toEqual({ passed: 8, total: 8 });
        expect(runAll(halfAdder.testbenchData.testData, halfAdder).summary).toEqual({ passed: 4, total: 4 });
        expect(halfAdder.testbenchData.testData.title).toBe(halfAdderTest.title);
    });
});
