import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import InputGroups from './InputGroups.vue'

describe('InputGroups clock field', () => {
    it.each(['2147483648', '40', ''])(
        'restores the last value after rejecting "%s"',
        async (typed) => {
            const wrapper = mount(InputGroups, {
                props: {
                    propertyName: 'Clock Time (ms):',
                    propertyValue: 800,
                    propertyValueType: 'number',
                    propertyInputId: 'clockTime',
                    valueMin: '50',
                    valueMax: '2147483647',
                },
            })
            const input = wrapper.find('input')

            input.element.value = typed
            await input.trigger('change')

            expect(input.element.value).toBe('800')
        }
    )
})