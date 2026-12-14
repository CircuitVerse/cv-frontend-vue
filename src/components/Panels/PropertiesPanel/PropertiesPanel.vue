<template>
    <ModuleProperty
        v-if="!propertiesPanelStore.inLayoutMode || propertiesPanelStore.panelType == 3"
        :panel-body-data="toRaw(propertiesPanelStore.propertiesPanelObj)"
        :panel-type="propertiesPanelStore.panelType"
        :panel-body-header="propertiesPanelStore.panelBodyHeader"
    />
    <LayoutProperty v-if="propertiesPanelStore.inLayoutMode" v-show = "propertiesPanelStore.panelType !== 3" />
</template>

<script lang="ts" setup>
import ModuleProperty from '#/components/Panels/PropertiesPanel/ModuleProperty/ModuleProperty.vue'
import LayoutProperty from '#/components/Panels/PropertiesPanel/LayoutProperty/LayoutProperty.vue'
import { toRaw, onMounted } from 'vue'
import { showPropertiesPanel } from './PropertiesPanel';
import { usePropertiesPanelStore } from '#/store/propertiesPanelStore';
import { setupPanelListeners } from '#/simulator/src/ux';

const propertiesPanelStore = usePropertiesPanelStore();

onMounted(() => {
    // checks for which type of properties panel to show
    setInterval(showPropertiesPanel, 100)
    setupPanelListeners('#moduleProperty')
})
</script>

<style scoped>
.moduleProperty.below-layout-dialog {
    top: calc(var(--tabs-height, 30px) + 420px);
}
</style>