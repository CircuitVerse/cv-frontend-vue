<template>
    <v-dialog
        v-model="SimulatorState.dialogBox.insertsubcircuit_dialog"
        :persistent="false"
    >
        <v-card class="messageBoxContent">
            <v-card-text>
                <p class="dialogHeader">Insert Subcircuit</p>
                <v-btn
                    size="x-small"
                    icon
                    class="dialogClose"
                    @click="
                        SimulatorState.dialogBox.insertsubcircuit_dialog = false
                    "
                >
                    <v-icon>mdi-close</v-icon>
                </v-btn>
                <div
                    id="insertSubcircuitDialog"
                    class="subcircuitdialog"
                    title="Insert SubCircuit"
                >
                    <template
                        v-for="(value, scopeId) in scopeList"
                        :key="scopeId"
                    >
                        <label
                            v-if="availableSubCircuits(value)"
                            class="option custom-radio inline"
                        >
                            <input
                                type="radio"
                                name="subCircuitId"
                                :value="scopeId"
                            />
                            {{ value.name }}
                            <span></span>
                        </label>
                    </template>
                    <p v-if="flag">
                        Looks like there are no other circuits which doesn't
                        have this circuit as a dependency. Create a new one!
                    </p>
                </div>
            </v-card-text>
            <v-card-actions>
                <v-btn
                    v-if="!flag"
                    class="messageBtn"
                    block
                    @click="insertSubcircuit()"
                >
                    Insert SubCircuit
                </v-btn>
                <v-btn v-else class="messageBtn" block @click="newCircuit">
                    New Circuit +
                </v-btn>
            </v-card-actions>
        </v-card>
    </v-dialog>
</template>

<script lang="ts" setup>
import { onMounted, ref, watch } from '@vue/runtime-core'
import { useState } from '#/store/SimulatorStore/state'
import type Scope from '#/simulator/src/circuit'
import { createNewCircuitScope, scopeList } from '#/simulator/src/circuit'
import SubCircuit from '#/simulator/src/subcircuit'
import { simulationArea } from '#/simulator/src/simulationArea'
const SimulatorState = useState()
const flag = ref(true)
onMounted(() => {
    SimulatorState.dialogBox.insertsubcircuit_dialog = false
})

watch(
    () => SimulatorState.dialogBox.insertsubcircuit_dialog,
    (isOpen) => {
        if (isOpen) updateFlag()
    }
)

function updateFlag() {
    flag.value = !Object.values(scopeList).some((value) =>
        availableSubCircuits(value)
    )
}

function insertSubcircuit() {
    const checkedSubCircuit = document.querySelector(
        'input[name=subCircuitId]:checked'
    ) as HTMLInputElement
    if (!checkedSubCircuit?.value) return
    simulationArea.lastSelected = new SubCircuit(
        undefined,
        undefined,
        globalScope,
        checkedSubCircuit?.value
    )
    SimulatorState.dialogBox.insertsubcircuit_dialog = false
}

function availableSubCircuits(value: Scope) {
    return (
        !value.checkDependency(globalScope.id) &&
        value.isVisible() &&
        value !== globalScope
    )
}

function newCircuit() {
    createNewCircuitScope()
    SimulatorState.dialogBox.insertsubcircuit_dialog = false
}
</script>

<!-- 
	Some error on inserting empty circuit as subcircuit
	Some error on checking for rendering 
-->
