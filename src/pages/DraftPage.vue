<script setup>
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { readDraft } from "../services/formDrafts";
import { useTrackerStore } from "../stores/tracker";
import MistakeForm from "../components/MistakeForm.vue";
import RecordForm from "../components/RecordForm.vue";
import DsSection from "../components/ds/DsSection.vue";

const store = useTrackerStore();
const route = useRoute();
const router = useRouter();
const draft = ref(null);
const status = ref("");
watch([() => route.params.id, () => store.user?.id || "local"], async ([id, account], _, onCleanup) => {
  let active = true;
  onCleanup(() => { active = false; });
  draft.value = null;
  status.value = "正在读取草稿…";
  try {
    const row = await readDraft(id, account);
    if (!active) return;
    draft.value = row;
    status.value = row ? "" : "这份草稿已保存或删除。";
  } catch { if (active) status.value = "草稿读取失败，请重新打开。"; }
}, { immediate: true });
const target = computed(() => draft.value?.kind === "record" ? store.recordMap.get(draft.value?.editId)
  : store.mistakes.find(item => item.id === draft.value?.editId));
function done() {
  const row = draft.value;
  router.replace(row.sourceId && store.recordMap.has(row.sourceId)
    ? { name: "record-detail", params: { id: row.sourceId } } : { name: row.kind === "record" ? "records" : "mistakes" });
}
</script>
<template>
  <div class="page-stack">
    <RouterLink class="text-link" to="/">返回首页</RouterLink>
    <DsSection title="继续上次录入">
      <p v-if="status" role="status">{{ status }}</p>
      <p v-if="draft?.editId && !target">原记录已删除。你可以将这份草稿保存为新记录。</p>
      <RecordForm v-if="draft?.kind === 'record'" :key="draft.id" :record="target" :initial-draft="draft" @saved="done" />
      <MistakeForm v-else-if="draft" :key="draft.id" :mistake="target" :source-record-id="store.recordMap.has(draft.sourceId) ? draft.sourceId : ''" :initial-draft="draft" @saved="done" />
    </DsSection>
  </div>
</template>
