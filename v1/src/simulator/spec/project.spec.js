import {
    describe,
    test,
    expect,
    vi,
    beforeAll,
    beforeEach,
    afterEach,
} from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';
import { createRouter, createWebHistory } from 'vue-router';
import simulator from '#/pages/simulatorHandler.vue';
import i18n from '#/locales/i18n';
import vuetify from '#/plugins/vuetify';
import { routes } from '#/router';
import { SimulatorStore } from '#/store/SimulatorStore/SimulatorStore';
import { useProjectStore } from '#/store/projectStore';
import { setup } from '../src/setup';
import { scopeList } from '../src/circuit';
import * as utils from '../src/utils';
import load from '../src/data/load';
import save, { getProjectName, setProjectName } from '../src/data/save';
import {
    openOffline,
    recoverProject,
    saveOffline,
} from '../src/data/project';
import gatesCircuitData from './circuits/gates-circuitdata.json';
import decoderCircuitData from './circuits/Decoders-plexers-circuitdata.json';

const confirmOptionMock = vi.fn();
const provideProjectNameMock = vi.fn();
const loadMockState = vi.hoisted(() => ({
    override: null,
}));

vi.mock('#/utils/confirm', async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        confirmOption: (...args) => confirmOptionMock(...args),
    };
});

vi.mock('#/components/helpers/promptComponent/PromptComponent.vue', async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        provideProjectName: (...args) => provideProjectNameMock(...args),
    };
});

