<script setup>
import { computed, ref } from "vue";
import { localDateKey } from "../utils/dateRange";

const props = defineProps({
  records: { type: Array, required: true },
  mistakes: { type: Array, required: true },
  today: { type: String, required: true },
  subjectId: { type: String, default: "" }
});
const selected = ref("");
const weekdays = ["日", "一", "二", "三", "四", "五", "六"];
const days = computed(() => {
  const entries = new Map();
  const cursor = new Date(props.today + "T12:00:00");
  cursor.setDate(cursor.getDate() - 6);
  for (let index = 0; index < 7; index += 1) {
    const key = localDateKey(cursor);
    entries.set(key, { key, weekday: weekdays[cursor.getDay()], records: 0, mistakes: 0 });
    cursor.setDate(cursor.getDate() + 1);
  }
  for (const [rows, field, counter] of [[props.records, "date", "records"], [props.mistakes, "createdAt", "mistakes"]]) {
    for (const row of rows) {
      if (props.subjectId && row.subjectId !== props.subjectId) continue;
      const day = entries.get(localDateKey(row[field]));
      if (day) day[counter] += 1;
    }
  }
  return [...entries.values()];
});
const peak = computed(() => Math.max(1, ...days.value.map((day) => day.records + day.mistakes)));
const active = computed(() => days.value.find((day) => day.key === selected.value) || days.value.at(-1));
</script>

<template>
  <figure class="study-week" aria-label="最近七天的学习记录">
    <figcaption><strong>近 7 天记录</strong><span>{{ active.key.slice(5).replace("-", "/") }}</span></figcaption>
    <div class="week-days" role="group" aria-label="选择日期">
      <button v-for="day in days" :key="day.key" type="button" :aria-pressed="day.key === active.key"
        :aria-label="`${day.key}，${day.records} 条成绩，${day.mistakes} 道错题`" @click="selected = day.key">
        <span class="week-track" aria-hidden="true">
          <i :class="{ empty: !day.records && !day.mistakes }" :style="{ height: `${(day.records + day.mistakes) / peak * 100}%` }"></i>
        </span>
        <span>{{ day.key === today ? "今" : day.weekday }}</span>
      </button>
    </div>
    <p aria-live="polite">{{ active.records }} 条成绩 · {{ active.mistakes }} 道新增错题</p>
  </figure>
</template>

<style scoped>
.study-week { margin: 0; padding: 16px 18px 12px; border: 1px solid #ffffff2b; border-radius: 18px; background: #ffffff0b; color: #f4f8eb; min-width: 0; }
figcaption { display: flex; align-items: center; justify-content: space-between; font-size: 13px; }
figcaption span, .study-week p { color: #cfdfd4; font-size: 12px; font-variant-numeric: tabular-nums; }
.study-week p { margin: 6px 0 0; text-align: end; }
.week-days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 2px; margin-top: 8px; }
.week-days button { display: grid; justify-items: center; gap: 4px; padding: 3px 0; border: 0; border-radius: 7px; background: transparent; color: #d0e2d7; font: inherit; font-size: 12px; cursor: pointer; }
.week-days button[aria-pressed="true"] { color: #e6f7bd; background: #ffffff12; font-weight: 700; }
.week-days button:focus-visible { outline: 2px solid #d6efaa; outline-offset: 1px; }
.week-track { height: 40px; width: 100%; display: flex; align-items: end; justify-content: center; }
.week-track i { width: min(43%, 17px); min-height: 3px; background: #91c6ac; border-radius: 5px 5px 2px 2px; }
button[aria-pressed="true"] i { background: #d5edaa; }
.week-track i.empty { min-height: 2px; opacity: .55; }
@media (hover: hover) { .week-days button:hover { background: #ffffff15; } }
</style>
