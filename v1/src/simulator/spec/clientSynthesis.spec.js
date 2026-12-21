// Tests for the synthesis timeout guard in clientSynthesis.js.


import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'

class MockWorker {
    constructor() {
        this._listeners = { message: [], error: [] }
        this.postMessage = vi.fn()
        this.terminate = vi.fn()
    }

    addEventListener(type, fn) {
        this._listeners[type] = this._listeners[type] || []
        this._listeners[type].push(fn)
    }

    removeEventListener(type, fn) {
        if (!this._listeners[type]) return
        this._listeners[type] = this._listeners[type].filter((f) => f !== fn)
    }

    // Test helper: simulate the worker posting a message back
    _postBack(data) {
        for (const fn of this._listeners.message || []) {
            fn({ data })
        }
    }

    // Test helper: simulate an unrecoverable worker error
    _fireError(err) {
        for (const fn of this._listeners.error || []) {
            fn(err)
        }
    }
}

// Test suite

describe('synthesizeVerilog timeout guard', () => {
    let synthesizeVerilog
    let validateVerilog
    let mockWorkerInstance

    beforeEach(async () => {
        vi.useFakeTimers()

        vi.resetModules()

        mockWorkerInstance = null
        vi.stubGlobal('Worker', class extends MockWorker {
            constructor(...args) {
                super(...args)
                mockWorkerInstance = this
            }
        })

        const mod = await import('../src/synthesis/clientSynthesis.js')
        synthesizeVerilog = mod.synthesizeVerilog
        validateVerilog = mod.validateVerilog
    })

    afterEach(() => {
        vi.useRealTimers()
        vi.unstubAllGlobals()
    })

    //  Happy path

    test('resolves when the worker returns a result before the timeout', async () => {
        const circuitData = { name: 'test', devices: {}, connectors: [] }

        const promise = synthesizeVerilog('module m; endmodule', null, { timeoutMs: 5000 })

        expect(mockWorkerInstance).not.toBeNull()
        expect(mockWorkerInstance.postMessage).toHaveBeenCalledWith({
            type: 'synthesize',
            code: 'module m; endmodule',
            id: expect.any(Number),
        })

        const sentId = mockWorkerInstance.postMessage.mock.calls[0][0].id
        mockWorkerInstance._postBack({ type: 'result', data: circuitData, id: sentId })

        const result = await promise
        expect(result).toEqual(circuitData)

        vi.advanceTimersByTime(10000)
        expect(mockWorkerInstance.terminate).not.toHaveBeenCalled()
    })

    //  Worker error path

    test('rejects when the worker posts an error message', async () => {
        const promise = synthesizeVerilog('bad code', null, { timeoutMs: 5000 })

        const sentId = mockWorkerInstance.postMessage.mock.calls[0][0].id
        mockWorkerInstance._postBack({ type: 'error', message: 'Parse error', id: sentId })

        await expect(promise).rejects.toThrow('Parse error')
        expect(mockWorkerInstance.terminate).not.toHaveBeenCalled()
    })

    //  Timeout path

    test('rejects with SynthesisTimeoutError when the worker does not respond in time', async () => {
        const promise = synthesizeVerilog('module hang; endmodule', null, { timeoutMs: 100 })

        vi.advanceTimersByTime(150)

        await expect(promise).rejects.toThrow('Verilog synthesis timed out after 0.1 seconds')

        try {
            await promise
        } catch (err) {
            expect(err.name).toBe('SynthesisTimeoutError')
        }
    })

    test('terminates the worker on timeout', async () => {
        const promise = synthesizeVerilog('module slow; endmodule', null, { timeoutMs: 100 })

        vi.advanceTimersByTime(150)

        await expect(promise).rejects.toThrow()
        expect(mockWorkerInstance.terminate).toHaveBeenCalled()
    })

    test('creates a fresh worker after a timeout on the next call', async () => {
        const promise1 = synthesizeVerilog('module first; endmodule', null, { timeoutMs: 100 })
        const firstWorker = mockWorkerInstance

        vi.advanceTimersByTime(150)
        await expect(promise1).rejects.toThrow()

        const promise2 = synthesizeVerilog('module second; endmodule', null, { timeoutMs: 5000 })
        const secondWorker = mockWorkerInstance

        expect(secondWorker).not.toBe(firstWorker)

        const sentId = secondWorker.postMessage.mock.calls[0][0].id
        secondWorker._postBack({ type: 'result', data: { name: 'ok' }, id: sentId })

        const result = await promise2
        expect(result).toEqual({ name: 'ok' })
    })

    //  Single in-flight guard

    test('rejects a second synthesis while one is already in flight', async () => {
        const first = synthesizeVerilog('module a; endmodule', null, { timeoutMs: 5000 })

        const second = synthesizeVerilog('module b; endmodule', null, { timeoutMs: 5000 })
        await expect(second).rejects.toThrow('already in progress')

        expect(mockWorkerInstance.postMessage).toHaveBeenCalledTimes(1)

        const sentId = mockWorkerInstance.postMessage.mock.calls[0][0].id
        mockWorkerInstance._postBack({ type: 'result', data: { name: 'a' }, id: sentId })
        await expect(first).resolves.toEqual({ name: 'a' })

        const third = synthesizeVerilog('module c; endmodule', null, { timeoutMs: 5000 })
        const thirdId = mockWorkerInstance.postMessage.mock.calls[1][0].id
        mockWorkerInstance._postBack({ type: 'result', data: { name: 'c' }, id: thirdId })
        await expect(third).resolves.toEqual({ name: 'c' })
    })

    //  Progress callback

    test('forwards progress messages to the onProgress callback', async () => {
        const onProgress = vi.fn()
        const promise = synthesizeVerilog('module m; endmodule', onProgress, { timeoutMs: 5000 })

        const sentId = mockWorkerInstance.postMessage.mock.calls[0][0].id

        mockWorkerInstance._postBack({ type: 'progress', message: 'Loading WASM...', id: sentId })
        mockWorkerInstance._postBack({ type: 'progress', message: 'Running Yosys...', id: sentId })
        mockWorkerInstance._postBack({ type: 'result', data: {}, id: sentId })

        await promise

        expect(onProgress).toHaveBeenCalledTimes(2)
        expect(onProgress).toHaveBeenCalledWith('Loading WASM...')
        expect(onProgress).toHaveBeenCalledWith('Running Yosys...')
    })

    //  Default timeout

    test('uses 30000ms as the default timeout when no option is provided', async () => {
        const promise = synthesizeVerilog('module m; endmodule')

        vi.advanceTimersByTime(29999)

        const sentId = mockWorkerInstance.postMessage.mock.calls[0][0].id
        mockWorkerInstance._postBack({ type: 'result', data: { name: 'done' }, id: sentId })

        const result = await promise
        expect(result).toEqual({ name: 'done' })
    })

    test('rejects at 30000ms default timeout when no option is provided', async () => {
        const promise = synthesizeVerilog('module m; endmodule')

        vi.advanceTimersByTime(30000)

        await expect(promise).rejects.toThrow('Verilog synthesis timed out after 30 seconds')
    })
})

