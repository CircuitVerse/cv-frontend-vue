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

const props = defineProps({
    obj: { type: Object, default: undefined },
})
const helplink = computed(() => {
	const link = props.obj?.helplink
	if (typeof link !== 'string') return undefined
	try {
		const url = new URL(link)
		return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined
	} catch {
		return undefined
	}
})
function helpButtonClick() {
	const link = helplink.value
	if (link) window.open(link, '_blank', 'noopener,noreferrer')
}
</script>
