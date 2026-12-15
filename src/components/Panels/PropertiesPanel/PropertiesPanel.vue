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
import { computed, toRaw, onMounted } from 'vue'
import { showPropertiesPanel } from './PropertiesPanel';
import { usePropertiesPanelStore } from '#/store/propertiesPanelStore';

const propertiesPanelStore = usePropertiesPanelStore();
const showElementProps = computed(
    () =>
        propertiesPanelStore.inLayoutMode &&
        propertiesPanelStore.panelType === 3 &&
        !!propertiesPanelStore.propertiesPanelObj?.canShowInSubcircuit
)

onMounted(() => {
    // checks for which type of properties panel to show
    setInterval(showPropertiesPanel, 100)
})
</script>