import { objectPropertyAttributeUpdate, prevPropertyObjSet } from '../src/ux'
import { simulationArea } from '../src/simulationArea'

vi.mock('codemirror', async (importOriginal) => ({
    ...(await importOriginal()),
    fromTextArea: vi.fn(() => ({ setValue: () => {} })),
}))
vi.mock('codemirror-editor-vue3', () => ({ defineSimpleMode: vi.fn() }))
vi.mock('../src/engine', async (importOriginal) => ({
    ...(await importOriginal()),
    scheduleUpdate: vi.fn(),
    updateCanvasSet: vi.fn(),
    updateSimulationSet: vi.fn(),
    wireToBeCheckedSet: vi.fn(),
}))

const field = (value) => ({
    type: 'number',
    name: 'newBitWidth',
    value,
    dataset: {},
})

describe('numeric property edit', () => {
    it('applies Bit Width to the element shown in the panel, not a newly selected one', () => {
        const input = { newBitWidth: vi.fn() }
        const newOutput = { newBitWidth: vi.fn() }
        prevPropertyObjSet(input) // panel still shows the Input
        simulationArea.lastSelected = newOutput // Output just dragged from palette
        objectPropertyAttributeUpdate.call(field('12'), { type: 'change' })
        expect(input.newBitWidth).toHaveBeenCalledWith(12)
        expect(newOutput.newBitWidth).not.toHaveBeenCalled()
    })

    it('re-targets the replacement element when a setter deletes its receiver', () => {
        const replacement = { newBitWidth: vi.fn() }
        const original = { deleted: false, newBitWidth: vi.fn() }
        original.newBitWidth.mockImplementation(() => {
            original.deleted = true
            simulationArea.lastSelected = replacement
        })
        prevPropertyObjSet(original)
        simulationArea.lastSelected = original
        objectPropertyAttributeUpdate.call(field('3'), { type: 'change' })
        objectPropertyAttributeUpdate.call(field('4'), { type: 'change' })
        expect(original.newBitWidth).toHaveBeenCalledTimes(1)
        expect(replacement.newBitWidth).toHaveBeenCalledWith(4)
    })
})