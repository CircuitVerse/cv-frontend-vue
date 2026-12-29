import { describe, test, expect, beforeAll, beforeEach, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';
import { createRouter, createWebHistory } from 'vue-router';
import i18n from '#/locales/i18n';
import { routes } from '#/router';
import vuetify from '#/plugins/vuetify';
import simulator from '#/pages/simulator.vue';
import { setup } from '../src/setup';
import { generateSaveData } from '../src/data/save';
import load, { loadScope } from '../src/data/load';
import { copy, paste } from '../src/events';
import { update } from '../src/engine';
import Scope from '../src/circuit';
import { simulationArea } from '../src/simulationArea';
import Node from '../src/node';
import AndGate from '../src/modules/AndGate';
import Input from '../src/modules/Input';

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

describe('Node wire-interior convergence guard', () => {
    beforeAll(async () => {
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
        while (globalScope.wires.length) globalScope.wires[0].delete();
        while (globalScope.AndGate.length) globalScope.AndGate[0].delete();
        while (globalScope.Input.length) globalScope.Input[0].delete();
        while (globalScope.nodes.length) globalScope.nodes[0].delete();
        simulationArea.mouseDown = false;
        simulationArea.multipleObjectSelections = [];
        simulationArea.lastSelected = undefined;
        simulationArea.selected = false;
    });

    function createWire(x1, y1, x2, y2) {
        const n1 = new Node(x1, y1, NODE_INTERMEDIATE, globalScope.root);
        const n2 = new Node(x2, y2, NODE_INTERMEDIATE, globalScope.root);
        n1.prevx = x1;
        n1.prevy = y1;
        n2.prevx = x2;
        n2.prevy = y2;
        n1.connect(n2);
        return { n1, n2 };
    }

    test('initial placement of a new gate onto a wire interior connects', () => {
        createWire(100, 200, 400, 200);
        expect(globalScope.wires.length).toBe(1);

        // AndGate nodeList[0] is at (x - 10, y - 10) -> (250, 200) on the wire interior
        const gate = new AndGate(260, 210);
        gate.newElement = false;
        gate.nodeList.forEach((n) => n.update());

        expect(gate.nodeList[0].connections.length).toBe(1);
        expect(globalScope.wires.length).toBe(3); // original wire split into 2 + pin connection
    });

    test('dragging an existing gate onto a horizontal wire interior does not connect', () => {
        createWire(100, 200, 400, 200);
        const gate = new AndGate(260, 100);
        gate.newElement = false;
        gate.nodeList.forEach((n) => n.update()); // initial placement sets prevx/prevy
        expect(gate.nodeList[0].connections.length).toBe(0);

        // Simulate drag release with nodeList[0] landing on (250, 200) on the wire interior
        gate.y = 210;
        gate.nodeList.forEach((n) => n.update());

        expect(gate.nodeList[0].connections.length).toBe(0);
        expect(globalScope.wires.length).toBe(1);
    });

    test('dragging an existing gate onto a vertical wire interior does not connect', () => {
        createWire(250, 100, 250, 400);
        const gate = new AndGate(150, 210);
        gate.newElement = false;
        gate.nodeList.forEach((n) => n.update());

        // Move so nodeList[0] lands on (250, 200) on the vertical wire interior
        gate.x = 260;
        gate.nodeList.forEach((n) => n.update());

        expect(gate.nodeList[0].connections.length).toBe(0);
        expect(globalScope.wires.length).toBe(1);
    });

    test('initial placement onto a wire interior connects even with stale multipleObjectSelections', () => {
        createWire(100, 200, 400, 200);
        const old1 = new AndGate(120, 80);
        const old2 = new AndGate(200, 80);
        old1.newElement = false;
        old2.newElement = false;
        old1.nodeList.forEach((n) => n.update());
        old2.nodeList.forEach((n) => n.update());
        simulationArea.multipleObjectSelections = [old1, old2];

        const gate = new AndGate(260, 210);
        gate.newElement = false;
        gate.nodeList.forEach((n) => n.update());

        expect(gate.nodeList[0].connections.length).toBe(1);
        expect(globalScope.wires.length).toBe(3);
    });

    test('selection-group guard blocks wire-interior convergence even on first node update', () => {
        createWire(100, 200, 400, 200);
        const g1 = new AndGate(260, 210);
        const g2 = new AndGate(360, 210);
        g1.newElement = false;
        g2.newElement = false;
        simulationArea.multipleObjectSelections = [g1, g2];

        g1.nodeList.forEach((n) => n.update());
        g2.nodeList.forEach((n) => n.update());

        expect(g1.nodeList[0].connections.length).toBe(0);
        expect(g2.nodeList[0].connections.length).toBe(0);
        expect(globalScope.wires.length).toBe(1);
    });

    test('group movement onto a wire interior does not connect', () => {
        createWire(100, 200, 400, 200);
        const g1 = new AndGate(260, 100);
        const g2 = new AndGate(360, 100);
        g1.newElement = false;
        g2.newElement = false;
        g1.nodeList.forEach((n) => n.update());
        g2.nodeList.forEach((n) => n.update());
        simulationArea.multipleObjectSelections = [g1, g2];

        g1.y = 210;
        g2.y = 210;
        g1.nodeList.forEach((n) => n.update());
        g2.nodeList.forEach((n) => n.update());

        expect(g1.nodeList[0].connections.length).toBe(0);
        expect(g2.nodeList[0].connections.length).toBe(0);
        expect(globalScope.wires.length).toBe(1);
    });

    test('manual wire drawing onto an existing wire interior still connects', () => {
        createWire(250, 50, 250, 300);
        const inp = new Input(100, 100);
        inp.newElement = false;
        inp.nodeList.forEach((n) => n.update());

        // Simulate releasing a drawn wire from inp.output1 onto (250, 100) on the vertical wire interior
        inp.output1.wasClicked = true;
        inp.output1.clicked = false;
        inp.output1.prev = 'a';
        simulationArea.mouseDown = false;
        simulationArea.mouseX = 250;
        simulationArea.mouseY = 100;
        inp.output1.update();

        expect(inp.output1.connections.length).toBe(1);
        expect(globalScope.wires.length).toBe(3);
    });

    test('loose wire endpoint extended onto another wire creates a junction', () => {
        createWire(100, 200, 400, 200);
        // Loose vertical wire from (250, 100) down to (250, 150)
        const { n2: looseEnd } = createWire(250, 100, 250, 150);
        expect(globalScope.wires.length).toBe(2);

        // Simulate axis-aligned drag of looseEnd onto (250, 200) on the horizontal wire interior
        looseEnd.clicked = true;
        looseEnd.wasClicked = true;
        simulationArea.lastSelected = looseEnd;
        simulationArea.mouseDown = true;
        simulationArea.mouseX = 250;
        simulationArea.mouseY = 200;
        looseEnd.update();

        // Release mouse at (250, 200)
        simulationArea.mouseDown = false;
        looseEnd.update();

        expect(globalScope.wires.length).toBe(3);
    });

    test('save and restore preserves non-connected gate pin overlapping an unrelated wire', async () => {
        createWire(100, 200, 400, 200);
        const gate = new AndGate(260, 100);
        gate.newElement = false;
        gate.nodeList.forEach((n) => n.update());

        // Drag gate so nodeList[0] overlaps (250, 200) on the wire without connecting
        gate.y = 210;
        gate.nodeList.forEach((n) => n.update());
        expect(gate.nodeList[0].connections.length).toBe(0);
        expect(globalScope.wires.length).toBe(1);

        const saved = await generateSaveData('test-restore', false);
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

        const saved = await generateSaveData('test-restore-drag', false);
        const scopeData = saved.scopes.find((s) => s.Input?.length && s.AndGate?.length);
        const restoredScope = new Scope('restored');
        loadScope(restoredScope, scopeData);
        const originalScope = globalScope;
        globalScope = restoredScope;
        try {
            const loadedInp = globalScope.Input[0];
            const loadedGate = globalScope.AndGate[0];

            // Drag loadedGate immediately (without an idle update first) so nodeList[0] lands on loadedInp.output1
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

    test('pasting a gate onto a wire interior connects', () => {
        createWire(100, 200, 400, 200);
        const gate = new AndGate(150, 80);
        gate.newElement = false;
        gate.nodeList.forEach((n) => n.update());

        const copied = copy([gate]);
        expect(copied).toBeDefined();

        // Paste at (260, 210) so AndGate.nodeList[0] lands on (250, 200) on the wire interior
        simulationArea.mouseDown = false;
        simulationArea.mouseX = 260;
        simulationArea.mouseY = 210;
        paste(copied);
        update(globalScope, true);

        const pastedGate = globalScope.AndGate[1];
        expect(pastedGate).toBeDefined();
        expect(pastedGate.nodeList[0].connections.length).toBe(2);
        expect(globalScope.wires.length).toBeGreaterThan(1);
    });

    test('pasting a gate onto another pin connects and pasting connected elements preserves topology', () => {
        const inp = new Input(100, 200);
        inp.newElement = false;
        inp.nodeList.forEach((n) => n.update());

        const gate = new AndGate(150, 80);
        gate.newElement = false;
        gate.nodeList.forEach((n) => n.update());

        // Paste gate so nodeList[0] lands on inp.output1 at (110, 200) -> gate center (120, 210)
        const copiedGate = copy([gate]);
        simulationArea.mouseDown = false;
        simulationArea.mouseX = 120;
        simulationArea.mouseY = 210;
        paste(copiedGate);
        update(globalScope, true);

        const currentInp = globalScope.Input[0];
        const pastedGate = globalScope.AndGate[1];
        expect(pastedGate.nodeList[0].connections).toContain(currentInp.output1);
        expect(currentInp.output1.connections).toContain(pastedGate.nodeList[0]);

        // Paste connected pair (currentInp + pastedGate) into empty space -> no extra/duplicate connections
        const copiedPair = copy([currentInp, pastedGate]);
        const wiresBefore = globalScope.wires.length;
        simulationArea.mouseX = 300;
        simulationArea.mouseY = 350;
        paste(copiedPair);
        update(globalScope, true);

        expect(globalScope.Input.length).toBe(2);
        expect(globalScope.AndGate.length).toBe(3);
        expect(globalScope.wires.length).toBe(wiresBefore + 1);
    });

    test('exact node-to-node snapping is preserved when moving an existing gate', () => {
        const inp = new Input(100, 200);
        inp.newElement = false;
        inp.nodeList.forEach((n) => n.update());

        const gate = new AndGate(260, 100);
        gate.newElement = false;
        gate.nodeList.forEach((n) => n.update());

        // Move gate so nodeList[0] aligns with inp.output1 at (inp.output1.absX(), inp.output1.absY())
        const targetX = inp.output1.absX() - gate.nodeList[0].x;
        const targetY = inp.output1.absY() - gate.nodeList[0].y;
        gate.x = targetX;
        gate.y = targetY;
        gate.nodeList.forEach((n) => n.update());

        expect(gate.nodeList[0].connections).toContain(inp.output1);
        expect(inp.output1.connections).toContain(gate.nodeList[0]);
    });

    test('existing connections remain intact when moving an already-connected gate', () => {
        const inp = new Input(100, 200);
        inp.newElement = false;
        inp.nodeList.forEach((n) => n.update());

        const gate = new AndGate(260, 210);
        gate.newElement = false;
        gate.nodeList.forEach((n) => n.update());

        inp.output1.connect(gate.nodeList[0]);
        expect(globalScope.wires.length).toBe(1);

        gate.x = 320;
        gate.y = 260;
        gate.nodeList.forEach((n) => n.update());

        expect(gate.nodeList[0].connections).toContain(inp.output1);
        expect(inp.output1.connections).toContain(gate.nodeList[0]);
        expect(globalScope.wires.length).toBe(1);
    });
});
