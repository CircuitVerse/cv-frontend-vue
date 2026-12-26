import { beforeAll, beforeEach, afterEach, describe, expect, test, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import generateVerilogCircuit, { saveVerilogCode, setupCodeMirrorEnvironment } from '../src/Verilog2CV';
import { useSynthesisStore } from '#/store/synthesisStore';
import { isTauri } from '@tauri-apps/api/core';
import { synthesizeVerilog } from '../src/synthesis/clientSynthesis.js';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: vi.fn(() => false) }));
vi.mock('../src/synthesis/clientSynthesis.js', () => ({ synthesizeVerilog: vi.fn() }));

const { editor } = vi.hoisted(() => ({
    editor: { getValue: vi.fn(), setValue: vi.fn(), setOption: vi.fn(), refresh: vi.fn() },
}));

vi.mock('codemirror/lib/codemirror.js', () => ({
    default: { commands: {}, fromTextArea: vi.fn(() => editor) },
}));
vi.mock('../src/circuit', () => ({
    createNewCircuitScope: vi.fn(), switchCircuit: vi.fn(), changeCircuitName: vi.fn(),
}));
vi.mock('../src/subcircuit', () => ({ default: vi.fn() }));
vi.mock('../src/simulationArea', () => ({ simulationArea: {} }));
vi.mock('../src/utils', () => ({ showError: vi.fn(), showMessage: vi.fn() }));
vi.mock('../src/ux', () => ({ showProperties: vi.fn() }));
vi.mock('../src/VerilogClasses', () => ({ default: {} }));

function deferred() {
    let resolve;
    const promise = new Promise((done) => { resolve = done; });
    return { promise, resolve };
}

