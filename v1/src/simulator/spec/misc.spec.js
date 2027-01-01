import { setup } from '../src/setup';
import load from '../src/data/load';
import circuitData from './circuits/misc-circuitdata.json';
import testData from './testData/misc-testdata.json';
import { runAll } from '../src/testbench';
import Splitter from '../src/modules/Splitter';
import Adder from '../src/modules/Adder';
import ALU from '../src/modules/ALU';
import verilogMultiplier from '../src/modules/verilogMultiplier';
import verilogPower from '../src/modules/verilogPower';
import Scope, { scopeList } from '../src/circuit';
import Input from '../src/modules/Input';
import { simulationArea } from '../src/simulationArea';
import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';
import { createRouter, createWebHistory } from 'vue-router';
import i18n from '#/locales/i18n';
import { routes } from '#/router';
import vuetify from '#/plugins/vuetify';
import simulator from '#/pages/simulator.vue';
import Tunnel from '../src/modules/Tunnel';
import TriState from '../src/modules/TriState';
import { play } from '../src/engine';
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

describe('Simulator Misc-Elements Testing', () => {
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

    test('load circuitData', () => {
        expect(() => load(circuitData)).not.toThrow();
    });

    test('ALU working', () => {
        const result = runAll(testData.ALU);
        expect(result.summary.passed).toBe(28);
    });

    test('Adder working', () => {
        const result = runAll(testData.Adder);
        expect(result.summary.passed).toBe(8);
    });

    test('Buffer working', () => {
        const result = runAll(testData.buffer);
        expect(result.summary.passed).toBe(2);
    });

    test('TriState Buffer working', () => {
        const result = runAll(testData.Tristate);
        expect(result.summary.passed).toBe(4);
    });

    test('Tunnel working', () => {
        const result = runAll(testData.Tunnel);
        expect(result.summary.passed).toBe(2);
    });
    test.each([0, 1])(
        'Tunnel propagates undefined after disabling a tri-state buffer carrying %i',
        (value) => {
            const scope = new Scope('TunnelPropagation');

            const data = new Input(100, 100, scope);
            const enable = new Input(100, 200, scope);
            const buffer = new TriState(200, 100, scope);

            const source = new Tunnel(300, 100, scope, 'RIGHT', 1, 'T');
            const receiver = new Tunnel(400, 200, scope, 'LEFT', 1, 'T');

            data.output1.connect(buffer.inp1);
            enable.output1.connect(buffer.state);
            buffer.output1.connect(source.inp1);

            data.state = value;
            enable.state = 1;

            play(scope, true);

            expect(source.inp1.value).toBe(value);
            expect(receiver.inp1.value).toBe(value);

            enable.state = 0;

            play(scope);

            expect(source.inp1.value).toBeUndefined();
            expect(receiver.inp1.value).toBeUndefined();

            enable.state = 1;

            play(scope);

            expect(receiver.inp1.value).toBe(value);
    }
);
    test('Tunnel preserves the signal when another driver remains enabled', () => {
        const scope = new Scope('TunnelMultipleDrivers');

        const data = new Input(100, 100, scope);
        const enableA = new Input(100, 200, scope);
        const enableB = new Input(100, 300, scope);

        const bufferA = new TriState(200, 100, scope);
        const bufferB = new TriState(200, 300, scope);

        const tunnelA = new Tunnel(300, 100, scope, 'RIGHT', 1, 'T');
        const tunnelB = new Tunnel(300, 300, scope, 'RIGHT', 1, 'T');
        const receiver = new Tunnel(400, 200, scope, 'LEFT', 1, 'T');

        data.output1.connect(bufferA.inp1);
        data.output1.connect(bufferB.inp1);

        enableA.output1.connect(bufferA.state);
        enableB.output1.connect(bufferB.state);

        bufferA.output1.connect(tunnelA.inp1);
        bufferB.output1.connect(tunnelB.inp1);

        data.state = 1;
        enableA.state = 1;
        enableB.state = 1;

        play(scope, true);

        expect(receiver.inp1.value).toBe(1);

        // Disable only the first driver
        enableA.state = 0;
        play(scope);

        expect(receiver.inp1.value).toBe(1);

        // Disable the remaining driver
        enableB.state = 0;
        play(scope);

        expect(tunnelA.inp1.value).toBeUndefined();
        expect(tunnelB.inp1.value).toBeUndefined();
        expect(receiver.inp1.value).toBeUndefined();
    }
);

    test("2's Compliment working", () => {
        const result = runAll(testData.comp);
        expect(result.summary.passed).toBe(8);
    });

    test('Controlled Inverter working', () => {
        const result = runAll(testData.ControlledInverter);
        expect(result.summary.passed).toBe(3);
    });

    test('Equal Splitter working', () => {
        const result = runAll(testData.SplitterEqual);
        expect(result.summary.passed).toBe(8);
    });

    test('UnEqual Splitter working', () => {
        const result = runAll(testData.SplitterUnEqual);
        expect(result.summary.passed).toBe(8);
    });

    test('Force Gate working', () => {
        const result = runAll(testData.ForceGate);
        expect(result.summary.passed).toBe(2);
    });

    describe.each([
        // [bitWidth, A, B, carryIn, expected sum, expected carry]
        [8, 1, 1, 0, 2, 0],
        [8, 200, 100, 0, 44, 1],
        [32, 1, 1, 0, 2, 0],
        [32, 0xffffffff, 1, 0, 0, 1],
        [32, 2 ** 31, 2 ** 31, 0, 0, 1],
        [32, 0xffffffff, 0, 1, 0, 1],
        [32, 0xfffffffe, 1, 0, 0xffffffff, 0],
    ])('%i-bit addition %i + %i + %i', (bitWidth, a, b, carryIn, sum, carry) => {
        test('Adder sets sum and carry out', () => {
            const adder = new Adder(100, 100, globalScope, 'RIGHT', bitWidth);
            adder.inpA.value = a;
            adder.inpB.value = b;
            adder.carryIn.value = carryIn;
            adder.resolve();
            expect([adder.sum.value, adder.carryOut.value]).toEqual([sum, carry]);
        });

        if (carryIn === 0) {
            test('ALU (A+B) sets output and carry out', () => {
                const alu = new ALU(100, 100, globalScope, 'RIGHT', bitWidth);
                alu.inp1.value = a;
                alu.inp2.value = b;
                alu.controlSignalInput.value = 2;
                alu.resolve();
                expect([alu.output.value, alu.carryOut.value]).toEqual([sum, carry]);
            });
        }
    });

    describe('32-bit ALU AND output wired into addition', () => {
        // A 32-bit bitwise result reaches the next element as a signed number:
        // 0xFFFFFFFF & 0xFFFFFFFF arrives as -1. Adding 2 must still give
        // sum 1 with a carry out.
        function wiredAndPlusTwo(addElement) {
            const scope = new Scope('WiredCarry');
            scopeList[scope.id] = scope;
            try {
                const input = (y, width, value) => {
                    const element = new Input(0, y, scope, 'RIGHT', width);
                    element.state = value;
                    return element;
                };
                const andAlu = new ALU(100, 0, scope, 'RIGHT', 32);
                input(0, 32, 0xffffffff).output1.connect(andAlu.inp1);
                input(40, 32, 0xffffffff).output1.connect(andAlu.inp2);
                input(80, 3, 0).output1.connect(andAlu.controlSignalInput);

                const target = addElement(scope);
                const [inA, inB] = target.inputs;
                andAlu.output.connect(inA);
                input(120, 32, 2).output1.connect(inB);
                if (target.control) {
                    input(160, 3, 2).output1.connect(target.control);
                }

                // Run the event-driven simulation for this scope only.
                simulationArea.simulationQueue.reset();
                scope.addInputs();
                while (!simulationArea.simulationQueue.isEmpty()) {
                    simulationArea.simulationQueue.pop().resolve();
                }
                return [target.result.value, target.carryOut.value];
            } finally {
                delete scopeList[scope.id];
            }
        }

        test('into an Adder', () => {
            const result = wiredAndPlusTwo((scope) => {
                const adder = new Adder(300, 0, scope, 'RIGHT', 32);
                return {
                    inputs: [adder.inpA, adder.inpB],
                    result: adder.sum,
                    carryOut: adder.carryOut,
                };
            });
            expect(result).toEqual([1, 1]);
        });

        test('into an ALU in A+B mode', () => {
            const result = wiredAndPlusTwo((scope) => {
                const alu = new ALU(300, 0, scope, 'RIGHT', 32);
                return {
                    inputs: [alu.inp1, alu.inp2],
                    control: alu.controlSignalInput,
                    result: alu.output,
                    carryOut: alu.carryOut,
                };
            });
            expect(result).toEqual([1, 1]);
        });
    });

    test('Splitter keeps its output widths when the bit width changes', () => {
        const splitter = new Splitter(100, 100, globalScope, 'RIGHT', 4, [1, 3]);

        splitter.newBitWidth(8);

        expect(splitter.bitWidth).toBe(8);
        expect(splitter.inp1.bitWidth).toBe(8);
        expect(splitter.outputs.map((node) => node.bitWidth)).toEqual([1, 3]);
    });

    describe('Verilog multiplier precision', () => {
        afterEach(() => simulationArea.simulationQueue.reset());

        test.each(Array.from({ length: 32 }, (_, index) => index + 1))(
            'preserves exact product bits for %i-bit operands at every output width',
            (bitWidth) => {
                const maximum = 2 ** bitWidth - 1;
                const highBit = 2 ** (bitWidth - 1);
                const maskInput = (value) => value % (maximum + 1);
                const pairs = [
                    [0, 0], [0, maximum], [maximum, 0],
                    [1, maximum], [maximum, 1], [maximum, maximum],
                    [maximum, Math.max(0, maximum - 2)],
                    [highBit, highBit], [highBit - 1, maskInput(highBit + 1)],
                    [maskInput(0xaaaaaaaa), maskInput(0x55555555)],
                ];
                let seed = 0x12345678;
                for (let index = 0; index < 8; index++) {
                    seed = (1664525 * seed + 1013904223) >>> 0;
                    const a = maskInput(seed);
                    seed = (1664525 * seed + 1013904223) >>> 0;
                    pairs.push([a, maskInput(seed)]);
                }

                const scope = new Scope('MultiplierPrecision');
                for (let outputBitWidth = 1; outputBitWidth <= 32; outputBitWidth++) {
                    const multiplier = new verilogMultiplier(100, 100, scope, 'RIGHT', bitWidth, outputBitWidth);
                    for (const [a, b] of pairs) {
                        multiplier.inpA.value = a;
                        multiplier.inpB.value = b;
                        multiplier.resolve();
                        const expected = Number(BigInt.asUintN(outputBitWidth, BigInt(a) * BigInt(b)));
                        expect(multiplier.product.value, `${a} * ${b}, ${outputBitWidth}-bit output`).toBe(expected);
                    }
                }
            },
        );

        test.each([[undefined, 1], [1, undefined], [undefined, undefined]])(
            'does not resolve or enqueue an output with floating inputs %s and %s',
            (a, b) => {
                const multiplier = new verilogMultiplier(100, 100, new Scope('FloatingMultiplier'), 'RIGHT', 32, 32);
                multiplier.inpA.value = a;
                multiplier.inpB.value = b;
                simulationArea.simulationQueue.reset();
                multiplier.resolve();
                expect(multiplier.product.value).toBeUndefined();
                expect(simulationArea.simulationQueue.isEmpty()).toBe(true);
            },
        );
    });

    describe('Verilog power precision', () => {
        afterEach(() => simulationArea.simulationQueue.reset());

        test.each(Array.from({ length: 32 }, (_, index) => index + 1))(
            'preserves exact power bits for a %i-bit output',
            (outputBitWidth) => {
                const power = new verilogPower(100, 100, new Scope('PowerPrecision'), 'RIGHT', 32, outputBitWidth);
                const pairs = [
                    [0, 0], [0, 32], [1, 1024], [2, 0], [2, 31], [2, 32],
                    [3, 33], [3, 34], [3, 40], [3, 200], [3, 1024],
                    [0xffffffff, 1], [0xffffffff, 2], [0xffffffff, 3],
                    [0x80000001, 2], [0x80000001, 3],
                ];

                for (const [base, exponent] of pairs) {
                    power.inpA.value = base;
                    power.inpB.value = exponent;
                    simulationArea.simulationQueue.reset();
                    power.resolve();
                    const expected = Number(BigInt.asUintN(outputBitWidth, BigInt(base) ** BigInt(exponent)));
                    expect(power.answer.value, `${base} ** ${exponent}, ${outputBitWidth}-bit output`).toBe(expected);
                    expect(simulationArea.simulationQueue.pop()).toBe(power.answer);
                    expect(simulationArea.simulationQueue.isEmpty()).toBe(true);
                }
            },
        );

        test.each([
            [0, 0xffffffff, 0], [1, 0xffffffff, 1], [2, 0xffffffff, 0],
            [0xffffffff, 0xffffffff, 0xffffffff], [0xffffffff, 0xfffffffe, 1],
        ])('handles the full 32-bit exponent range: %i ** %i', (base, exponent, expected) => {
            const power = new verilogPower(100, 100, new Scope('LargePower'), 'RIGHT', 32, 32);
            power.inpA.value = base;
            power.inpB.value = exponent;
            power.resolve();
            expect(power.answer.value).toBe(expected);
        });

        test.each([[undefined, 1], [1, undefined], [undefined, undefined]])(
            'does not resolve or enqueue an output with floating inputs %s and %s',
            (base, exponent) => {
                const power = new verilogPower(100, 100, new Scope('FloatingPower'), 'RIGHT', 32, 32);
                power.inpA.value = base;
                power.inpB.value = exponent;
                simulationArea.simulationQueue.reset();
                power.resolve();
                expect(power.answer.value).toBeUndefined();
                expect(simulationArea.simulationQueue.isEmpty()).toBe(true);
            },
        );
    });
});
