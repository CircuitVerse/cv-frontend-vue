
<template>
    <p>
        <span>{{ $t('simulator.panel_body.project_property.project') }}</span>
        <input
            id="projname"
            type="text"
            autocomplete="off"
            name="setProjectName"
            v-model="projectStore.project.name"
            :oninput="projectStore.setProjectNameDefined"
            maxlength="60"
            @blur="onProjnameBlur"
        />
    </p>

    <p>
        <span>{{ $t('simulator.panel_body.project_property.circuit') }}</span>
        <input
            :ref="circnameInput"
            id="circname"
            :key="SimulatorState.activeCircuit?.id"
            class="objectPropertyAttribute"
            type="text"
            autocomplete="off"
            name="changeCircuitName"
            :value="circuitNameDraft"
            @input="circuitNameDraft = ($event.target as HTMLInputElement).value"
            @blur="onCircnameBlur"
        />
    </p>

    <InputGroups
        :property-name="$t('simulator.panel_body.project_property.clock_time')"
        :property-value="(simulationArea as any).timePeriod"
        property-value-type="number"
        value-min="50"
        step-size="10"
        property-input-name="changeClockTime"
        property-input-id="clockTime"
    />

    <p>
        <span>{{
            $t('simulator.panel_body.project_property.clock_enabled')
        }}</span>
        <label class="switch">
            <input
                type="checkbox"
                class="objectPropertyAttributeChecked"
                name="changeClockEnable"
                :checked="clockEnabled"
            />
            <span class="slider"></span
        ></label>
        <button
            type="button"
            class="panelButton btn btn-xs custom-btn--secondary"
            @click="circuitProperty.stepClockCycle"
            @keydown.space.stop
        >
            {{ $t('simulator.panel_body.project_property.step_clock') }}
        </button>
    </p>

    <p>
        <span>{{ $t('simulator.panel_body.project_property.lite_mode') }}</span>
        <label class="switch">
            <input
                type="checkbox"
                class="objectPropertyAttributeChecked"
                name="changeLightMode"
                :checked="propertiesPanelStore.lightMode"
            />
            <span class="slider"></span>
        </label>
    </p>

    <p>
        <button
            type="button"
            class="panelButton btn btn-xs custom-btn--primary"
            @click="() => {
                toggleLayoutMode()
                simulatorMobileStore.showPropertiesPanel = false
                simulatorMobileStore.showCircuits = 'layout-elements'
            }"
        >
            {{ $t('simulator.panel_body.project_property.edit_layout') }}
        </button>
        <button
            type="button"
            class="panelButton btn btn-xs custom-btn--tertiary"
            @click.stop="closeCircuit(SimulatorState.activeCircuit)"
        >
            {{ $t('simulator.panel_body.project_property.delete_circuit') }}
        </button>
    </p>
    <!-- <MessageBox
        v-model="SimulatorState.dialogBox.delete_circuit"
        :circuit-item="circuitToDelete"
        :button-list="buttonArray"
        :is-persistent="ifPersistentShow"
        :message-text="messageValue"
        @button-click="
            (selectedOption, circuitItem) =>
                dialogBoxConformation(selectedOption, circuitItem)
        "
    /> -->
    <!-- <DeleteCircuit /> -->
</template>

<script lang="ts" setup>
import { toggleLayoutMode } from '#/simulator/src/layoutMode'
// import {
//     deleteCurrentCircuit,
//     getDependenciesList,
//     scopeList,
// } from '#/simulator/src/circuit'
// import { showMessage } from '#/simulator/src/utils'
import { simulationArea } from '#/simulator/src/simulationArea'
import { clockEnabled } from '#/simulator/src/sequential'
import InputGroups from '#/components/Panels/Shared/InputGroups.vue'
// import MessageBox from '#/components/MessageBox/messageBox.vue'
// import { ref, Ref, onMounted, watch } from 'vue'
import { useState } from '#/store/SimulatorStore/state'
import { useProjectStore } from '#/store/projectStore'
// import DeleteCircuit from '#/components/helpers/deleteCircuit/DeleteCircuit.vue'
import { closeCircuit } from '#/components/helpers/deleteCircuit/DeleteCircuit.vue'
import { useSimulatorMobileStore } from '#/store/simulatorMobileStore'
import { usePropertiesPanelStore } from '#/store/propertiesPanelStore'
import { watch } from 'vue'
import { ref } from 'vue'
import { changeCircuitName, circuitProperty } from '#/simulator/src/circuit'

const projectStore = useProjectStore()
const SimulatorState = <SimulatorStateType>useState()
const circnameInput = ref<HTMLInputElement | null>(null)
const circuitNameDraft = ref(SimulatorState.activeCircuit?.name ?? '')
watch(
    () => SimulatorState.activeCircuit?.id,
    () => {
        circuitNameDraft.value = SimulatorState.activeCircuit?.name ?? ''
    }
)