// Model fetch and body reads rejecting when their AbortSignal fires.
function abortable(promise, signal) {
    if (!signal) return promise;
    return new Promise((resolve, reject) => {
        const onAbort = () => reject(new DOMException('Request aborted', 'AbortError'));
        if (signal.aborted) {
            onAbort();
            return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
        promise.then((value) => {
            signal.removeEventListener('abort', onAbort);
            resolve(value);
        }, (error) => {
            signal.removeEventListener('abort', onAbort);
            reject(error);
        });
    });
}

const success = () => ({
    ok: true,
    json: async () => ({ name: 'compiled', devices: {}, connectors: [], subcircuits: {} }),
});

describe('Synthesis request coordination', () => {
    let scope;
    let fetchMock;

    beforeAll(() => setActivePinia(createPinia()));

    beforeEach(() => {
        vi.mocked(isTauri).mockReturnValue(false);
        scope = {
            id: 'target', initialize: vi.fn(),
            verilogMetadata: { code: 'original', subCircuitScopeIds: [] },
            Input: [], Output: [], layout: {},
        };
        vi.stubGlobal('globalScope', scope);
        vi.stubGlobal('scopeList', {});
        fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
        useSynthesisStore().clearMessages();
    });

    afterEach(() => vi.unstubAllGlobals());

    test('sends one request and preserves progress during repeated submissions', async () => {
        const pending = deferred();
        fetchMock.mockReturnValue(pending.promise);
        generateVerilogCircuit('first');
        useSynthesisStore().addMessage('Existing progress');
        try {
            generateVerilogCircuit('first');
            generateVerilogCircuit('second');
            expect(fetchMock).toHaveBeenCalledTimes(1);
            expect(useSynthesisStore().messages.some(({ text }) => text === 'Existing progress')).toBe(true);
        } finally {
            pending.resolve(success());
            await vi.runAllTimersAsync();
        }
        expect(scope.initialize).toHaveBeenCalledTimes(1);
    });

    test('allows another submission after a successful response', async () => {
        const timerCount = vi.getTimerCount();
        fetchMock.mockResolvedValue(success());
        generateVerilogCircuit('first');
        await vi.runAllTimersAsync();
        generateVerilogCircuit('second');
        await vi.runAllTimersAsync();
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(scope.verilogMetadata.code).toBe('second');
        expect(vi.getTimerCount()).toBe(timerCount);
    });

    test('allows another submission after a failed response', async () => {
        fetchMock.mockResolvedValueOnce(new Response('', { status: 500 })).mockResolvedValueOnce(success());
        generateVerilogCircuit('first');
        await vi.runAllTimersAsync();
        generateVerilogCircuit('second');
        await vi.runAllTimersAsync();
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(scope.initialize).toHaveBeenCalledTimes(1);
    });

    test('also preserves one desktop synthesis and its progress messages', async () => {
        vi.mocked(isTauri).mockReturnValue(true);
        const pending = deferred();
        vi.mocked(synthesizeVerilog).mockReturnValue(pending.promise);
        generateVerilogCircuit('first');
        useSynthesisStore().addMessage('Desktop progress');
        try {
            generateVerilogCircuit('first');
            expect(synthesizeVerilog).toHaveBeenCalledTimes(1);
            expect(fetchMock).not.toHaveBeenCalled();
            expect(useSynthesisStore().messages.some(({ text }) => text === 'Desktop progress')).toBe(true);
        } finally {
            pending.resolve(await success().json());
            await vi.runAllTimersAsync();
        }
    });

    test.each(['network failure', 'non-JSON error'])('allows retry after a %s', async (failure) => {
        const timerCount = vi.getTimerCount();
        if (failure === 'network failure') {
            fetchMock.mockRejectedValueOnce(new TypeError('Connection lost'));
        } else {
            fetchMock.mockResolvedValueOnce(new Response('Not JSON', { status: 502 }));
        }
        fetchMock.mockResolvedValueOnce(success());
        await generateVerilogCircuit('first');
        expect(vi.getTimerCount()).toBe(timerCount);
        if (failure === 'non-JSON error') {
            expect(useSynthesisStore().messages.some(({ text }) => text.includes('non-JSON'))).toBe(true);
        }
        await generateVerilogCircuit('retry');
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(scope.verilogMetadata.code).toBe('retry');
        expect(vi.getTimerCount()).toBe(timerCount);
    });

    test('keeps the guard until an HTTP error body finishes processing', async () => {
        const body = deferred();
        const response = new Response('', { status: 422 });
        vi.spyOn(response, 'json').mockReturnValue(body.promise);
        fetchMock.mockResolvedValue(response);
        generateVerilogCircuit('first');
        await vi.advanceTimersByTimeAsync(0);
        try {
            generateVerilogCircuit('blocked');
            expect(fetchMock).toHaveBeenCalledTimes(1);
        } finally {
            body.resolve({ message: 'First compilation failed' });
            await vi.advanceTimersByTimeAsync(0);
        }
        expect(useSynthesisStore().messages.some(({ text }) => text === 'First compilation failed')).toBe(true);
        fetchMock.mockResolvedValue(success());
        generateVerilogCircuit('retry');
        await vi.advanceTimersByTimeAsync(0);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(scope.verilogMetadata.code).toBe('retry');
    });

    test('aborts a stalled fetch after 30 seconds and permits retry', async () => {
        const pending = deferred();
        let signal;
        fetchMock.mockImplementation((_url, options) => {
            signal = options.signal;
            return abortable(pending.promise, signal);
        });
        const first = generateVerilogCircuit('stalled');
        try {
            await vi.advanceTimersByTimeAsync(29999);
            generateVerilogCircuit('blocked');
            expect(fetchMock).toHaveBeenCalledTimes(1);
            await vi.advanceTimersByTimeAsync(1);
            expect(signal?.aborted).toBe(true);
            await first;
            expect(useSynthesisStore().messages.some(({ text }) => text.includes('timed out'))).toBe(true);
            fetchMock.mockResolvedValue(success());
            generateVerilogCircuit('retry');
            await vi.advanceTimersByTimeAsync(0);
            expect(fetchMock).toHaveBeenCalledTimes(2);
            expect(scope.initialize).toHaveBeenCalledTimes(1);
            expect(scope.verilogMetadata.code).toBe('retry');
            pending.resolve(success());
            await vi.advanceTimersByTimeAsync(0);
            expect(scope.initialize).toHaveBeenCalledTimes(1);
        } finally {
            pending.resolve(success());
            await vi.advanceTimersByTimeAsync(0);
        }
    });

    test.each([200, 422])('bounds a stalled %i response body and ignores its late result', async (status) => {
        const body = deferred();
        let signal;
        fetchMock.mockImplementation((_url, options) => {
            signal = options.signal;
            const response = new Response('', { status });
            vi.spyOn(response, 'json').mockImplementation(() => abortable(body.promise, signal));
            return Promise.resolve(response);
        });
        const first = generateVerilogCircuit('stalled');
        try {
            await vi.advanceTimersByTimeAsync(0);
            generateVerilogCircuit('blocked');
            expect(fetchMock).toHaveBeenCalledTimes(1);
            await vi.advanceTimersByTimeAsync(30000);
            expect(signal?.aborted).toBe(true);
            await first;
            expect(useSynthesisStore().messages.some(({ text }) => text.includes('timed out'))).toBe(true);
            fetchMock.mockResolvedValue(success());
            generateVerilogCircuit('retry');
            await vi.advanceTimersByTimeAsync(0);
            expect(fetchMock).toHaveBeenCalledTimes(2);
            body.resolve(status === 200 ? await success().json() : { message: 'Late error' });
            await vi.advanceTimersByTimeAsync(0);
            expect(scope.initialize).toHaveBeenCalledTimes(1);
            expect(scope.verilogMetadata.code).toBe('retry');
            expect(useSynthesisStore().messages.some(({ text }) => text === 'Late error')).toBe(false);
        } finally {
            body.resolve(status === 200 ? await success().json() : { message: 'Late error' });
            await vi.advanceTimersByTimeAsync(0);
        }
    });

    test('repeated Save Code clicks do not overwrite metadata during compilation', async () => {
        setupCodeMirrorEnvironment();
        const pending = deferred();
        fetchMock.mockReturnValue(pending.promise);
        editor.getValue.mockReturnValue('first');
        saveVerilogCode();
        editor.getValue.mockReturnValue('second');
        try {
            saveVerilogCode();
            expect(fetchMock).toHaveBeenCalledTimes(1);
            expect(scope.verilogMetadata.code).toBe('first');
        } finally {
            pending.resolve(success());
            await vi.runAllTimersAsync();
        }
    });
});
