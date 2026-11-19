<script setup>
/**
 * 首页 / 数据面板。
 *
 * 结构：欢迎区（问候语 + 记录成绩/复习错题）→ 顶部筛选 → 核心指标
 *      → 快速录入（点按钮才展开）→ 最近成绩 → 分数趋势
 *      → 提醒 + 快捷入口 → 学习贡献（默认收起）→ 脚注
 *
 * 两条自我约束：
 * 1. 不编数据。所有数字都来自 store 里真实的成绩 / 错题 / 备份时间，
 *    推导不出来就不显示，不用假占位撑版面。
 * 2. 顶部筛选（科目 + 时间范围）作用于整页，下面的模块共享同一个口径。
 *
 * 首页只承担两件事：看清最近成绩、拿到常用入口。其余内容能收就收、
 * 能挪就挪（科目掌握度在 /subjects，完整列表在 /records）。
 */
import { computed, ref, watch } from "vue";
import { RouterLink } from "vue-router";
import {
  ArrowUpRight,
  BookOpenCheck,
  CalendarDays,
  ChartLine,
  ClipboardList,
  ClipboardPlus,
  Database,
  FileSpreadsheet,
  Flame,
  FolderCog,
  Target,
  Timer,
  Upload
} from "@lucide/vue";
import ContributionHeatmap from "../components/ContributionHeatmap.vue";
import StudyWeek from "../components/StudyWeek.vue";
import BackupImportControl from "../components/BackupImportControl.vue";
import RecordForm from "../components/RecordForm.vue";
import ScoreCharts from "../components/ScoreCharts.vue";
import { exportRecordsToExcel } from "../services/excelExport";
import DsEmptyState from "../components/ds/DsEmptyState.vue";
import DsRecordCard from "../components/ds/DsRecordCard.vue";
import DsSection from "../components/ds/DsSection.vue";
import DsStatCard from "../components/ds/DsStatCard.vue";
import { confirmDiscardChanges } from "../composables/useUnsavedChanges";
import { useTrackerStore } from "../stores/tracker";
import { useLocalDay } from "../composables/useLocalDay";
import { isReviewDue } from "../utils/mistakeReview";
import { formatDuration } from "../utils/recordDisplay";
import { isInDateRange, localDateKey } from "../utils/dateRange";
import { downloadBackup } from "../utils/downloadBackup";

const store = useTrackerStore();

/** 首页的空态文案是「未记录用时」，比列表里的「未记录」更完整，这里统一指定。 */
function formatStudyDuration(minutes) {
  return formatDuration(minutes, { emptyLabel: "未记录用时" });
}

const FILTER_KEY = "exam-tracker-dashboard-filter";
const rangeOptions = [
  { value: 30, label: "近 30 天" },
  { value: 90, label: "近 90 天" },
  { value: 180, label: "近半年" },
  { value: 0, label: "全部" }
];

function readFilter() {
  try {
    const raw = JSON.parse(localStorage.getItem(FILTER_KEY) || "{}");
    return {
      subjectId: typeof raw.subjectId === "string" ? raw.subjectId : "",
      rangeDays: rangeOptions.some((item) => item.value === raw.rangeDays) ? raw.rangeDays : 90
    };
  } catch {
    return { subjectId: "", rangeDays: 90 };
  }
}

const initialFilter = readFilter();
const selectedSubject = ref(initialFilter.subjectId);
const rangeDays = ref(initialFilter.rangeDays);
const showRecordForm = ref(false);

/**
 * 收起 / 关闭录入表单前先问一句。
 *
 * 这个表单是可折叠的（`v-if`），收起来组件就被销毁，填过的内容一起没。
 * 实测过：填到一半点「收起录入」、点 section 的关闭按钮，两条路径以前都是
 * **静默丢弃**，连个提示都没有。只有「正在关」的时候才拦，打开不用问。
 */
async function toggleRecordForm() {
  if (showRecordForm.value && !(await confirmDiscardChanges())) return;
  showRecordForm.value = !showRecordForm.value;
}

async function closeRecordForm() {
  if (!(await confirmDiscardChanges())) return;
  showRecordForm.value = false;
}

watch([selectedSubject, rangeDays], () => {
  localStorage.setItem(FILTER_KEY, JSON.stringify({ subjectId: selectedSubject.value, rangeDays: rangeDays.value }));
});

