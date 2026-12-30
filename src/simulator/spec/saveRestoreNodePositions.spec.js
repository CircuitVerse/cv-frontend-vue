import { describe, test, expect, vi, beforeAll, beforeEach } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';
import { createRouter, createWebHistory } from 'vue-router';
import simulator from '#/pages/simulator.vue';
import i18n from '#/locales/i18n';
import vuetify from '#/plugins/vuetify';
import { routes } from '#/router';
import { setup } from '../src/setup';
import Scope, { newCircuit } from '../src/circuit';
import load, { loadScope } from '../src/data/load';
import { generateSaveData } from '../src/data/save';
import { copy, paste } from '../src/events';
import { update } from '../src/engine';
import { simulationArea } from '../src/simulationArea';
import Node from '../src/node';
import AndGate from '../src/modules/AndGate';
import Input from '../src/modules/Input';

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

describe('Save and restore node positions', () => {
    beforeAll(() => {
        const pinia = createPinia();
        setActivePinia(pinia);

        const router = createRouter({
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

        mount(simulator, {
            global: {
                plugins: [pinia, router, i18n, vuetify],
            },
            attachTo: elem,
        });

        setup();
    });

    beforeEach(() => {
        globalScope = newCircuit('Save Restore Node Positions');
        simulationArea.mouseDown = false;
        simulationArea.multipleObjectSelections = [];
        simulationArea.lastSelected = undefined;
        simulationArea.selected = false;
    });

    function createWire(x1, y1, x2, y2) {
        const n1 = new Node(x1, y1, 2, globalScope.root);
        const n2 = new Node(x2, y2, 2, globalScope.root);
        n1.prevx = x1;
        n1.prevy = y1;
        n2.prevx = x2;
        n2.prevy = y2;
        n1.connect(n2);
        return { n1, n2 };
    }

    test('save and restore preserves non-connected gate pin overlapping an unrelated wire', async () => {
        createWire(100, 200, 400, 200);
        const gate = new AndGate(260, 100);
        gate.newElement = false;
        gate.nodeList.forEach((n) => n.update());
        expect(gate.nodeList[0].connections.length).toBe(0);
        expect(globalScope.wires.length).toBe(1);

        const saved = JSON.parse(await generateSaveData('test-restore', false));
        const scopeData = saved.scopes.find((s) => s.AndGate?.length);
        // Saved circuit has nodeList[0] at (250, 200), overlapping the wire without a connection
        scopeData.AndGate[0].y = 210;
        load(saved);
        globalScope.AndGate[0].nodeList.forEach((n) => n.update());

        expect(globalScope.AndGate.length).toBe(1);
        expect(globalScope.AndGate[0].nodeList[0].connections.length).toBe(0);
        expect(globalScope.wires.length).toBe(1);
    });

    test('restored gate dragged onto another pin immediately after loadScope connects', async () => {
        const inp = new Input(100, 200);
        inp.newElement = false;
        inp.nodeList.forEach((n) => n.update());

        const gate = new AndGate(260, 100);
        gate.newElement = false;
        gate.nodeList.forEach((n) => n.update());

        const saved = JSON.parse(await generateSaveData('test-restore-drag', false));
        const scopeData = saved.scopes.find((s) => s.Input?.length && s.AndGate?.length);
        const restoredScope = new Scope('restored');
        loadScope(restoredScope, scopeData);
        const originalScope = globalScope;
        globalScope = restoredScope;
        try {
            const loadedInp = globalScope.Input[0];
            const loadedGate = globalScope.AndGate[0];

            // Drag loadedGate immediately so nodeList[0] lands on loadedInp.output1
            simulationArea.mouseDown = true;
            loadedGate.x = loadedInp.output1.absX() - loadedGate.nodeList[0].x;
            loadedGate.y = loadedInp.output1.absY() - loadedGate.nodeList[0].y;
            loadedGate.nodeList.forEach((n) => n.update());

            simulationArea.mouseDown = false;
            loadedGate.nodeList.forEach((n) => n.update());

            expect(loadedGate.nodeList[0].connections).toContain(loadedInp.output1);
            expect(loadedInp.output1.connections).toContain(loadedGate.nodeList[0]);
        } finally {
            globalScope = originalScope;
        }
    });

    test('zero-offset paste connects pasted gate pin to an existing target pin', () => {
        const originalMouseX = simulationArea.mouseX;
        const originalMouseY = simulationArea.mouseY;
        const originalMouseDown = simulationArea.mouseDown;
        try {
            const target = new Input(240, 90);
            target.newElement = false;
            target.nodeList.forEach((n) => n.update());

            const gate = new AndGate(260, 100);
            gate.newElement = false;

            const copied = copy([gate]);
            expect(copied).toBeDefined();

            // Move the source away so the existing target is the only pin at (250, 90)
            globalScope.AndGate[0].x = 400;

            simulationArea.mouseDown = false;
            simulationArea.mouseX = 260;
            simulationArea.mouseY = 100;
            paste(copied);
            update(globalScope, true);

            const pastedGate = globalScope.AndGate[1];
            const currentTarget = globalScope.Input[0];
            expect(pastedGate).toBeDefined();
            expect(pastedGate.x).toBe(260);
            expect(pastedGate.y).toBe(100);
            expect(pastedGate.nodeList[0].connections).toContain(currentTarget.output1);
            expect(currentTarget.output1.connections).toContain(pastedGate.nodeList[0]);
        } finally {
            simulationArea.mouseX = originalMouseX;
            simulationArea.mouseY = originalMouseY;
            simulationArea.mouseDown = originalMouseDown;
        }
    });
});
