<template>
    <ModuleProperty
        v-if="!propertiesPanelStore.inLayoutMode || showElementProps"
        :panel-body-data="toRaw(propertiesPanelStore.propertiesPanelObj)"
        :panel-type="propertiesPanelStore.panelType"
        :panel-body-header="propertiesPanelStore.panelBodyHeader"
    />
    <LayoutProperty v-if="propertiesPanelStore.inLayoutMode" v-show="!showElementProps" />
</template>

<script lang="ts" setup>
import ModuleProperty from '#/components/Panels/PropertiesPanel/ModuleProperty/ModuleProperty.vue'
import LayoutProperty from '#/components/Panels/PropertiesPanel/LayoutProperty/LayoutProperty.vue'
import { computed, toRaw, onMounted, onUnmounted, watch } from 'vue'
import { showPropertiesPanel } from './PropertiesPanel';
import { usePropertiesPanelStore } from '#/store/propertiesPanelStore';
import { simulationArea } from '#/simulator/src/simulationArea'

const propertiesPanelStore = usePropertiesPanelStore();
const showElementProps = computed(
    () =>
        propertiesPanelStore.inLayoutMode &&
        propertiesPanelStore.panelType === 3 &&
        !!propertiesPanelStore.propertiesPanelObj?.canShowInSubcircuit
)

// The simulator mutates simulationArea.lastSelected imperatively (non-reactive),
// so we still need periodic sync. We use a minimal requestAnimationFrame loop
// instead of setInterval so it runs at display rate and stops when unmounted.
let rafId: number | null = null

function rafLoop() {
    showPropertiesPanel()
    rafId = requestAnimationFrame(rafLoop)
}

onMounted(() => {
    rafId = requestAnimationFrame(rafLoop)
})

onUnmounted(() => {
    if (rafId !== null) cancelAnimationFrame(rafId)
})
</script>