const hasFilter = computed(() => Boolean(selectedSubject.value) || rangeDays.value !== 90);

function clearFilter() {
  selectedSubject.value = "";
  rangeDays.value = 90;
}

/* ------------------------------------------------------------------ *
 * 时间口径
 * ------------------------------------------------------------------ */

const todayKey = useLocalDay();
const dueCount = computed(() => store.mistakes.filter((item) =>
  (!selectedSubject.value || item.subjectId === selectedSubject.value) && isReviewDue(item, todayKey.value)
).length);
const reviewLink = computed(() => ({ name: "mistakes", query: {
  ...(selectedSubject.value && { subject: selectedSubject.value }),
  ...(dueCount.value && { review: "due" })
} }));

function inRange(dateString) {
  return isInDateRange(dateString, rangeDays.value, new Date(`${todayKey.value}T12:00:00`));
}

/** 只看时间范围，不看科目 */
const rangedRecords = computed(() => store.records.filter((record) => inRange(record.date)));
const rangedMistakes = computed(() => store.mistakes.filter((mistake) => inRange(mistake.createdAt)));

/** 时间范围 + 科目 */
const scopedRecords = computed(() =>
  selectedSubject.value ? rangedRecords.value.filter((record) => record.subjectId === selectedSubject.value) : rangedRecords.value
);
const scopedMistakes = computed(() =>
  selectedSubject.value ? rangedMistakes.value.filter((mistake) => mistake.subjectId === selectedSubject.value) : rangedMistakes.value
);

/* ------------------------------------------------------------------ *
 * 核心指标
 * ------------------------------------------------------------------ */

const totalScore = computed(() => scopedRecords.value.reduce((sum, record) => sum + Number(record.score || 0), 0));
const totalFullScore = computed(() => scopedRecords.value.reduce((sum, record) => sum + Number(record.fullScore || 0), 0));
const averageRate = computed(() => (totalFullScore.value ? Math.round((totalScore.value / totalFullScore.value) * 100) : 0));

const weekCount = computed(() => {
  return scopedRecords.value.filter((record) => isInDateRange(record.date, 7)).length;
});

const activeDays = computed(() => studyDays.value.size);

const pendingMistakes = computed(() => scopedMistakes.value.filter((mistake) => (mistake.status || "待复盘") !== "已掌握"));

/** 连续学习天数：把成绩和错题都算作「学习过」 */
const studyDays = computed(() => {
  const days = new Set();
  scopedRecords.value.forEach((record) => {
    const key = localDateKey(record.date);
    if (key) days.add(key);
  });
  scopedMistakes.value.forEach((mistake) => {
    const key = localDateKey(mistake.createdAt);
    if (key) days.add(key);
  });
  return days;
});

const streak = computed(() => {
  let count = 0;
  const cursor = new Date();
  cursor.setHours(0, 0, 0, 0);
  // 今天还没开始不算断档
  if (!studyDays.value.has(localDateKey(cursor))) cursor.setDate(cursor.getDate() - 1);
  while (studyDays.value.has(localDateKey(cursor))) {
    count += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return count;
});

const metrics = computed(() => [
  {
    label: "成绩记录",
    icon: ClipboardList,
    value: scopedRecords.value.length,
    unit: "条",
    hint: weekCount.value ? `最近 7 天新增 ${weekCount.value} 条` : "最近 7 天还没有新增"
  },
  {
    label: "平均得分率",
    icon: Target,
    value: averageRate.value,
    unit: "%",
    hint: totalFullScore.value ? `累计 ${totalScore.value} / ${totalFullScore.value} 分` : "还没有可统计的分数"
  },
  {
    label: "错题待复盘",
    icon: BookOpenCheck,
    value: pendingMistakes.value.length,
    unit: "道",
    hint: scopedMistakes.value.length ? (pendingMistakes.value.length ? `错题共 ${scopedMistakes.value.length} 道` : "错题都复习完了") : "当前范围内暂无错题"
  },
  {
    label: "连续学习",
    icon: Flame,
    value: streak.value,
    unit: "天",
    hint: activeDays.value ? `本范围内活跃 ${activeDays.value} 天` : "有记录的天数"
  }
]);

/* ------------------------------------------------------------------ *
 * 今日数据：只用于底部脚注的「今天已学习」
 * ------------------------------------------------------------------ */

const todayRecords = computed(() => store.records.filter((record) => record.date === todayKey.value));
const todayMinutes = computed(() => todayRecords.value.reduce((sum, record) => sum + (Number(record.durationMinutes) || 0), 0));

const backupAgeDays = computed(() => {
  if (!store.lastBackupAt) return null;
  const value = new Date(store.lastBackupAt);
  if (Number.isNaN(value.getTime())) return null;
  return Math.floor((Date.now() - value.getTime()) / 86400000);
});

const todayLabel = computed(() =>
  new Date(`${todayKey.value}T12:00:00`).toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "long" })
);

