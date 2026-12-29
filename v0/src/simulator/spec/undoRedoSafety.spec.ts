import { describe, test, expect, vi, beforeEach } from 'vitest'

const mockState = vi.hoisted(() => ({
    scopeList: {} as Record<string, any>,
    loadScopeMock: vi.fn(),
    forceResetNodesSetMock: vi.fn(),
    updateRestrictedElementsInScopeMock: vi.fn(),
    layoutMode: false,
}))

vi.mock('#/simulator/src/layoutMode', () => ({
    layoutModeGet: () => mockState.layoutMode,
}))

vi.mock('#/simulator/src/circuit', () => {
    class MockScope {
        name: string
        id: string | number = '1'
        backups: string[] = []
        history: string[] = []
        ox = 0
        oy = 0
        scale = 1
        testbenchData: any = undefined
        constructor(name = 'Main') {
            this.name = name
        }
    }
    return {
        default: MockScope,
        get scopeList() {
            return mockState.scopeList
        },
    }
})

vi.mock('#/simulator/src/data/load', () => ({
    loadScope: mockState.loadScopeMock,
}))

vi.mock('#/simulator/src/restrictedElementDiv', () => ({
    updateRestrictedElementsInScope:
        mockState.updateRestrictedElementsInScopeMock,
}))

vi.mock('#/simulator/src/engine', () => ({
    forceResetNodesSet: mockState.forceResetNodesSetMock,
}))

import undo from '#/simulator/src/data/undo'
import redo from '#/simulator/src/data/redo'

describe('undo/redo failure safety (v0)', () => {
    let scope: any

    beforeEach(() => {
        mockState.loadScopeMock.mockReset()
        mockState.forceResetNodesSetMock.mockReset()
        mockState.updateRestrictedElementsInScopeMock.mockReset()
        mockState.layoutMode = false

        scope = {
            id: '1',
            name: 'Main',
            ox: 120,
            oy: -85,
            scale: 1.5,
            backups: [JSON.stringify({ state: 0 }), JSON.stringify({ state: 1 })],
            history: [JSON.stringify({ state: 2 })],
            testbenchData: { ok: true },
        }
        mockState.scopeList = { '1': scope }
        ;(globalThis as any).globalScope = scope
        ;(globalThis as any).loading = false
    })

    test('undo preserves backups, history, viewport pan, and loading=false when backup JSON is invalid', () => {
        const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        scope.backups = ['{invalid json', JSON.stringify({ state: 1 })]

        undo(scope)

        expect(scope.backups).toEqual([
            '{invalid json',
            JSON.stringify({ state: 1 }),
        ])
        expect(scope.history).toEqual([JSON.stringify({ state: 2 })])
        expect((globalThis as any).globalScope).toBe(scope)
        expect(scope.ox).toBe(120)
        expect(scope.oy).toBe(-85)
        expect(scope.scale).toBe(1.5)
        expect((globalThis as any).loading).toBe(false)
        expect(mockState.forceResetNodesSetMock).not.toHaveBeenCalled()
        consoleSpy.mockRestore()
    })

    test('undo preserves stacks and viewport when loadScope throws', () => {
        const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        mockState.loadScopeMock.mockImplementationOnce(() => {
            throw new Error('Corrupt scope data')
        })

        undo(scope)

        expect(scope.backups).toEqual([
            JSON.stringify({ state: 0 }),
            JSON.stringify({ state: 1 }),
        ])
        expect(scope.history).toEqual([JSON.stringify({ state: 2 })])
        expect(scope.ox).toBe(120)
        expect(scope.oy).toBe(-85)
        expect(scope.scale).toBe(1.5)
        expect((globalThis as any).loading).toBe(false)
        consoleSpy.mockRestore()
    })

    test('redo catches invalid JSON and preserves history, backups, viewport, and loading=false', () => {
        const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        scope.history = ['{invalid redo json']

        expect(() => redo(scope)).not.toThrow()

        expect(scope.history).toEqual(['{invalid redo json'])
        expect(scope.backups).toEqual([
            JSON.stringify({ state: 0 }),
            JSON.stringify({ state: 1 }),
        ])
        expect((globalThis as any).globalScope).toBe(scope)
        expect(scope.ox).toBe(120)
        expect(scope.oy).toBe(-85)
        expect(scope.scale).toBe(1.5)
        expect((globalThis as any).loading).toBe(false)
        expect(mockState.forceResetNodesSetMock).not.toHaveBeenCalled()
        consoleSpy.mockRestore()
    })

    test('redo catches loadScope error and preserves stacks and viewport', () => {
        const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        mockState.loadScopeMock.mockImplementationOnce(() => {
            throw new Error('Corrupt redo scope')
        })

        expect(() => redo(scope)).not.toThrow()

        expect(scope.history).toEqual([JSON.stringify({ state: 2 })])
        expect(scope.backups).toEqual([
            JSON.stringify({ state: 0 }),
            JSON.stringify({ state: 1 }),
        ])
        expect(scope.ox).toBe(120)
        expect(scope.oy).toBe(-85)
        expect(scope.scale).toBe(1.5)
        expect((globalThis as any).loading).toBe(false)
        consoleSpy.mockRestore()
    })

    test('undo and redo succeed and update stacks and viewport on valid data', () => {
        undo(scope)

        expect(scope.backups).toEqual([JSON.stringify({ state: 0 })])
        expect(scope.history).toEqual([
            JSON.stringify({ state: 2 }),
            JSON.stringify({ state: 1 }),
        ])
        expect((globalThis as any).globalScope.ox).toBe(120)
        expect((globalThis as any).globalScope.oy).toBe(-85)
        expect((globalThis as any).globalScope.scale).toBe(1.5)
        expect((globalThis as any).loading).toBe(false)

        redo((globalThis as any).globalScope)

        expect((globalThis as any).globalScope.backups).toEqual([
            JSON.stringify({ state: 0 }),
            JSON.stringify({ state: 1 }),
        ])
        expect((globalThis as any).globalScope.history).toEqual([
            JSON.stringify({ state: 2 }),
        ])
        expect((globalThis as any).globalScope.ox).toBe(120)
        expect((globalThis as any).globalScope.oy).toBe(-85)
        expect((globalThis as any).loading).toBe(false)
    })
})
