import { setup } from '../src/setup';
import { verilog } from '../src/verilog';
import Input from '../src/modules/Input';
import Output from '../src/modules/Output';
import AndGate from '../src/modules/AndGate';
import XorGate from '../src/modules/XorGate';
import NotGate from '../src/modules/NotGate';
import PriorityEncoder from '../src/modules/PriorityEncoder';
import Decoder from '../src/modules/Decoder';
import LSB from '../src/modules/LSB';
import MSB from '../src/modules/MSB';
import Counter from '../src/modules/Counter';
import BitSelector from '../src/modules/BitSelector';
import Scope, { scopeList } from '../src/circuit';
import SubCircuit from '../src/subcircuit';
import { runYosys } from '@yowasp/yosys';
import { yosys2digitaljs } from 'yosys2digitaljs/core';
import generateVerilogCircuit, { YosysJSON2CV, replaceVerilogCircuit } from '../src/Verilog2CV';
import { useSynthesisStore } from '#/store/synthesisStore';
import { errorDetectedGet, errorDetectedSet, play } from '../src/engine';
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

function exportPriorityEncoder(bitWidth, connectedBits, connectValid = true, label = 'encoder') {
    const scope = new Scope('EncoderExport');
    scopeList[scope.id] = scope;

    try {
        const encoder = new PriorityEncoder(100, 100, scope, 'RIGHT', bitWidth);
        encoder.label = label;
        encoder.inp1.forEach((node, index) => {
            const input = new Input(0, index * 20, scope, 'RIGHT', 1);
            input.label = `in${index}`;
            input.output1.connect(node);
        });

        encoder.output1.forEach((node, index) => {
            if (connectedBits && !connectedBits.includes(index)) return;
            const output = new Output(200, index * 20, scope, 'LEFT', 1);
            output.label = `bit${index}`;
            node.connect(output.inp1);
        });

        if (connectValid) {
            const output = new Output(200, 100, scope, 'LEFT', 1);
            output.label = 'valid';
            encoder.enable.connect(output.inp1);
        }

        return verilog.exportVerilog(scope);
    } finally {
        delete scopeList[scope.id];
    }
}

function exportDecoder(bitWidth, connectedOutputs, label = 'decoder') {
    const scope = new Scope('DecoderExport');
    scopeList[scope.id] = scope;

    try {
        const decoder = new Decoder(200, 100, scope, 'LEFT', bitWidth);
        decoder.label = label;
        const input = new Input(300, 100, scope, 'LEFT', bitWidth);
        input.label = 'sel';
        input.output1.connect(decoder.input);

        decoder.output1.forEach((node, index) => {
            if (connectedOutputs && !connectedOutputs.includes(index)) return;
            const output = new Output(100, index * 20, scope, 'RIGHT', 1);
            output.label = `out${index}`;
            node.connect(output.inp1);
        });

        return verilog.exportVerilog(scope);
    } finally {
        delete scopeList[scope.id];
    }
}

function exportBitDetector(Element, bitWidth, connectPosition = true, connectValid = true) {
    const scope = new Scope('DetectorExport');
    scopeList[scope.id] = scope;

    try {
        const detector = new Element(100, 100, scope, 'RIGHT', bitWidth);
        const input = new Input(0, 100, scope, 'RIGHT', bitWidth);
        input.label = 'data';
        input.output1.connect(detector.inp1);
        if (connectPosition) {
            const output = new Output(200, 100, scope, 'LEFT', bitWidth);
            output.label = 'position';
            detector.output1.connect(output.inp1);
        }
        if (connectValid) {
            const output = new Output(200, 120, scope, 'LEFT', 1);
            output.label = 'valid';
            detector.enable.connect(output.inp1);
        }
        return verilog.exportVerilog(scope);
    } finally {
        delete scopeList[scope.id];
    }
}