const welcomeHint = computed(() => {
  const records = todayRecords.value.filter((item) => !selectedSubject.value || item.subjectId === selectedSubject.value);
  if (!records.length) return "今天还没有成绩记录。";
  const minutes = records.reduce((total, item) => total + (Number(item.durationMinutes) || 0), 0);
  return `今天已记录 ${records.length} 次练习${minutes ? "，共 " + formatStudyDuration(minutes) : ""}。`;
});

const rangeLabel = computed(() => rangeOptions.find((item) => item.value === rangeDays.value)?.label || "全部");

/* ------------------------------------------------------------------ *
 * 学习贡献热力图：默认收起
 * 它屏高很大，又和「看成绩」这条主线关系较弱，所以做成可折叠，
 * 展开状态记在本地，用户打开过一次之后就保持打开。
 * ------------------------------------------------------------------ */

const HEATMAP_KEY = "exam-tracker-dashboard-heatmap-open";
const isHeatmapOpen = ref(localStorage.getItem(HEATMAP_KEY) === "1");

watch(isHeatmapOpen, (value) => {
  localStorage.setItem(HEATMAP_KEY, value ? "1" : "0");
});

/* ------------------------------------------------------------------ *
 * 提醒与最近记录
 * ------------------------------------------------------------------ */

const reminders = computed(() => {
  const list = [];

  if (store.syncError) {
    list.push({ tone: "danger", title: "同步失败", detail: store.syncError, to: "/login", action: "去处理" });
  } else if (!store.user) {
    list.push({ tone: "info", title: "当前是本地模式", detail: "登录后可以在多设备之间同步数据", to: "/login", action: "去登录" });
  } else {
    list.push({
      tone: "success",
      title: "已登录并开启同步",
      detail: store.lastSyncedAt ? `最后同步：${new Date(store.lastSyncedAt).toLocaleString("zh-CN")}` : "还没有完成首次同步",
      to: "/login",
      action: "同步设置"
    });
  }

  if (store.failedImages.length) {
    list.push({
      tone: "danger",
      title: `${store.failedImages.length} 张图片上传失败`,
      detail: "可以在备份页重新上传",
      to: "/backup",
      action: "去重试"
    });
  } else if (store.pendingImages.length) {
    list.push({
      tone: "warning",
      title: `${store.pendingImages.length} 张图片等待上传`,
      detail: "网络恢复后会自动继续",
      to: "/backup",
      action: "查看队列"
    });
  }

  if (!store.visibleSubjects.length) {
    list.push({ tone: "warning", title: "还没有配置科目", detail: "先建好科目，记录时才能归类", to: "/subjects", action: "去配置" });
  }

  // 「该备份了」原本挂在首屏的今日待办里，待办区去掉后挪到这里，
  // 免得唯一的备份提醒被一起删掉——清缓存会丢全部本地数据。
  if (backupAgeDays.value === null || backupAgeDays.value >= 14) {
    list.push({
      tone: "info",
      title: backupAgeDays.value === null ? "还没有备份过数据" : `已经 ${backupAgeDays.value} 天没有备份`,
      detail: "导出一份 JSON，换设备或清缓存都不怕",
      to: "/backup",
      action: "去备份"
    });
  }

  return list;
});

// 成绩记录是主要用途，首页给足条数（8 条），不够再去列表页
const latestRecords = computed(() =>
  [...scopedRecords.value]
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 8)
);

/* ------------------------------------------------------------------ *
 * 展示辅助
 * ------------------------------------------------------------------ */

