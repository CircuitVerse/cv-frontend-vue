import { describe, test, expect, vi, beforeAll } from 'vitest';
import { setup } from '../src/setup';
import load from '../src/data/load';
import gatesCircuitData from './circuits/gates-circuitdata.json';
import decoderCircuitData from './circuits/Decoders-plexers-circuitdata.json';
import subCircuitData from './circuits/subCircuit-circuitdata.json';
import { checkIfBackup, scheduleBackup } from '../src/data/backupCircuit';
import undo from '../src/data/undo';
import redo from '../src/data/redo';
import { scopeList } from '../src/circuit';
import { errorDetectedGet, errorDetectedSet, play } from '../src/engine';
import save from '../src/data/save';
import {
    clearProject,
    newProject,
    recoverProject,
    saveOffline,
    openOffline,
    projectSavedSet,
} from '../src/data/project';
import Node from '../src/node';
import { layoutModeSet } from '../src/layoutMode';
import { TestbenchData } from '../src/testbench';
import createSaveAsImgPrompt from '../src/data/saveImage';
import { nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';
import simulator from '#/pages/simulatorHandler.vue';
import { createRouter, createWebHistory } from 'vue-router';
import i18n from '#/locales/i18n';
import vuetify from '#/plugins/vuetify';
import { routes } from '#/router';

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

    test('load gates_circuitData without throwing error', () => {
        expect(() => load(gatesCircuitData)).not.toThrow();
    });

    test('should load another circuit data decoder_circuitData', () => {
        expect(() => load(decoderCircuitData)).not.toThrow();
    });

    test('schedule backup working', () => {
        globalScope.Input.forEach((input) => {
            input.state = input.state === 1 ? 0 : 1;
            expect(() => scheduleBackup()).not.toThrow();
        });
    });

    test('check if backup performed', () => {
        expect(checkIfBackup(globalScope)).toBeTruthy();
    });

    test('undo working', () => {
        const beforeUndo = {
            backups: globalScope.backups.length,
            history: globalScope.history.length,
        };
        for (let i = 1; i < beforeUndo.backups; i++) {
            undo();
            const afterUndo = {
                backups: globalScope.backups.length + i,
                history: globalScope.history.length - i,
            };
            expect(afterUndo).toEqual(beforeUndo);
        }
    });

    test('redo working', () => {
        const beforeRedo = {
            backups: globalScope.backups.length,
            history: globalScope.history.length,
        };
        for (let i = 1; i < beforeRedo.history; i++) {
            redo();
            const afterRedo = {
                backups: globalScope.backups.length - i,
                history: globalScope.history.length + i,
            };
            expect(afterRedo).toEqual(beforeRedo);
        }
    });

    test('undo and redo restore input state while preserving the view', () => {
        load(decoderCircuitData);
        scheduleBackup();
        const originalState = globalScope.Input[0].state;
        globalScope.Input[0].state = originalState === 1 ? 0 : 1;
        const editedState = globalScope.Input[0].state;
        scheduleBackup();
        globalScope.ox = 125;
        globalScope.oy = -75;
        globalScope.scale = 2;

        undo();
        expect(globalScope.Input[0].state).toBe(originalState);
        expect([globalScope.ox, globalScope.oy, globalScope.scale]).toEqual([125, -75, 2]);
        expect(window.loading).toBe(false);

        redo();
        expect(globalScope.Input[0].state).toBe(editedState);
        expect([globalScope.ox, globalScope.oy, globalScope.scale]).toEqual([125, -75, 2]);
        expect(window.loading).toBe(false);
    });

    test('undo reverts only the latest edit made since the last backup', () => {
        load(decoderCircuitData);
        const [first, second] = globalScope.Input;
        const firstState = first.state;
        const secondState = second.state;
        first.state = firstState === 1 ? 0 : 1;
        // Backup taken by the mousedown that starts the next edit
        scheduleBackup();
        second.state = secondState === 1 ? 0 : 1;

        undo();
        expect(globalScope.Input[0].state).not.toBe(firstState);
        expect(globalScope.Input[1].state).toBe(secondState);

        redo();
        expect(globalScope.Input[0].state).not.toBe(firstState);
        expect(globalScope.Input[1].state).not.toBe(secondState);
        expect(globalScope.history).toHaveLength(0);
    });

    test('redo does not discard an edit made after undo', () => {
        load(decoderCircuitData);
        globalScope.Input[0].state = globalScope.Input[0].state === 1 ? 0 : 1;
        scheduleBackup();
        undo();
        expect(globalScope.history).toHaveLength(1);
        const edited = globalScope.Input[1].state === 1 ? 0 : 1;
        globalScope.Input[1].state = edited;

        redo();
        expect(globalScope.Input[1].state).toBe(edited);
        expect(globalScope.history).toHaveLength(0);
    });

    test('a restored state is not recorded again as a new edit', () => {
        load(decoderCircuitData);
        // Wires drawn by hand can list connections in a different order than load restores them
        globalScope.allNodes.find((node) => node.connections.length > 2).connections.reverse();
        scheduleBackup();
        globalScope.Input[0].state = globalScope.Input[0].state === 1 ? 0 : 1;
        scheduleBackup();

        undo();
        const backups = globalScope.backups.length;
        scheduleBackup();
        expect(globalScope.backups).toHaveLength(backups);
        expect(globalScope.history).toHaveLength(1);

        redo();
        scheduleBackup();
        expect(globalScope.backups).toHaveLength(backups + 1);
        expect(globalScope.history).toHaveLength(0);
        undo();
        expect(globalScope.history).toHaveLength(1);
    });

    test.each([false, true])('renaming a circuit does not take an undo step (canvas clicked: %s)', (clicked) => {
        load(decoderCircuitData);
        const { label } = globalScope.Input[0];
        globalScope.Input[0].label = 'Changed input';
        scheduleBackup();
        globalScope.name = 'Renamed';
        if (clicked) scheduleBackup();

        undo();
        expect(globalScope.name).toBe('Renamed');
        expect(globalScope.Input[0].label).toBe(label);

        globalScope.name = 'Renamed again';
        redo();
        expect(globalScope.name).toBe('Renamed again');
        expect(globalScope.Input[0].label).toBe('Changed input');
    });

    test('moving only the testbench case cursor does not clear redo', () => {
        load(decoderCircuitData);
        globalScope.testbenchData = new TestbenchData({ groups: [{ inputs: [{ values: [0, 1] }] }] });
        scheduleBackup();
        globalScope.Input[0].label = 'Changed input';
        scheduleBackup();
        undo();
        globalScope.testbenchData.caseNext();

        redo();
        expect(globalScope.Input[0].label).toBe('Changed input');
        globalScope.testbenchData = undefined;
    });

    test('a successful undo or redo marks the project unsaved', async () => {
        load(decoderCircuitData);
        const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
        try {
            projectSavedSet(true);
            undo();
            await window.onbeforeunload();
            expect(alert).not.toHaveBeenCalled();

            globalScope.Input[0].label = 'Changed input';
            scheduleBackup();
            undo();
            projectSavedSet(true);
            redo();
            expect(globalScope.Input[0].label).toBe('Changed input');
            await window.onbeforeunload();
            expect(alert).toHaveBeenCalledOnce();

            projectSavedSet(true);
            redo();
            await window.onbeforeunload();
            expect(alert).toHaveBeenCalledOnce();
        } finally {
            alert.mockRestore();
        }
    });

    test('drawn and deleted wires undo and redo one step at a time', () => {
        load(subCircuitData);
        expect(globalScope.SubCircuit).toHaveLength(2);
        const counts = [globalScope.wires.length];
        scheduleBackup();
        const pin = globalScope.Input[0].output1;
        pin.connect(new Node(pin.absX() + 40, pin.absY() + 40, 2, globalScope.root));
        counts.push(globalScope.wires.length);
        scheduleBackup();
        globalScope.wires[0].delete();
        counts.push(globalScope.wires.length);
        expect(counts).toEqual([counts[0], counts[0] + 1, counts[0]]);

        undo();
        expect(globalScope.wires).toHaveLength(counts[1]);
        undo();
        expect(globalScope.wires).toHaveLength(counts[0]);
        redo();
        expect(globalScope.wires).toHaveLength(counts[1]);
        redo();
        expect(globalScope.wires).toHaveLength(counts[2]);
        expect(globalScope.SubCircuit).toHaveLength(2);
        expect(globalScope.history).toHaveLength(0);
    });

    test.each(['undo', 'redo'])('%s keeps circuit and history when the restored circuit cannot be saved', (action) => {
        load(decoderCircuitData);
        globalScope.Input[0].label = 'Changed input';
        scheduleBackup();
        if (action === 'redo') undo();
        const originalScope = globalScope;
        const backups = [...originalScope.backups];
        const history = [...originalScope.history];
        const { saveObject } = Node.prototype;
        const failRestore = vi.spyOn(Node.prototype, 'saveObject').mockImplementation(function () {
            if (this.scope !== originalScope) throw new Error('save failed');
            return saveObject.call(this);
        });
        const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});

        try {
            expect(() => (action === 'undo' ? undo() : redo())).not.toThrow();
            expect(errorLog).toHaveBeenCalledOnce();
            expect(globalScope).toBe(originalScope);
            expect(originalScope.backups).toEqual(backups);
            expect(originalScope.history).toEqual(history);
            expect(window.loading).toBe(false);
        } finally {
            failRestore.mockRestore();
            errorLog.mockRestore();
        }
    });

    test('undo and redo do nothing in layout mode', () => {
        load(decoderCircuitData);
        globalScope.Input[0].label = 'Changed input';
        scheduleBackup();
        undo();
        globalScope.Input[0].label = 'Edited in layout mode';
        const backups = [...globalScope.backups];
        const history = [...globalScope.history];
        layoutModeSet(true);
        try {
            undo();
            redo();
        } finally {
            layoutModeSet(false);
        }
        expect(globalScope.Input[0].label).toBe('Edited in layout mode');
        expect(globalScope.backups).toEqual(backups);
        expect(globalScope.history).toEqual(history);
    });

    test.each([
        ['undo', '{invalid json'],
        ['undo', '{"allNodes":[{}]}'],
        ['redo', '{invalid json'],
        ['redo', '{"allNodes":[{}]}'],
    ])('%s preserves circuit and history when restoring %s fails', (action, invalidBackup) => {
        load(decoderCircuitData);
        const validBackup = scheduleBackup();
        const originalScope = globalScope;
        originalScope.ox = 125;
        originalScope.oy = -75;
        originalScope.scale = 2;
        originalScope.backups = action === 'undo'
            ? [invalidBackup, validBackup]
            : [validBackup];
        originalScope.history = action === 'redo' ? [invalidBackup] : [];
        const backups = [...originalScope.backups];
        const history = [...originalScope.history];
        const allNodes = [...originalScope.allNodes];
        const restore = action === 'undo' ? undo : redo;
        const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});

        try {
            expect(() => restore()).not.toThrow();
            expect(errorLog).toHaveBeenCalledOnce();
            expect(globalScope).toBe(originalScope);
            expect(scopeList[originalScope.id]).toBe(originalScope);
            expect(originalScope.backups).toEqual(backups);
            expect(originalScope.history).toEqual(history);
            expect(originalScope.allNodes).toEqual(allNodes);
            expect([globalScope.ox, globalScope.oy, globalScope.scale]).toEqual([125, -75, 2]);
            expect(window.loading).toBe(false);

            // A failed restore must not prevent a later valid undo or redo.
            if (action === 'undo') originalScope.backups[0] = validBackup;
            else originalScope.history[0] = validBackup;
            expect(() => restore()).not.toThrow();
            expect(globalScope).not.toBe(originalScope);
            expect(scopeList[originalScope.id]).toBe(globalScope);
            expect(globalScope.backups).toHaveLength(action === 'undo' ? 1 : 2);
            expect(globalScope.history).toHaveLength(action === 'undo' ? 1 : 0);
            expect([globalScope.ox, globalScope.oy, globalScope.scale]).toEqual([125, -75, 2]);
            expect(window.loading).toBe(false);
        } finally {
            errorLog.mockRestore();
            window.loading = false;
        }
    });

    test.each([
        ['undo', false],
        ['redo', false],
        ['undo', true],
        ['redo', true],
    ])('%s preserves engine error state %s after a partial restore fails', (action, previousError) => {
        load(decoderCircuitData);
        const validBackup = scheduleBackup();
        const invalidData = JSON.parse(validBackup);
        invalidData.SubCircuit = [{ x: 0, y: 0, id: 'missing-restore-scope' }];
        const invalidBackup = JSON.stringify(invalidData);
        const originalScope = globalScope;
        originalScope.backups = action === 'undo'
            ? [invalidBackup, validBackup]
            : [validBackup];
        originalScope.history = action === 'redo' ? [invalidBackup] : [];
        const backups = [...originalScope.backups];
        const history = [...originalScope.history];
        const originalError = errorDetectedGet();
        const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
        errorDetectedSet(previousError);

        try {
            expect(() => (action === 'undo' ? undo : redo)()).not.toThrow();
            expect(errorLog).toHaveBeenCalledOnce();
            expect(globalScope).toBe(originalScope);
            expect(originalScope.backups).toEqual(backups);
            expect(originalScope.history).toEqual(history);
            expect(window.loading).toBe(false);
            expect(errorDetectedGet()).toBe(previousError);

            // A rejected backup must not stop the active circuit from simulating.
            const input = originalScope.Input[0];
            input.output1.value = undefined;
            play(originalScope, true);
            expect(input.output1.value).toBe(previousError ? undefined : input.state);
        } finally {
            errorLog.mockRestore();
            errorDetectedSet(originalError);
        }
    });

    test('save updated circuit_data', () => {
        window.logixProjectId = decoderCircuitData.projectId;
        expect(() => save()).not.toThrow();
    });

    test('project working', () => {
        expect(() => newProject(true)).not.toThrow();
    });

    test('clear Project working', () => {
        expect(() => clearProject()).not.toThrow();
    });

    test('recover Project working', () => {
        localStorage.setItem('recover', JSON.stringify(gatesCircuitData));
        expect(() => recoverProject()).not.toThrow();
    });

    test('SaveOffline working', () => {
        expect(() => saveOffline()).not.toThrow();
    });

    test('OpenOffline working', () => {
        openOffline();
        document.querySelector('#openProjectDialog input')?.click();
        document.querySelector('#Open_offline_btn')?.click();
        expect(globalScope.id).toBe(11597572508);
    });

    test('saveImage working', () => {
        expect(() => createSaveAsImgPrompt()).not.toThrow();
    });

    test('render image dialog only offers formats the canvas can produce', async () => {
        createSaveAsImgPrompt();
        await nextTick();
        const formats = Array.from(
            document.querySelectorAll('input[name="imgType"]')
        ).map((input) => input.value);
        expect(formats).toEqual(['png', 'jpeg', 'webp', 'svg']);
    });
});
