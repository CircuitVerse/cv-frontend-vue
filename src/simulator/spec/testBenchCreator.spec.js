import { nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';
import i18n from '#/locales/i18n';
import vuetify from '#/plugins/vuetify';
import TestBenchCreator from '#/components/Panels/TestBenchPanel/TestBenchCreator.vue';
import { useTestBenchStore } from '#/store/testBenchStore';
import { useState } from '#/store/SimulatorStore/state';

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

describe('Test bench creator', () => {
    let store;

    beforeAll(() => {
        const pinia = createPinia();
        setActivePinia(pinia);
        const elem = document.createElement('div');
        document.body.appendChild(elem);
        mount(TestBenchCreator, { global: { plugins: [pinia, i18n, vuetify] }, attachTo: elem });
        store = useTestBenchStore();
        store.sendData = vi.fn();
    });

    async function attachWithInputBitWidth(value) {
        store.showTestBenchCreator = true;
        await nextTick();
        await nextTick();
        const bitWidth = document.querySelector('.bitwidth-input');
        bitWidth.value = value;
        bitWidth.dispatchEvent(new Event('input'));
        bitWidth.dispatchEvent(new Event('blur'));
        await nextTick();
        document.querySelector('.attach-btn').click();
        await nextTick();
    }

    test('refuses to attach a test with a fractional bit width', async () => {
        await attachWithInputBitWidth('1.5');

        expect(store.sendData).not.toHaveBeenCalled();
        expect(useState().errorMessages).toContain('Testbench: bit widths must be whole numbers from 1 to 64');
    });

    test('attaches whole bit widths as numbers', async () => {
        await attachWithInputBitWidth('2');

        expect(store.sendData).toHaveBeenCalledTimes(1);
        const [testData] = store.sendData.mock.calls[0];
        expect(testData.groups[0].inputs[0]).toMatchObject({ label: 'inp1', bitWidth: 2 });
        expect(testData.groups[0].outputs[0]).toMatchObject({ label: 'out1', bitWidth: 1 });
    });
});