watch(
    () => SimulatorState.activeCircuit?.name,
    () => {
        if (document.activeElement?.id !== 'circname') {
            circuitNameDraft.value = SimulatorState.activeCircuit?.name ?? ''
        }
    }
)

function onCircnameBlur() {
    if (!circuitNameDraft.value.trim()) {
        circuitNameDraft.value = 'Untitled'
        changeCircuitName('Untitled')
    }
}
const simulatorMobileStore = useSimulatorMobileStore()
const propertiesPanelStore = usePropertiesPanelStore()

function onProjnameBlur() {
    if (!(projectStore.project.name ?? '').trim()) {
        projectStore.project.name = 'Untitled'
    }
}

watch(() => SimulatorState.circuit_name_clickable, () => {
    setTimeout(() => {
        if (circnameInput.value && SimulatorState.circuit_name_clickable) {
            circnameInput.value.select()
        }
    }, 100)
})
// const circuitId: Ref<string | number> = ref(0)
// const circuitName: Ref<string> = ref('Untitled-Circuit')
// const ifPersistentShow: Ref<boolean> = ref(false)
// const messageValue: Ref<string> = ref('')
// const buttonArray: Ref<Array<buttonArrType>> = ref([
//     { text: '', emitOption: '' },
// ])
// const circuitToDelete: Ref<Object> = ref({})

type SimulatorStateType = {
    activeCircuit: {
        id: string | number
        name: string
    }
    circuit_list: Array<Object>
    dialogBox: {
        delete_circuit: boolean
    }
    circuit_name_clickable: boolean
}

// type CircuitItem = {
//     id: string | number
//     name: string
// }

// type buttonArrType = {
//     text: string
//     emitOption: string
// }

// onMounted(() => {
//     // checking if circuit or tab is switched
//     // setInterval(() => {
//     //     if (circuitId.value != globalScope.id) {
//     //         circuitName.value = SimulatorState.activeCircuit.name
//     //         circuitId.value = SimulatorState.activeCircuit.id
//     //     }
//     // }, 250)
//     watch(
//         () => SimulatorState.activeCircuit,
//         () => {
//             circuitName.value = SimulatorState.activeCircuit.name
//             circuitId.value = SimulatorState.activeCircuit.id
//         },
//         { deep: true }
//     )
// })

// function clearMessageBoxFields(): void {
//     SimulatorState.dialogBox.delete_circuit = false
//     ifPersistentShow.value = false
//     messageValue.value = ''
//     buttonArray.value = []
// }

// function closeCircuit(circuitItem: CircuitItem): void {
//     clearMessageBoxFields()
//     // check circuit count
//     if (SimulatorState.circuit_list.length <= 1) {
//         SimulatorState.dialogBox.delete_circuit = true
//         ifPersistentShow.value = false
//         messageValue.value =
//             'At least 2 circuits need to be there in order todelete a circuit.'
//         buttonArray.value = [
//             {
//                 text: 'Close',
//                 emitOption: 'dispMessage',
//             },
//         ]
//         return
//     }
//     clearMessageBoxFields()

//     let dependencies = getDependenciesList(circuitItem.id)
//     if (dependencies) {
//         dependencies = `\nThe following circuits are depending on '${
//             scopeList[circuitItem.id].name
//         }': [ ${dependencies} ].\n Delete subcircuits of ${
//             scopeList[circuitItem.id].name
//         } before trying to delete ${scopeList[circuitItem.id].name}`
//         SimulatorState.dialogBox.delete_circuit = true
//         ifPersistentShow.value = true
//         messageValue.value = dependencies
//         buttonArray.value = [
//             {
//                 text: 'OK',
//                 emitOption: 'dispMessage',
//             },
//         ]
//         return
//     }

//     clearMessageBoxFields()
//     SimulatorState.dialogBox.delete_circuit = true
//     ifPersistentShow.value = true
//     buttonArray.value = [
//         {
//             text: 'Continue',
//             emitOption: 'confirmDeletion',
//         },
//         {
//             text: 'Cancel',
//             emitOption: 'cancelDeletion',
//         },
//     ]
//     circuitToDelete.value = circuitItem
//     messageValue.value = `Are you sure want to close: ${
//         scopeList[circuitItem.id].name
//     }\nThis cannot be undone.`
// }

// function dialogBoxConformation(
//     selectedOption: string,
//     circuitItem: CircuitItem
// ): void {
//     SimulatorState.dialogBox.delete_circuit = false
//     if (selectedOption == 'confirmDeletion') {
//         deleteCurrentCircuit(circuitItem.id)
//     } else if (selectedOption == 'cancelDeletion') {
//         showMessage('Circuit was not closed')
//     }
// }
</script>

<style scoped>
.panelButton {
    width: 100%;
    margin-bottom: 5px;
}
</style>

<!-- TODO: add type to scopeList and fix clock timer and clock enable and lite mode (crashing with continuous resetup() calls) -->
