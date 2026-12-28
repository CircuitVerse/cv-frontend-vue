import { describe, test, expect, vi, beforeAll } from 'vitest';
import { setup } from '../src/setup';
import load, { loadScope } from '../src/data/load';
import gatesCircuitData from './circuits/gates-circuitdata.json';
import decoderCircuitData from './circuits/Decoders-plexers-circuitdata.json';
import { backUp, checkIfBackup, scheduleBackup } from '../src/data/backupCircuit';
import { updateVerilogSource } from '../src/data/verilogMetadata';
import plotArea from '../src/plotArea';
import { SimulatorStore } from '#/store/SimulatorStore/SimulatorStore';
import { useSynthesisStore } from '#/store/synthesisStore';
import CodeMirror from 'codemirror/lib/codemirror.js';
import generateVerilogCircuit, { setupCodeMirrorEnvironment, saveVerilogCode, resetVerilogCode } from '../src/Verilog2CV';
import undo from '../src/data/undo';
import redo from '../src/data/redo';
import Scope, { newCircuit, scopeList, switchCircuit } from '../src/circuit';
import { canonicaliseProject, canonicaliseScope } from '../src/data/canonical';
import { importCanonical } from '../src/data/importCanonical';
import { validateCanonicalJson } from '../src/data/validate';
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

    describe('multi-file verilogMetadata serialization and migration', () => {
        test('migrates legacy single-file code to files["main.v"] and topLevelFile "main.v"', () => {
            const legacySource = 'module legacy_top(input a, output y);\n  assign y = ~a;\nendmodule';
            const legacyProject = {
                name: 'LegacyVerilogProject',
                timePeriod: 500,
                clockEnabled: true,
                projectId: 'legacy-verilog-1',
                focussedCircuit: '101',
                orderedTabs: ['101'],
                scopes: [
                    {
                        id: '101',
                        name: 'LegacyTop',
                        allNodes: [],
                        restrictedCircuitElementsUsed: [],
                        verilogMetadata: {
                            isVerilogCircuit: true,
                            isMainCircuit: true,
                            code: legacySource,
                            subCircuitScopeIds: [],
                        },
                    },
                ],
            };

            load(legacyProject);

            expect(globalScope.verilogMetadata).toEqual({
                isVerilogCircuit: true,
                isMainCircuit: true,
                code: legacySource,
                files: { 'main.v': legacySource },
                topLevelFile: 'main.v',
                subCircuitScopeIds: [],
            });
            // Input fixture must not be mutated during migration
            expect(legacyProject.scopes[0].verilogMetadata.files).toBeUndefined();
            expect(legacyProject.scopes[0].verilogMetadata.topLevelFile).toBeUndefined();
        });

        test('preserves empty string Verilog source during legacy migration', () => {
            const scope = new Scope('EmptyCodeScope', '102');
            loadScope(scope, {
                allNodes: [],
                verilogMetadata: {
                    isVerilogCircuit: true,
                    isMainCircuit: true,
                    code: '',
                    subCircuitScopeIds: [],
                },
            });

            expect(scope.verilogMetadata.files).toEqual({ 'main.v': '' });
            expect(scope.verilogMetadata.topLevelFile).toBe('main.v');
            expect(scope.verilogMetadata.code).toBe('');
        });

        test('does not overwrite existing multi-file metadata and is idempotent on reload', () => {
            const multiFiles = {
                'top.v': 'module top(input a, output y); alu u1(a, y); endmodule',
                'alu.v': 'module alu(input a, output y); assign y = a; endmodule',
                'defs.vh': '`define WIDTH 8',
            };
            const projectData = {
                name: 'MultiFileVerilog',
                timePeriod: 500,
                clockEnabled: true,
                projectId: 'multi-verilog-1',
                focussedCircuit: '201',
                orderedTabs: ['201'],
                scopes: [
                    {
                        id: '201',
                        name: 'TopModule',
                        allNodes: [],
                        restrictedCircuitElementsUsed: [],
                        verilogMetadata: {
                            isVerilogCircuit: true,
                            isMainCircuit: true,
                            code: 'legacy-ignored-code',
                            files: { ...multiFiles },
                            topLevelFile: 'top.v',
                            subCircuitScopeIds: ['202'],
                        },
                    },
                ],
            };

            load(projectData);
            const firstLoadMetadata = structuredClone(globalScope.verilogMetadata);

            expect(firstLoadMetadata).toEqual({
                isVerilogCircuit: true,
                isMainCircuit: true,
                code: 'legacy-ignored-code',
                files: multiFiles,
                topLevelFile: 'top.v',
                subCircuitScopeIds: ['202'],
            });

            // Mutating loaded scope metadata must not alter source fixture data
            globalScope.verilogMetadata.files['extra.v'] = 'module extra; endmodule';
            expect(projectData.scopes[0].verilogMetadata.files['extra.v']).toBeUndefined();

            // Reloading the already-migrated metadata must produce identical structure
            load({
                ...projectData,
                scopes: [
                    {
                        ...projectData.scopes[0],
                        verilogMetadata: firstLoadMetadata,
                    },
                ],
            });
            expect(globalScope.verilogMetadata).toEqual(firstLoadMetadata);
        });

        test('handles legacy circuits without verilogMetadata and with missing optional fields', () => {
            const withoutMetadata = new Scope('NoMetadata', '301');
            loadScope(withoutMetadata, { allNodes: [] });
            expect(withoutMetadata.verilogMetadata).toEqual({
                isVerilogCircuit: false,
                isMainCircuit: false,
                code: '// Write Some Verilog Code Here!',
                subCircuitScopeIds: [],
            });

            const missingOptionals = new Scope('PartialMetadata', '302');
            loadScope(missingOptionals, {
                allNodes: [],
                verilogMetadata: {
                    code: 'module partial; endmodule',
                },
            });
            expect(missingOptionals.verilogMetadata).toEqual({
                code: 'module partial; endmodule',
                files: { 'main.v': 'module partial; endmodule' },
                topLevelFile: 'main.v',
                subCircuitScopeIds: [],
            });

            const missingCodeAndFiles = new Scope('NoCodeNoFiles', '303');
            loadScope(missingCodeAndFiles, {
                allNodes: [],
                verilogMetadata: {
                    isVerilogCircuit: false,
                    files: null,
                },
            });
            expect(missingCodeAndFiles.verilogMetadata).toEqual({
                isVerilogCircuit: false,
                files: null,
                subCircuitScopeIds: [],
            });
        });

        test('preserves multi-file verilogMetadata across canonical export, schema validation, and import round-trip', async () => {
            const files = {
                'main.v': 'module main(input clk, output out); sub u0(clk, out); endmodule',
                'sub.v': 'module sub(input a, output b); assign b = ~a; endmodule',
            };
            const scope = new Scope('CanonicalMultiVerilog', '401');
            scope.scale = 1;
            scope.verilogMetadata = {
                isVerilogCircuit: true,
                isMainCircuit: true,
                code: files['main.v'],
                files: { ...files },
                topLevelFile: 'sub.v',
                subCircuitScopeIds: [],
            };

            const canonical = await canonicaliseProject([scope]);
            const exportedMeta = canonical.circuits['401'].verilogMetadata;

            expect(exportedMeta).toEqual({
                isVerilogCircuit: true,
                isMainCircuit: true,
                code: files['main.v'],
                files,
                topLevelFile: 'sub.v',
                subCircuitScopeIds: [],
            });

            // Defensive copy check on canonicaliseScope
            scope.verilogMetadata.files['sub.v'] = 'mutated';
            expect(exportedMeta.files['sub.v']).toBe(files['sub.v']);

            const validation = validateCanonicalJson(canonical);
            expect(validation).toEqual({
                valid: true,
                project: canonical,
                errors: [],
            });

            const importResult = await importCanonical(canonical);
            expect(importResult).toEqual({
                success: true,
                imported: 1,
                errors: [],
            });
            expect(scopeList['401'].verilogMetadata).toEqual(exportedMeta);

            const reExported = await canonicaliseProject(Object.values(scopeList));
            expect(reExported.canonicalHash).toBe(canonical.canonicalHash);
            expect(reExported.circuits['401'].verilogMetadata).toEqual(exportedMeta);
        });

        test('imports legacy canonical JSON containing only code without breaking round-trip', async () => {
            const scope = new Scope('CanonicalLegacyVerilog', '402');
            scope.scale = 1;
            scope.verilogMetadata = {
                isVerilogCircuit: true,
                isMainCircuit: true,
                code: 'module legacy_canonical; endmodule',
                subCircuitScopeIds: [],
            };

            const canonical = await canonicaliseScope(scope);
            expect('files' in canonical.verilogMetadata).toBe(false);
            expect('topLevelFile' in canonical.verilogMetadata).toBe(false);

            const legacyProject = {
                formatVersion: 'v1',
                canonicalHash: '',
                projectMetadata: {
                    name: 'LegacyCanonical',
                    timePeriod: 500,
                    clockEnabled: true,
                    focussedCircuit: '402',
                    orderedTabs: ['402'],
                },
                circuits: { '402': canonical },
            };
            const fullCanonical = await canonicaliseProject([scope]);
            legacyProject.canonicalHash = fullCanonical.canonicalHash;

            expect(validateCanonicalJson(legacyProject).valid).toBe(true);
            const imported = await importCanonical(legacyProject);
            expect(imported).toEqual({
                success: true,
                imported: 1,
                errors: [],
            });
            expect(scopeList['402'].verilogMetadata).toEqual({
                isVerilogCircuit: true,
                isMainCircuit: true,
                code: 'module legacy_canonical; endmodule',
                subCircuitScopeIds: [],
            });
        });

        test('preserves multi-file verilogMetadata through backup, undo, and redo', () => {
            const initialFiles = {
                'top.v': 'module top; wire w; endmodule',
                'helper.v': 'module helper; endmodule',
            };
            const updatedFiles = {
                'top.v': 'module top; wire w2; endmodule',
                'helper.v': 'module helper; endmodule',
                'extra.v': 'module extra; endmodule',
            };

            load({
                name: 'BackupVerilogProject',
                timePeriod: 500,
                clockEnabled: true,
                projectId: 'backup-verilog-1',
                focussedCircuit: '501',
                orderedTabs: ['501'],
                scopes: [
                    {
                        id: '501',
                        name: 'BackupTop',
                        allNodes: [],
                        restrictedCircuitElementsUsed: [],
                        verilogMetadata: {
                            isVerilogCircuit: true,
                            isMainCircuit: true,
                            code: initialFiles['top.v'],
                            files: initialFiles,
                            topLevelFile: 'top.v',
                            subCircuitScopeIds: [],
                        },
                    },
                ],
            });

            const firstBackup = backUp(globalScope);
            expect(firstBackup.verilogMetadata).toEqual({
                isVerilogCircuit: true,
                isMainCircuit: true,
                code: initialFiles['top.v'],
                files: initialFiles,
                topLevelFile: 'top.v',
                subCircuitScopeIds: [],
            });

            // Mutating scope after backUp() must not mutate the returned backup snapshot
            globalScope.verilogMetadata.files = { ...updatedFiles };
            globalScope.verilogMetadata.topLevelFile = 'extra.v';
            globalScope.verilogMetadata.code = updatedFiles['extra.v'];
            expect(firstBackup.verilogMetadata.files).toEqual(initialFiles);
            expect(firstBackup.verilogMetadata.topLevelFile).toBe('top.v');

            scheduleBackup(globalScope);
            expect(globalScope.backups).toHaveLength(2);

            undo();
            expect(globalScope.verilogMetadata).toEqual({
                isVerilogCircuit: true,
                isMainCircuit: true,
                code: initialFiles['top.v'],
                files: initialFiles,
                topLevelFile: 'top.v',
                subCircuitScopeIds: [],
            });

            redo();
            expect(globalScope.verilogMetadata).toEqual({
                isVerilogCircuit: true,
                isMainCircuit: true,
                code: updatedFiles['extra.v'],
                files: updatedFiles,
                topLevelFile: 'extra.v',
                subCircuitScopeIds: [],
            });
        });

        test('legacy circuit saves edited source in both backup fields', () => {
            const legacySource = 'module legacy_top; endmodule';
            const editedSource = 'module legacy_top; wire edited; endmodule';
            load({
                name: 'LegacyVerilogEditProject',
                timePeriod: 500,
                clockEnabled: true,
                projectId: 'legacy-verilog-edit-1',
                focussedCircuit: '801',
                orderedTabs: ['801'],
                scopes: [{
                    id: '801',
                    name: 'LegacyTop',
                    allNodes: [],
                    restrictedCircuitElementsUsed: [],
                    verilogMetadata: {
                        isVerilogCircuit: true,
                        isMainCircuit: true,
                        code: legacySource,
                        subCircuitScopeIds: [],
                    },
                }],
            });
            const original = backUp(globalScope);
            expect(original.verilogMetadata.files['main.v']).toBe(legacySource);

            updateVerilogSource(globalScope.verilogMetadata, editedSource);
            const saved = backUp(globalScope);
            expect(saved.verilogMetadata.code).toBe(editedSource);
            expect(saved.verilogMetadata.files['main.v']).toBe(editedSource);
            expect(saved.verilogMetadata.topLevelFile).toBe('main.v');
            expect(original.verilogMetadata.files['main.v']).toBe(legacySource);
        });

        test('saving preserves the named top file and other sources', () => {
            const metadata = {
                code: 'old',
                files: { 'top.v': 'old', 'helper.v': 'helper' },
                topLevelFile: 'top.v',
            };
            updateVerilogSource(metadata, 'edited');
            expect(metadata).toEqual({
                code: 'edited',
                files: { 'top.v': 'edited', 'helper.v': 'helper' },
                topLevelFile: 'top.v',
            });
        });

        test('preserves redo history after undoing a newly created circuit and switching tabs', () => {
            load(gatesCircuitData);
            const existingTabId = String(globalScope.id);
            const newScope = newCircuit('NewTabCircuit', '601');
            expect(newScope).toBeDefined();

            // First backup on a newly created circuit (before any load/migration)
            scheduleBackup(globalScope);
            expect(globalScope.backups).toHaveLength(1);

            // Make a non-Verilog edit and record a second backup
            globalScope.layout.width = 220;
            scheduleBackup(globalScope);
            expect(globalScope.backups).toHaveLength(2);

            // Undo restores the initial snapshot; redo history must survive a tab switch
            undo();
            expect(globalScope.backups).toHaveLength(1);
            expect(globalScope.history).toHaveLength(1);

            switchCircuit(existingTabId);
            switchCircuit('601');

            expect(globalScope.backups).toHaveLength(1);
            expect(globalScope.history).toHaveLength(1);

            redo();
            expect(globalScope.layout.width).toBe(220);
        });
        test('switching between Verilog circuits saves the destination editor source', () => {
            const sourceA = 'module a; endmodule';
            const sourceB = 'module b; endmodule';
            const editedB = 'module b; wire edited; endmodule';
            let buffer = '';
            const editor = {
                getValue: () => buffer,
                setValue: (value) => { buffer = value; },
                setOption: vi.fn(),
                refresh: vi.fn(),
            };
            const fromTextArea = vi.spyOn(CodeMirror, 'fromTextArea').mockReturnValue(editor);
            const fetchMock = vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise(() => {}));
            try {
                setupCodeMirrorEnvironment();
                load({
                    name: 'VerilogTabs',
                    timePeriod: 500,
                    clockEnabled: true,
                    projectId: 'verilog-tabs',
                    focussedCircuit: '901',
                    orderedTabs: ['901', '902'],
                    scopes: [
                        { id: '901', name: 'A', allNodes: [], restrictedCircuitElementsUsed: [],
                          verilogMetadata: { isVerilogCircuit: true, isMainCircuit: true, code: sourceA, subCircuitScopeIds: [] } },
                        { id: '902', name: 'B', allNodes: [], restrictedCircuitElementsUsed: [],
                          verilogMetadata: { isVerilogCircuit: true, isMainCircuit: true, code: sourceB, subCircuitScopeIds: [] } },
                    ],
                });
                switchCircuit('901');
                expect(buffer).toBe(sourceA);
                // Unsaved draft in A is preserved when switching to B and back
                buffer = 'module a; wire draftA; endmodule';
                switchCircuit('902');
                expect(buffer).toBe(sourceB);
                switchCircuit('901');
                expect(buffer).toBe('module a; wire draftA; endmodule');
                // Explicit Reset Code clears the draft and restores saved source
                resetVerilogCode();
                expect(buffer).toBe(sourceA);
                switchCircuit('902');
                expect(buffer).toBe(sourceB);
                buffer = editedB;
                switchCircuit('902');
                expect(buffer).toBe(editedB);
                saveVerilogCode();
                const saved = backUp(globalScope).verilogMetadata;
                expect(saved.code).toBe(editedB);
                expect(saved.files['main.v']).toBe(editedB);
                expect(scopeList['901'].verilogMetadata.code).toBe(sourceA);
            } finally {
                fromTextArea.mockRestore();
                fetchMock.mockRestore();
            }
        });

        test('pending synthesis builds in the original circuit after switching tabs', async () => {
            let buffer = '';
            const editor = {
                getValue: () => buffer,
                setValue: (value) => { buffer = value; },
                setOption: vi.fn(),
                refresh: vi.fn(),
            };
            const fromTextArea = vi.spyOn(CodeMirror, 'fromTextArea').mockReturnValue(editor);
            let resolveFetch;
            const fetchMock = vi.spyOn(globalThis, 'fetch').mockReturnValue(
                new Promise((resolve) => { resolveFetch = resolve; })
            );
            const resetPlot = vi.spyOn(plotArea, 'reset').mockImplementation(() => {});
            try {
                setupCodeMirrorEnvironment();
                load({
                    name: 'PendingSynthesis', timePeriod: 500, clockEnabled: true,
                    projectId: 'pending-synthesis', focussedCircuit: '911',
                    orderedTabs: ['911', '912'],
                    scopes: [
                        { id: '911', name: 'A', allNodes: [], restrictedCircuitElementsUsed: [],
                          verilogMetadata: { isVerilogCircuit: true, isMainCircuit: true, code: 'source A', subCircuitScopeIds: [] } },
                        { id: '912', name: 'B', allNodes: [], restrictedCircuitElementsUsed: [],
                          verilogMetadata: { isVerilogCircuit: true, isMainCircuit: true, code: 'source B', subCircuitScopeIds: [] } },
                    ],
                });
                switchCircuit('911');
                const original = globalScope;
                const pending = generateVerilogCircuit('compiled A', original);
                switchCircuit('912');
                const destination = globalScope;
                buffer = 'unsaved B';
                resetPlot.mockClear();
                original.verilogMetadata.subCircuitScopeIds = ['913'];
                scopeList['913'] = { id: '913' };
                SimulatorStore().circuit_list.push({ id: '913', name: 'Sub', focussed: false, isVerilog: false });
                resolveFetch({ ok: true, json: async () => ({
                    name: 'Compiled A',
                    devices: { a: { type: 'Input', net: 'a', bits: 1 } },
                    connectors: {}, subcircuits: {},
                }) });
                await pending;
                expect(resetPlot).not.toHaveBeenCalled();
                expect(scopeList['913']).toBeUndefined();
                expect(SimulatorStore().circuit_list.some((c) => c.id === '913')).toBe(false);
                expect(globalScope).toBe(destination);
                expect(buffer).toBe('unsaved B');
                expect(original.Input).toHaveLength(1);
                expect(original.name).toBe('Compiled A');
                expect(original.verilogMetadata.code).toBe('compiled A');
                expect(destination.Input).toHaveLength(0);
                expect(destination.name).toBe('B');
                expect(destination.verilogMetadata.code).toBe('source B');
                const deletedPending = generateVerilogCircuit('deleted source', original);
                delete scopeList[original.id];
                try {
                    resolveFetch({ ok: true, json: async () => ({
                        name: 'Deleted', devices: {}, connectors: {}, subcircuits: {},
                    }) });
                    await deletedPending;
                    expect(globalScope).toBe(destination);
                    expect(destination.name).toBe('B');
                    expect(buffer).toBe('unsaved B');
                    expect(useSynthesisStore().messages.some((m) =>
                        m.text.includes('Target circuit was closed before synthesis finished'),
                    )).toBe(true);
                } finally {
                    scopeList[original.id] = original;
                }
            } finally {
                resetPlot.mockRestore();
                fromTextArea.mockRestore();
                fetchMock.mockRestore();
            }
        });

    });
});