describe('Worker lifecycle: recycle after N runs', () => {
    let synthesizeVerilog
    let validateVerilog
    let mockWorkerInstance
    let allWorkers

    beforeEach(async () => {
        vi.useFakeTimers()
        vi.resetModules()

        mockWorkerInstance = null
        allWorkers = []
        vi.stubGlobal('Worker', class extends MockWorker {
            constructor(...args) {
                super(...args)
                mockWorkerInstance = this
                allWorkers.push(this)
            }
        })

        const mod = await import('../src/synthesis/clientSynthesis.js')
        synthesizeVerilog = mod.synthesizeVerilog
        validateVerilog = mod.validateVerilog
    })

    afterEach(() => {
        vi.useRealTimers()
        vi.unstubAllGlobals()
    })

    async function runOneSynthesis(result) {
        var promise = synthesizeVerilog('module m; endmodule', null, { timeoutMs: 5000 })
        var sentId = mockWorkerInstance.postMessage.mock.calls.at(-1)[0].id
        mockWorkerInstance._postBack({ type: 'result', data: result || {}, id: sentId })
        return promise
    }

    async function runOneError() {
        var promise = synthesizeVerilog('bad', null, { timeoutMs: 5000 })
        var sentId = mockWorkerInstance.postMessage.mock.calls.at(-1)[0].id
        mockWorkerInstance._postBack({ type: 'error', message: 'fail', id: sentId })
        return promise.catch(() => {})
    }

    test('terminates and respawns the worker after 50 runs', async () => {
        for (var i = 0; i < 49; i++) {
            await runOneSynthesis()
        }
        var workerBefore = mockWorkerInstance
        expect(workerBefore.terminate).not.toHaveBeenCalled()

        await runOneSynthesis()
        expect(workerBefore.terminate).toHaveBeenCalledTimes(1)

        await runOneSynthesis()
        expect(mockWorkerInstance).not.toBe(workerBefore)
    })

    test('counts error runs toward the recycle threshold', async () => {
        for (var i = 0; i < 49; i++) {
            await runOneSynthesis()
        }
        var workerBefore = mockWorkerInstance
        await runOneError()
        expect(workerBefore.terminate).toHaveBeenCalledTimes(1)
    })

    test('resets counter after timeout so the fresh worker starts at 0', async () => {
        for (var i = 0; i < 10; i++) {
            await runOneSynthesis()
        }

        var promise = synthesizeVerilog('module hang; endmodule', null, { timeoutMs: 100 })
        vi.advanceTimersByTime(150)
        await promise.catch(() => {})

        for (var j = 0; j < 49; j++) {
            await runOneSynthesis()
        }
        expect(mockWorkerInstance.terminate).not.toHaveBeenCalled()

        await runOneSynthesis()
        expect(mockWorkerInstance.terminate).toHaveBeenCalledTimes(1)
    })

    test('reuses the same worker before the threshold is reached', async () => {
        await runOneSynthesis()
        var firstWorker = mockWorkerInstance

        await runOneSynthesis()
        expect(mockWorkerInstance).toBe(firstWorker)
        expect(firstWorker.terminate).not.toHaveBeenCalled()
    })

    //  validateVerilog (linting) tests

    test('validateVerilog posts lint message and resolves on success', async () => {
        const promise = validateVerilog('module m; endmodule')

        expect(mockWorkerInstance).not.toBeNull()
        expect(mockWorkerInstance.postMessage).toHaveBeenCalledWith({
            type: 'lint',
            code: 'module m; endmodule',
            id: expect.any(Number),
        })

        const sentId = mockWorkerInstance.postMessage.mock.calls[0][0].id
        mockWorkerInstance._postBack({
            type: 'result',
            data: { valid: true, message: 'Syntax Valid & Synthesizable' },
            id: sentId,
        })

        const result = await promise
        expect(result).toEqual({ valid: true, message: 'Syntax Valid & Synthesizable' })
    })

    test('validateVerilog rejects immediately on empty code', async () => {
        await expect(validateVerilog('')).rejects.toThrow('Verilog code cannot be empty')
        await expect(validateVerilog('   \n  ')).rejects.toThrow('Verilog code cannot be empty')
        expect(mockWorkerInstance).toBeNull()
    })

    test('validateVerilog rejects on validation syntax error from worker', async () => {
        const promise = validateVerilog('module m broken')

        const sentId = mockWorkerInstance.postMessage.mock.calls[0][0].id
        mockWorkerInstance._postBack({
            type: 'error',
            message: "Syntax error on line 1: unexpected 'broken'",
            id: sentId,
        })

        await expect(promise).rejects.toThrow("Syntax error on line 1: unexpected 'broken'")
    })

    test('resolves superseded lint tasks with { valid: null, superseded: true }', async () => {
        const firstLint = validateVerilog('module a; endmodule')
        const secondLint = validateVerilog('module b; endmodule')
        const thirdLint = validateVerilog('module c; endmodule')

        await expect(secondLint).resolves.toEqual({ valid: null, superseded: true })

        const firstId = mockWorkerInstance.postMessage.mock.calls[0][0].id
        mockWorkerInstance._postBack({
            type: 'result',
            data: { valid: true, message: 'Syntax Valid & Synthesizable' },
            id: firstId,
        })
        await expect(firstLint).resolves.toEqual({ valid: true, message: 'Syntax Valid & Synthesizable' })

        const thirdId = mockWorkerInstance.postMessage.mock.calls[1][0].id
        mockWorkerInstance._postBack({
            type: 'result',
            data: { valid: true, message: 'Syntax Valid & Synthesizable' },
            id: thirdId,
        })
        await expect(thirdLint).resolves.toEqual({ valid: true, message: 'Syntax Valid & Synthesizable' })
    })

    test('queues synthesizeVerilog when a lint task is in progress and prioritizes it', async () => {
        const lintPromise = validateVerilog('module a; endmodule')
        const synthPromise = synthesizeVerilog('module s; endmodule')

        const lintId = mockWorkerInstance.postMessage.mock.calls[0][0].id
        mockWorkerInstance._postBack({
            type: 'result',
            data: { valid: true, message: 'Syntax Valid & Synthesizable' },
            id: lintId,
        })
        await expect(lintPromise).resolves.toEqual({ valid: true, message: 'Syntax Valid & Synthesizable' })

        expect(mockWorkerInstance.postMessage).toHaveBeenCalledTimes(2)
        expect(mockWorkerInstance.postMessage.mock.calls[1][0].type).toBe('synthesize')

        const synthId = mockWorkerInstance.postMessage.mock.calls[1][0].id
        mockWorkerInstance._postBack({ type: 'result', data: { devices: {} }, id: synthId })
        await expect(synthPromise).resolves.toEqual({ devices: {} })
    })

    test('recycles worker before dispatching pending lint task at threshold', async () => {
        for (var i = 0; i < 49; i++) {
            await runOneSynthesis()
        }
        var oldWorker = mockWorkerInstance
        const lint50 = validateVerilog('module a; endmodule')
        const lint51 = validateVerilog('module b; endmodule')

        const id50 = oldWorker.postMessage.mock.calls.at(-1)[0].id
        oldWorker._postBack({
            type: 'result',
            data: { valid: true, message: 'Syntax Valid & Synthesizable' },
            id: id50,
        })
        await lint50

        expect(oldWorker.terminate).toHaveBeenCalledTimes(1)
        expect(mockWorkerInstance).not.toBe(oldWorker)
        expect(mockWorkerInstance.postMessage).toHaveBeenCalledWith({
            type: 'lint',
            code: 'module b; endmodule',
            id: expect.any(Number),
        })

        const id51 = mockWorkerInstance.postMessage.mock.calls[0][0].id
        mockWorkerInstance._postBack({
            type: 'result',
            data: { valid: true, message: 'Syntax Valid & Synthesizable' },
            id: id51,
        })
        await expect(lint51).resolves.toEqual({ valid: true, message: 'Syntax Valid & Synthesizable' })
    })

    test('disposes timed-out worker before dispatching queued synthesis on a fresh worker', async () => {
        const stalledLint = validateVerilog('module slow; endmodule', null, { timeoutMs: 100 })
        const firstWorker = mockWorkerInstance
        const queuedSynth = synthesizeVerilog('module fast; endmodule', null, { timeoutMs: 5000 })

        vi.advanceTimersByTime(150)
        await expect(stalledLint).rejects.toThrow('Verilog validation timed out')

        expect(firstWorker.terminate).toHaveBeenCalledTimes(1)
        expect(mockWorkerInstance).not.toBe(firstWorker)
        expect(mockWorkerInstance.postMessage).toHaveBeenCalledWith({
            type: 'synthesize',
            code: 'module fast; endmodule',
            id: expect.any(Number),
        })

        const synthId = mockWorkerInstance.postMessage.mock.calls[0][0].id
        mockWorkerInstance._postBack({ type: 'result', data: { devices: {} }, id: synthId })
        await expect(queuedSynth).resolves.toEqual({ devices: {} })
    })

    test('coalesces lint requests only within the same consumer and preserves explicit validation', async () => {
        const activeLint = validateVerilog('module a; endmodule', null, { consumer: 'editor-lint' })
        const queuedEditorLint = validateVerilog('module b; endmodule', null, { consumer: 'editor-lint' })
        const explicitValidate = validateVerilog('module c; endmodule', null, {
            consumer: 'export-validate',
            coalesce: false,
        })
        const newerEditorLint = validateVerilog('module d; endmodule', null, { consumer: 'editor-lint' })

        await expect(queuedEditorLint).resolves.toEqual({ valid: null, superseded: true })

        const id1 = mockWorkerInstance.postMessage.mock.calls[0][0].id
        mockWorkerInstance._postBack({
            type: 'result',
            data: { valid: true, message: 'ok-a' },
            id: id1,
        })
        await expect(activeLint).resolves.toEqual({ valid: true, message: 'ok-a' })

        const id2 = mockWorkerInstance.postMessage.mock.calls[1][0].id
        mockWorkerInstance._postBack({
            type: 'result',
            data: { valid: true, message: 'ok-c' },
            id: id2,
        })
        await expect(explicitValidate).resolves.toEqual({ valid: true, message: 'ok-c' })

        const id3 = mockWorkerInstance.postMessage.mock.calls[2][0].id
        mockWorkerInstance._postBack({
            type: 'result',
            data: { valid: true, message: 'ok-d' },
            id: id3,
        })
        await expect(newerEditorLint).resolves.toEqual({ valid: true, message: 'ok-d' })
    })
})
