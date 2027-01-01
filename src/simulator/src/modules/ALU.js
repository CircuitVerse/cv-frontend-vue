/* eslint-disable no-bitwise */
import CircuitElement from '../circuitElement'
import Node, { findNode } from '../node'
import { simulationArea } from '../simulationArea'
import { correctWidth, lineTo, moveTo, fillText4 } from '../canvasApi'
import { colors } from '../themer/themer'

/**
 * @class
 * ALU
 * @extends CircuitElement
 * @param {number} x - x coordinate of element.
 * @param {number} y - y coordinate of element.
 * @param {Scope=} scope - Cirucit on which element is drawn
 * @param {string=} dir - direction of element
 * @param {number=} bitWidth - bit width per node.
 * @category modules
 */
export default class ALU extends CircuitElement {
    constructor(x, y, scope = globalScope, dir = 'RIGHT', bitWidth = 1) {
        super(x, y, scope, dir, bitWidth)
        /* this is done in this.baseSetup() now
        this.scope['ALU'].push(this);
        */
        this.message = 'ALU'

        this.setDimensions(30, 40)
        this.rectangleObject = false

        this.inp1 = new Node(-30, -30, 0, this, this.bitwidth, 'A')
        this.inp2 = new Node(-30, 30, 0, this, this.bitwidth, 'B')

        this.controlSignalInput = new Node(-10, -40, 0, this, 3, 'Ctrl')
        this.carryOut = new Node(-10, 40, 1, this, 1, 'Cout')
        this.output = new Node(30, 0, 1, this, this.bitwidth, 'Out')
    }

    /**
     * @memberof ALU
     * function to change bitwidth of the element
     * @param {number} bitWidth - new bitwidth
     */
    newBitWidth(bitWidth) {
        this.bitWidth = bitWidth
        this.inp1.bitWidth = bitWidth
        this.inp2.bitWidth = bitWidth
        this.output.bitWidth = bitWidth
    }

    /**
     * @memberof ALU
     * fn to create save Json Data of object
     * @return {JSON}
     */
    customSave() {
        const data = {
            constructorParamaters: [this.direction, this.bitWidth],
            nodes: {
                inp1: findNode(this.inp1),
                inp2: findNode(this.inp2),
                output: findNode(this.output),
                carryOut: findNode(this.carryOut),
                controlSignalInput: findNode(this.controlSignalInput),
            },
        }
        return data
    }

    /**
     * @memberof ALU
     * function to draw element
     */
    customDraw() {
        var ctx = simulationArea.context
        const xx = this.x
        const yy = this.y
        ctx.strokeStyle = colors['stroke']
        ctx.fillStyle = colors['fill']
        ctx.lineWidth = correctWidth(3)
        ctx.beginPath()
        moveTo(ctx, 30, 10, xx, yy, this.direction)
        lineTo(ctx, 30, -10, xx, yy, this.direction)
        lineTo(ctx, 10, -40, xx, yy, this.direction)
        lineTo(ctx, -30, -40, xx, yy, this.direction)
        lineTo(ctx, -30, -20, xx, yy, this.direction)
        lineTo(ctx, -20, -10, xx, yy, this.direction)
        lineTo(ctx, -20, 10, xx, yy, this.direction)
        lineTo(ctx, -30, 20, xx, yy, this.direction)
        lineTo(ctx, -30, 40, xx, yy, this.direction)
        lineTo(ctx, 10, 40, xx, yy, this.direction)
        lineTo(ctx, 30, 10, xx, yy, this.direction)
        ctx.closePath()
        ctx.stroke()

        if (
            (this.hover && !simulationArea.shiftDown) ||
            simulationArea.lastSelected === this ||
            simulationArea.multipleObjectSelections.includes(this)
        ) {
            ctx.fillStyle = colors['hover_select']
        }
        ctx.fill()
        ctx.stroke()

        ctx.beginPath()
        ctx.fillStyle = 'Black'
        ctx.textAlign = 'center'

        fillText4(ctx, 'B', -23, 30, xx, yy, this.direction, 6)
        fillText4(ctx, 'A', -23, -30, xx, yy, this.direction, 6)
        fillText4(ctx, 'CTR', -10, -30, xx, yy, this.direction, 6)
        fillText4(ctx, 'Carry', -10, 30, xx, yy, this.direction, 6)
        fillText4(ctx, 'Ans', 20, 0, xx, yy, this.direction, 6)
        ctx.fill()
        ctx.beginPath()
        ctx.fillStyle = 'DarkGreen'
        fillText4(ctx, this.message, 0, 0, xx, yy, this.direction, 12)
        ctx.fill()
    }

