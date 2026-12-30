<template>
	<p v-if="helplink" class="btn-parent">
		<button 
			id="HelpButton" 
			class="btn btn-primary btn-xs" type="button" 
			@click="helpButtonClick"
		>
			&#9432 Help
		</button>
	</p>
</template>

<script lang="ts" setup>
import { computed } from 'vue'
import { getHelpLink } from '../../../utils/helpLink'

const props = defineProps({
    obj: { type: Object, default: undefined },
})
const helplink = computed(() => getHelpLink(props.obj?.helplink))
function helpButtonClick() {
	const link = helplink.value
	if (link) window.open(link, '_blank', 'noopener,noreferrer')
}
</script>
