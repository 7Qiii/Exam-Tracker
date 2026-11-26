<script setup>
import { computed, onMounted, ref } from "vue";
import ReviewedMistakes from "./ReviewedMistakes.vue";
import { studyStreak } from "../utils/studyActivity";
import { formatDuration } from "../utils/recordDisplay";
import { localDateKey as dateKey } from "../utils/dateRange";

const props = defineProps({
  activity: { type: Map, required: true },
  today: { type: String, required: true },
  days: { type: Number, default: 90 }
});

const wrapRef = ref(null);
const scrollRef = ref(null);
const active = ref(null);
const tipPos = ref({ x: 0, y: 0 });

const selectedKey = ref("");
const selected = computed(() => cells.value.find(cell => cell.key === selectedKey.value));

function levelOf(count) {
  if (count === 0) return 0;
  if (count === 1) return 1;
  if (count === 2) return 2;
  if (count <= 4) return 3;
  return 4;
}

const cells = computed(() => {
  const end = new Date(props.today + "T12:00:00");
  const start = new Date(end);
  start.setDate(start.getDate() - props.days + 1);
  const firstKey = dateKey(start);
  // 对齐到周一，保证每列都是完整的 7 天
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));

  const list = [];
  const cursor = new Date(start);
  while (cursor <= end) {
    const key = dateKey(cursor);
    const entry = key >= firstKey ? props.activity.get(key) : null;
    const count = entry ? entry.records + entry.mistakes + entry.reviews.length : 0;
    list.push({
      key,
      date: new Date(cursor),
      count,
      outside: key < firstKey,
      records: entry?.records || 0,
      mistakes: entry?.mistakes || 0,
      minutes: entry?.minutes || 0,
      reviews: entry?.reviews || [],
      level: levelOf(count)
    });
    cursor.setDate(cursor.getDate() + 1);
  }
  return list;
});

const columns = computed(() => {
  const result = [];
  cells.value.forEach((cell, index) => {
    const column = Math.floor(index / 7);
    if (!result[column]) result[column] = [];
    result[column].push(cell);
  });
  return result;
});

const monthLabels = computed(() => {
  const labels = [];
  columns.value.forEach((column) => {
    const first = column[0];
    if (!first) return;
    const month = first.date.getMonth() + 1;
    const last = labels[labels.length - 1];
    if (last && last.month === month) {
      last.span += 1;
      return;
    }
    labels.push({ month, label: `${month}月`, span: 1 });
  });
  return labels;
});

const activeDays = computed(() => cells.value.filter((cell) => cell.count > 0).length);

const streak = computed(() => studyStreak(props.activity, props.today));

const totalMinutes = computed(() =>
  cells.value.reduce((sum, cell) => sum + cell.minutes, 0)
);

function formatDate(date) {
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

/** 热力图里的空态文案是「未记录用时」，和仪表盘保持一致。 */
function formatMinutes(minutes) {
  return formatDuration(minutes, { emptyLabel: "未记录用时" });
}

function cellLabel(cell) {
  if (!cell.count) return `${formatDate(cell.date)} 没有学习记录`;
  return `${formatDate(cell.date)}：${cell.records} 条成绩、${cell.mistakes} 道新增错题，重做 ${cell.reviews.length} 题`;
}

function activate(cell, event) {
  active.value = cell;
  const wrap = wrapRef.value;
  const target = event?.currentTarget;
  if (!wrap || !target) return;
  const wrapRect = wrap.getBoundingClientRect();
  const cellRect = target.getBoundingClientRect();
  const rawX = cellRect.left - wrapRect.left + cellRect.width / 2;
  tipPos.value = {
    // 夹住左右边界，避免浮层被面板裁掉
    x: Math.min(Math.max(rawX, 64), Math.max(wrapRect.width - 64, 64)),
    y: cellRect.top - wrapRect.top
  };
}

function deactivate() {
  active.value = null;
}

onMounted(() => {
  // 最近的日子在右边，默认滚过去，省得用户手动拖
  const scroller = scrollRef.value;
  if (scroller) scroller.scrollLeft = scroller.scrollWidth;
});
</script>

<template>
  <section class="ds-section contribution-panel">
    <div class="ds-section-head">
      <div>
        <h2>学习贡献</h2>
        <span class="ds-section-meta">
          最近 {{ days }} 天 · 累计 {{ activeDays }} 个活跃日 · 记录用时 {{ formatMinutes(totalMinutes) }}
        </span>
      </div>
      <div class="ds-section-tools contribution-summary">
        <span><strong>{{ activeDays }}</strong> 活跃日</span>
        <span><strong>{{ streak }}</strong> 连续日</span>
      </div>
    </div>

    <div ref="wrapRef" class="ds-heatmap-wrap" @mouseleave="deactivate">
      <div class="heatmap-months" aria-hidden="true">
        <span class="heatmap-months-gutter"></span>
        <span
          v-for="(item, index) in monthLabels"
          :key="`${item.label}-${index}`"
          class="heatmap-month"
          :style="{ gridColumn: `span ${item.span}` }"
        >
          {{ item.label }}
        </span>
      </div>

      <div ref="scrollRef" class="heatmap-scroll">
        <div class="heatmap">
          <div class="heatmap-weekdays" aria-hidden="true">
            <span>一</span>
            <span></span>
            <span>三</span>
            <span></span>
            <span>五</span>
            <span></span>
            <span>日</span>
          </div>
          <div class="heatmap-columns">
            <div v-for="(column, index) in columns" :key="index" class="heatmap-column">
              <button
                v-for="cell in column"
                :key="cell.key"
                class="heatmap-cell"
                :class="[`level-${cell.level}`, { 'is-active': (selectedKey || active?.key) === cell.key, 'is-today': cell.key === today }]"
                type="button"
                :aria-label="cellLabel(cell)"
                :disabled="cell.outside"
                :aria-pressed="cell.key === selectedKey"
                @mouseenter="activate(cell, $event)"
                @focus="activate(cell, $event)"
                @click="selectedKey = cell.key; activate(cell, $event)"
                @blur="deactivate"
              />
            </div>
          </div>
        </div>
      </div>

      <div v-if="active" class="ds-tip heatmap-tip" :style="{ left: `${tipPos.x}px`, top: `${tipPos.y}px` }">
        <strong>{{ formatDate(active.date) }}</strong>
        <span v-if="active.count">成绩 {{ active.records }} 条 · 新增错题 {{ active.mistakes }} 道 · 重做 {{ active.reviews.length }} 题</span>
        <span v-else>没有学习记录</span>
        <span v-if="active.count">{{ formatMinutes(active.minutes) }}</span>
      </div>

      <div class="day-details" aria-live="polite">
        <template v-if="selected">
          <p><strong>{{ formatDate(selected.date) }}</strong> · {{ selected.records }} 条成绩 · {{ selected.mistakes }} 道新增错题 · 重做 {{ selected.reviews.length }} 题</p>
          <ReviewedMistakes :mistakes="selected.reviews" />
        </template>
        <p v-else>点按方格查看当天记录</p>
      </div>
    </div>

    <div class="heatmap-legend">
      <span>少</span>
      <i class="heatmap-cell level-0"></i>
      <i class="heatmap-cell level-1"></i>
      <i class="heatmap-cell level-2"></i>
      <i class="heatmap-cell level-3"></i>
      <i class="heatmap-cell level-4"></i>
      <span>多</span>
    </div>
  </section>
</template>

<style scoped>
.day-details { margin-top: 12px; font-size: .875rem; }
.day-details p { margin: 0; color: var(--muted); }
.heatmap-cell:disabled { visibility: hidden; }
</style>
