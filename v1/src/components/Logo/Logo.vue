<template>
    <a href="/">
        <span :class="cvlogo"></span>
    </a>
</template>

<script setup lang="ts">
 withDefaults(defineProps<{
  cvlogo?: string
}>(), {
  cvlogo: 'logo'
})
</script>

<style scoped>
/* @import url('./Logo.css'); */
</style>