function recordTitle(record) {
  if (record.recordType !== "exercise") return record.paperName;
  return [
    record.exerciseBookName || record.paperName,
    record.exercisePage ? `P${record.exercisePage}` : "",
    record.exerciseQuestion ? `第 ${record.exerciseQuestion} 题` : ""
  ]
    .filter(Boolean)
    .join(" · ");
}

function recordMeta(record) {
  const parts = [store.subjectName(record.subjectId), record.date];
  if (record.durationMinutes) parts.push(formatStudyDuration(record.durationMinutes));
  return parts;
}

async function exportData() {
  try {
    await downloadBackup(store, "exam-tracker");
  } catch (error) {
    console.error(error);
    store.notify("无法导出当前档案，请检查浏览器存储后重试。", "error", 6000);
  }
}

/**
 * 导出成绩 Excel。
 * 和成绩页顶部的「导出 Excel」是同一套逻辑，只是这里不弹配置面板，
 * 直接用默认列 / 单表导出全部成绩——首页要的是「一步拿到」。
 * 需要挑字段、按卷子分列时，仍然去成绩页的导出面板。
 */
async function exportScoresExcel() {
  if (!store.records.length) {
    store.notify("暂无成绩可以导出。", "info");
    return;
  }
  try {
    await exportRecordsToExcel({
      records: store.records,
      subjects: store.subjects,
      filename: `成绩导出-${new Date().toISOString().slice(0, 10)}`
    });
    store.notify(`Excel 已导出，共 ${store.records.length} 条成绩。`, "success");
  } catch (error) {
    store.notify(error.message || "Excel 导出失败，请稍后重试。", "error", 6000);
  }
}

function onBackupImported(message, warning) {
  store.notify(message, warning ? "error" : "success", 6000);
}
</script>

