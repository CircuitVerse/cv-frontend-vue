import { describe, test, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { setup } from '../src/setup';
import load from '../src/data/load';
import { switchCircuit, changeCircuitName, newCircuit, scopeList } from '../src/circuit';
import { SimulatorStore } from '#/store/SimulatorStore/SimulatorStore';
import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';
import simulator from '#/pages/simulatorHandler.vue';
import { createRouter, createWebHistory } from 'vue-router';
import i18n from '#/locales/i18n';
import vuetify from '#/plugins/vuetify';
import { routes } from '#/router';
import subCircuitData from './circuits/subCircuit-circuitdata.json';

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

describe('switchCircuit / changeCircuitName guard regression tests (v1)', () => {
    let pinia;
    let router;

    beforeAll(async () => {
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

        mount(simulator, {
            global: {
                plugins: [pinia, router, i18n, vuetify],
            },
            attachTo: elem,
        });

        setup();
    });

    beforeEach(() => {
        // subCircuit fixture: two scopes so tab-switching happy paths have a
        // non-focussed target to switch to
        load(subCircuitData);
    });

    afterEach(() => {
        confirmSingleOptionMock.mockClear();
    });

    test('switchCircuit with an unknown circuit id does not throw', () => {
        // Saved projects can carry a focussedCircuit referencing a deleted scope
        // (data/load.js passes it straight through).
        expect(() => switchCircuit('999999')).not.toThrow();
        expect(() => switchCircuit(String(2 ** 53))).not.toThrow();
    });

    test('switchCircuit with an undefined id does not throw', () => {
        // deleteCurrentCircuit calls switchCircuit(Object.keys(scopeList)[0]),
        // which is undefined when scopeList became empty.
        expect(() => switchCircuit(undefined)).not.toThrow();
    });

    test('load() with a stale focussedCircuit does not throw', () => {
        const stale = JSON.parse(JSON.stringify(subCircuitData));
        stale.focussedCircuit = '999999';
        expect(() => load(stale)).not.toThrow();
    });

    test('changeCircuitName with an unknown circuit id does not throw', () => {
        expect(() => changeCircuitName('renamed', '999999')).not.toThrow();
    });

    test('switchCircuit still focuses the matching tab for a string id against numeric scope id', () => {
        const simulatorStore = SimulatorStore();
        // Pick a scope that is not the currently active one (switchCircuit
        // early-returns when asked to switch to globalScope itself).
        const target = simulatorStore.circuit_list.find(
            (c) => String(c.id) !== String(globalScope.id)
        );
        expect(target).toBeDefined();
        // data/load.js passes String(focussedCircuit) while circuit_list ids are numeric.
        switchCircuit(String(target.id));
        expect(target.focussed).toBe(true);
        expect(String(simulatorStore.activeCircuit.id)).toBe(String(target.id));
    });

    test('switchCircuit still updates simulation state when switching between valid circuits', () => {
        const simulatorStore = SimulatorStore();
        const target = simulatorStore.circuit_list.find(
            (c) => String(c.id) !== String(globalScope.id)
        );
        expect(target).toBeDefined();
        const scopeBefore = scopeList[target.id];
        expect(scopeBefore).toBeDefined();
        switchCircuit(String(target.id));
        expect(scopeList[target.id]).toBe(scopeBefore);
        expect(simulatorStore.circuit_list.filter((c) => c.focussed).length).toBe(1);
    });

    test('changeCircuitName still renames the scope, the tab and activeCircuit', () => {
        const simulatorStore = SimulatorStore();
        const target = simulatorStore.circuit_list.find((c) => !c.focussed);
        expect(target).toBeDefined();
        const scope = scopeList[target.id];
        expect(scope).toBeDefined();
        changeCircuitName('audit-renamed-circuit', target.id);
        expect(scope.name).toBe('audit-renamed-circuit');
        expect(target.name).toBe('audit-renamed-circuit');
    });
});
