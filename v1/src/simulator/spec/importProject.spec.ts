import { describe, test, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import vuetify from '#/plugins/vuetify'
import ImportProject from '#/components/DialogBox/ImportProject.vue'
import { useState } from '#/store/SimulatorStore/state'

const mockState = vi.hoisted(() => ({
    scopeList: {} as Record<
        string,
        { id: string; backups: string[]; history: string[] }
    >,
    loadMock: vi.fn(),
    generateSaveDataMock: vi.fn(async () =>
        JSON.stringify({
            name: 'current-project',
            timePeriod: 500,
            clockEnabled: true,
            projectId: 'proj-1',
            focussedCircuit: '1',
            orderedTabs: ['1'],
            scopes: [
                {
                    layout: {},
                    verilogMetadata: {},
                    allNodes: [],
                    id: '1',
                    name: 'Main',
                    restrictedCircuitElementsUsed: [],
                    nodes: [],
                },
            ],
        })
    ),
}))

vi.mock('#/simulator/src/circuit', () => ({
    get scopeList() {
        return mockState.scopeList
    },
}))

vi.mock('#/simulator/src/data/load', () => ({
    default: mockState.loadMock,
}))

vi.mock('#/simulator/src/data/save', () => ({
    generateSaveData: mockState.generateSaveDataMock,
}))

vi.mock('#/simulator/src/utils', () => ({
    escapeHtml: (str: string) => str,
}))

describe('ImportProject.vue undo/redo history preservation', () => {
    let currentFileContent = ''

    beforeEach(() => {
        setActivePinia(createPinia())
        mockState.loadMock.mockReset()
        mockState.generateSaveDataMock.mockClear()
        mockState.scopeList = {
            '1': {
                id: '1',
                backups: ['state0', 'state1', 'state2'],
                history: ['redo1'],
            },
        }
        vi.stubGlobal(
            'FileReader',
            class MockFileReader {
                result: string | null = null
                onload: (() => void) | null = null
                readAsText() {
                    this.result = currentFileContent
                    this.onload?.()
                }
            }
        )
    })

    function mountImportDialog(fileContent: string, fileName = 'test.cv') {
        currentFileContent = fileContent
        const simulatorState = useState()
        simulatorState.dialogBox.import_project_dialog = true

        const wrapper = mount(ImportProject, {
            global: {
                plugins: [vuetify],
                stubs: {
                    'v-dialog': {
                        template: '<div><slot /></div>',
                    },
                    'v-card': {
                        template: '<div><slot /></div>',
                    },
                    'v-text-field': {
                        template: '<div><slot /></div>',
                    },
                    'v-file-input': {
                        props: ['errorMessages', 'modelValue'],
                        template:
                            '<div class="fileInput" :data-error="errorMessages"></div>',
                    },
                    'v-card-actions': {
                        template: '<div><slot /></div>',
                    },
                    'v-btn': {
                        template: '<button type="button"><slot /></button>',
                    },
                    'v-icon': true,
                    'v-chip': true,
                },
            },
        })

        const file = new File([fileContent], fileName, {
            type: 'application/json',
        })
        ;(wrapper.vm as any).file = [file]

        return { wrapper, simulatorState }
    }

    test('preserves undo/redo history and skips load when JSON or schema is invalid', async () => {
        const { wrapper, simulatorState } = mountImportDialog(
            JSON.stringify({ invalid: true })
        )

        const importBtn = wrapper
            .findAll('button')
            .find((b) => b.text().includes('Import'))
        expect(importBtn).toBeDefined()
        await importBtn!.trigger('click')

        await vi.waitFor(() => {
            expect((wrapper.vm as any).errorMessage).toBe(
                'Invalid / Corrupt [ .cv ] file !'
            )
        })

        expect(mockState.loadMock).not.toHaveBeenCalled()
        expect(simulatorState.dialogBox.import_project_dialog).toBe(true)
        expect(mockState.scopeList['1'].backups).toEqual([
            'state0',
            'state1',
            'state2',
        ])
        expect(mockState.scopeList['1'].history).toEqual(['redo1'])
    })

    test('restores undo/redo history when schema passes but load throws on corrupt data', async () => {
        const corruptValidSchema = JSON.stringify({
            name: 'corrupt',
            timePeriod: 500,
            clockEnabled: true,
            projectId: 'proj-bad',
            focussedCircuit: '1',
            orderedTabs: ['1'],
            scopes: [
                {
                    layout: {},
                    verilogMetadata: {},
                    allNodes: [],
                    id: '1',
                    name: 'Main',
                    restrictedCircuitElementsUsed: [],
                    nodes: [],
                },
            ],
        })

        mockState.loadMock
            .mockImplementationOnce(() => {
                // Simulate load() resetting scopeList before failing
                mockState.scopeList = {}
                throw new Error('Corrupt circuit element')
            })
            .mockImplementationOnce(() => {
                // Simulate fallback load(backUp) creating fresh scope with empty history
                mockState.scopeList = {
                    '1': {
                        id: '1',
                        backups: ['fresh-backup-only'],
                        history: [],
                    },
                }
            })

        const { wrapper, simulatorState } = mountImportDialog(corruptValidSchema)

        const importBtn = wrapper
            .findAll('button')
            .find((b) => b.text().includes('Import'))
        await importBtn!.trigger('click')

        await vi.waitFor(() => {
            expect((wrapper.vm as any).errorMessage).toBe(
                'Invalid / Corrupt [ .cv ] file !'
            )
        })

        expect(mockState.loadMock).toHaveBeenCalledTimes(2)
        expect(simulatorState.dialogBox.import_project_dialog).toBe(true)
        expect(mockState.scopeList['1'].backups).toEqual([
            'state0',
            'state1',
            'state2',
        ])
        expect(mockState.scopeList['1'].history).toEqual(['redo1'])
    })

    test('closes dialog and clears error on valid project import', async () => {
        const validProject = JSON.stringify({
            name: 'valid-project',
            timePeriod: 500,
            clockEnabled: true,
            projectId: 'proj-2',
            focussedCircuit: '1',
            orderedTabs: ['1'],
            scopes: [
                {
                    layout: {},
                    verilogMetadata: {},
                    allNodes: [],
                    id: '1',
                    name: 'Main',
                    restrictedCircuitElementsUsed: [],
                    nodes: [],
                },
            ],
        })

        const { wrapper, simulatorState } = mountImportDialog(validProject)

        const importBtn = wrapper
            .findAll('button')
            .find((b) => b.text().includes('Import'))
        await importBtn!.trigger('click')

        await vi.waitFor(() => {
            expect(simulatorState.dialogBox.import_project_dialog).toBe(false)
        })

        expect(mockState.loadMock).toHaveBeenCalledTimes(1)
        expect((wrapper.vm as any).errorMessage).toBe('')
    })
})