<template>
  <div class="page-stack dashboard-page">
    <section class="ds-welcome-block">
      <div class="ds-welcome">
        <div class="welcome-copy">
          <p class="eyebrow">{{ todayLabel }}</p>
          <h1>学习概览</h1>
          <p>{{ welcomeHint }}</p>
          <div class="ds-welcome-actions">
            <button class="primary-button" type="button" :aria-expanded="showRecordForm" aria-controls="dashboard-record-form" @click="toggleRecordForm">
              <ClipboardPlus :size="17" />
              {{ showRecordForm ? "收起录入" : "记录成绩" }}
            </button>
            <RouterLink class="secondary-button" :to="reviewLink">
              <BookOpenCheck :size="17" />
              {{ dueCount ? `今日应复习 · ${dueCount} 题` : "复习错题" }}
            </RouterLink>
          </div>
        </div>
        <StudyWeek :records="store.records" :mistakes="store.mistakes" :subject-id="selectedSubject" :today="todayKey" />
      </div>
    </section>

    <!-- 2. 顶部筛选：以下所有模块共享同一个口径 -->
    <section class="dashboard-filter-row">
      <div class="dashboard-filter">
        <label class="ds-field">
          <span class="ds-field-label">科目</span>
          <select v-model="selectedSubject">
            <option value="">全部科目</option>
            <option v-for="subject in store.visibleSubjects" :key="subject.id" :value="subject.id">{{ subject.name }}</option>
          </select>
        </label>
        <div class="dashboard-range-field">
          <span class="ds-field-label" id="dashboard-range-label">时间范围</span>
          <div class="dashboard-range-options" role="group" aria-labelledby="dashboard-range-label">
            <button v-for="option in rangeOptions" :key="option.value" type="button"
              :aria-pressed="rangeDays === option.value" @click="rangeDays = option.value">
              {{ option.label }}
            </button>
          </div>
        </div>
        <button v-if="hasFilter" class="ghost-button" type="button" @click="clearFilter">重置</button>
      </div>
      <p class="dashboard-filter-note" role="status">
        以下数据范围：{{ selectedSubject ? store.subjectName(selectedSubject) : "全部科目" }} · {{ rangeLabel }}
      </p>
    </section>

    <section class="ds-stats">
      <DsStatCard
        v-for="item in metrics"
        :key="item.label"
        :label="item.label"
        :value="item.value"
        :unit="item.unit"
        :hint="item.hint"
        :icon="item.icon"
      />
    </section>

    <!-- 3. 快速录入：点「记录成绩」才展开 -->
    <DsSection
      v-if="showRecordForm"
      id="dashboard-record-form"
      title="快速记录成绩"
      closable
      @close="closeRecordForm"
    >
      <RecordForm @saved="showRecordForm = false" />
    </DsSection>

    <!-- 4. 最近成绩：成绩记录是主线，放在趋势图前面 -->
    <DsSection title="最近成绩" :description="`当前范围共 ${scopedRecords.length} 条 · 展示最近 ${latestRecords.length} 条`" flush>
      <template #actions>
        <RouterLink class="text-link" to="/records">查看全部 <ArrowUpRight :size="15" /></RouterLink>
      </template>

      <div v-if="latestRecords.length" class="ds-card-list">
        <DsRecordCard
          v-for="record in latestRecords"
          :key="record.id"
          :to="`/records/${record.id}`"
          :title="recordTitle(record)"
          :score="record.score"
          :full-score="record.fullScore"
          :meta="recordMeta(record)"
          :accent="store.subjectColor(record.subjectId)"
        />
      </div>

      <DsEmptyState
        v-else
        :icon="ChartLine"
        :title="store.records.length ? '当前筛选范围内没有成绩' : '还没有成绩记录'"
        :description="store.records.length ? '可以切换科目或时间范围，查看其他练习。' : '记录第一场练习之后，趋势和统计都会出现在这里。'"
      >
        <template #action>
          <button v-if="hasFilter" class="secondary-button" type="button" @click="clearFilter">重置筛选</button>
          <button class="primary-button" type="button" @click="showRecordForm = true">
            <ClipboardPlus :size="16" />记录成绩
          </button>
        </template>
      </DsEmptyState>
    </DsSection>

    <!-- 5. 分数趋势 -->
    <ScoreCharts :subject-id="selectedSubject" :range-days="rangeDays" />

    <!-- 6. 提醒 + 快捷入口 -->
    <section class="dashboard-secondary-grid">
      <DsSection title="提醒" description="来自同步状态和本地数据">
        <div v-if="reminders.length" class="ds-task-list">
          <component
            :is="item.to ? RouterLink : 'div'"
            v-for="item in reminders"
            :key="item.title"
            :to="item.to || undefined"
            class="ds-task"
            :class="[`tone-${item.tone}`, { 'is-link': Boolean(item.to) }]"
          >
            <i aria-hidden="true"></i>
            <div>
              <strong>{{ item.title }}</strong>
              <span>{{ item.detail }}</span>
            </div>
            <span v-if="item.action" class="ds-task-action">{{ item.action }}</span>
          </component>
        </div>
        <p v-else class="ds-muted">暂时没有需要处理的事项。</p>
      </DsSection>

      <DsSection title="快捷入口">
        <BackupImportControl v-slot="{ choose, busy }" @completed="onBackupImported" @failed="store.notify($event, 'error', 6000)">
          <div class="ds-quick-grid">
            <button class="ds-quick-item" type="button" @click="exportScoresExcel">
              <FileSpreadsheet :size="17" />导出成绩 Excel
            </button>
            <RouterLink class="ds-quick-item" to="/records"><ClipboardList :size="17" />成绩记录</RouterLink>
            <RouterLink class="ds-quick-item" to="/mistakes"><BookOpenCheck :size="17" />错题库</RouterLink>
            <RouterLink class="ds-quick-item" to="/subjects"><FolderCog :size="17" />科目管理</RouterLink>
            <RouterLink class="ds-quick-item" to="/backup"><Database :size="17" />数据备份</RouterLink>
            <button class="ds-quick-item" type="button" @click="exportData"><Upload :size="17" />备份全部数据</button>
            <button class="ds-quick-item" type="button" :disabled="busy" @click="choose()"><Database :size="17" />恢复备份</button>
          </div>
        </BackupImportControl>
      </DsSection>
    </section>

    <!-- 7. 学习贡献：默认收起。屏高很大，又和「看成绩」这条主线关系较弱，
         需要看节奏时点标题展开，展开状态记在本地。 -->
    <DsSection
      title="学习贡献"
      :description="isHeatmapOpen ? `最近 ${rangeDays || 365} 天 · 成绩与错题都计入` : '点标题展开，看最近的学习节奏'"
      collapsible
      :collapsed="!isHeatmapOpen"
      @update:collapsed="isHeatmapOpen = !$event"
    >
      <ContributionHeatmap :records="scopedRecords" :mistakes="scopedMistakes" :days="rangeDays || 365" />
    </DsSection>

    <p class="dashboard-footnote">
      <CalendarDays :size="14" />
      数据保存在本机浏览器；<RouterLink to="/backup">定期导出备份</RouterLink>可以避免清缓存后丢失。
      <template v-if="todayRecords.length">
        <Timer :size="14" />
        今天已学习 {{ formatStudyDuration(todayMinutes) }}。
      </template>
    </p>
  </div>