vi.mock('../src/data/load', async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        default: vi.fn((...args) => {
            if (loadMockState.override) {
                return loadMockState.override(...args);
            }
            return actual.default(...args);
        }),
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

describe('project recovery and offline persistence (v1)', () => {
    let pinia;
    let router;
    let simulatorStore;
    let projectStore;
    let showMessageSpy;
    let showErrorSpy;
    let consoleErrorSpy;

    beforeAll(() => {
        pinia = createPinia();
        setActivePinia(pinia);

        router = createRouter({
            history: createWebHistory(),
            routes,
        });

        const elem = document.createElement('div');
        document.body.appendChild(elem);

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
        simulatorStore = SimulatorStore();
        projectStore = useProjectStore();
    });

    beforeEach(() => {
        setActivePinia(pinia);
        localStorage.clear();
        confirmOptionMock.mockReset();
        provideProjectNameMock.mockReset();
        loadMockState.override = null;
        load.mockClear();

        window.projectId = 'test-project-id';
        simulatorStore.dialogBox.open_project_dialog = false;
        projectStore.setProjectNameDefined(false);

        showMessageSpy = vi.spyOn(utils, 'showMessage').mockImplementation(() => {});
        showErrorSpy = vi.spyOn(utils, 'showError').mockImplementation(() => {});
        consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

        load(decoderCircuitData);
        load.mockClear();
    });

    afterEach(() => {
        loadMockState.override = null;
        showMessageSpy.mockRestore();
        showErrorSpy.mockRestore();
        consoleErrorSpy.mockRestore();
        localStorage.clear();
    });

    describe('recoverProject', () => {
        test('preserves active circuit and recovery data when user cancels', async () => {
            const activeName = getProjectName();
            const activeScope = globalScope;
            const activeInputState = activeScope.Input[0].state;

            const recoveryPayload = JSON.stringify({
                ...gatesCircuitData,
                name: 'Pending Recovery Project',
            });
            localStorage.setItem('recover', recoveryPayload);
            confirmOptionMock.mockResolvedValueOnce(false);

            await recoverProject();

            expect(confirmOptionMock).toHaveBeenCalledOnce();
            expect(confirmOptionMock).toHaveBeenCalledWith(
                'Would you like to recover: Pending Recovery Project?'
            );
            expect(load).not.toHaveBeenCalled();
            expect(globalScope).toBe(activeScope);
            expect(globalScope.Input[0].state).toBe(activeInputState);
            expect(getProjectName()).toBe(activeName);
            expect(localStorage.getItem('recover')).toBe(recoveryPayload);
            expect(showMessageSpy).not.toHaveBeenCalled();
            expect(showErrorSpy).not.toHaveBeenCalled();
        });

        test('preserves active circuit and recovery data when confirmation rejects', async () => {
            const activeName = getProjectName();
            const activeScope = globalScope;
            const recoveryPayload = JSON.stringify({
                ...gatesCircuitData,
                name: 'Rejected Confirm Project',
            });
            localStorage.setItem('recover', recoveryPayload);
            confirmOptionMock.mockRejectedValueOnce(new Error('confirm failed'));

            await recoverProject();

            expect(confirmOptionMock).toHaveBeenCalledOnce();
            expect(load).not.toHaveBeenCalled();
            expect(globalScope).toBe(activeScope);
            expect(getProjectName()).toBe(activeName);
            expect(localStorage.getItem('recover')).toBe(recoveryPayload);
            expect(showErrorSpy).toHaveBeenCalledWith('Recovery confirmation failed');
            expect(showMessageSpy).not.toHaveBeenCalled();
            expect(consoleErrorSpy).toHaveBeenCalledOnce();
        });

        test.each([
            ['missing scopes', { name: 'Missing Scopes' }],
            ['empty scopes', { name: 'Empty Scopes', scopes: [] }],
        ])(
            'rejects recovery data with %s and removes the invalid recover entry',
            async (_label, payload) => {
                const activeName = getProjectName();
                const activeScope = globalScope;
                localStorage.setItem('recover', JSON.stringify(payload));

                await recoverProject();

                expect(confirmOptionMock).not.toHaveBeenCalled();
                expect(load).not.toHaveBeenCalled();
                expect(globalScope).toBe(activeScope);
                expect(getProjectName()).toBe(activeName);
                expect(localStorage.getItem('recover')).toBeNull();
                expect(showErrorSpy).toHaveBeenCalledWith(
                    'Recovery data contains no valid circuits'
                );
                expect(showMessageSpy).not.toHaveBeenCalled();
            }
        );

        test('recovers circuit and removes recover entry when user confirms', async () => {
            const activeScope = globalScope;
            const recoveryPayload = JSON.stringify({
                ...gatesCircuitData,
                name: 'Recovered Gate Project',
            });
            localStorage.setItem('recover', recoveryPayload);
            confirmOptionMock.mockResolvedValueOnce(true);

            await recoverProject();

            expect(confirmOptionMock).toHaveBeenCalledOnce();
            expect(confirmOptionMock).toHaveBeenCalledWith(
                'Would you like to recover: Recovered Gate Project?'
            );
            expect(load).toHaveBeenCalledOnce();
            expect(globalScope).not.toBe(activeScope);
            expect(globalScope.id).toBe(gatesCircuitData.focussedCircuit);
            expect(globalScope.AndGate).toHaveLength(1);
            expect(getProjectName()).toBe('Recovered Gate Project');
            expect(localStorage.getItem('recover')).toBeNull();
            expect(showMessageSpy).toHaveBeenCalledWith(
                'Project "Recovered Gate Project" recovered successfully'
            );
            expect(showErrorSpy).not.toHaveBeenCalled();
        });

        test('preserves recovery data and reports error when loading fails', async () => {
            const recoveryPayload = JSON.stringify({
                ...gatesCircuitData,
                name: 'Broken Load Project',
            });
            localStorage.setItem('recover', recoveryPayload);
            confirmOptionMock.mockResolvedValueOnce(true);
            loadMockState.override = () => {
                throw new Error('load failed');
            };

            await recoverProject();

            expect(confirmOptionMock).toHaveBeenCalledOnce();
            expect(load).toHaveBeenCalledOnce();
            expect(localStorage.getItem('recover')).toBe(recoveryPayload);
            expect(showErrorSpy).toHaveBeenCalledWith('Failed to load recovered project');
            expect(showMessageSpy).not.toHaveBeenCalled();
            expect(consoleErrorSpy).toHaveBeenCalledOnce();
        });
    });

    describe('saveOffline', () => {
        test('persists serialized circuit data and projectList metadata in localStorage', async () => {
            load(gatesCircuitData);
            const expectedScopeCount = Object.keys(scopeList).length;
            const flippedState = globalScope.Input[0].state === 1 ? 0 : 1;
            globalScope.Input[0].state = flippedState;

            window.projectId = 'offline-save-1';
            setProjectName('Offline Gate Project');

            await saveOffline();

            const rawSaved = localStorage.getItem('offline-save-1');
            expect(rawSaved).not.toBeNull();

            const parsed = JSON.parse(rawSaved);
            expect(parsed.name).toBe('Offline Gate Project');
            expect(parsed.projectId).toBe('offline-save-1');
            expect(parsed.focussedCircuit).toBe(globalScope.id);
            expect(parsed.simulatorVersion).toBe('v1');
            expect(Array.isArray(parsed.scopes)).toBe(true);
            expect(parsed.scopes).toHaveLength(expectedScopeCount);
            expect(Array.isArray(parsed.orderedTabs)).toBe(true);
            expect(typeof parsed.timePeriod).toBe('number');
            expect(typeof parsed.clockEnabled).toBe('boolean');

            const mainScope = parsed.scopes.find((s) => s.id === globalScope.id);
            expect(mainScope).toBeDefined();
            expect(mainScope.Input[0].customData.values.state).toBe(flippedState);

            const projectList = JSON.parse(localStorage.getItem('projectList'));
            expect(projectList).toEqual({
                'offline-save-1': 'Offline Gate Project',
            });
            expect(showMessageSpy).toHaveBeenCalledWith(
                "We have saved your project: Offline Gate Project in your browser's localStorage"
            );
        });

        test('leaves localStorage and projectList unchanged when project-name prompt is cancelled', async () => {
            const existingPayload = JSON.stringify({ name: 'Existing Project', scopes: [] });
            localStorage.setItem('existing-id', existingPayload);
            localStorage.setItem(
                'projectList',
                JSON.stringify({ 'existing-id': 'Existing Project' })
            );

            projectStore.setProjectNameDefined(false);
            window.projectId = 'cancelled-save-id';
            provideProjectNameMock.mockResolvedValueOnce(new Error('cancel'));

            await saveOffline();

            expect(provideProjectNameMock).toHaveBeenCalledOnce();
            expect(localStorage.getItem('cancelled-save-id')).toBeNull();
            expect(localStorage.getItem('existing-id')).toBe(existingPayload);
            expect(JSON.parse(localStorage.getItem('projectList'))).toEqual({
                'existing-id': 'Existing Project',
            });
            expect(showMessageSpy).not.toHaveBeenCalled();
        });

        test('updates an existing offline project without creating duplicate projectList entries', async () => {
            const otherPayload = JSON.stringify({ name: 'Other Offline Project', scopes: [] });
            localStorage.setItem('other-project-id', otherPayload);
            localStorage.setItem(
                'projectList',
                JSON.stringify({ 'other-project-id': 'Other Offline Project' })
            );

            load(gatesCircuitData);
            window.projectId = 'offline-update-id';

            setProjectName('Initial Offline Name');
            await saveOffline();

            const updatedState = globalScope.Input[0].state === 1 ? 0 : 1;
            globalScope.Input[0].state = updatedState;
            setProjectName('Updated Offline Name');
            await saveOffline();

            const projectList = JSON.parse(localStorage.getItem('projectList'));
            expect(projectList).toEqual({
                'other-project-id': 'Other Offline Project',
                'offline-update-id': 'Updated Offline Name',
            });
            expect(localStorage.getItem('other-project-id')).toBe(otherPayload);

            const parsed = JSON.parse(localStorage.getItem('offline-update-id'));
            expect(parsed.name).toBe('Updated Offline Name');
            const mainScope = parsed.scopes.find((s) => s.id === globalScope.id);
            expect(mainScope.Input[0].customData.values.state).toBe(updatedState);
        });
    });

    describe('save', () => {
        test('stores a JSON-parseable recover_login payload for logged-out guests', async () => {
            load(gatesCircuitData);
            setProjectName('B2 Guest Save Circuit');

            const previousIsUserLoggedIn = window.isUserLoggedIn;
            const previousLogixProjectId = window.logixProjectId;
            window.isUserLoggedIn = false;
            window.logixProjectId = 0;

            const createdLoadingIcon = !document.querySelector('.loadingIcon');
            if (createdLoadingIcon) {
                const icon = document.createElement('div');
                icon.className = 'loadingIcon';
                document.body.appendChild(icon);
            }

            const createdTabsBar = !document.getElementById('tabsBar');
            if (createdTabsBar) {
                const bar = document.createElement('div');
                bar.id = 'tabsBar';
                const tab = document.createElement('div');
                tab.id = String(globalScope.id);
                bar.appendChild(tab);
                document.body.appendChild(bar);
            }

            confirmOptionMock.mockResolvedValueOnce(false);

            try {
                await save();

                const raw = localStorage.getItem('recover_login');
                expect(raw).not.toBeNull();

                const parsed = JSON.parse(raw);

                expect(confirmOptionMock).toHaveBeenCalledWith(
                    'You have to login to save the project, you will be redirected to the login page.'
                );
                expect(parsed.name).toBe('B2 Guest Save Circuit');
                expect(parsed.simulatorVersion).toBe('v1');
                expect(parsed.focussedCircuit).toBe(globalScope.id);
                expect(Array.isArray(parsed.scopes)).toBe(true);
                expect(parsed.scopes).toHaveLength(Object.keys(scopeList).length);

                const mainScope = parsed.scopes.find(
                    (scope) => scope.id === parsed.focussedCircuit
                );
                expect(mainScope).toBeDefined();
                expect(mainScope.name).toBe('Main');
                expect(mainScope.Input).toHaveLength(2);
                expect(mainScope.AndGate).toHaveLength(1);
                expect(mainScope.OrGate).toHaveLength(1);
                expect(mainScope.Output).toHaveLength(7);
                expect(mainScope.allNodes.length).toBeGreaterThan(0);
                expect(
                    mainScope.allNodes.every(
                        (node) =>
                            Array.isArray(node.connections) &&
                            node.connections.every(
                                (connection) =>
                                    Number.isInteger(connection) &&
                                    connection >= 0 &&
                                    connection < mainScope.allNodes.length
                            )
                    )
                ).toBe(true);
                expect(
                    mainScope.allNodes.some(
                        (node) =>
                            Array.isArray(node.connections) && node.connections.length > 0
                    )
                ).toBe(true);
                const inputOutputNodes = mainScope.Input.map(
                    (input) => mainScope.allNodes[input.customData?.nodes?.output1]
                );
                expect(inputOutputNodes).toHaveLength(2);
                inputOutputNodes.forEach((node) => {
                    expect(node).toBeDefined();
                    expect(node.connections.length).toBeGreaterThan(0);
                });
            } finally {
                window.isUserLoggedIn = previousIsUserLoggedIn;
                window.logixProjectId = previousLogixProjectId;
                if (createdLoadingIcon) {
                    document.querySelector('.loadingIcon')?.remove();
                }
                if (createdTabsBar) {
                    document.getElementById('tabsBar')?.remove();
                }
            }
        });
    });

    describe('openOffline', () => {
        test('sets open_project_dialog to true in SimulatorStore', () => {
            expect(simulatorStore.dialogBox.open_project_dialog).toBe(false);

            openOffline();

            expect(simulatorStore.dialogBox.open_project_dialog).toBe(true);
        });
    });
});