function exportCounter(bitWidth, maximum) {
    const scope = new Scope('CounterExport');
    scopeList[scope.id] = scope;

    try {
        const counter = new Counter(100, 100, scope, bitWidth);
        for (const [name, node, width] of [
            ['max', counter.maxValue, bitWidth],
            ['clk', counter.clock, 1],
            ['rst', counter.reset, 1],
        ]) {
            const input = new Input(0, 0, scope, 'RIGHT', width);
            input.label = name;
            input.output1.connect(node);
        }
        for (const [name, node, width] of [
            ['count', counter.output, bitWidth],
            ['zero', counter.zero, 1],
        ]) {
            const output = new Output(200, 0, scope, 'LEFT', width);
            output.label = name;
            node.connect(output.inp1);
        }

        // Hold reset across clock edges, count through wraparound, then reset again.
        const inputs = [
            [0, 1], [1, 1], [0, 1], [0, 0],
            [1, 0], [0, 0], [1, 0], [0, 0],
            [1, 0], [0, 0], [1, 0], [0, 0],
            [1, 0], [0, 1], [1, 1], [0, 1],
        ];
        const samples = inputs.map(([clock, reset]) => {
            counter.maxValue.value = maximum;
            counter.clock.value = clock;
            counter.reset.value = reset;
            counter.resolve();
            return { clock, reset, count: counter.output.value, zero: counter.zero.value };
        });

        return { code: verilog.exportVerilog(scope), samples };
    } finally {
        delete scopeList[scope.id];
    }
}

function exportBitSelector(bitWidth, data, index) {
    const scope = new Scope('BitSelectorExport');
    scopeList[scope.id] = scope;

    try {
        const selector = new BitSelector(100, 100, scope, 'RIGHT', bitWidth, 32);
        const input = new Input(0, 100, scope, 'RIGHT', bitWidth);
        input.label = 'data';
        input.output1.connect(selector.inp1);
        const select = new Input(100, 200, scope, 'UP', 32);
        select.label = 'index';
        select.output1.connect(selector.bitSelectorInp);
        const output = new Output(200, 100, scope, 'LEFT', 1);
        output.label = 'selected';
        selector.output1.connect(output.inp1);

        selector.inp1.value = data;
        selector.bitSelectorInp.value = index;
        selector.resolve();

        return { code: verilog.exportVerilog(scope), selected: selector.output1.value };
    } finally {
        delete scopeList[scope.id];
    }
}

function exportNotGate(label) {
    const scope = new Scope('NotExport');
    scopeList[scope.id] = scope;

    try {
        const input = new Input(0, 100, scope, 'RIGHT', 4);
        input.label = 'a';
        const not = new NotGate(100, 100, scope, 'RIGHT', 4);
        not.label = label;
        input.output1.connect(not.inp1);
        const output = new Output(200, 100, scope, 'LEFT', 4);
        output.label = 'y';
        not.output1.connect(output.inp1);

        return verilog.exportVerilog(scope);
    } finally {
        delete scopeList[scope.id];
    }
}

async function checkVerilog(code, commands) {
    const logs = [];
    const capture = (bytes) => {
        if (bytes) logs.push(new TextDecoder().decode(bytes));
    };
    try {
        await runYosys(['-p', `read_verilog input.v; ${commands}`], { 'input.v': code }, {
            stdout: capture,
            stderr: capture,
        });
    } catch (error) {
        throw new Error(logs.join(''), { cause: error });
    }
    return logs.join('');
}

