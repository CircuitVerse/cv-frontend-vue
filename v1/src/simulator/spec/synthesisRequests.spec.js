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
        fetchMock.mockResolvedValue(success());
        generateVerilogCircuit('first');
        await vi.runAllTimersAsync();
        generateVerilogCircuit('second');
        await vi.runAllTimersAsync();
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(scope.verilogMetadata.code).toBe('second');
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
