<template>
  <div>
    <span>{{ propertyName }}</span>
    <div class="input-group">
      <div class="input-group-prepend">
        <button
          style="border: none; min-width: 2.5rem"
          class="btnDecrement"
          type="button"
          @click="decreaseValue()"
        >
          <strong>-</strong>
        </button>
      </div>
      <input
        :id="propertyInputId"
        ref="inputRef"
        style="text-align: center"
        class="objectPropertyAttribute form-control"
        :type="propertyValueType"
        :name="propertyInputName"
        :min="valueMin"
        :max="valueMax"
        :value="localValue"
        @change="onNativeChange"
      />
      <div class="input-group-append">
        <button
          style="border: none; min-width: 2.5rem"
          class="btnIncrement"
          type="button"
          @click="increaseValue()"
        >
          <strong>+</strong>
        </button>
      </div>
    </div>
  </div>
</template>

<script lang="ts" setup>
import { ref, watch } from 'vue'

const props = defineProps({
  propertyName: { type: String, default: 'Property Name' },
  propertyValue: { type: Number, default: 0 },
  propertyValueType: { type: String, default: 'number' },
  valueMin: { type: String, default: '0' },
  valueMax: { type: String, default: '100000000000000' },
  stepSize: { type: String, default: '1' },
  propertyInputName: { type: String, default: 'Property_Input_Name' },
  propertyInputId: { type: String, default: 'Property_Input_Id' },
})

const emit = defineEmits<{
  (e: 'update:propertyValue', value: number): void
  (e: 'change', value: number): void
}>()

const inputRef = ref<HTMLInputElement | null>(null)
const localValue = ref(props.propertyValue)

// Keep local value in sync when the prop changes externally
watch(() => props.propertyValue, (val) => {
  localValue.value = val
})

function clamp(value: number): number {
  const min = parseInt(props.valueMin, 10)
  const max = parseInt(props.valueMax, 10)
  return Math.min(Math.max(value, isNaN(min) ? -Infinity : min), isNaN(max) ? Infinity : max)
}

// Clock period and font size take fractions; every other numeric field is a whole number
const fractionalFields = ['changeClockTime', 'setFontSize']

let dispatching = false

function commitValue(value: number) {
  localValue.value = value
  emit('update:propertyValue', value)
  emit('change', value)
  // Dispatch a native change event so the legacy simulator listeners still fire
  if (inputRef.value) {
    inputRef.value.value = String(value)
    dispatching = true
    try {
      inputRef.value.dispatchEvent(new Event('change'))
    } finally {
      dispatching = false
    }
  }
}

function increaseValue() {
  const step = parseInt(props.stepSize, 10) || 1
  commitValue(clamp(localValue.value + step))
}

function decreaseValue() {
  const step = parseInt(props.stepSize, 10) || 1
  commitValue(clamp(localValue.value - step))
}

function onNativeChange(event: Event) {
  // Ignore the change event commitValue dispatches itself
  if (dispatching) return
  const input = event.target as HTMLInputElement
  // Parse like the legacy listener does (parseFloat, so "1e1" is 10)
  const raw = parseFloat(input.value)
  // The clock field rejects out-of-range input; invalid/empty input restores the last value everywhere
  const rejected = props.propertyInputId === 'clockTime' && clamp(raw) !== raw
  if (isNaN(raw) || rejected) {
    input.value = String(localValue.value)
    return
  }
  const value = clamp(fractionalFields.includes(props.propertyInputName) ? raw : Math.trunc(raw))
  // Let this same event carry the normalized value to the legacy listeners
  if (input.value !== String(value)) input.value = String(value)
  localValue.value = value
  emit('update:propertyValue', value)
  emit('change', value)
}
</script>

<style scoped>
/* Hide spinners for numeric input' */

input[type="number"]::-webkit-inner-spin-button,
input[type="number"]::-webkit-outer-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

input[type="number"] {
  -moz-appearance: textfield;
}
</style>
