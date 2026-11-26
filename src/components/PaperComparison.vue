<script setup>
import { computed } from "vue";
import DsSection from "./ds/DsSection.vue";
import { formatDuration, normalizeDurationMinutes, recordTitle } from "../utils/recordDisplay";
import { hasScore, ratePercent } from "../utils/scoreStats";

const props = defineProps({
  current: { type: Object, required: true },
  previous: { type: Object, required: true },
  mistakes: { type: Array, required: true }
});
const differentTotals = computed(() => hasScore(props.current) && hasScore(props.previous) &&
  Number(props.current.fullScore) !== Number(props.previous.fullScore));
const papers = computed(() => [props.previous, props.current].map(record => ({
  record, mistakes: props.mistakes.filter(mistake => mistake.sourceRecordId === record.id)
})));
const scoreChange = computed(() => {
  const { current, previous } = props;
  if (!hasScore(current) || !hasScore(previous)) return "分数待补充";
  const difference = differentTotals.value
    ? (current.score / current.fullScore - previous.score / previous.fullScore) * 100
    : current.score - previous.score;
  const value = Math.round(difference * 10) / 10;
  const label = differentTotals.value ? "得分率" : "得分";
  return value ? label + (value > 0 ? "提高 " : "降低 ") + Math.abs(value) + (differentTotals.value ? " 个百分点" : " 分") : label + "持平";
});
const timeChange = computed(() => {
  const before = normalizeDurationMinutes(props.previous.durationMinutes);
  const after = normalizeDurationMinutes(props.current.durationMinutes);
  if (before === "" || after === "") return "用时待补充";
  const difference = after - before;
  return difference ? (difference > 0 ? "多用 " : "节省 ") + Math.abs(difference) + " 分钟" : "用时相同";
});
</script>

<template>
  <DsSection class="paper-comparison" title="同系列试卷对比">
    <p class="comparison-change"><strong>{{ scoreChange }}</strong><span>{{ timeChange }}</span></p>
    <div class="compare-papers">
      <article v-for="({ record, mistakes: linked }, index) in papers" :key="record.id">
        <small>{{ index ? '本套' : '对比卷' }}</small>
        <RouterLink v-if="!index" class="text-link" :to="{ name: 'record-detail', params: { id: record.id } }">{{ recordTitle(record) }}</RouterLink>
        <strong v-else>{{ recordTitle(record) }}</strong>
        <div class="compare-values">
          <span>{{ hasScore(record) ? record.score + ' / ' + record.fullScore + ' 分' : '未记录分数' }}</span>
          <span v-if="differentTotals">{{ ratePercent(record.score / record.fullScore) }}%</span>
          <span>{{ normalizeDurationMinutes(record.durationMinutes) === 0 ? "0 分钟" : formatDuration(record.durationMinutes, { emptyLabel: "未记录用时" }) }}</span>
        </div>
        <details v-if="linked.length" :key="record.id + index">
          <summary>关联错题 {{ linked.length }} 道</summary>
          <RouterLink v-for="mistake in linked" :key="mistake.id" class="text-link"
            :to="{ name: 'mistake-detail', params: { id: mistake.id } }">{{ mistake.title || '未命名错题' }}</RouterLink>
        </details>
        <small v-else>暂无关联错题</small>
      </article>
    </div>
  </DsSection>
</template>

<style scoped>
.comparison-change, .compare-values { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px 14px; }
.comparison-change { margin: 0 0 12px; }
.compare-papers { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.compare-papers article { min-width: 0; display: grid; align-content: start; gap: 7px; padding: 12px 14px; border: 1px solid var(--line); border-radius: 12px; overflow-wrap: anywhere; }
.compare-papers small, .compare-values { color: var(--muted); font-size: .84rem; }
.compare-papers article > a, .compare-papers details a { display: block; }
.compare-papers summary { width: fit-content; cursor: pointer; }
.compare-papers details a { padding: 6px 0; }
@media (max-width: 520px) { .compare-papers { grid-template-columns: 1fr; } }
</style>
