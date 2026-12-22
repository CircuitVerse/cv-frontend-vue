import { describe, test, expect, vi, beforeAll } from 'vitest';
import { setup } from '../src/setup';
import load from '../src/data/load';
import gatesCircuitData from './circuits/gates-circuitdata.json';
import decoderCircuitData from './circuits/Decoders-plexers-circuitdata.json';
import { backUp, checkIfBackup, scheduleBackup } from '../src/data/backupCircuit';
import { canonicaliseProject } from '../src/data/canonical';
import { importCanonical } from '../src/data/importCanonical';
import { validateCanonicalJson } from '../src/data/validate';
import { useSimulatorMobileStore } from '#/store/simulatorMobileStore';
import undo from '../src/data/undo';
import redo from '../src/data/redo';
import { newCircuit, scopeList, switchCircuit } from '../src/circuit';
import { SimulatorStore } from '#/store/SimulatorStore/SimulatorStore';
import { errorDetectedGet, errorDetectedSet, play } from '../src/engine';
import save from '../src/data/save';
import {
    clearProject,
    newProject,
    recoverProject,
    saveOffline,
    openOffline,
} from '../src/data/project';
import createSaveAsImgPrompt from '../src/data/saveImage';
import { nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';
import generateVerilogCircuit, {
    saveVerilogCode,
    setupCodeMirrorEnvironment,
    verilogModeSet,
} from '../src/Verilog2CV';
import { usePromptStore } from '#/store/promptStore';
import { useSynthesisStore } from '#/store/synthesisStore';
import CodeMirror from 'codemirror/lib/codemirror.js';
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

    test('load migrates legacy single-file verilogMetadata to multi-file format', async () => {
        const simulatorMobileStore = useSimulatorMobileStore();
        const legacyData = JSON.parse(JSON.stringify(gatesCircuitData));
        legacyData.scopes[0].verilogMetadata = {
            isVerilogCircuit: true,
            isMainCircuit: true,
            code: 'module main(input a, output b); assign b = a; endmodule',
            subCircuitScopeIds: [],
        };

        try {
            load(legacyData);

            expect(globalScope.verilogMetadata).toEqual({
                isVerilogCircuit: true,
                isMainCircuit: true,
                code: 'module main(input a, output b); assign b = a; endmodule',
                subCircuitScopeIds: [],
                files: {
                    'main.v': 'module main(input a, output b); assign b = a; endmodule',
                },
                topLevelFile: 'main.v',
            });
            expect(legacyData.scopes[0].verilogMetadata.files).toBeUndefined();
        } finally {
            verilogModeSet(false);
            simulatorMobileStore.isVerilog = false;
            await nextTick();
        }
    });

    test('load and backUp preserve and clone multi-file verilogMetadata', async () => {
        const simulatorMobileStore = useSimulatorMobileStore();
        const multiFileData = JSON.parse(JSON.stringify(gatesCircuitData));
        const originalFiles = {
            'top.v': '`include "alu.v"\nmodule top; endmodule',
            'alu.v': 'module alu; endmodule',
        };
        multiFileData.scopes[0].verilogMetadata = {
            isVerilogCircuit: true,
            isMainCircuit: true,
            code: originalFiles['top.v'],
            subCircuitScopeIds: [],
            files: originalFiles,
            topLevelFile: 'top.v',
        };

        try {
            load(multiFileData);

            expect(globalScope.verilogMetadata.files).toEqual(originalFiles);
            expect(globalScope.verilogMetadata.topLevelFile).toBe('top.v');
            expect(globalScope.verilogMetadata.files).not.toBe(originalFiles);

            const backup = backUp(globalScope);
            expect(backup.verilogMetadata.files).toEqual(originalFiles);
            expect(backup.verilogMetadata.topLevelFile).toBe('top.v');
            expect(backup.verilogMetadata.files).not.toBe(globalScope.verilogMetadata.files);

            globalScope.verilogMetadata.files['top.v'] = 'modified';
            expect(backup.verilogMetadata.files['top.v']).toBe(originalFiles['top.v']);
        } finally {
            verilogModeSet(false);
            simulatorMobileStore.isVerilog = false;
            await nextTick();
        }
    });

    test('canonical export and import round-trip multi-file verilogMetadata', async () => {
        const simulatorMobileStore = useSimulatorMobileStore();
        const multiFileData = JSON.parse(JSON.stringify(gatesCircuitData));
        const files = {
            'top.v': 'module top; endmodule',
            'sub.v': 'module sub; endmodule',
        };
        multiFileData.scopes[0].verilogMetadata = {
            isVerilogCircuit: true,
            isMainCircuit: true,
            code: files['top.v'],
            subCircuitScopeIds: [],
            files,
            topLevelFile: 'top.v',
        };

        try {
            load(multiFileData);
            // Keep TimingDiagramPanel (#plot) mounted before async canonical imports call plotArea.reset()
            verilogModeSet(false);
            simulatorMobileStore.isVerilog = false;
            await nextTick();

            const canonicalProject = await canonicaliseProject(globalScope);
            const scopeId = String(globalScope.id);
            const canonicalScope = canonicalProject.circuits[scopeId];
            expect(canonicalScope.verilogMetadata.files).toEqual(files);
            expect(canonicalScope.verilogMetadata.topLevelFile).toBe('top.v');
            expect(canonicalScope.verilogMetadata.files).not.toBe(globalScope.verilogMetadata.files);

            const validation = validateCanonicalJson(canonicalProject);
            expect(validation.valid).toBe(true);

            const imported = await importCanonical(canonicalProject);
            expect(imported.success).toBe(true);
            expect(globalScope.verilogMetadata.files).toEqual(files);
            expect(globalScope.verilogMetadata.topLevelFile).toBe('top.v');
            expect(globalScope.verilogMetadata.files).not.toBe(canonicalScope.verilogMetadata.files);

            verilogModeSet(false);
            simulatorMobileStore.isVerilog = false;
            await nextTick();

            // Verify legacy canonical JSON without files/topLevelFile still validates and imports
            const legacyCanonicalProject = JSON.parse(JSON.stringify(canonicalProject));
            delete legacyCanonicalProject.circuits[scopeId].verilogMetadata.files;
            delete legacyCanonicalProject.circuits[scopeId].verilogMetadata.topLevelFile;
            expect(validateCanonicalJson(legacyCanonicalProject).valid).toBe(true);
            expect((await importCanonical(legacyCanonicalProject)).success).toBe(true);
            expect(globalScope.verilogMetadata.files).toBeUndefined();
            expect(globalScope.verilogMetadata.topLevelFile).toBeUndefined();
        } finally {
            verilogModeSet(false);
            simulatorMobileStore.isVerilog = false;
            await nextTick();
        }
    });

    test('saveVerilogCode keeps migrated and multi-file entries synced with code', async () => {
        const simulatorMobileStore = useSimulatorMobileStore();
        let editorValue = '';
        const fromTextAreaSpy = vi.spyOn(CodeMirror, 'fromTextArea').mockReturnValue({
            setValue: (val) => { editorValue = val; },
            getValue: () => editorValue,
            setOption: vi.fn(),
            refresh: vi.fn(),
        });
        setupCodeMirrorEnvironment();

        const legacyData = JSON.parse(JSON.stringify(gatesCircuitData));
        legacyData.scopes[0].verilogMetadata = {
            isVerilogCircuit: true,
            isMainCircuit: true,
            code: 'module old; endmodule',
            subCircuitScopeIds: [],
        };
        const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValue({
            ok: true,
            json: async () => ({
                name: 'top',
                devices: {},
                connectors: [],
                subcircuits: {},
            }),
        });

        const flushMicrotasks = async () => {
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        };

        try {
            load(legacyData);
            editorValue = 'module updated; endmodule';
            saveVerilogCode();
            expect(globalScope.verilogMetadata.code).toBe('module updated; endmodule');
            expect(globalScope.verilogMetadata.files['main.v']).toBe('module updated; endmodule');

            await flushMicrotasks();
            expect(globalScope.verilogMetadata.code).toBe('module updated; endmodule');
            expect(globalScope.verilogMetadata.files['main.v']).toBe('module updated; endmodule');

            const backup = backUp(globalScope);
            const reloaded = JSON.parse(JSON.stringify(legacyData));
            reloaded.scopes[0] = backup;
            verilogModeSet(false);
            simulatorMobileStore.isVerilog = false;
            await nextTick();
            load(reloaded);
            expect(globalScope.verilogMetadata.code).toBe('module updated; endmodule');
            expect(globalScope.verilogMetadata.files['main.v']).toBe('module updated; endmodule');

            // Multi-file: updates only topLevelFile and leaves other files intact
            const multiFileData = JSON.parse(JSON.stringify(gatesCircuitData));
            multiFileData.scopes[0].verilogMetadata = {
                isVerilogCircuit: true,
                isMainCircuit: true,
                code: 'module top; endmodule',
                subCircuitScopeIds: [],
                files: {
                    'top.v': 'module top; endmodule',
                    'alu.v': 'module alu; endmodule',
                },
                topLevelFile: 'top.v',
            };
            verilogModeSet(false);
            simulatorMobileStore.isVerilog = false;
            await nextTick();

            load(multiFileData);
            editorValue = 'module top_v2; endmodule';
            saveVerilogCode();
            await flushMicrotasks();
            expect(globalScope.verilogMetadata.code).toBe('module top_v2; endmodule');
            expect(globalScope.verilogMetadata.files).toEqual({
                'top.v': 'module top_v2; endmodule',
                'alu.v': 'module alu; endmodule',
            });
        } finally {
            fromTextAreaSpy.mockRestore();
            fetchSpy.mockRestore();
            verilogModeSet(false);
            simulatorMobileStore.isVerilog = false;
            await nextTick();
        }
    });

    test('saveVerilogCode detects code/files conflicts and resolves per user choice', async () => {
        const simulatorMobileStore = useSimulatorMobileStore();
        const promptStore = usePromptStore();
        const synthesisStore = useSynthesisStore();
        let editorValue = '';
        const fromTextAreaSpy = vi.spyOn(CodeMirror, 'fromTextArea').mockReturnValue({
            setValue: (val) => { editorValue = val; },
            getValue: () => editorValue,
            setOption: vi.fn(),
            refresh: vi.fn(),
        });
        setupCodeMirrorEnvironment();

        const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValue({
            ok: true,
            json: async () => ({
                name: 'top',
                devices: {},
                connectors: [],
                subcircuits: {},
            }),
        });

        const flushMicrotasks = async () => {
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        };

        const makeConflictedData = () => {
            const data = JSON.parse(JSON.stringify(gatesCircuitData));
            data.scopes[0].verilogMetadata = {
                isVerilogCircuit: true,
                isMainCircuit: true,
                code: 'module from_code; endmodule',
                subCircuitScopeIds: [],
                files: {
                    'top.v': 'module from_file; endmodule',
                    'alu.v': 'module alu; endmodule',
                },
                topLevelFile: 'top.v',
            };
            return data;
        };

        try {
            // Cancel: leaves code, files, and editor untouched; does not start synthesis
            load(makeConflictedData());
            editorValue = 'module from_editor; endmodule';
            const cancelPromise = saveVerilogCode();
            expect(promptStore.confirm.activate).toBe(true);
            expect(synthesisStore.messages.some((m) => m.type === 'error')).toBe(true);
            promptStore.resolvePromise('Cancel');
            await cancelPromise;
            expect(globalScope.verilogMetadata.code).toBe('module from_code; endmodule');
            expect(globalScope.verilogMetadata.files).toEqual({
                'top.v': 'module from_file; endmodule',
                'alu.v': 'module alu; endmodule',
            });
            expect(editorValue).toBe('module from_editor; endmodule');
            expect(fetchSpy).not.toHaveBeenCalled();

            // Keep File: adopts files[topLevelFile] into code and editor
            verilogModeSet(false);
            simulatorMobileStore.isVerilog = false;
            await nextTick();
            load(makeConflictedData());
            editorValue = 'module from_editor; endmodule';
            const keepFilePromise = saveVerilogCode();
            promptStore.resolvePromise('Keep File');
            await keepFilePromise;
            await flushMicrotasks();
            expect(globalScope.verilogMetadata.code).toBe('module from_file; endmodule');
            expect(editorValue).toBe('module from_file; endmodule');
            expect(globalScope.verilogMetadata.files).toEqual({
                'top.v': 'module from_file; endmodule',
                'alu.v': 'module alu; endmodule',
            });

            // Keep Editor: overwrites both code and files[topLevelFile] with editor text
            verilogModeSet(false);
            simulatorMobileStore.isVerilog = false;
            await nextTick();
            load(makeConflictedData());
            editorValue = 'module from_editor; endmodule';
            const keepEditorPromise = saveVerilogCode();
            promptStore.resolvePromise('Keep Editor');
            await keepEditorPromise;
            await flushMicrotasks();
            expect(globalScope.verilogMetadata.code).toBe('module from_editor; endmodule');
            expect(globalScope.verilogMetadata.files).toEqual({
                'top.v': 'module from_editor; endmodule',
                'alu.v': 'module alu; endmodule',
            });
        } finally {
            promptStore.confirm.activate = false;
            promptStore.resolvePromise = () => {};
            fromTextAreaSpy.mockRestore();
            fetchSpy.mockRestore();
            verilogModeSet(false);
            simulatorMobileStore.isVerilog = false;
            await nextTick();
        }
    });

    test('stale synthesis completions do not overwrite newer saved code or files', async () => {
        const simulatorMobileStore = useSimulatorMobileStore();
        let editorValue = '';
        const fromTextAreaSpy = vi.spyOn(CodeMirror, 'fromTextArea').mockReturnValue({
            setValue: (val) => { editorValue = val; },
            getValue: () => editorValue,
            setOption: vi.fn(),
            refresh: vi.fn(),
        });
        setupCodeMirrorEnvironment();

        const deferred = [];
        const fetchSpy = vi.spyOn(global, 'fetch').mockImplementation(() => {
            let resolve;
            let reject;
            const promise = new Promise((res, rej) => {
                resolve = res;
                reject = rej;
            });
            deferred.push({ resolve, reject });
            return promise;
        });

        const okResponse = () => ({
            ok: true,
            json: async () => ({
                name: 'top',
                devices: {},
                connectors: [],
                subcircuits: {},
            }),
        });

        const flushMicrotasks = async () => {
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        };

        try {
            const data = JSON.parse(JSON.stringify(gatesCircuitData));
            data.scopes[0].verilogMetadata = {
                isVerilogCircuit: true,
                isMainCircuit: true,
                code: 'module v0; endmodule',
                subCircuitScopeIds: [],
                files: {
                    'top.v': 'module v0; endmodule',
                    'alu.v': 'module alu; endmodule',
                },
                topLevelFile: 'top.v',
            };
            load(data);

            // Overlapping saves: v2 resolves first, then stale v1 resolves late
            editorValue = 'module v1; endmodule';
            saveVerilogCode();
            editorValue = 'module v2; endmodule';
            saveVerilogCode();

            deferred[1].resolve(okResponse());
            await flushMicrotasks();
            deferred[0].resolve(okResponse());
            await flushMicrotasks();

            expect(globalScope.verilogMetadata.code).toBe('module v2; endmodule');
            expect(globalScope.verilogMetadata.files).toEqual({
                'top.v': 'module v2; endmodule',
                'alu.v': 'module alu; endmodule',
            });

            // Latest save fails, then earlier in-flight save resolves late: v4 must stay stored
            editorValue = 'module v3; endmodule';
            saveVerilogCode();
            editorValue = 'module v4; endmodule';
            saveVerilogCode();

            deferred[3].reject(new Error('synthesis failed'));
            await flushMicrotasks();
            deferred[2].resolve(okResponse());
            await flushMicrotasks();

            expect(globalScope.verilogMetadata.code).toBe('module v4; endmodule');
            expect(globalScope.verilogMetadata.files).toEqual({
                'top.v': 'module v4; endmodule',
                'alu.v': 'module alu; endmodule',
            });
        } finally {
            fromTextAreaSpy.mockRestore();
            fetchSpy.mockRestore();
            verilogModeSet(false);
            simulatorMobileStore.isVerilog = false;
            await nextTick();
        }
    });

    test('direct generateVerilogCircuit preserves conflicting topLevelFile entry', async () => {
        const simulatorMobileStore = useSimulatorMobileStore();
        const synthesisStore = useSynthesisStore();
        const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValue({
            ok: true,
            json: async () => ({
                name: 'top',
                devices: {},
                connectors: [],
                subcircuits: {},
            }),
        });

        const flushMicrotasks = async () => {
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        };

        try {
            const data = JSON.parse(JSON.stringify(gatesCircuitData));
            data.scopes[0].verilogMetadata = {
                isVerilogCircuit: true,
                isMainCircuit: true,
                code: 'module from_code; endmodule',
                subCircuitScopeIds: [],
                files: {
                    'top.v': 'module from_file; endmodule',
                    'alu.v': 'module alu; endmodule',
                },
                topLevelFile: 'top.v',
            };
            load(data);

            generateVerilogCircuit('module synthesized; endmodule', globalScope);
            await flushMicrotasks();

            expect(globalScope.verilogMetadata.code).toBe('module synthesized; endmodule');
            expect(globalScope.verilogMetadata.files).toEqual({
                'top.v': 'module from_file; endmodule',
                'alu.v': 'module alu; endmodule',
            });
            expect(synthesisStore.messages.some((m) => m.type === 'error' && m.text.includes('Conflict'))).toBe(true);
        } finally {
            fetchSpy.mockRestore();
            verilogModeSet(false);
            simulatorMobileStore.isVerilog = false;
            await nextTick();
        }
    });

    test('pending synthesis builds devices and nested subcircuits into target scope after circuit switch', async () => {
        const simulatorMobileStore = useSimulatorMobileStore();
        const simulatorStore = SimulatorStore();
        let editorValue = '';
        const fromTextAreaSpy = vi.spyOn(CodeMirror, 'fromTextArea').mockReturnValue({
            setValue: (val) => { editorValue = val; },
            getValue: () => editorValue,
            setOption: vi.fn(),
            refresh: vi.fn(),
        });
        setupCodeMirrorEnvironment();

        let resolveFetch;
        const fetchSpy = vi.spyOn(global, 'fetch').mockImplementation(
            () => new Promise((res) => { resolveFetch = res; })
        );

        const flushMicrotasks = async () => {
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        };

        try {
            const data = JSON.parse(JSON.stringify(gatesCircuitData));
            data.scopes[0].verilogMetadata = {
                isVerilogCircuit: true,
                isMainCircuit: true,
                code: 'module a; endmodule',
                subCircuitScopeIds: [],
                files: { 'main.v': 'module a; endmodule' },
                topLevelFile: 'main.v',
            };
            load(data);
            const circuitA = globalScope;

            editorValue = 'module a_v2; endmodule';
            saveVerilogCode();

            const circuitB = newCircuit('CircuitB', 22222222222, false, false);
            await nextTick();
            editorValue = 'unsaved circuit B draft';

            resolveFetch({
                ok: true,
                json: async () => ({
                    name: 'top_synthesized',
                    devices: {
                        in0: { type: 'Input', net: 'a', bits: 1 },
                        out0: { type: 'Output', net: 'y', bits: 1 },
                        sub_inst: { type: 'Subcircuit', celltype: 'sub1' },
                    },
                    connectors: [],
                    subcircuits: {
                        sub1: {
                            name: 'sub1',
                            devices: {
                                sin0: { type: 'Input', net: 's', bits: 1 },
                            },
                            connectors: [],
                            subcircuits: {},
                        },
                    },
                }),
            });
            await flushMicrotasks();

            expect(circuitA.name).toBe('top_synthesized');
            expect(circuitA.Input).toHaveLength(1);
            expect(circuitA.Output).toHaveLength(1);
            expect(circuitA.SubCircuit).toHaveLength(1);
            const nestedScope = scopeList[circuitA.SubCircuit[0].id];
            expect(nestedScope.Input).toHaveLength(1);

            expect(circuitB.name).toBe('CircuitB');
            expect(circuitB.Input).toHaveLength(0);
            expect(circuitB.Output).toHaveLength(0);
            expect(circuitB.SubCircuit).toHaveLength(0);
            expect(globalScope).toBe(circuitB);
            expect(simulatorStore.activeCircuit.id).toBe(circuitB.id);
            expect(editorValue).toBe('unsaved circuit B draft');
        } finally {
            fromTextAreaSpy.mockRestore();
            fetchSpy.mockRestore();
            verilogModeSet(false);
            simulatorMobileStore.isVerilog = false;
            await nextTick();
        }
    });

    test('stale error.json() callbacks do not append errors after a newer save starts', async () => {
        const simulatorMobileStore = useSimulatorMobileStore();
        const synthesisStore = useSynthesisStore();
        let editorValue = '';
        const fromTextAreaSpy = vi.spyOn(CodeMirror, 'fromTextArea').mockReturnValue({
            setValue: (val) => { editorValue = val; },
            getValue: () => editorValue,
            setOption: vi.fn(),
            refresh: vi.fn(),
        });
        setupCodeMirrorEnvironment();

        const deferred = [];
        const fetchSpy = vi.spyOn(global, 'fetch').mockImplementation(
            () => new Promise((res, rej) => { deferred.push({ res, rej }); })
        );

        const flushMicrotasks = async () => {
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        };

        try {
            const data = JSON.parse(JSON.stringify(gatesCircuitData));
            data.scopes[0].verilogMetadata = {
                isVerilogCircuit: true,
                isMainCircuit: true,
                code: 'module v0; endmodule',
                subCircuitScopeIds: [],
                files: { 'main.v': 'module v0; endmodule' },
                topLevelFile: 'main.v',
            };
            load(data);

            // Stale JSON body resolves after newer save starts
            let resolveStaleJson;
            const staleResp1 = new Response('', { status: 400 });
            vi.spyOn(staleResp1, 'json').mockImplementation(
                () => new Promise((res) => { resolveStaleJson = res; })
            );
            editorValue = 'module v1; endmodule';
            saveVerilogCode();
            deferred[0].rej(staleResp1);
            await flushMicrotasks();

            editorValue = 'module v2; endmodule';
            saveVerilogCode();
            resolveStaleJson({ message: 'stale parse error' });
            await flushMicrotasks();
            expect(synthesisStore.messages.some((m) => m.text === 'stale parse error')).toBe(false);

            // Stale JSON body rejects after newer save starts
            let rejectStaleJson;
            const staleResp2 = new Response('', { status: 400 });
            vi.spyOn(staleResp2, 'json').mockImplementation(
                () => new Promise((_, rej) => { rejectStaleJson = rej; })
            );
            deferred[1].rej(staleResp2);
            await flushMicrotasks();

            editorValue = 'module v3; endmodule';
            saveVerilogCode();
            rejectStaleJson(new Error('invalid json'));
            await flushMicrotasks();
            expect(
                synthesisStore.messages.some(
                    (m) => m.text === 'Server returned a non-JSON error response'
                )
            ).toBe(false);
        } finally {
            fromTextAreaSpy.mockRestore();
            fetchSpy.mockRestore();
            verilogModeSet(false);
            simulatorMobileStore.isVerilog = false;
            await nextTick();
        }
    });

    test('switching tabs after undo preserves redo history on a regular v1 circuit', async () => {
        const simulatorMobileStore = useSimulatorMobileStore();
        try {
            verilogModeSet(false);
            simulatorMobileStore.isVerilog = false;
            await nextTick();

            load(gatesCircuitData);
            const circuitAId = String(globalScope.id);
            const initialWidth = globalScope.layout.width;

            scheduleBackup(globalScope);
            globalScope.layout = { ...globalScope.layout, width: initialWidth + 20 };
            scheduleBackup(globalScope);

            undo();
            expect(globalScope.layout.width).toBe(initialWidth);
            expect(globalScope.history).toHaveLength(1);

            const circuitB = newCircuit('OtherTab', 33333333333, false, false);
            await nextTick();
            expect(String(globalScope.id)).toBe(String(circuitB.id));

            // Switch to circuit A, then away (triggers scheduleBackup on A), then back
            switchCircuit(circuitAId);
            switchCircuit(String(circuitB.id));
            switchCircuit(circuitAId);
            expect(globalScope.history).toHaveLength(1);

            redo();
            expect(globalScope.layout.width).toBe(initialWidth + 20);
        } finally {
            verilogModeSet(false);
            simulatorMobileStore.isVerilog = false;
            await nextTick();
        }
    });

    test('pending synthesis applies to live scope after undo and newer save invalidates it by id', async () => {
        const simulatorMobileStore = useSimulatorMobileStore();
        let editorValue = '';
        const fromTextAreaSpy = vi.spyOn(CodeMirror, 'fromTextArea').mockReturnValue({
            setValue: (val) => { editorValue = val; },
            getValue: () => editorValue,
            setOption: vi.fn(),
            refresh: vi.fn(),
        });
        setupCodeMirrorEnvironment();

        const deferred = [];
        const fetchSpy = vi.spyOn(global, 'fetch').mockImplementation(
            () => new Promise((res) => { deferred.push(res); })
        );

        const okSynthResponse = (name) => ({
            ok: true,
            json: async () => ({
                name,
                devices: {
                    in0: { type: 'Input', net: 'a', bits: 1 },
                },
                connectors: [],
                subcircuits: {},
            }),
        });

        const flushMicrotasks = async () => {
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        };

        try {
            const data = JSON.parse(JSON.stringify(gatesCircuitData));
            data.scopes[0].verilogMetadata = {
                isVerilogCircuit: true,
                isMainCircuit: true,
                code: 'module u0; endmodule',
                subCircuitScopeIds: [],
                files: { 'main.v': 'module u0; endmodule' },
                topLevelFile: 'main.v',
            };
            load(data);
            scheduleBackup(globalScope);
            globalScope.layout = { ...globalScope.layout, width: globalScope.layout.width + 10 };
            scheduleBackup(globalScope);

            const oldScope = globalScope;
            const oldInputCount = oldScope.Input.length;
            editorValue = 'module u1; endmodule';
            saveVerilogCode();

            // Undo replaces scopeList[id] with a new Scope instance under the same id
            undo();
            const liveScope = globalScope;
            expect(liveScope).not.toBe(oldScope);
            expect(String(liveScope.id)).toBe(String(oldScope.id));

            deferred[0](okSynthResponse('applied_to_live'));
            await flushMicrotasks();

            expect(liveScope.name).toBe('applied_to_live');
            expect(liveScope.Input).toHaveLength(1);
            expect(oldScope.Input).toHaveLength(oldInputCount);

            // A newer save on the replacement scope invalidates an older in-flight request by id
            scheduleBackup(liveScope);
            editorValue = 'module u2; endmodule';
            saveVerilogCode();
            undo();
            const liveScopeAfterSecondUndo = globalScope;
            editorValue = 'module u3; endmodule';
            saveVerilogCode();

            deferred[1](okSynthResponse('stale_u2'));
            await flushMicrotasks();
            expect(liveScopeAfterSecondUndo.name).not.toBe('stale_u2');
            expect(liveScopeAfterSecondUndo.verilogMetadata.code).toBe('module u3; endmodule');
        } finally {
            fromTextAreaSpy.mockRestore();
            fetchSpy.mockRestore();
            verilogModeSet(false);
            simulatorMobileStore.isVerilog = false;
            await nextTick();
        }
    });
});
