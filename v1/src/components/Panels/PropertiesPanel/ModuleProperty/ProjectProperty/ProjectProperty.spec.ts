import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import ProjectProperty from './ProjectProperty.vue'
import { simulationArea } from '#/simulator/src/simulationArea'

vi.mock('#/simulator/src/utils', () => ({ clockTick: vi.fn() }))
vi.mock('#/simulator/src/layoutMode', () => ({ toggleLayoutMode: vi.fn() }))
vi.mock('#/simulator/src/sequential', () => ({ clockEnabled: true }))
vi.mock('#/simulator/src/circuit', () => ({ changeCircuitName: vi.fn() }))
vi.mock('#/components/helpers/deleteCircuit/DeleteCircuit.vue', () => ({ closeCircuit: vi.fn() }))
vi.mock('#/store/SimulatorStore/state', () => ({
    useState: () => ({ activeCircuit: { id: 1, name: 'Main' } }),
}))
vi.mock('#/store/projectStore', () => ({
    useProjectStore: () => ({ project: { name: 'Test' } }),
}))
vi.mock('#/store/simulatorMobileStore', () => ({ useSimulatorMobileStore: () => ({}) }))
vi.mock('#/store/propertiesPanelStore', () => ({ usePropertiesPanelStore: () => ({}) }))

const mountPanel = () => {
    const wrapper = mount(ProjectProperty, {
        global: { mocks: { $t: (key: string) => key } },
    })
    return wrapper.find<HTMLInputElement>('#clockTime')
}

describe('Clock Time field', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        simulationArea.changeClockTime(800)
    })

    it('shows an external clock change', async () => {
        const input = mountPanel()

        simulationArea.changeClockTime(1300)
        await nextTick()

        expect(input.element.value).toBe('1300')
    })

    it.each(['', '40', '2147483648'])('restores 800 after rejecting "%s"', async (typed) => {
        const input = mountPanel()

        input.element.value = typed
        await input.trigger('change')

        expect(input.element.value).toBe('800')
    })
})