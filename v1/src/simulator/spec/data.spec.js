import { describe, test, expect, vi, beforeAll } from 'vitest';
import { setup } from '../src/setup';
import load from '../src/data/load';
import gatesCircuitData from './circuits/gates-circuitdata.json';
import decoderCircuitData from './circuits/Decoders-plexers-circuitdata.json';
import { checkIfBackup, scheduleBackup } from '../src/data/backupCircuit';
import undo from '../src/data/undo';
import redo from '../src/data/redo';
import { newCircuit, scopeList } from '../src/circuit';
import {
    errorDetectedGet,
    errorDetectedSet,
    objectSelectionSet,
    play,
    renderCanvas,
    tryStartSelectionBoxDrag,
    update,
    updatePositionSet,
    updateSelectionsAndPane,
} from '../src/engine';
import { onCanvasMouseUp, panMove, panStart, panStop } from '../src/commands/pointer';
import Node from '../src/node';
import Input from '../src/modules/Input';
import AndGate from '../src/modules/AndGate';
import { getSelectionBounds } from '../src/canvasApi';
import { copy, paste } from '../src/events';
import { simulationArea } from '../src/simulationArea';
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

    test('paste selects pasted elements in multipleObjectSelections', () => {
        load(gatesCircuitData);
        const originalInputs = [...globalScope.Input];
        const originalAndGates = [...globalScope.AndGate];
        const copied = copy([originalInputs[0], originalAndGates[0]]);
        expect(copied).toBeDefined();

        simulationArea.multipleObjectSelections = [originalInputs[0]];
        simulationArea.lastSelected = originalInputs[0];

        paste(copied);

        const pastedInput = globalScope.Input[globalScope.Input.length - 1];
        const pastedAndGate = globalScope.AndGate[globalScope.AndGate.length - 1];

        expect(pastedInput).not.toBe(originalInputs[0]);
        expect(pastedAndGate).not.toBe(originalAndGates[0]);
        expect(simulationArea.lastSelected).toBeUndefined();
        expect(simulationArea.multipleObjectSelections).not.toContain(originalInputs[0]);
        expect(simulationArea.multipleObjectSelections).toContain(pastedInput);
        expect(simulationArea.multipleObjectSelections).toContain(pastedAndGate);
        expect(
            simulationArea.multipleObjectSelections.every((obj) => obj.objectType !== 'Wire')
        ).toBe(true);

        const bounds = getSelectionBounds(simulationArea.multipleObjectSelections);
        expect(bounds).not.toBeNull();
        expect(bounds.minX).toBeLessThanOrEqual(pastedInput.x - pastedInput.leftDimensionX);
        expect(bounds.maxX).toBeGreaterThanOrEqual(pastedAndGate.x + pastedAndGate.rightDimensionX);

        const ctx = simulationArea.context;
        const rectSpy = vi.spyOn(ctx, 'rect');
        renderCanvas(globalScope);

        const expectedPadding = 10;
        const scale = globalScope.scale;
        const expectedW = Math.round((bounds.maxX - bounds.minX + expectedPadding * 2) * scale);
        const expectedH = Math.round((bounds.maxY - bounds.minY + expectedPadding * 2) * scale);
        expect(rectSpy).toHaveBeenCalledWith(
            expect.any(Number),
            expect.any(Number),
            expectedW,
            expectedH
        );
        expect(ctx.globalAlpha).toBe(1);
        rectSpy.mockRestore();

        // Remains visible even if Shift marquee selection is active
        objectSelectionSet(true);
        const shiftRectSpy = vi.spyOn(ctx, 'rect');
        renderCanvas(globalScope);
        expect(shiftRectSpy).toHaveBeenCalledWith(
            expect.any(Number),
            expect.any(Number),
            expectedW,
            expectedH
        );
        shiftRectSpy.mockRestore();
        objectSelectionSet(false);

        // Dragging from any point inside the bounding box moves all pasted elements and keeps selection
        const origInputX = pastedInput.x;
        const origGateX = pastedAndGate.x;
        const insideX = (bounds.minX + bounds.maxX) / 2;
        const insideY = (bounds.minY + bounds.maxY) / 2;
        simulationArea.selected = false;
        simulationArea.lastSelected = undefined;
        simulationArea.mouseDown = true;
        simulationArea.shiftDown = true;
        simulationArea.mouseDownRawX = insideX * globalScope.scale + globalScope.ox;
        simulationArea.mouseDownRawY = insideY * globalScope.scale + globalScope.oy;
        simulationArea.mouseDownX = Math.round(insideX / 10) * 10;
        simulationArea.mouseDownY = Math.round(insideY / 10) * 10;
        simulationArea.mouseX = simulationArea.mouseDownX + 40;
        simulationArea.mouseY = simulationArea.mouseDownY;

        updateSelectionsAndPane(globalScope);
        updateSelectionsAndPane(globalScope);
        expect(pastedInput.x).toBe(origInputX + 40);
        expect(pastedAndGate.x).toBe(origGateX + 40);

        simulationArea.mouseDown = false;
        simulationArea.shiftDown = false;
        updateSelectionsAndPane(globalScope);
        onCanvasMouseUp();
        expect(simulationArea.multipleObjectSelections).toContain(pastedInput);
        expect(simulationArea.multipleObjectSelections).toContain(pastedAndGate);

        // Clicking empty space outside the bounding box clears the selection
        const updatedBounds = getSelectionBounds(simulationArea.multipleObjectSelections);
        const outsideX = updatedBounds.maxX + 200;
        const outsideY = updatedBounds.maxY + 200;
        simulationArea.selected = false;
        simulationArea.lastSelected = undefined;
        simulationArea.mouseDown = true;
        simulationArea.mouseDownRawX = outsideX * globalScope.scale + globalScope.ox;
        simulationArea.mouseDownRawY = outsideY * globalScope.scale + globalScope.oy;
        simulationArea.mouseDownX = Math.round(outsideX / 10) * 10;
        simulationArea.mouseDownY = Math.round(outsideY / 10) * 10;

        updateSelectionsAndPane(globalScope);
        simulationArea.mouseDown = false;
        updateSelectionsAndPane(globalScope);
        onCanvasMouseUp();
        expect(simulationArea.multipleObjectSelections).toEqual([]);

        // Shift + drag keeps selection even if Shift is released before releasing the mouse button
        simulationArea.selected = false;
        simulationArea.lastSelected = undefined;
        simulationArea.mouseDown = true;
        simulationArea.shiftDown = true;
        simulationArea.mouseDownX = pastedInput.x - 100;
        simulationArea.mouseDownY = pastedInput.y - 100;
        simulationArea.mouseDownRawX = simulationArea.mouseDownX * globalScope.scale + globalScope.ox;
        simulationArea.mouseDownRawY = simulationArea.mouseDownY * globalScope.scale + globalScope.oy;
        simulationArea.mouseX = pastedInput.x + 100;
        simulationArea.mouseY = pastedInput.y + 100;

        updateSelectionsAndPane(globalScope);
        simulationArea.shiftDown = false;
        simulationArea.mouseDown = false;
        updateSelectionsAndPane(globalScope);
        onCanvasMouseUp();
        expect(simulationArea.multipleObjectSelections).toContain(pastedInput);

        // Full update() claims box drag on a pasted element before element/wire claiming
        simulationArea.selected = false;
        simulationArea.lastSelected = undefined;
        simulationArea.mouseDown = true;
        simulationArea.shiftDown = true;
        simulationArea.mouseDownX = pastedInput.x;
        simulationArea.mouseDownY = pastedInput.y;
        simulationArea.mouseDownRawX = pastedInput.x * globalScope.scale + globalScope.ox;
        simulationArea.mouseDownRawY = pastedInput.y * globalScope.scale + globalScope.oy;
        simulationArea.mouseX = pastedInput.x + 20;
        simulationArea.mouseY = pastedInput.y;
        simulationArea.mouseRawX = simulationArea.mouseX * globalScope.scale + globalScope.ox;
        simulationArea.mouseRawY = simulationArea.mouseDownRawY;
        updatePositionSet(true);
        update(globalScope);
        expect(simulationArea.lastSelected).toBe(globalScope.root);
        expect(simulationArea.multipleObjectSelections).toContain(pastedInput);
        simulationArea.mouseDown = false;
        simulationArea.shiftDown = false;
        updatePositionSet(true);
        update(globalScope);
        onCanvasMouseUp();

        // Undo / redo clears stale multipleObjectSelections from the replaced scope
        scheduleBackup();
        expect(simulationArea.multipleObjectSelections.length).toBeGreaterThan(0);
        undo();
        expect(simulationArea.multipleObjectSelections).toEqual([]);
        simulationArea.multipleObjectSelections = [globalScope.Input[0]];
        redo();
        expect(simulationArea.multipleObjectSelections).toEqual([]);
    });

    test('selection box defers shift deselection, resolves before wire movement, resets touch raw coords, and clears on newCircuit', () => {
        load(gatesCircuitData);
        const inp = globalScope.Input[0];
        const gate = globalScope.AndGate[0];
        const wire = globalScope.wires[0];
        expect(wire).toBeDefined();

        // 1. Wire press inside selection box resolves box drag before wire movement
        simulationArea.multipleObjectSelections = [inp, gate];
        const wireMidX = Math.round((wire.node1.absX() + wire.node2.absX()) / 2 / 10) * 10;
        const wireMidY = Math.round((wire.node1.absY() + wire.node2.absY()) / 2 / 10) * 10;
        const initialWireCount = globalScope.wires.length;
        const initialNodeCount = globalScope.nodes.length;

        simulationArea.touch = false;
        simulationArea.selected = false;
        simulationArea.lastSelected = undefined;
        simulationArea.mouseDown = true;
        simulationArea.mouseDownX = wireMidX;
        simulationArea.mouseDownY = wireMidY;
        simulationArea.mouseDownRawX = wireMidX * globalScope.scale + globalScope.ox;
        simulationArea.mouseDownRawY = wireMidY * globalScope.scale + globalScope.oy;
        simulationArea.mouseRawX = simulationArea.mouseDownRawX;
        simulationArea.mouseRawY = simulationArea.mouseDownRawY;
        simulationArea.mouseX = wireMidX;
        simulationArea.mouseY = wireMidY;

        updatePositionSet(true);
        update(globalScope);
        expect(simulationArea.lastSelected).toBe(wire);

        const rect = simulationArea.canvas.getBoundingClientRect();
        const moveClientX = rect.left + (simulationArea.mouseDownRawX + 20) / DPR;
        const moveClientY = rect.top + (simulationArea.mouseDownRawY + 20) / DPR;
        panMove({ clientX: moveClientX, clientY: moveClientY });
        expect(simulationArea.lastSelected).toBe(globalScope.root);
        expect(globalScope.wires.length).toBe(initialWireCount);
        expect(globalScope.nodes.length).toBe(initialNodeCount);

        simulationArea.mouseDown = false;
        updatePositionSet(true);
        update(globalScope);
        onCanvasMouseUp();

        // 2. Shift-click deselection is deferred until mouseup when not dragged, and kept when dragged
        simulationArea.selected = false;
        simulationArea.lastSelected = undefined;
        simulationArea.shiftDown = true;
        simulationArea.mouseDown = true;
        simulationArea.mouseDownX = inp.x;
        simulationArea.mouseDownY = inp.y;
        simulationArea.mouseDownRawX = inp.x * globalScope.scale + globalScope.ox;
        simulationArea.mouseDownRawY = inp.y * globalScope.scale + globalScope.oy;
        simulationArea.mouseRawX = simulationArea.mouseDownRawX;
        simulationArea.mouseRawY = simulationArea.mouseDownRawY;
        simulationArea.mouseXf = inp.x;
        simulationArea.mouseYf = inp.y;
        simulationArea.mouseX = inp.x;
        simulationArea.mouseY = inp.y;

        updatePositionSet(true);
        update(globalScope);
        // Still selected during press before mouseup
        expect(simulationArea.multipleObjectSelections).toContain(inp);

        // Plain Shift-click release (no drag) removes element
        simulationArea.mouseDown = false;
        updatePositionSet(true);
        update(globalScope);
        onCanvasMouseUp();
        expect(simulationArea.multipleObjectSelections).not.toContain(inp);

        // 3. Touch panStart resets mouseRawX/Y to mouseDownRawX/Y so stale raw coords don't trip 4px threshold
        simulationArea.multipleObjectSelections = [inp, gate];
        simulationArea.touch = true;
        simulationArea.mouseRawX = 9999;
        simulationArea.mouseRawY = 9999;
        panStart({
            touches: [{ clientX: rect.left + 10, clientY: rect.top + 10 }],
            preventDefault: vi.fn(),
        });
        expect(simulationArea.mouseRawX).toBe(simulationArea.mouseDownRawX);
        expect(simulationArea.mouseRawY).toBe(simulationArea.mouseDownRawY);
        expect(tryStartSelectionBoxDrag(globalScope)).toBe(false);
        simulationArea.mouseDown = false;
        simulationArea.touch = false;
        simulationArea.shiftDown = false;

        // 4. newCircuit clears both multipleObjectSelections and draggingSelectionBox
        simulationArea.multipleObjectSelections = [inp, gate];
        simulationArea.selected = false;
        simulationArea.lastSelected = undefined;
        simulationArea.mouseDown = true;
        simulationArea.mouseDownRawX = inp.x * globalScope.scale + globalScope.ox;
        simulationArea.mouseDownRawY = inp.y * globalScope.scale + globalScope.oy;
        simulationArea.mouseRawX = simulationArea.mouseDownRawX + 20;
        simulationArea.mouseRawY = simulationArea.mouseDownRawY;
        expect(tryStartSelectionBoxDrag(globalScope)).toBe(true);

        newCircuit('FreshCircuit', undefined);
        expect(simulationArea.multipleObjectSelections).toEqual([]);
        expect(tryStartSelectionBoxDrag(globalScope)).toBe(false);
        simulationArea.mouseDown = false;
    });

    test('Shift-drag on selected intermediate Node does not create stray Nodes, unselected component inside box captures group drag on move, and immediate release flushes group movement', () => {
        load(gatesCircuitData);
        const inp = globalScope.Input[0];
        const gate = globalScope.AndGate[0];
        const ctx = simulationArea.context;
        if (!ctx.measureText) ctx.measureText = vi.fn(() => ({ width: 10 }));
        if (!ctx.save) ctx.save = vi.fn();
        if (!ctx.restore) ctx.restore = vi.fn();
        const midNode = new Node(1000, 1000, 2, globalScope.root);

        // 1. Shift-group drag on a selected intermediate Node resets its clicked/wasClicked and creates no stray Nodes
        simulationArea.multipleObjectSelections = [midNode];
        const nodesBefore = globalScope.nodes.length;
        const wiresBefore = globalScope.wires.length;

        simulationArea.touch = false;
        simulationArea.selected = false;
        simulationArea.lastSelected = undefined;
        simulationArea.shiftDown = true;
        simulationArea.mouseDown = true;
        simulationArea.mouseDownX = midNode.absX();
        simulationArea.mouseDownY = midNode.absY();
        simulationArea.mouseDownRawX = midNode.absX() * globalScope.scale + globalScope.ox;
        simulationArea.mouseDownRawY = midNode.absY() * globalScope.scale + globalScope.oy;
        simulationArea.mouseRawX = simulationArea.mouseDownRawX;
        simulationArea.mouseRawY = simulationArea.mouseDownRawY;
        simulationArea.mouseXf = midNode.absX();
        simulationArea.mouseYf = midNode.absY();
        simulationArea.mouseX = midNode.absX();
        simulationArea.mouseY = midNode.absY();

        updatePositionSet(true);
        update(globalScope);
        expect(midNode.wasClicked).toBe(true);
        expect(simulationArea.lastSelected).toBeUndefined();
        expect(globalScope.nodes.length).toBe(nodesBefore);

        simulationArea.mouseX = midNode.absX() + 100;
        simulationArea.mouseY = midNode.absY() + 100;
        simulationArea.mouseRawX = simulationArea.mouseX * globalScope.scale + globalScope.ox;
        simulationArea.mouseRawY = simulationArea.mouseY * globalScope.scale + globalScope.oy;
        updatePositionSet(true);
        update(globalScope);
        expect(simulationArea.lastSelected).toBe(globalScope.root);
        expect(midNode.clicked).toBe(false);
        expect(midNode.wasClicked).toBe(false);
        expect(globalScope.nodes.length).toBe(nodesBefore);

        simulationArea.mouseDown = false;
        simulationArea.shiftDown = false;
        updatePositionSet(true);
        update(globalScope);
        onCanvasMouseUp();
        expect(midNode.connections.length).toBe(0);
        expect(globalScope.nodes.length).toBeLessThanOrEqual(nodesBefore);
        expect(globalScope.wires.length).toBe(wiresBefore);

        // 2. Unselected component inside selection box: plain click toggles it; drag > 4px captures group drag
        const freshGate = new AndGate(1200, 1200, globalScope, 'RIGHT', 2, 1);
        const unselectedInput = new Input(1200, 1200, globalScope, 'RIGHT', 1);
        simulationArea.multipleObjectSelections = [freshGate];
        const origUnselectedState = unselectedInput.state;
        const pressX = unselectedInput.x;
        const pressY = unselectedInput.y;

        simulationArea.selected = false;
        simulationArea.lastSelected = undefined;
        simulationArea.mouseDown = true;
        simulationArea.mouseDownX = pressX;
        simulationArea.mouseDownY = pressY;
        simulationArea.mouseDownRawX = pressX * globalScope.scale + globalScope.ox;
        simulationArea.mouseDownRawY = pressY * globalScope.scale + globalScope.oy;
        simulationArea.mouseRawX = simulationArea.mouseDownRawX;
        simulationArea.mouseRawY = simulationArea.mouseDownRawY;
        simulationArea.mouseXf = pressX;
        simulationArea.mouseYf = pressY;
        simulationArea.mouseX = pressX;
        simulationArea.mouseY = pressY;

        updatePositionSet(true);
        update(globalScope);
        expect(simulationArea.lastSelected).toBe(unselectedInput);
        // Plain click (no move) works normally
        expect(unselectedInput.state).not.toBe(origUnselectedState);

        // Dragging > 4px captures group drag and restores unselectedInput
        simulationArea.mouseX = pressX + 100;
        simulationArea.mouseY = pressY;
        simulationArea.mouseRawX = simulationArea.mouseX * globalScope.scale + globalScope.ox;
        simulationArea.mouseRawY = simulationArea.mouseDownRawY;
        updatePositionSet(true);
        update(globalScope);
        expect(simulationArea.lastSelected).toBe(globalScope.root);
        expect(unselectedInput.x).toBe(pressX);
        expect(freshGate.x).toBe(1200 + 100);

        simulationArea.mouseDown = false;
        updatePositionSet(true);
        update(globalScope);
        onCanvasMouseUp();

        // 3. Immediate pointer release after panMove flushes group movement
        simulationArea.multipleObjectSelections = [inp, gate];
        const startInpX = inp.x;
        const startGateX = gate.x;
        const rect = simulationArea.canvas.getBoundingClientRect();
        const boxCenterX = (inp.x + gate.x) / 2;
        const boxCenterY = (inp.y + gate.y) / 2;
        const startClientX = rect.left + (boxCenterX * globalScope.scale + globalScope.ox) / DPR;
        const startClientY = rect.top + (boxCenterY * globalScope.scale + globalScope.oy) / DPR;

        panStart({ clientX: startClientX, clientY: startClientY, preventDefault: vi.fn() });
        panMove({
            clientX: startClientX + 50 / DPR,
            clientY: startClientY,
        });
        // Immediate release before 20ms timer fires
        panStop({ preventDefault: vi.fn() });
        onCanvasMouseUp();
        expect(inp.x).toBeGreaterThan(startInpX);
        expect(gate.x).toBeGreaterThan(startGateX);
    });

    test('touch panStop clears outside selection, established pan does not hijack group drag, and mid-gesture Shift keeps drag origins', () => {
        load(gatesCircuitData);
        const ctx = simulationArea.context;
        if (!ctx.measureText) ctx.measureText = vi.fn(() => ({ width: 10 }));
        if (!ctx.save) ctx.save = vi.fn();
        if (!ctx.restore) ctx.restore = vi.fn();

        const a = new Input(150, 150, globalScope, 'RIGHT', 1);
        const b = new AndGate(150, 150, globalScope, 'RIGHT', 2, 1);

        // 1. Touch release via panStop() preserves inside-box drag selection and clears outside-box tap selection
        simulationArea.multipleObjectSelections = [a, b];
        simulationArea.touch = true;
        const rect = simulationArea.canvas.getBoundingClientRect();
        const insideClientX = rect.left + (150 * globalScope.scale + globalScope.ox) / DPR;
        const insideClientY = rect.top + (150 * globalScope.scale + globalScope.oy) / DPR;
        panStart({
            touches: [{ clientX: insideClientX, clientY: insideClientY }],
            preventDefault: vi.fn(),
        });
        panMove({
            touches: [{ clientX: insideClientX + 20 / DPR, clientY: insideClientY }],
        });
        panStop({ touches: [], preventDefault: vi.fn() });
        expect(simulationArea.multipleObjectSelections).toEqual([a, b]);

        const outsideClientX = rect.left + (1000 * globalScope.scale + globalScope.ox) / DPR;
        const outsideClientY = rect.top + (1000 * globalScope.scale + globalScope.oy) / DPR;
        panStart({
            touches: [{ clientX: outsideClientX, clientY: outsideClientY }],
            preventDefault: vi.fn(),
        });
        panStop({ touches: [], preventDefault: vi.fn() });
        expect(simulationArea.multipleObjectSelections).toEqual([]);
        simulationArea.touch = false;

        // 2. Established canvas pan outside bounds does not become group drag when ox shifts
        globalScope.scale = 1;
        globalScope.ox = 0;
        globalScope.oy = 0;
        simulationArea.oldx = 0;
        simulationArea.oldy = 0;
        a.x = 150;
        a.y = 150;
        b.x = 150;
        b.y = 150;
        simulationArea.multipleObjectSelections = [a, b];
        simulationArea.selected = false;
        simulationArea.lastSelected = undefined;
        simulationArea.mouseDown = true;
        simulationArea.mouseDownX = 300;
        simulationArea.mouseDownY = 150;
        simulationArea.mouseDownRawX = 300;
        simulationArea.mouseDownRawY = 150;
        simulationArea.mouseRawX = 300;
        simulationArea.mouseRawY = 150;
        simulationArea.mouseXf = 300;
        simulationArea.mouseYf = 150;
        simulationArea.mouseX = 300;
        simulationArea.mouseY = 150;
        updateSelectionsAndPane(globalScope);
        expect(simulationArea.lastSelected).toBe(globalScope.root);

        // Pan move shifts ox to 150, making (mouseDownRawX - ox) / scale === 150 (inside [a, b] bounds)
        simulationArea.mouseRawX = 450;
        simulationArea.mouseX = 450;
        simulationArea.mouseXf = 450;
        updateSelectionsAndPane(globalScope);
        expect(globalScope.ox).toBe(150);
        expect(tryStartSelectionBoxDrag(globalScope)).toBe(false);
        expect(a.x).toBe(150);
        expect(b.x).toBe(150);
        simulationArea.mouseDown = false;
        updateSelectionsAndPane(globalScope);
        onCanvasMouseUp();

        // 3. Mid-gesture Shift capture does not re-origin an already-dragging group (no 2x jump)
        globalScope.ox = 0;
        globalScope.oy = 0;
        a.x = 1500;
        a.y = 1500;
        b.x = 1600;
        b.y = 1500;
        simulationArea.multipleObjectSelections = [a, b];
        simulationArea.selected = false;
        simulationArea.lastSelected = undefined;
        simulationArea.shiftDown = false;
        simulationArea.mouseDown = true;
        simulationArea.mouseDownX = 1500;
        simulationArea.mouseDownY = 1500;
        simulationArea.mouseDownRawX = 1500;
        simulationArea.mouseDownRawY = 1500;
        simulationArea.mouseRawX = 1500;
        simulationArea.mouseRawY = 1500;
        simulationArea.mouseXf = 1500;
        simulationArea.mouseYf = 1500;
        simulationArea.mouseX = 1500;
        simulationArea.mouseY = 1500;
        updatePositionSet(true);
        update(globalScope);
        expect(simulationArea.lastSelected).toBe(a);

        // Drag by +5 before pressing Shift (still > 4px and mouseDownRawX remains inside bounds)
        simulationArea.mouseX = 1505;
        simulationArea.mouseXf = 1505;
        simulationArea.mouseRawX = 1505;
        updatePositionSet(true);
        update(globalScope);
        expect(a.x).toBe(1505);
        expect(b.x).toBe(1605);

        // Press Shift mid-gesture and drag +20 more: b must move to 1625, not 1605 + 25 = 1630
        simulationArea.shiftDown = true;
        simulationArea.mouseX = 1525;
        simulationArea.mouseXf = 1525;
        simulationArea.mouseRawX = 1525;
        expect(tryStartSelectionBoxDrag(globalScope)).toBe(true);
        updateSelectionsAndPane(globalScope);
        expect(a.x).toBe(1525);
        expect(b.x).toBe(1625);

        simulationArea.mouseDown = false;
        simulationArea.shiftDown = false;
        updateSelectionsAndPane(globalScope);
        onCanvasMouseUp();

        // 4. Shift-press on a followed by Shift-release before 4px refreshes b's drag origin
        b.oldx = 9999;
        simulationArea.multipleObjectSelections = [a, b];
        simulationArea.selected = false;
        simulationArea.lastSelected = undefined;
        simulationArea.shiftDown = true;
        simulationArea.mouseDown = true;
        simulationArea.mouseDownX = a.x;
        simulationArea.mouseDownY = a.y;
        simulationArea.mouseDownRawX = a.x;
        simulationArea.mouseDownRawY = a.y;
        simulationArea.mouseRawX = a.x;
        simulationArea.mouseRawY = a.y;
        simulationArea.mouseXf = a.x;
        simulationArea.mouseYf = a.y;
        simulationArea.mouseX = a.x;
        simulationArea.mouseY = a.y;
        updatePositionSet(true);
        update(globalScope);
        expect(b.oldx).toBe(1625);

        simulationArea.shiftDown = false;
        simulationArea.mouseX = a.x + 20;
        simulationArea.mouseXf = a.x + 20;
        simulationArea.mouseRawX = a.x + 20;
        updatePositionSet(true);
        update(globalScope);
        expect(b.x).toBe(1645);

        simulationArea.mouseDown = false;
        updatePositionSet(true);
        update(globalScope);
        onCanvasMouseUp();
    });
});
