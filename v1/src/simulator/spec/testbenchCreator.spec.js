import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import i18n from '#/locales/i18n';
import vuetify from '#/plugins/vuetify';
import TestBenchCreator from '#/components/Panels/TestBenchPanel/TestBenchCreator.vue';
import { useTestBenchStore } from '#/store/testBenchStore';

// The v1 store pulls in simulator modules that import CodeMirror and its CSS
vi.mock('codemirror/lib/codemirror.css', () => ({}));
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

describe('TestBenchCreator', () => {
    let pinia;

    beforeEach(() => {
        pinia = createPinia();
        setActivePinia(pinia);
    });

    test('falls back to inp1/out1 when the store holds an empty test', async () => {
        const wrapper = mount(TestBenchCreator, {
            global: { plugins: [pinia, i18n, vuetify] },
        });
        const store = useTestBenchStore();

        // Same shape as emptyTestbenchData(): one group with no inputs or outputs
        store.testbenchData.testData.groups = [
            { label: 'Group 1', inputs: [], outputs: [], n: 0 },
        ];
        await nextTick();

        expect(wrapper.vm.inputsName).toEqual(['inp1']);
        expect(wrapper.vm.outputsName).toEqual(['out1']);
        expect(wrapper.vm.inputsBandWidth).toEqual([1]);
        expect(wrapper.vm.outputsBandWidth).toEqual([1]);

        wrapper.vm.addTestToGroup(0);
        expect(wrapper.vm.groups[0].inputs).toEqual([['0']]);
        expect(wrapper.vm.groups[0].outputs).toEqual([['0']]);
    });

    test('keeps the saved columns when the test has inputs and outputs', async () => {
        const wrapper = mount(TestBenchCreator, {
            global: { plugins: [pinia, i18n, vuetify] },
        });
        const store = useTestBenchStore();

        store.testbenchData.testData.groups = [
            {
                label: 'Group 1',
                inputs: [{ label: 'A', bitWidth: 4, values: ['1'] }],
                outputs: [{ label: 'Y', bitWidth: 2, values: ['3'] }],
                n: 1,
            },
        ];
        await nextTick();

        expect(wrapper.vm.inputsName).toEqual(['A']);
        expect(wrapper.vm.outputsName).toEqual(['Y']);
        expect(wrapper.vm.inputsBandWidth).toEqual([4]);
        expect(wrapper.vm.outputsBandWidth).toEqual([2]);
    });

    test('resets title and type for a circuit with no test (#1570)', async () => {
        const wrapper = mount(TestBenchCreator, {
            global: { plugins: [pinia, i18n, vuetify] },
        });
        const store = useTestBenchStore();

        // Main has a Sequential test called "test"
        store.testbenchData.testData.title = 'test';
        store.testbenchData.testData.type = 'seq';
        store.testbenchData.testData.groups = [
            {
                label: 'Set 1',
                inputs: [{ label: 'inp1', bitWidth: 1, values: ['0'] }],
                outputs: [{ label: 'out1', bitWidth: 1, values: ['0'] }],
                n: 1,
            },
        ];
        await nextTick();
        expect(wrapper.vm.testTitle).toBe('test');
        expect(wrapper.vm.testType).toBe('seq');

        // Switch to a new circuit with no test (same shape as emptyTestbenchData())
        store.testbenchData.testData.title = '';
        store.testbenchData.testData.type = '';
        store.testbenchData.testData.groups = [
            { label: 'Group 1', inputs: [], outputs: [], n: 0 },
        ];
        await nextTick();

        expect(wrapper.vm.testTitle).toBe('Untitled');
        expect(wrapper.vm.testType).toBe('comb');
        expect(wrapper.vm.groups[0].title).toBe('Group 1');
    });

    test('keeps edited default headers when attaching a test with no rows', async () => {
        const wrapper = mount(TestBenchCreator, {
            global: { plugins: [pinia, i18n, vuetify] },
        });
        const store = useTestBenchStore();
        const sent = vi.spyOn(store, 'sendData').mockImplementation(() => {});

        store.testbenchData.testData.groups = [
            { label: 'Group 1', inputs: [], outputs: [], n: 0 },
        ];
        await nextTick();

        // Rename the default column and change its width, then attach without adding a row
        wrapper.vm.inputsName[0] = 'clk';
        wrapper.vm.inputsBandWidth[0] = 4;
        wrapper.vm.sendData();

        const { groups } = sent.mock.calls[0][0];
        expect(groups[0].inputs).toEqual([{ label: 'clk', bitWidth: 4, values: [] }]);
        expect(groups[0].outputs).toEqual([{ label: 'out1', bitWidth: 1, values: [] }]);
    });

    test('keeps a later group\'s columns when the first group is empty', async () => {
        const wrapper = mount(TestBenchCreator, {
            global: { plugins: [pinia, i18n, vuetify] },
        });
        const store = useTestBenchStore();
        const sent = vi.spyOn(store, 'sendData').mockImplementation(() => {});

        // First group has no columns; a later group carries the real columns
        store.testbenchData.testData.groups = [
            { label: 'Group 1', inputs: [], outputs: [], n: 0 },
            {
                label: 'Group 2',
                inputs: [
                    { label: 'A', bitWidth: 1, values: ['0', '1'] },
                    { label: 'B', bitWidth: 2, values: ['1', '0'] },
                ],
                outputs: [{ label: 'Y', bitWidth: 1, values: ['1', '1'] }],
                n: 2,
            },
        ];
        await nextTick();

        // The dialog shows the populated group's columns, not the inp1/out1 defaults
        expect(wrapper.vm.inputsName).toEqual(['A', 'B']);
        expect(wrapper.vm.outputsName).toEqual(['Y']);

        wrapper.vm.sendData();
        const { groups } = sent.mock.calls[0][0];

        // The empty first group is serialized with the full schema so the runner can bind it
        expect(groups[0].inputs).toEqual([
            { label: 'A', bitWidth: 1, values: [] },
            { label: 'B', bitWidth: 2, values: [] },
        ]);
        expect(groups[0].outputs).toEqual([{ label: 'Y', bitWidth: 1, values: [] }]);
        // The later group keeps all its columns and values - nothing dropped
        expect(groups[1].inputs).toEqual([
            { label: 'A', bitWidth: 1, values: ['0', '1'] },
            { label: 'B', bitWidth: 2, values: ['1', '0'] },
        ]);
        expect(groups[1].outputs).toEqual([{ label: 'Y', bitWidth: 1, values: ['1', '1'] }]);
    });

    test('skips a column a group is missing instead of sending it with no values', async () => {
        const wrapper = mount(TestBenchCreator, {
            global: { plugins: [pinia, i18n, vuetify] },
        });
        const store = useTestBenchStore();
        const sent = vi.spyOn(store, 'sendData').mockImplementation(() => {});

        store.testbenchData.testData.groups = [
            {
                label: 'Group 1',
                inputs: [
                    { label: 'A', bitWidth: 1, values: ['0'] },
                    { label: 'B', bitWidth: 1, values: ['1'] },
                ],
                outputs: [{ label: 'Y', bitWidth: 1, values: ['1'] }],
                n: 1,
            },
        ];
        await nextTick();

        // A group with rows but no B column, like a CSV import that leaves a line out
        wrapper.vm.groups.push({ title: 'Group 2', inputs: [['1']], outputs: [['0']] });
        wrapper.vm.sendData();

        const { groups } = sent.mock.calls[0][0];
        expect(groups[1].inputs).toEqual([{ label: 'A', bitWidth: 1, values: ['1'] }]);
        expect(groups[1].outputs).toEqual([{ label: 'Y', bitWidth: 1, values: ['0'] }]);
    });

    test('keeps every column of a group that has more columns than the first group', async () => {
        const wrapper = mount(TestBenchCreator, {
            global: { plugins: [pinia, i18n, vuetify] },
        });
        const store = useTestBenchStore();
        const sent = vi.spyOn(store, 'sendData').mockImplementation(() => {});

        // A CSV with headers A,B/Y where Group 1 has only A/Y and Group 2 has A,B/Y
        store.testbenchData.testData.groups = [
            {
                label: 'Group 1',
                inputs: [{ label: 'A', bitWidth: 1, values: ['0'] }],
                outputs: [{ label: 'Y', bitWidth: 1, values: ['0'] }],
                n: 1,
            },
            {
                label: 'Group 2',
                inputs: [
                    { label: 'A', bitWidth: 1, values: ['1'] },
                    { label: 'B', bitWidth: 1, values: ['0'] },
                ],
                outputs: [{ label: 'Y', bitWidth: 1, values: ['1'] }],
                n: 1,
            },
        ];
        await nextTick();

        wrapper.vm.sendData();

        const { groups } = sent.mock.calls[0][0];
        expect(groups[1].inputs.map(input => input.values)).toEqual([['1'], ['0']]);
        expect(groups[1].outputs.map(output => output.values)).toEqual([['1']]);
    });
});
