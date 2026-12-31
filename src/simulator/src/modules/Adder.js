/* eslint-disable no-bitwise */
import CircuitElement from '../circuitElement'
import Node, { findNode } from '../node'
import { simulationArea } from '../simulationArea'

/**
 * @class
 * Adder
 * @extends CircuitElement
 * @param {number} x - x coordinate of element.
 * @param {number} y - y coordinate of element.
 * @param {Scope=} scope - Cirucit on which element is drawn
 * @param {string=} dir - direction of element
 * @param {number=} bitWidth - bit width per node. modules
 * @category modules
 */
export default class Adder extends CircuitElement {
    constructor(x, y, scope = globalScope, dir = 'RIGHT', bitWidth = 1) {
        super(x, y, scope, dir, bitWidth)
        /* this is done in this.baseSetup() now
        this.scope['Adder'].push(this);
        */
        this.setDimensions(20, 20)

        this.inpA = new Node(-20, -10, 0, this, this.bitWidth, 'A')
        this.inpB = new Node(-20, 0, 0, this, this.bitWidth, 'B')
        this.carryIn = new Node(-20, 10, 0, this, 1, 'Cin')
        this.sum = new Node(20, 0, 1, this, this.bitWidth, 'Sum')
        this.carryOut = new Node(20, 10, 1, this, 1, 'Cout')
    }

    /**
     * @memberof Adder
     * fn to create save Json Data of object
     * @return {JSON}
     */
    customSave() {
        const data = {
            constructorParamaters: [this.direction, this.bitWidth],
            nodes: {
                inpA: findNode(this.inpA),
                inpB: findNode(this.inpB),
                carryIn: findNode(this.carryIn),
                carryOut: findNode(this.carryOut),
                sum: findNode(this.sum),
            },
        }
        return data
    }

    /**
     * @memberof Adder
     * Checks if the element is resolvable
     * @return {boolean}
     */
    isResolvable() {
        return this.inpA.value !== undefined && this.inpB.value !== undefined
    }

    /**
     * @memberof Adder
     * function to change bitwidth of the element
     * @param {number} bitWidth - new bitwidth
     */
    newBitWidth(bitWidth) {
        this.bitWidth = bitWidth
        this.inpA.bitWidth = bitWidth
        this.inpB.bitWidth = bitWidth
        this.sum.bitWidth = bitWidth
    }

    /**
     * @memberof Adder
     * resolve output values based on inputData
     */
    resolve() {
        if (this.isResolvable() === false) {
            return
        }
        let carryIn = this.carryIn.value
        if (carryIn === undefined) carryIn = 0
        // Read both operands as unsigned. A 32-bit value produced by a bitwise
        // operator (for example an ALU in AND mode) reaches this input as a
        // negative number, e.g. 0xFFFFFFFF arrives as -1.
        const sum = (this.inpA.value >>> 0) + (this.inpB.value >>> 0) + carryIn

        this.sum.value = (sum << (32 - this.bitWidth)) >>> (32 - this.bitWidth)
        // JavaScript shifts are taken modulo 32, so `sum >>> 32` is just `sum`.
        // Compare against 2 ** bitWidth so the carry is also correct at 32 bits.
        this.carryOut.value = +(sum >= 2 ** this.bitWidth)
        simulationArea.simulationQueue.add(this.carryOut)
        simulationArea.simulationQueue.add(this.sum)
    }

    generateVerilog() {
        const cin = this.carryIn.verilogLabel ? ` + ${this.carryIn.verilogLabel}` : ''

        if (this.carryOut.verilogLabel && this.sum.verilogLabel) {
            return `assign {${this.carryOut.verilogLabel}, ${this.sum.verilogLabel}} = ${this.inpA.verilogLabel} + ${this.inpB.verilogLabel}${cin};`
        }

        if (this.carryOut.verilogLabel) {
            return `assign ${this.carryOut.verilogLabel} = ({1'b0, ${this.inpA.verilogLabel}} + ${this.inpB.verilogLabel}${cin}) >> ${this.bitWidth};`
        }

        return `assign ${this.sum.verilogLabel} = ${this.inpA.verilogLabel} + ${this.inpB.verilogLabel}${cin};`
    }
}

/**
 * @memberof Adder
 * Help Tip
 * @type {string}
 * @category modules
 */
Adder.prototype.tooltipText = 'Adder ToolTip : Performs addition of numbers.'
Adder.prototype.helplink =
    'https://docs.circuitverse.org/chapter4/chapter4-misc#adder'
Adder.prototype.objectType = 'Adder'