</template>

<style scoped>
.ds-welcome-block {
  padding: clamp(20px, 3vw, 38px);
  border: 1px solid #284f42;
  border-radius: 24px;
  background: #173e33;
  color: #f4f7eb;
}
.ds-welcome { display: grid; grid-template-columns: minmax(0, 1fr) minmax(232px, .72fr); gap: clamp(20px, 4vw, 60px); align-items: center; }
.ds-welcome h1 { margin: 8px 0; color: #f5f8ec; font-size: clamp(30px, 3.2vw, 45px); font-weight: 650; line-height: 1.2; letter-spacing: -.045em; }
.welcome-copy { min-width: 0; }
.ds-welcome .welcome-copy > p { color: #d0e0d3; margin: 0; }
.ds-welcome .welcome-copy > .eyebrow { color: #d2e5b1; font-weight: 600; font-size: 12px; letter-spacing: .065em; }
.ds-welcome-actions { margin-top: 20px; gap: 8px; }
.ds-welcome .ds-welcome-actions .primary-button { background: #dbefb4; color: #17382c; border: 1px solid transparent; box-shadow: none; }
.ds-welcome .ds-welcome-actions .secondary-button { background: #214a3e; color: #f3f6ea; border: 1px solid #709081; }
.ds-welcome-actions > * { min-height: 44px; border-radius: 12px; }
.ds-welcome-block :deep(:focus-visible) { outline: 2px solid #e0f4ac; outline-offset: 3px; }
@media (hover: hover) {
  .ds-welcome .ds-welcome-actions .primary-button:hover { background: #eaf7c9; }
  .ds-welcome .ds-welcome-actions .secondary-button:hover { background: #305d4e; }
}
.dashboard-filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 14px;
  padding: 16px 20px;
  border: 1px solid var(--line);
  border-radius: var(--r-lg);
  background: var(--surface);
}

.dashboard-filter {
  flex-wrap: wrap;
  gap: 16px;
  align-items: flex-end;
  padding: 0;
  border: 0;
  background: transparent;
}

.dashboard-range-field {
  display: grid;
  gap: 6px;
  min-width: 0;
}

.dashboard-range-options {
  display: flex;
  gap: 3px;
  padding: 3px;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--surface-soft);
}

.dashboard-range-options button {
  min-height: 34px;
  padding: 6px 12px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.dashboard-range-options button:hover {
  color: var(--ink);
  background: var(--surface);
}

.dashboard-range-options button[aria-pressed="true"] {
  color: var(--blue);
  background: var(--surface);
  box-shadow: var(--shadow-xs);
  font-weight: 650;
}

.dashboard-filter-note {
  margin: 0;
  padding-bottom: 10px;
  font-size: 12px;
}

.ds-stats :deep(.ds-stat) { border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--surface); }
.ds-stats :deep(.ds-stat-value) { font-variant-numeric: tabular-nums; letter-spacing: -.045em; }
.ds-stats :deep(.ds-stat-label svg) { color: var(--blue); }

@media (max-width: 1100px) {

  .dashboard-filter-row { align-items: stretch; flex-direction: column; }
}

@media (max-width: 600px) {
  .ds-welcome-block { padding: 20px; }
  .ds-welcome { grid-template-columns: minmax(0, 1fr); gap: 18px; }
  .ds-welcome-actions { display: grid; grid-template-columns: 1fr 1fr; width: 100%; }
  .ds-welcome-actions > * { width: 100%; }
  .dashboard-filter-row { padding: 14px; }
  .dashboard-filter { gap: 12px; }
  .dashboard-filter .ds-field, .dashboard-range-field { width: 100%; flex: 1 1 100%; }
  .dashboard-range-options button { flex: 1; min-height: 40px; padding: 6px; }
  .dashboard-filter-note { padding-bottom: 0; }
}
</style>
