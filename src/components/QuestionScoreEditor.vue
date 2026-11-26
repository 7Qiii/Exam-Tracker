<script setup>
import { computed, ref, watch } from "vue";
import { useTrackerStore } from "../stores/tracker";
import { questionKey, questionScores } from "../utils/questionScores";
import { recordTitle } from "../utils/recordDisplay";

const props = defineProps({ record: { type: Object, required: true } });
const store = useTrackerStore();
const sourceId = ref("");
const question = ref("");
const original = ref("");
const score = ref("");
const expected = ref(null);
const message = ref("");
const error = ref("");
const busy = ref(false);
const sources = computed(() => props.record.recordType === "composite"
  ? store.compositeSourcesForRecord(props.record).map(row => store.recordMap.get(row.id)).filter(row => row && row.recordType !== "composite") : []);
const target = computed(() => props.record.recordType === "composite" ? sources.value.find(row => row.id === sourceId.value) : props.record);
const entries = computed(() => questionScores(target.value));
const known = computed(() => entries.value.find(row => row.question === questionKey(question.value)));
watch(() => props.record.id, () => { sourceId.value = ""; }, { immediate: true });
watch(() => target.value?.id, () => { question.value = ""; original.value = ""; score.value = ""; error.value = ""; message.value = ""; });
watch(question, () => {
  original.value = known.value?.score ?? "";
  expected.value = target.value?.score;
  score.value = "";
  error.value = "";
  message.value = "";
});
const preview = computed(() => {
  if (!target.value || original.value === "" || score.value === "") return "";
  const total = Math.round((Number(expected.value) - Number(original.value) + Number(score.value)) * 100) / 100;
  return Number.isFinite(total) ? "卷面 " + expected.value + " → " + total + " / " + target.value.fullScore : "";
});
async function save() {
  if (busy.value || !target.value) return;
  busy.value = true; error.value = ""; message.value = "";
  try {
    await store.correctQuestionScore(target.value.id, { question: question.value, original: original.value, score: score.value, expectedTotal: expected.value });
    original.value = known.value?.score ?? score.value;
    expected.value = target.value.score;
    score.value = "";
    message.value = "已保存 · 卷面 " + target.value.score + " / " + target.value.fullScore;
  } catch (err) {
    error.value = err.message || "改分失败，请重试。";
    expected.value = target.value?.score;
    if (known.value) original.value = known.value.score;
  } finally { busy.value = false; }
}
</script>
<template>
  <details class="ds-section question-score-editor">
    <summary>按题改分</summary>
    <form @submit.prevent="save">
      <label v-if="record.recordType === 'composite'">分项成绩
        <select v-model="sourceId" required><option value="">选择原始分项</option>
          <option v-for="row in sources" :key="row.id" :value="row.id">{{ recordTitle(row) }}</option>
        </select>
      </label>
      <p v-if="record.recordType === 'composite' && !sources.length">这条合成成绩没有可编辑的原始分项。</p>
      <template v-if="target">
        <div class="question-score-fields">
          <label>题号<input v-model="question" maxlength="40" placeholder="如 22 或 22(1)" required /></label>
          <label>原得分<input v-model="original" type="number" inputmode="decimal" min="0" step="0.01" :readonly="Boolean(known)" required /></label>
          <label>复核得分<input v-model="score" type="number" inputmode="decimal" min="0" step="0.01" required /></label>
        </div>
        <p v-if="preview">{{ preview }}</p>
        <p v-if="error" class="danger-text" role="alert">{{ error }}</p>
        <p v-if="message" role="status">{{ message }}</p>
        <button type="submit" class="secondary-button" :disabled="busy">{{ busy ? "保存中…" : "保存改分" }}</button>
        <div v-if="entries.length" class="adjusted-questions" aria-label="已复核的题目">
          <button v-for="item in entries" :key="item.question" type="button" class="text-link" @click="question = item.question">第 {{ item.question }} 题 · {{ item.original }} → {{ item.score }} 分</button>
        </div>
      </template>
    </form>
  </details>
</template>
<style scoped>
summary { width: fit-content; cursor: pointer; font-weight: 650; padding: 4px 0; }
form { display: grid; gap: 10px; margin-top: 12px; }
form > button { justify-self: start; }
form p { margin: 0; }
.question-score-fields { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.question-score-fields input { width: 100%; min-width: 0; }
.adjusted-questions { display: flex; flex-wrap: wrap; gap: 8px; }
</style>