    /**
     * @memberof ALU
     * resolve output values based on inputData
     */
    resolve() {
        if (this.controlSignalInput.value === 0) {
            this.output.value = this.inp1.value & this.inp2.value
            simulationArea.simulationQueue.add(this.output)
            this.carryOut.value = 0
            simulationArea.simulationQueue.add(this.carryOut)
            this.message = 'A&B'
        } else if (this.controlSignalInput.value === 1) {
            this.output.value = this.inp1.value | this.inp2.value

            simulationArea.simulationQueue.add(this.output)
            this.carryOut.value = 0
            simulationArea.simulationQueue.add(this.carryOut)
            this.message = 'A|B'
        } else if (this.controlSignalInput.value === 2) {
            // Read both operands as unsigned: a 32-bit value from a bitwise
            // operator arrives as a negative number (0xFFFFFFFF as -1).
            const sum = (this.inp1.value >>> 0) + (this.inp2.value >>> 0)
            this.output.value =
                (sum << (32 - this.bitWidth)) >>> (32 - this.bitWidth)
            // JavaScript shifts are taken modulo 32, so `sum >>> 32` is just `sum`.
            // Compare against 2 ** bitWidth so the carry is also correct at 32 bits.
            this.carryOut.value = +(sum >= 2 ** this.bitWidth)
            simulationArea.simulationQueue.add(this.carryOut)
            simulationArea.simulationQueue.add(this.output)
            this.message = 'A+B'
        } else if (this.controlSignalInput.value === 3) {
            this.message = 'ALU'
            this.output.value = 0
            simulationArea.simulationQueue.add(this.output)
            this.carryOut.value = 0
            simulationArea.simulationQueue.add(this.carryOut)
        } else if (this.controlSignalInput.value === 4) {
            this.message = 'A&~B'
            this.output.value = this.inp1.value & this.flipBits(this.inp2.value)
            simulationArea.simulationQueue.add(this.output)
            this.carryOut.value = 0
            simulationArea.simulationQueue.add(this.carryOut)
        } else if (this.controlSignalInput.value === 5) {
            this.message = 'A|~B'
            this.output.value = this.inp1.value | this.flipBits(this.inp2.value)
            simulationArea.simulationQueue.add(this.output)
            this.carryOut.value = 0
            simulationArea.simulationQueue.add(this.carryOut)
        } else if (this.controlSignalInput.value === 6) {
            this.message = 'A-B'
            this.output.value =
                ((this.inp1.value - this.inp2.value) <<
                    (32 - this.bitWidth)) >>>
                (32 - this.bitWidth)
            simulationArea.simulationQueue.add(this.output)
            this.carryOut.value = 0
            simulationArea.simulationQueue.add(this.carryOut)
        } else if (this.controlSignalInput.value === 7) {
            this.message = 'A<B'
            if ((this.inp1.value >>> 0) < (this.inp2.value >>> 0)) {
                this.output.value = 1
            } else {
                this.output.value = 0
            }
            simulationArea.simulationQueue.add(this.output)
            this.carryOut.value = 0
            simulationArea.simulationQueue.add(this.carryOut)
        }
    }
    
    generateVerilog() {
        // Ports are named because their order differs after a save and reload
        const wire = (node) => (node.connections.length ? node.verilogLabel : '')
        const ports = [
            `.carryOut(${wire(this.carryOut)})`,
            `.out(${wire(this.output)})`,
            `.A(${this.inp1.verilogLabel})`,
            `.B(${this.inp2.verilogLabel})`,
            `.ctrl(${this.controlSignalInput.verilogLabel})`,
        ]
        return `${this.verilogParametrizedType()} ${this.verilogLabel}(${ports.join(', ')});`
    }

    static moduleVerilog() {
        return `
    module ALU(carryOut, out, A, B, ctrl);
    parameter WIDTH = 1;
    output reg carryOut;
    output reg [WIDTH-1:0] out;
    input [WIDTH-1:0] A, B;
    input [2:0] ctrl;

    always @(*) begin
        // defaults cover ctrl = 3 and prevent latches
        carryOut = 1'b0;
        out = {WIDTH{1'b0}};
        case (ctrl)
        3'd0: out = A & B;
        3'd1: out = A | B;
        3'd2: {carryOut, out} = A + B;
        3'd4: out = A & ~B;
        3'd5: out = A | ~B;
        3'd6: out = A - B;
        3'd7: out = A < B;
        endcase
    end
    endmodule
    `
    }
}

/**
 * @memberof ALU
 * Help Tip
 * @type {string}
 * @category modules
 */
ALU.prototype.tooltipText =
    'ALU ToolTip: 0: A&B, 1:A|B, 2:A+B, 4:A&~B, 5:A|~B, 6:A-B, 7:SLT '

/**
 * @memberof ALU
 * Help URL
 * @type {string}
 * @category modules
 */
ALU.prototype.helplink = 'https://docs.circuitverse.org/chapter4/chapter4-misc#alu'
ALU.prototype.objectType = 'ALU'