describe('Verilog export', () => {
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

    test('simulates compiled 32-bit multiplication without losing product bits', async () => {
        const code = `module multiplier(input [31:0] a, b, output [31:0] product);
    assign product = a * b;
endmodule`;
        const result = await runYosys(
            ['-p', 'read_verilog input.v; setattr -mod -unset top; hierarchy -auto-top; proc; opt; memory -nomap; wreduce -memx; opt -full; write_json output.json'],
            { 'input.v': code },
            { stdout: () => {}, stderr: () => {} },
        );
        const raw = result['output.json'];
        const netlist = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
        const circuit = yosys2digitaljs(netlist);
        const previousScope = global.globalScope;
        const previousError = errorDetectedGet();
        const scope = new Scope('CompiledMultiplier');
        scopeList[scope.id] = scope;
        global.globalScope = scope;

        try {
            YosysJSON2CV(circuit, scope, 'multiplier', {}, true);
            expect(scope.verilogMultiplier).toHaveLength(1);
            const inputA = scope.Input.find(input => input.label === 'a');
            const inputB = scope.Input.find(input => input.label === 'b');
            const output = scope.Output.find(element => element.label === 'product');
            for (const [a, b] of [
                [0xffffffff, 0xffffffff], [0xffffffff, 0xfffffffd],
                [0x07ffffff, 0x07ffffff], [0x80000000, 1],
                [0x80000000, 2], [0, 0xffffffff], [12345, 6789],
            ]) {
                inputA.state = a;
                inputB.state = b;
                errorDetectedSet(false);
                play(scope, true);
                expect(errorDetectedGet()).toBe(false);
                expect(output.inp1.value, `${a} * ${b}`).toBe(Number(BigInt.asUintN(32, BigInt(a) * BigInt(b))));
            }
        } finally {
            global.globalScope = previousScope;
            errorDetectedSet(previousError);
            delete scopeList[scope.id];
        }
    }, 60000);

    test.each([
        ['Gt', 1, 2, 0], ['Gt', 2, 1, 1], ['Gt', 3, 3, 0], ['Gt', 0, 15, 0], ['Gt', 15, 0, 1],
        ['Le', 1, 2, 1], ['Le', 2, 1, 0], ['Le', 3, 3, 1], ['Le', 0, 15, 1], ['Le', 15, 0, 0],
    ])('imported %s gate compares %i and %i', (type, a, b, expected) => {
        const previousScope = global.globalScope;
        const scope = new Scope('Comparison');
        scopeList[scope.id] = scope;
        global.globalScope = scope;

        try {
            YosysJSON2CV({
                devices: {
                    a: { type: 'Input', net: 'a', bits: 4 },
                    b: { type: 'Input', net: 'b', bits: 4 },
                    gate: { type, bits: { in1: 4, in2: 4, out: 1 }, signed: { in1: false, in2: false } },
                    out: { type: 'Output', net: 'out', bits: 1 },
                },
                connectors: [
                    { from: { id: 'a', port: 'out' }, to: { id: 'gate', port: 'in1' } },
                    { from: { id: 'b', port: 'out' }, to: { id: 'gate', port: 'in2' } },
                    { from: { id: 'gate', port: 'out' }, to: { id: 'out', port: 'in' } },
                ],
            }, scope, 'comparison', {}, true);
            scope.Input[0].state = a;
            scope.Input[1].state = b;
            play(scope, true);
            expect(scope.Output[0].inp1.value).toBe(expected);
        } finally {
            global.globalScope = previousScope;
            delete scopeList[scope.id];
        }
    });

    test.each([
        ['Lt', 4, 4, -1, 1, 1], ['Lt', 4, 4, -2, -1, 1], ['Lt', 4, 4, 7, -8, 0],
        ['Gt', 4, 4, -1, 1, 0], ['Gt', 4, 4, -1, -2, 1], ['Gt', 4, 4, 7, -8, 1],
        ['Le', 4, 4, -1, 1, 1], ['Le', 4, 4, -3, -3, 1], ['Le', 4, 4, 7, -8, 0],
        ['Ge', 4, 4, -1, 1, 0], ['Ge', 4, 4, -3, -3, 1], ['Ge', 4, 4, 7, -8, 1],
        // The narrower operand has to be sign-extended.
        ['Lt', 4, 2, -5, -1, 1], ['Gt', 2, 4, -1, -5, 1],
    ])('imported signed %s gate (%i and %i bits) compares %i and %i', (type, in1, in2, a, b, expected) => {
        const previousScope = global.globalScope;
        const scope = new Scope('SignedComparison');
        scopeList[scope.id] = scope;
        global.globalScope = scope;

        try {
            YosysJSON2CV({
                devices: {
                    a: { type: 'Input', net: 'a', bits: in1 },
                    b: { type: 'Input', net: 'b', bits: in2 },
                    gate: { type, bits: { in1, in2, out: 1 }, signed: { in1: true, in2: true } },
                    out: { type: 'Output', net: 'out', bits: 1 },
                },
                connectors: [
                    { from: { id: 'a', port: 'out' }, to: { id: 'gate', port: 'in1' } },
                    { from: { id: 'b', port: 'out' }, to: { id: 'gate', port: 'in2' } },
                    { from: { id: 'gate', port: 'out' }, to: { id: 'out', port: 'in' } },
                ],
            }, scope, 'comparison', {}, true);
            scope.Input[0].state = a & (2 ** in1 - 1);
            scope.Input[1].state = b & (2 ** in2 - 1);
            play(scope, true);
            expect(scope.Output[0].inp1.value).toBe(expected);
        } finally {
            global.globalScope = previousScope;
            delete scopeList[scope.id];
        }
    });

    test('compares compiled signed operands of different widths', async () => {
        const source = `module signed_compare(
    input signed [2:0] a, input signed [4:0] b,
    output lt, output le, output gt, output ge
);
    assign lt = a < b;
    assign le = a <= b;
    assign gt = a > b;
    assign ge = a >= b;
endmodule`;
        const files = await runYosys([
            '-p', 'read_verilog input.v; setattr -mod -unset top; hierarchy -auto-top; proc; opt; memory -nomap; wreduce -memx; opt -full; write_json output.json',
        ], { 'input.v': source }, { print: () => { }, printErr: () => { } });
        const circuit = yosys2digitaljs(JSON.parse(files['output.json']));
        const gates = Object.values(circuit.devices).filter(({ type }) => ['Lt', 'Le', 'Gt', 'Ge'].includes(type));
        expect(gates).toHaveLength(4);
        gates.forEach(({ bits, signed }) => {
            expect(bits.in1).not.toBe(bits.in2);
            expect(signed).toEqual({ in1: true, in2: true });
        });

        const previousScope = global.globalScope;
        const scope = new Scope('CompiledSignedComparison');
        scopeList[scope.id] = scope;
        global.globalScope = scope;

        try {
            YosysJSON2CV(circuit, scope, 'signed_compare', {}, true);
            const input = (label) => scope.Input.find((element) => element.label === label);
            const output = (label) => scope.Output.find((element) => element.label === label).inp1.value;

            for (const [a, b] of [[-1, -2], [-2, -1], [-1, 1], [1, -1], [-4, -16], [3, 15], [-3, -3]]) {
                input('a').state = a & 0b111;
                input('b').state = b & 0b11111;
                play(scope, true);
                expect([a, b, output('lt'), output('le'), output('gt'), output('ge')])
                    .toEqual([a, b, +(a < b), +(a <= b), +(a > b), +(a >= b)]);
            }
        } finally {
            global.globalScope = previousScope;
            delete scopeList[scope.id];
        }
    }, 60000);

    test('exports a signed 1-bit operand without indexing it', () => {
        const previousScope = global.globalScope;
        const scope = new Scope('SignedScalarExport');
        scopeList[scope.id] = scope;
        global.globalScope = scope;

        try {
            YosysJSON2CV({
                devices: {
                    a: { type: 'Input', net: 'a', bits: 1 },
                    b: { type: 'Input', net: 'b', bits: 32 },
                    gate: { type: 'Lt', bits: { in1: 1, in2: 32, out: 1 }, signed: { in1: true, in2: true } },
                    out: { type: 'Output', net: 'out', bits: 1 },
                },
                connectors: [
                    { from: { id: 'a', port: 'out' }, to: { id: 'gate', port: 'in1' } },
                    { from: { id: 'b', port: 'out' }, to: { id: 'gate', port: 'in2' } },
                    { from: { id: 'gate', port: 'out' }, to: { id: 'out', port: 'in' } },
                ],
            }, scope, 'comparison', {}, true);

            const code = verilog.exportVerilog(scope);
            expect(code).toMatch(/input a;/);
            expect(code).not.toMatch(/\ba\[/);
            // The sign of b goes into the top bit of a's operand, and a fills the rest.
            expect(code).toContain(`{b[31],${Array(31).fill('a').join(',')}}`);
        } finally {
            global.globalScope = previousScope;
            delete scopeList[scope.id];
        }
    });

    test('keeps the old circuit when a Verilog import cannot be built', () => {
        const netlist = (outPort) => ({
            devices: {
                a: { type: 'Input', net: 'a', order: 0, bits: 1, label: 'a' },
                not: { type: 'Not', label: 'not', bits: { in: 1, out: 1 } },
                y: { type: 'Output', net: 'y', order: 1, bits: 1, label: 'y' },
            },
            connectors: [
                { from: { id: 'a', port: 'out' }, to: { id: 'not', port: 'in' } },
                { from: { id: 'not', port: outPort }, to: { id: 'y', port: 'in' } },
            ],
            subcircuits: {},
        });
        const previousScope = global.globalScope;
        const scope = new Scope('FailedImport');
        scopeList[scope.id] = scope;
        global.globalScope = scope;

        try {
            replaceVerilogCircuit(netlist('out'), scope);
            const [input] = scope.Input;
            const [output] = scope.Output;
            const nodes = [...scope.allNodes];
            scope.layout.height = 30;

            expect(() => replaceVerilogCircuit(netlist('missing'), scope)).toThrow();
            expect(scope.Input[0]).toBe(input);
            expect(scope.Output[0]).toBe(output);
            expect(scope.allNodes).toHaveLength(nodes.length);
            expect(scope.allNodes.every((node, i) => node === nodes[i])).toBe(true);
            expect(scope.layout.height).toBe(30);
            input.state = 0;
            play(scope, true);
            expect(output.inp1.value).toBe(1);

            replaceVerilogCircuit(netlist('out'), scope);
            expect(scope.Input).toHaveLength(1);
            expect(scope.Input[0]).not.toBe(input);
        } finally {
            global.globalScope = previousScope;
            delete scopeList[scope.id];
        }
    });

    test('shows why a Verilog import could not be built', async () => {
        const previousScope = global.globalScope;
        const scope = new Scope('FailedImportMessage');
        scopeList[scope.id] = scope;
        global.globalScope = scope;
        const devices = { a: { type: 'Unknown', net: 'a', bits: 1, label: 'a' } };
        const fetchMock = vi.spyOn(global, 'fetch').mockResolvedValue({
            ok: true,
            json: async () => ({ devices, connectors: [], subcircuits: {} }),
        });

        try {
            generateVerilogCircuit('module broken; endmodule', scope);
            await vi.waitFor(() => expect(useSynthesisStore().messages.at(-1)).toMatchObject({
                type: 'error',
                text: expect.stringContaining('is not a constructor'),
            }));
        } finally {
            fetchMock.mockRestore();
            errorDetectedSet(false);
            global.globalScope = previousScope;
            delete scopeList[scope.id];
        }
    });

    test('keeps a subcircuit connected when its Verilog code is saved again', () => {
        // y = gate(inputs)
        const netlist = (type, inputs) => ({
            devices: {
                ...Object.fromEntries(inputs.map((net, order) => [net, { type: 'Input', net, order, bits: 1, label: net }])),
                gate: { type, label: 'gate', bits: 1, inputs: 2 },
                y: { type: 'Output', net: 'y', order: 9, bits: 1, label: 'y' },
            },
            connectors: [
                { from: { id: 'a', port: 'out' }, to: { id: 'gate', port: 'in1' } },
                { from: { id: 'b', port: 'out' }, to: { id: 'gate', port: 'in2' } },
                { from: { id: 'gate', port: 'out' }, to: { id: 'y', port: 'in' } },
            ],
            subcircuits: {},
        });
        const previousScope = global.globalScope;
        const scope = new Scope('SavedAgain');
        const main = new Scope('UsesSavedAgain');
        scopeList[scope.id] = scope;
        scopeList[main.id] = main;

        try {
            global.globalScope = scope;
            replaceVerilogCircuit(netlist('And', ['a', 'b']), scope);

            global.globalScope = main;
            const sub = new SubCircuit(200, 200, main, scope.id);
            const [nodeA, nodeB] = sub.inputNodes;
            const inputs = [nodeA, nodeB].map((node) => {
                const input = new Input(0, 0, main, 'RIGHT', 1);
                input.output1.connect(node);
                return input;
            });
            const output = new Output(400, 0, main, 'LEFT', 1);
            sub.outputNodes[0].connect(output.inp1);
            inputs[0].state = 1;
            inputs[1].state = 0;
            play(main, true);
            expect(output.inp1.value).toBe(0);

            // Change the gate and add a port in front of the others.
            global.globalScope = scope;
            replaceVerilogCircuit(netlist('Or', ['extra', 'a', 'b']), scope);
            const places = scope.Input.map(({ layoutProperties: { x, y } }) => `${x},${y}`);
            expect(new Set(places).size).toBe(3);

            // Leaving a changed circuit's tab marks it as newer than its subcircuit copies.
            scope.timeStamp = sub.lastUpdated + 1;
            global.globalScope = main;
            sub.reset();
            play(main, true);
            expect(sub.inputNodes).toHaveLength(3);
            const nodeOf = (name) => {
                const port = scope.Input.find(({ label }) => label === name);
                return sub.inputNodes.find((node) => node.layout_id === port.layoutProperties.id);
            };
            expect(nodeOf('a')).toBe(nodeA);
            expect(nodeOf('b')).toBe(nodeB);
            expect(output.inp1.value).toBe(1);
        } finally {
            global.globalScope = previousScope;
            delete scopeList[scope.id];
            delete scopeList[main.id];
        }
    });

    test('imported signed comparison updates when an input changes sign', () => {
        const previousScope = global.globalScope;
        const scope = new Scope('SignedComparisonUpdate');
        scopeList[scope.id] = scope;
        global.globalScope = scope;

        try {
            YosysJSON2CV({
                devices: {
                    a: { type: 'Input', net: 'a', bits: 4 },
                    b: { type: 'Input', net: 'b', bits: 4 },
                    gate: { type: 'Lt', bits: { in1: 4, in2: 4, out: 1 }, signed: { in1: true, in2: true } },
                    out: { type: 'Output', net: 'out', bits: 1 },
                },
                connectors: [
                    { from: { id: 'a', port: 'out' }, to: { id: 'gate', port: 'in1' } },
                    { from: { id: 'b', port: 'out' }, to: { id: 'gate', port: 'in2' } },
                    { from: { id: 'gate', port: 'out' }, to: { id: 'out', port: 'in' } },
                ],
            }, scope, 'comparison', {}, true);

            scope.Input[0].state = 1;
            scope.Input[1].state = 2;
            play(scope, true);
            expect(scope.Output[0].inp1.value).toBe(1);

            scope.Input[1].state = 0b1110;
            play(scope);
            expect(scope.Output[0].inp1.value).toBe(0);

            scope.Input[0].state = 0b1101;
            play(scope);
            expect(scope.Output[0].inp1.value).toBe(1);
        } finally {
            global.globalScope = previousScope;
            delete scopeList[scope.id];
        }
    });

    test('skips elements whose outputs are not connected', () => {
        const a = new Input(0, 0, globalScope, 'RIGHT', 1);
        const b = new Input(0, 50, globalScope, 'RIGHT', 1);

        // Inputs connected, outputs left unconnected
        const danglingAnd = new AndGate(100, 0, globalScope, 'RIGHT', 2, 1);
        a.output1.connect(danglingAnd.inp[0]);
        b.output1.connect(danglingAnd.inp[1]);
        const danglingXor = new XorGate(100, 100, globalScope, 'RIGHT', 2, 1);
        a.output1.connect(danglingXor.inp[0]);
        b.output1.connect(danglingXor.inp[1]);
        const danglingNot = new NotGate(100, 200, globalScope, 'RIGHT', 1);
        a.output1.connect(danglingNot.inp1);

        // Fully connected path that must still be exported
        const usedAnd = new AndGate(100, 300, globalScope, 'RIGHT', 2, 1);
        const out = new Output(200, 300, globalScope, 'LEFT', 1);
        a.output1.connect(usedAnd.inp[0]);
        b.output1.connect(usedAnd.inp[1]);
        usedAnd.output1.connect(out.inp1);

        const code = verilog.exportVerilog(globalScope);
        const module = code.slice(code.indexOf('module Main'));

        expect(module).not.toContain('undefined');
        expect(module).not.toMatch(/assign\s+=/);
        expect(module).toContain(`assign ${usedAnd.output1.verilogLabel} = ${a.label} & ${b.label};`);
        expect(module).toContain(`assign ${out.label} = ${usedAnd.output1.verilogLabel};`);
        expect(module.match(/assign /g)).toHaveLength(2);
    });

        test.each(['neg', 'neg[1]'])('declares and proves a 4-bit NotGate wire with label "%s"', async (label) => {
        const code = exportNotGate(label);
        const proof = `
module check(input [3:0] a, output ok);
    wire [3:0] y;
    NotExport dut(.a(a), .y(y));
    assign ok = (y == ~a);
endmodule
`;
        const logs = await checkVerilog(code + proof,
            'prep -top check; flatten; sat -verify -prove ok 1');

        expect(logs).not.toContain('implicitly declared');
        expect(logs).toContain('SUCCESS!');
    }, 60000);

    describe.each([1, 2, 8])('%i-bit Counter export', (bitWidth) => {
        test.each([0, Math.min(3, 2 ** bitWidth - 1)])('matches simulator clock, reset and wraparound behavior with maximum %i', async (maximum) => {
            const { code, samples } = exportCounter(bitWidth, maximum);
            const proof = `
module check(input [${bitWidth - 1}:0] max, expected_count,
             input clk, rst, expected_zero, output ok);
    wire [${bitWidth - 1}:0] count;
    wire zero;
    CounterExport dut(.max(max), .clk(clk), .rst(rst), .count(count), .zero(zero));
    assign ok = (count == expected_count) && (zero == expected_zero);
endmodule
`;
            const constraints = samples.map((sample, index) => {
                const step = index + 1;
                return `-set-at ${step} clk ${sample.clock} -set-at ${step} rst ${sample.reset} ` +
                    `-set-at ${step} expected_count ${sample.count} -set-at ${step} expected_zero ${sample.zero}`;
            }).join(' ');
            const logs = await checkVerilog(code + proof,
                `prep -top check; flatten; clk2fflogic; opt; sat -seq ${samples.length} ` +
                `-set max ${maximum} ${constraints} -verify -prove ok 1`);

            expect(logs).toContain('SUCCESS!');
        }, 60000);
    });

    describe('BitSelector index bounds', () => {
        test.each([
            [1, 1, 0, 1],
            [8, 1, 0, 1],
            [8, 128, 7, 1],
            [8, 1, 7, 0],
            [32, 2147483648, 31, 1],
            [32, 2147483648, 0, 0],
            [8, 255, 8, 0],
            [32, 1, 32, 0],
            [8, 1, 32, 0],
            [8, 2, 33, 0],
            [32, 2, 33, 0],
            [32, 2147483648, 63, 0],
            [32, 2147483648, 4294967295, 0],
        ])('matches Verilog for width %i, data %i, index %i and output %i', async (bitWidth, data, index, expected) => {
            const { code, selected } = exportBitSelector(bitWidth, data, index);

            expect(selected).toBe(expected);
            const logs = await checkVerilog(code,
                `prep -top BitSelectorExport; flatten; sat -set data ${bitWidth}'h${data.toString(16)} ` +
                `-set index 32'h${index.toString(16)} -verify -prove selected ${expected}`);
            expect(logs).toContain('SUCCESS!');
        }, 60000);

        test('clears a previously high output for an invalid index and recovers for a valid index', () => {
            const scope = new Scope('BitSelectorTransitions');
            const selector = new BitSelector(100, 100, scope, 'RIGHT', 8, 6);
            selector.inp1.value = 1;

            for (const [index, expected] of [[0, 1], [32, 0], [0, 1]]) {
                selector.bitSelectorInp.value = index;
                selector.resolve();
                expect(selector.output1.value).toBe(expected);
            }
        });
    });

    test.each([1, 2, 3])('exports every PriorityEncoder input in descending priority for %i output bits', (bitWidth) => {
        PriorityEncoder.resetVerilog();
        PriorityEncoder.selSizes.add(bitWidth);

        const code = PriorityEncoder.moduleVerilog();
        const branches = [...code.matchAll(/\bif \(in(\d+)\)\s+sel = (\d+);/g)]
            .map((match) => [Number(match[1]), Number(match[2])]);
        const inputCount = 2 ** bitWidth;

        expect(branches).toEqual(Array.from({ length: inputCount }, (_, index) => {
            const input = inputCount - 1 - index;
            return [input, input];
        }));
    });

    test('exports an active-high PriorityEncoder valid output', () => {
        PriorityEncoder.resetVerilog();
        PriorityEncoder.selSizes.add(2);

        const code = PriorityEncoder.moduleVerilog();

        expect(code).toMatch(/ze = 1;\s+if \(in3\)/);
        expect(code).toMatch(/else\s+ze = 0;/);
    });

    test('uses the scalar selector directly for a two-input PriorityEncoder', () => {
        const code = exportPriorityEncoder(1);

        expect(code).toContain('assign encoder_out_0 = encoder_sel;');
        expect(code).not.toContain('encoder_sel[');
    });

    test.each([1, 2, 3, 4])('compiles and proves complete PriorityEncoder exports for %i output bits', async (bitWidth) => {
        const code = exportPriorityEncoder(bitWidth);
        const inputCount = 2 ** bitWidth;
        const inputs = Array.from({ length: inputCount }, (_, index) => `in${index}`);
        const ports = inputs.map((name) => `.${name}(${name})`);
        for (let index = 0; index < bitWidth; index++) {
            ports.push(`.bit${index}(selected[${index}])`);
        }
        ports.push('.valid(valid)');
        const expected = [...inputs].reverse().map((name, index) =>
            `${name} ? ${bitWidth}'d${inputCount - 1 - index} : `
        ).join('') + `${bitWidth}'d0`;
        const proof = `
module check(input ${inputs.join(', ')}, output ok);
    wire [${bitWidth - 1}:0] selected;
    wire valid;
    EncoderExport dut(${ports.join(', ')});
    assign ok = (selected == (${expected})) && (valid == (|{${inputs.join(', ')}}));
endmodule
`;
        const logs = await checkVerilog(code + proof,
            'prep -top check; flatten; sat -verify -prove ok 1');

        expect(logs).toContain('SUCCESS!');
    }, 60000);

    test.each([
        { bits: [0], valid: true },
        { bits: [1], valid: true },
        { bits: [], valid: true },
        { bits: [0, 1], valid: false },
        { bits: [], valid: false },
    ])('compiles PriorityEncoder exports with connected bits $bits and valid $valid', async ({ bits, valid }) => {
        const code = exportPriorityEncoder(2, bits, valid);

        await checkVerilog(code, 'hierarchy -check -top EncoderExport; proc; check -assert');
        expect(code).not.toContain('undefined');
    }, 60000);

    test.each([1, 2, 3, 4])('compiles and proves complete Decoder exports for %i input bits', async (bitWidth) => {
        const code = exportDecoder(bitWidth);
        const outputCount = 2 ** bitWidth;
        const ports = Array.from({ length: outputCount }, (_, index) =>
            `.out${index}(decoded[${index}])`
        );
        ports.push('.sel(sel)');
        const proof = `
module check(input [${bitWidth - 1}:0] sel, output ok);
    wire [${outputCount - 1}:0] decoded;
    DecoderExport dut(${ports.join(', ')});
    assign ok = decoded == (${outputCount}'b1 << sel);
endmodule
`;

        expect(code).not.toMatch(/Decoder\d+\s*#\s*\(/);
        const logs = await checkVerilog(code + proof,
            'prep -top check; flatten; memory_map; opt; sat -verify -prove ok 1');

        expect(logs).toContain('SUCCESS!');
    }, 60000);

    test.each([
        { connectedOutputs: [0] },
        { connectedOutputs: [3] },
        { connectedOutputs: [0, 3] },
        { connectedOutputs: [] },
    ])('compiles Decoder exports with connected outputs $connectedOutputs', async ({ connectedOutputs }) => {
        const code = exportDecoder(2, connectedOutputs);

        await checkVerilog(code, 'hierarchy -check -top DecoderExport; proc; check -assert');
        expect(code).not.toContain('undefined');
    }, 60000);

    test('compiles Decoder exports with an escaped instance label', async () => {
        const code = exportDecoder(2, undefined, 'decoder-test');

        await checkVerilog(code, 'hierarchy -check -top DecoderExport; proc; check -assert');
    }, 60000);

    test('compiles PriorityEncoder exports with an escaped instance label', async () => {
        const code = exportPriorityEncoder(2, undefined, true, 'encoder-test');

        await checkVerilog(code, 'hierarchy -check -top EncoderExport; proc; check -assert');
    }, 60000);
    describe.each([['LSB', LSB], ['MSB', MSB]])('%s detector export', (name, Element) => {
        test.each([1, 4, 32])('proves position and valid outputs for every %i-bit input', async (bitWidth) => {
            const code = exportBitDetector(Element, bitWidth);
            const loop = name === 'MSB'
                ? `i = 0; i < ${bitWidth}; i = i + 1`
                : `i = ${bitWidth - 1}; i >= 0; i = i - 1`;
            const proof = `
module check(input [${bitWidth - 1}:0] data, output ok);
    wire [${bitWidth - 1}:0] position;
    wire valid;
    reg [${bitWidth - 1}:0] expected;
    integer i;
    always @* begin
        expected = 0;
        for (${loop})
            if (data[i]) expected = i;
    end
    DetectorExport dut(.data(data), .position(position), .valid(valid));
    assign ok = (position == expected) && (valid == (|data));
endmodule
`;
            const logs = await checkVerilog(code + proof,
                'prep -top check; flatten; sat -verify -prove ok 1');

            expect(logs).toContain('SUCCESS!');
        }, 60000);

        test.each([
            [true, false],
            [false, true],
            [false, false],
        ])('compiles with position connected: %s, valid connected: %s', async (position, valid) => {
            const code = exportBitDetector(Element, 4, position, valid);

            await checkVerilog(code, 'hierarchy -check -top DetectorExport; proc; check -assert');
            expect(code).not.toContain('undefined');
        }, 60000);
    });

});
