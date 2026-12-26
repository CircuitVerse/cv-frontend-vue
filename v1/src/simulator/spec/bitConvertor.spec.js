import { setup } from '../src/setup';
import HexBinDec from '#/components/DialogBox/HexBinDec.vue';
import { useState } from '#/store/SimulatorStore/state';
import { nextTick } from 'vue';
import { bitConverterDialog, setBaseValues, setupBitConvertor } from '../src/utils';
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

describe('data dir working', () => {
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

    // Open BitConvertor Dialog
    test('bitConvertor Dialog working', () => {
        expect(() => bitConverterDialog()).not.toThrow();
    });

    test('function setupBitConvertor working', () => {
        expect(() => setupBitConvertor()).not.toThrow();
    });

    test('function setBaseValues working', () => {
        const randomBaseValue = Math.floor(Math.random() * 100);
        console.log('Testing for Base Value --> ', randomBaseValue);
        expect(() => setBaseValues(randomBaseValue)).not.toThrow();
    });
});

describe('Bit converter input events', () => {
    test.each([
        ['decimalInput', '42'],
        ['binaryInput', '101010'],
        ['bcdInput', '01000010'],
        ['octalInput', '52'],
        ['hexInput', '2a'],
    ])('converts %s changes without a keyboard event', async (field, value) => {
        const pinia = createPinia();
        setActivePinia(pinia);
        const wrapper = mount(HexBinDec, {
            global: {
                plugins: [pinia, i18n, vuetify],
                stubs: { VDialog: { template: '<div><slot /></div>' } },
            },
        });
        try {
            useState().dialogBox.hex_bin_dec_converter_dialog = true;
            await nextTick();
            await wrapper.get(`#${field}`).setValue(value);

            const expected = {
                decimalInput: '42',
                binaryInput: '0b101010',
                bcdInput: '01000010',
                octalInput: '052',
                hexInput: '0x2a',
            };
            for (const [id, converted] of Object.entries(expected)) {
                if (id !== field) expect(wrapper.get(`#${id}`).element.value).toBe(converted);
            }
        } finally {
            wrapper.unmount();
        }
    });
});
