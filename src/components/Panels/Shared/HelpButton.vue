<template>
	<p v-if="helplink" class="btn-parent">
		<button 
			id="HelpButton" 
			class="btn btn-primary btn-xs" 
			type="button" 
			@click="helpButtonClick"
		>
			&#9432; Help
		</button>
	</p>
</template>

<script lang="ts" setup>
import { isTauri } from '@tauri-apps/api/core'
import { WebviewWindow } from '@tauri-apps/api/webviewWindow'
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

async function helpButtonClick() {
	const link = helplink.value
	if (!link) return
	
	if (await isTauri()) {
		try {
			const helpWindow = new WebviewWindow(`help-${Date.now()}`, {
				url: link,
				title: 'Help - CircuitVerse',
				width: 1000,
				height: 700
			})
			await helpWindow.once('tauri://error', () => {
				window.open(link, '_blank', 'noopener,noreferrer')
			})
		} catch {
			// Fallback to browser if WebviewWindow fails
			window.open(link, '_blank', 'noopener,noreferrer')
		}
	} else {
		window.open(link, '_blank', 'noopener,noreferrer')
	}
}
</script>
