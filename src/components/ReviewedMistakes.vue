<script setup>
defineProps({ mistakes: { type: Array, required: true } });
</script>

<template>
  <ul v-if="mistakes.length" class="reviewed-mistakes" aria-label="当天重做的错题">
    <li v-for="mistake in mistakes" :key="mistake.id">
      <RouterLink :to="{ name: 'mistake-detail', params: { id: mistake.id } }">{{ mistake.title || '未命名错题' }}</RouterLink>
    </li>
  </ul>
</template>

<style scoped>
.reviewed-mistakes { margin: 8px 0 0; padding: 0; list-style: none; max-height: 12rem; overflow: auto; }
.reviewed-mistakes a { display: block; padding: 6px 2px; color: inherit; text-decoration: underline; text-underline-offset: 3px; overflow-wrap: anywhere; }
</style>
