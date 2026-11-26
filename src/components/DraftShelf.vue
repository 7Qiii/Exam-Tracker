<script setup>
import { computed, ref, watch } from "vue";
import { liveQuery } from "dexie";
import { useRoute } from "vue-router";
import { db } from "../services/storage";
import { deleteDraft } from "../services/formDrafts";
import { useTrackerStore } from "../stores/tracker";
import { openDrafts } from "../composables/useFormDraft";
import { useConfirm } from "../composables/useConfirm";

const store = useTrackerStore();
const route = useRoute();
const rows = ref([]);
const { confirm } = useConfirm();
watch(() => store.user?.id || "local", (account, _, onCleanup) => {
  rows.value = [];
  const sub = liveQuery(() => db.drafts.where("account").equals(account).toArray())
    .subscribe({ next: drafts => { rows.value = drafts; }, error: () => { rows.value = []; } });
  onCleanup(() => sub.unsubscribe());
}, { immediate: true });
const available = computed(() => rows.value.filter(row => {
  if (openDrafts.has(row.id)) return false;
  if (route.name === "draft") return row.id !== route.params.id;
  if (route.name === "dashboard") return true;
  if (route.name === "records") return row.kind === "record";
  if (route.name === "mistakes") return row.kind === "mistake";
  if (route.name === "record-detail") return row.sourceId === route.params.id || (row.kind === "record" && row.editId === route.params.id);
  return route.name === "mistake-detail" && row.kind === "mistake" && row.editId === route.params.id;
}).sort((a, b) => b.updatedAt - a.updatedAt));
function title(row) { return row.values.title || row.values.paperName || row.values.exerciseBookName || (row.kind === "record" ? "成绩草稿" : "错题草稿"); }
async function remove(row) {
  if (await confirm({ title: "删除这份草稿？", message: title(row), confirmText: "删除草稿" })) {
    try { await deleteDraft(row, store.user?.id || "local"); }
    catch { store.notify("草稿删除失败，请重试。", "error"); }
  }
}
</script>
<template>
  <aside v-if="available.length" class="draft-shelf" aria-label="未完成的录入">
    <div v-for="row in available" :key="row.id" class="draft-row">
      <span><strong>{{ title(row) }}</strong><small v-if="row.fileIds.length"> · {{ row.fileIds.length }} 张图</small></span>
      <RouterLink class="text-link" :to="{ name: 'draft', params: { id: row.id } }">继续上次录入</RouterLink>
      <button class="text-link" type="button" :aria-label="'删除草稿 ' + title(row)" @click="remove(row)">删除草稿</button>
    </div>
  </aside>
</template>
<style scoped>
.draft-shelf { margin-bottom: 12px; padding: 6px 12px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); max-height: 16rem; overflow: auto; }
.draft-row { display: flex; align-items: center; gap: 10px; padding: 6px 0; flex-wrap: wrap; }
.draft-row > span { flex: 1 1 9rem; overflow-wrap: anywhere; }
.draft-row small { color: var(--muted); }
.draft-row button { font-size: .8125rem; }
</style>
