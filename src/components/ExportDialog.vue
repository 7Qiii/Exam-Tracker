<script setup>
import { computed, nextTick, reactive, ref, shallowRef, watch } from "vue";
import {
  Check, ChevronDown, ChevronLeft, Columns3, Download, Eye,
  FileSpreadsheet, List, Share2, SlidersHorizontal, X
} from "@lucide/vue";
import {
  buildExportMatrix,
  defaultMatrixFields,
  exportColumnGroups,
  exportColumnOptions,
  exportMatrixFieldOptions,
  downloadScoreFile, groupMatrixPapers, prepareScoreFile,
  exportThemeOptions
} from "../services/excelExport";
import { useDialogA11y } from "../composables/useDialogA11y";
import { useTrackerStore } from "../stores/tracker";
import { localDateKey } from "../utils/dateRange";
import { normalizePaperVariant, recordTitle } from "../utils/recordDisplay";
import {
  exportAverageValues, exportFieldValue, exportScoreEligibility, formatExportValue,
  groupExportSubjects, orderedExportRecords, scoreExportTotals, withinExportDates
} from "../utils/scoreExport";

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  /** 页面当前筛选出来的成绩 */
  filteredRecords: { type: Array, default: () => [] },
  /** 页面里被勾选的成绩 */
  selectedRecords: { type: Array, default: () => [] },
  /** 当前范围有筛选时，允许显式改为全部成绩。 */
  hasActiveFilters: { type: Boolean, default: false },
  scopeLabel: { type: String, default: "" },
  showSelection: { type: Boolean, default: true }
});

const emit = defineEmits(["update:modelValue"]);

const store = useTrackerStore();

const isExporting = ref(false);
const isSharing = ref(false);
const readyFile = shallowRef(null);
const primaryAction = ref(null);
const screen = ref("main");
const settingsTab = ref("filters");
const titleRef = ref(null);
const bodyRef = ref(null);
const settingsOpener = ref(null);
const previewOpener = ref(null);
const dateInput = ref(null);
const showFields = ref(false);
const showPapers = ref(false);
const settingsTabs = [
  { key: "filters", label: "筛选" },
  { key: "sheet", label: "工作表" },
  { key: "file", label: "文件" }
];
const previewSheetKey = ref(null);
const previewRowLimit = 40;
const previewGroupLimit = 12;
const subjectMap = computed(() => new Map(store.subjects.map(subject => [subject.id, subject])));

// 「阅读」默认就带上：它在非英语科目里是空列，但英语成绩的分篇结果
// 只存在这条结构化数据里（备注里那块会被剥掉），不默认勾上就等于
// 用户填了、导出却没有。
const recommendedExportColumns = ["subject", "record", "date", "score", "fullScore", "rate", "counted", "duration", "reading", "note"];
const exportLayoutStorageKey = "exam-tracker-export-layout";
const exportMatrixFieldsStorageKey = "exam-tracker-export-matrix-fields";
const exportMatrixExcludedStorageKey = "exam-tracker-export-matrix-excluded";
const exportYearModeStorageKey = "exam-tracker-export-year-mode";
const exportLayoutOptions = [
  { value: "rows", label: "成绩明细", icon: List },
  { value: "matrix", label: "按卷子分列", icon: Columns3 }
];

function savedSetting(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function saveSetting(key, value) {
  try { localStorage.setItem(key, value); } catch { /* 当前会话仍可继续导出。 */ }
}

function readExportLayout() {
  if (typeof localStorage === "undefined") return "rows";
  return savedSetting(exportLayoutStorageKey) === "matrix" ? "matrix" : "rows";
}

function readExportMatrixFields() {
  const fallback = [...defaultMatrixFields];
  if (typeof localStorage === "undefined") return fallback;
  try {
    const saved = JSON.parse(savedSetting(exportMatrixFieldsStorageKey) || "[]");
    const valid = Array.isArray(saved) ? saved.filter((id) => exportMatrixFieldOptions.some((field) => field.id === id)) : [];
    return valid.length ? valid : fallback;
  } catch {
    return fallback;
  }
}

/**
 * 「按卷子分列」里被手动排除的成绩 id。
 *
 * 存的是「排除项」而不是「选中项」：新记的成绩默认就在导出里，
 * 不会因为以前挑过一次就被悄悄漏掉。
 */
function readExportMatrixExcluded() {
  if (typeof localStorage === "undefined") return [];
  try {
    const saved = JSON.parse(savedSetting(exportMatrixExcludedStorageKey) || "[]");
    return Array.isArray(saved) ? saved.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

const exportForm = reactive({
  scope: "filtered",
  sheetMode: "single",
  layout: readExportLayout(),
  mergeYears: savedSetting(exportYearModeStorageKey) === "merge",
  matrixFields: readExportMatrixFields(),
  matrixExcluded: readExportMatrixExcluded(),
  theme: "forest",
  from: "",
  to: "",
  order: "source",
  filename: `成绩导出-${localDateKey(new Date())}`,
  includeSummary: true,
  subjectIds: [],
  recordType: "all",
  paperVariant: "all",
  columns: [...recommendedExportColumns]
});

const exportRecordTypeOptions = [
  { value: "all", label: "全部类型" },
  { value: "paper", label: "试卷" },
  { value: "exercise", label: "习题" },
  { value: "composite", label: "合成成绩" }
];
const exportPaperVariantOptions = [
  { value: "all", label: "全部卷型" },
  { value: "true", label: "真题" },
  { value: "mock", label: "模拟卷" }
];

const exportBaseRecords = computed(() => {
  // Keep dialog choices, but do not process records while the dialog is closed.
  if (!props.modelValue) return [];
  if (exportForm.scope === "selected") return props.selectedRecords;
  if (exportForm.scope === "all") return store.records;
  return props.filteredRecords;
});
const exportSourceRecords = computed(() => exportBaseRecords.value.filter(matchesExportFilters));
const exportAvailableSubjects = computed(() => {
  const counts = new Map();
  exportBaseRecords.value.forEach((record) => counts.set(record.subjectId, (counts.get(record.subjectId) || 0) + 1));
  const knownSubjects = store.subjects.filter((subject) => counts.has(subject.id)).map((subject) => ({ ...subject, count: counts.get(subject.id) }));
  const knownIds = new Set(knownSubjects.map((subject) => subject.id));
  const unknownSubjects = [...counts.entries()]
    .filter(([id]) => !knownIds.has(id))
    .map(([id, count]) => ({ id, name: store.subjectName(id), color: store.subjectColor(id), count }));
  return [...knownSubjects, ...unknownSubjects];
});
const scopeOptions = computed(() => {
  const hasFilter = props.hasActiveFilters || props.filteredRecords.length !== store.records.length;
  const options = [];
  if (props.showSelection && (props.selectedRecords.length || exportForm.scope === "selected")) {
    options.push({ value: "selected", label: "已勾选的成绩" });
  }
  options.push({ value: "filtered", label: hasFilter ? props.scopeLabel || "当前筛选结果" : "全部成绩" });
  if (hasFilter) options.push({ value: "all", label: "全部成绩" });
  return options;
});
watch(scopeOptions, options => {
  if (!options.some(option => option.value === exportForm.scope)) exportForm.scope = "filtered";
});
const exportPreviewColumns = computed(() => exportColumnOptions.filter(column => exportForm.columns.includes(column.id)));
const isMatrixExport = computed(() => exportForm.layout === "matrix");
const exportPreviewRecords = computed(() => orderedExportRecords(exportSourceRecords.value, exportForm.order, subjectMap.value));
const exportMatrixExcludedIds = computed(() => new Set(exportForm.matrixExcluded));
const exportMatrixRecords = computed(() => exportPreviewRecords.value.filter(record => !exportMatrixExcludedIds.value.has(record.id)));
const exportActualRecords = computed(() => isMatrixExport.value ? exportMatrixRecords.value : exportPreviewRecords.value);
const exportActualCount = computed(() => exportActualRecords.value.length);
const exportMatrixExcludedCount = computed(() => exportPreviewRecords.value.length - exportMatrixRecords.value.length);
const counted = computed(() => exportScoreEligibility(exportActualRecords.value));
const totals = computed(() => scoreExportTotals(exportActualRecords.value, counted.value));
const subjectGroups = computed(() => groupExportSubjects(exportActualRecords.value, subjectMap.value));
const exportSubjectCount = computed(() => subjectGroups.value.length);
const previewSheet = computed(() => subjectGroups.value.find(group => group.key === previewSheetKey.value) || subjectGroups.value[0]);
const previewRecords = computed(() => exportForm.sheetMode === "subject" ? previewSheet.value?.records || [] : exportActualRecords.value);
const exportMatrixAll = computed(() => groupMatrixPapers(exportPreviewRecords.value, subjectMap.value, exportForm.mergeYears));
const exportMatrix = computed(() => buildExportMatrix({
  records: previewRecords.value, subjects: store.subjects, fields: exportForm.matrixFields,
  mergeYears: exportForm.mergeYears, included: counted.value, rowLimit: previewRowLimit, groupLimit: previewGroupLimit
}));
const exportMatrixColumns = computed(() => exportMatrix.value.groups.flatMap(group =>
  exportMatrix.value.fields.map(field => ({ groupKey: group.key, fieldId: field.id, fieldLabel: field.label }))
));
const exportPreviewRows = computed(() => previewRecords.value.slice(0, previewRowLimit).map(record => {
  const row = { id: record.id };
  for (const { id } of exportPreviewColumns.value) {
    row[id] = formatExportValue(id, exportFieldValue(id, record, subjectMap.value, counted.value));
  }
  return row;
}));
const exportPreviewAverageRow = computed(() => {
  const values = exportAverageValues(previewRecords.value, counted.value);
  if (!values) return null;
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, formatExportValue(key, value)]));
});
const previewLimited = computed(() => isMatrixExport.value
  ? exportMatrix.value.rowCount > previewRowLimit || exportMatrix.value.groupCount > previewGroupLimit
  : previewRecords.value.length > previewRowLimit);
const invalidDates = computed(() => Boolean(exportForm.from && exportForm.to && exportForm.from > exportForm.to));
const exportReady = computed(() => !invalidDates.value && exportActualCount.value > 0 &&
  (isMatrixExport.value ? exportForm.matrixFields.length > 0 : exportForm.columns.length > 0));
const chosenFields = computed(() => isMatrixExport.value ? exportForm.matrixFields : exportForm.columns);
const filtersInUse = computed(() => {
  const labels = [];
  if (exportForm.from || exportForm.to) labels.push(
    exportForm.from && exportForm.to ? `${exportForm.from} 至 ${exportForm.to}` :
    exportForm.from ? `${exportForm.from} 起` : `截至 ${exportForm.to}`
  );
  if (exportForm.subjectIds.length) labels.push(exportForm.subjectIds.map(id => store.subjectName(id)).join("、"));
  if (exportForm.recordType !== "all") labels.push(exportRecordTypeOptions.find(item => item.value === exportForm.recordType).label);
  if (exportForm.paperVariant !== "all") labels.push(exportPaperVariantOptions.find(item => item.value === exportForm.paperVariant).label);
  return labels;
});
const activeSettings = computed(() => {
  const labels = [...filtersInUse.value];
  if (exportForm.sheetMode === "subject") labels.push("按科目分表");
  if (isMatrixExport.value && exportForm.mergeYears) labels.push("跨年份合并");
  if (isMatrixExport.value && exportMatrixExcludedCount.value) labels.push(`已排除 ${exportMatrixExcludedCount.value} 条`);
  const defaults = isMatrixExport.value ? defaultMatrixFields : recommendedExportColumns;
  if (chosenFields.value.length !== defaults.length || !defaults.every(key => chosenFields.value.includes(key))) {
    labels.push(`自选 ${chosenFields.value.length} 个字段`);
  }
  return labels.join(" · ");
});
const fieldGroups = computed(() => isMatrixExport.value
  ? [{ id: "matrix", label: "", columns: exportMatrixFieldOptions }] : exportColumnGroups);
const previewHeaderColor = computed(() => "#" + exportThemeOptions.find(theme => theme.id === exportForm.theme).header);
const emptyAction = computed(() => {
  if (invalidDates.value) return "调整日期";
  if (exportActualCount.value) return "";
  if (isMatrixExport.value && exportMatrixExcludedCount.value) return "恢复卷内成绩";
  if (filtersInUse.value.length) return "清除导出筛选";
  return store.records.length && exportForm.scope !== "all" ? "使用全部成绩" : "";
});
const screenTitle = computed(() => readyFile.value ? "文件已就绪" :
  screen.value === "settings" ? "更多设置" : screen.value === "preview" ? "表格预览" : "导出成绩");

watch(() => exportForm.mergeYears, merge => saveSetting(exportYearModeStorageKey, merge ? "merge" : "separate"));
watch(() => props.modelValue, open => {
  readyFile.value = null;
  if (!open) return;
  screen.value = "main";
  settingsTab.value = "filters";
  showFields.value = false;
  showPapers.value = false;
  exportForm.scope = props.showSelection && props.selectedRecords.length ? "selected" : "filtered";
  clearExportFilters();
  previewSheetKey.value = null;
}, { immediate: true });

const dialogRef = ref(null);

useDialogA11y(
  computed(() => props.modelValue),
  dialogRef,
  { onClose: closeExportDialog }
);

// 科目筛选里残留的 id（比如切了导出范围之后）要跟着可用科目一起收掉
watch(exportAvailableSubjects, () => {
  if (!props.modelValue) return;
  const availableIds = new Set(exportAvailableSubjects.value.map((subject) => subject.id));
  const nextIds = exportForm.subjectIds.filter((id) => availableIds.has(id));
  if (nextIds.length !== exportForm.subjectIds.length) {
    exportForm.subjectIds = nextIds;
  }
});

function closeExportDialog() {
  if (isExporting.value || isSharing.value) return;
  emit("update:modelValue", false);
}

async function changeScreen(next) {
  const previous = screen.value;
  screen.value = next;
  await nextTick();
  if (bodyRef.value) bodyRef.value.scrollTop = 0;
  const target = next === "main" ? (previous === "preview" ? previewOpener.value : settingsOpener.value) : titleRef.value;
  target?.focus({ preventScroll: true });
}

function onSettingsKey(event, index) {
  const last = settingsTabs.length - 1;
  const target = { ArrowRight: (index + 1) % settingsTabs.length, ArrowLeft: (index + last) % settingsTabs.length, Home: 0, End: last }[event.key];
  if (target === undefined) return;
  event.preventDefault();
  settingsTab.value = settingsTabs[target].key;
  event.currentTarget.parentElement.querySelectorAll('[role="tab"]')[target].focus();
}

function clearExportFilters() {
  Object.assign(exportForm, { subjectIds: [], recordType: "all", paperVariant: "all", from: "", to: "" });
}

async function recoverEmptySelection() {
  if (invalidDates.value) {
    settingsTab.value = "filters";
    await changeScreen("settings");
    dateInput.value?.focus();
  } else if (isMatrixExport.value && exportMatrixExcludedCount.value) {
    keepAllMatrixRecords();
  } else if (filtersInUse.value.length) {
    clearExportFilters();
  } else {
    exportForm.scope = scopeOptions.value.some(option => option.value === "all") ? "all" : "filtered";
  }
}

function matchesExportFilters(record) {
  if (!withinExportDates(record, exportForm.from, exportForm.to)) return false;
  if (exportForm.subjectIds.length && !exportForm.subjectIds.includes(record.subjectId)) return false;
  if (exportForm.recordType !== "all" && (record.recordType || "paper") !== exportForm.recordType) return false;
  if (exportForm.paperVariant !== "all") {
    return (record.recordType || "paper") === "paper" && normalizePaperVariant(record) === exportForm.paperVariant;
  }
  return true;
}

function toggleExportSubject(subjectId) {
  exportForm.subjectIds = exportForm.subjectIds.includes(subjectId)
    ? exportForm.subjectIds.filter((id) => id !== subjectId)
    : [...exportForm.subjectIds, subjectId];
}

function setExportRecordType(value) {
  exportForm.recordType = value;
  if (value !== "all" && value !== "paper") {
    exportForm.paperVariant = "all";
  }
}

function toggleExportColumn(columnId) {
  const next = exportForm.columns.includes(columnId)
    ? exportForm.columns.filter((id) => id !== columnId)
    : [...exportForm.columns, columnId];
  if (next.length) exportForm.columns = next;
}

function selectAllExportColumns() {
  exportForm.columns = exportColumnOptions.map((column) => column.id);
}

function resetExportColumns() {
  exportForm.columns = [...recommendedExportColumns];
}

function setExportLayout(value) {
  exportForm.layout = value === "matrix" ? "matrix" : "rows";
  if (typeof localStorage !== "undefined") {
    saveSetting(exportLayoutStorageKey, exportForm.layout);
  }
}

function toggleExportMatrixField(fieldId) {
  const next = exportForm.matrixFields.includes(fieldId)
    ? exportForm.matrixFields.filter((id) => id !== fieldId)
    : [...exportForm.matrixFields, fieldId];
  if (!next.length) return;
  // 按选项定义顺序排列，保证列的顺序稳定可预期
  exportForm.matrixFields = exportMatrixFieldOptions.filter((field) => next.includes(field.id)).map((field) => field.id);
  if (typeof localStorage !== "undefined") {
    saveSetting(exportMatrixFieldsStorageKey, JSON.stringify(exportForm.matrixFields));
  }
}

function resetExportMatrixFields() {
  exportForm.matrixFields = [...defaultMatrixFields];
  if (typeof localStorage !== "undefined") {
    saveSetting(exportMatrixFieldsStorageKey, JSON.stringify(exportForm.matrixFields));
  }
}

/* ------------------------------------------------------------------ *
 * 「每列包含哪些成绩」：按列（卷子组）挑行
 * ------------------------------------------------------------------ */

function persistMatrixExcluded() {
  if (typeof localStorage === "undefined") return;
  saveSetting(exportMatrixExcludedStorageKey, JSON.stringify(exportForm.matrixExcluded));
}

function isMatrixRecordExcluded(id) {
  return exportMatrixExcludedIds.value.has(id);
}

function toggleMatrixRecord(id) {
  if (!id) return;
  exportForm.matrixExcluded = exportMatrixExcludedIds.value.has(id)
    ? exportForm.matrixExcluded.filter((item) => item !== id)
    : [...exportForm.matrixExcluded, id];
  persistMatrixExcluded();
}

function groupSelectedCount(group) {
  return group.records.filter((record) => !exportMatrixExcludedIds.value.has(record.id)).length;
}

/** 这一列全部保留 */
function keepGroupRecords(group) {
  const ids = new Set(group.records.map((record) => record.id));
  exportForm.matrixExcluded = exportForm.matrixExcluded.filter((id) => !ids.has(id));
  persistMatrixExcluded();
}

/** 这一列全部去掉（分组本身仍留在选择器里，随时能点回来） */
function dropGroupRecords(group) {
  const existing = new Set(exportForm.matrixExcluded);
  const ids = group.records.map((record) => record.id).filter((id) => !existing.has(id));
  exportForm.matrixExcluded = [...exportForm.matrixExcluded, ...ids];
  persistMatrixExcluded();
}

function keepAllMatrixRecords() {
  const visible = new Set(exportPreviewRecords.value.map(record => record.id));
  exportForm.matrixExcluded = exportForm.matrixExcluded.filter(id => !visible.has(id));
  persistMatrixExcluded();
}

function dropAllMatrixRecords() {
  const ids = new Set(exportForm.matrixExcluded);
  exportPreviewRecords.value.forEach(record => ids.add(record.id));
  exportForm.matrixExcluded = [...ids];
  persistMatrixExcluded();
}

function downloadAndClose(file) {
  downloadScoreFile(file);
  emit("update:modelValue", false);
  store.notify(`已开始下载 ${file.name}`, "success");
}

async function shareFile() {
  if (!readyFile.value || isSharing.value) return;
  isSharing.value = true;
  try {
    // 系统分享必须由本次点按触发，文件已在上一步生成。
    await navigator.share({ files: [readyFile.value] });
    emit("update:modelValue", false);
  } catch (error) {
    if (error.name !== "AbortError") store.notify("系统分享未完成，可直接下载 Excel。", "error");
  } finally {
    isSharing.value = false;
  }
}

function canShareFile(file) {
  try {
    return typeof navigator.share === "function" && navigator.canShare?.({ files: [file] });
  } catch {
    return false;
  }
}

async function showFileActions(file) {
  readyFile.value = file;
  await nextTick();
  primaryAction.value?.focus();
}

async function exportExcel() {
  if (isExporting.value || !exportReady.value) return;
  isExporting.value = true;
  try {
    const file = await prepareScoreFile({
      records: [...exportActualRecords.value], subjects: [...store.subjects], columns: [...exportForm.columns],
      sheetMode: exportForm.sheetMode, layout: exportForm.layout, matrixFields: [...exportForm.matrixFields],
      mergeYears: exportForm.mergeYears, theme: exportForm.theme, filename: exportForm.filename,
      includeSummary: exportForm.includeSummary, order: "source"
    });
    if (canShareFile(file)) await showFileActions(file);
    else downloadAndClose(file);
  } catch (error) {
    store.notify(error.message || "Excel 导出失败，请稍后重试。", "error", 6000);
  } finally {
    isExporting.value = false;
  }
}
</script>

<template>
  <div v-if="modelValue" class="export-dialog-backdrop" @mousedown.self="closeExportDialog">
    <section ref="dialogRef" class="export-dialog" :class="{ 'export-wide': screen === 'preview' && !readyFile }"
      role="dialog" aria-modal="true" aria-labelledby="export-dialog-title">
      <header class="export-dialog-head">
        <div class="export-heading">
          <button v-if="readyFile || screen !== 'main'" type="button" class="icon-button" aria-label="返回导出设置"
            :disabled="isSharing || isExporting" @click="readyFile ? showFileActions(null) : changeScreen('main')"><ChevronLeft :size="20" /></button>
          <span v-else class="export-file-icon"><FileSpreadsheet :size="22" aria-hidden="true" /></span>
          <h2 id="export-dialog-title" ref="titleRef" tabindex="-1">{{ screenTitle }}</h2>
        </div>
        <button class="icon-button export-close" type="button" aria-label="关闭导出面板" :disabled="isExporting || isSharing"
          @click="closeExportDialog"><X :size="19" /></button>
      </header>

      <div ref="bodyRef" class="export-body" :inert="isExporting">
        <div v-if="readyFile" class="export-file-ready" role="status">
          <FileSpreadsheet :size="30" aria-hidden="true" /><strong>{{ readyFile.name }}</strong>
          <p>可直接下载，或通过系统分享菜单存入「文件」。</p>
        </div>

        <div v-else-if="screen === 'main'" class="export-basics">
          <div class="export-scope-row">
            <label v-if="scopeOptions.length > 1" for="score-export-scope">导出范围</label><span v-else>导出范围</span>
            <select v-if="scopeOptions.length > 1" id="score-export-scope" v-model="exportForm.scope">
              <option v-for="option in scopeOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
            </select>
            <strong v-else>{{ scopeOptions[0].label }}</strong>
          </div>
          <fieldset class="export-format">
            <legend>表格样式</legend>
            <div class="export-format-options">
              <button v-for="option in exportLayoutOptions" :key="option.value" type="button"
                :aria-pressed="exportForm.layout === option.value" @click="setExportLayout(option.value)">
                <component :is="option.icon" :size="17" aria-hidden="true" />{{ option.label }}
              </button>
            </div>
          </fieldset>
          <div class="export-tools">
            <button ref="settingsOpener" type="button" @click="changeScreen('settings')"><SlidersHorizontal :size="16" />更多设置</button>
            <button ref="previewOpener" type="button" @click="changeScreen('preview')"><Eye :size="17" />预览表格</button>
          </div>
          <p v-if="activeSettings" class="export-active-settings">{{ activeSettings }}</p>
        </div>

        <div v-else-if="screen === 'settings'" class="export-settings">
          <div class="export-settings-tabs" role="tablist" aria-label="设置类别">
            <button v-for="(tab, index) in settingsTabs" :id="'score-export-tab-' + tab.key" :key="tab.key" type="button"
              role="tab" :aria-controls="'score-export-panel-' + tab.key" :aria-selected="settingsTab === tab.key"
              :tabindex="settingsTab === tab.key ? 0 : -1" @click="settingsTab = tab.key" @keydown="onSettingsKey($event, index)">
              {{ tab.label }}
            </button>
          </div>
          <div v-show="settingsTab === 'filters'" id="score-export-panel-filters" role="tabpanel"
            aria-labelledby="score-export-tab-filters" class="export-panel">
            <div class="export-pair">
              <label class="export-input-label">开始日期<input ref="dateInput" v-model="exportForm.from" type="date"
                :max="exportForm.to || undefined" :aria-invalid="invalidDates || undefined" /></label>
              <label class="export-input-label">结束日期<input v-model="exportForm.to" type="date"
                :min="exportForm.from || undefined" :aria-invalid="invalidDates || undefined" /></label>
            </div>
            <fieldset class="export-picker-field">
              <legend>科目</legend>
              <div class="export-subjects">
                <button type="button" :aria-pressed="!exportForm.subjectIds.length" @click="exportForm.subjectIds = []">全部科目</button>
                <button v-for="subject in exportAvailableSubjects" :key="subject.id" type="button"
                  :aria-pressed="exportForm.subjectIds.includes(subject.id)" @click="toggleExportSubject(subject.id)">{{ subject.name }}</button>
              </div>
            </fieldset>
            <div class="export-pair">
              <label class="export-input-label">记录类型
                <select :value="exportForm.recordType" @change="setExportRecordType($event.target.value)">
                  <option v-for="item in exportRecordTypeOptions" :key="item.value" :value="item.value">{{ item.label }}</option>
                </select>
              </label>
              <label class="export-input-label">卷型
                <select v-model="exportForm.paperVariant" :disabled="!['all', 'paper'].includes(exportForm.recordType)">
                  <option v-for="item in exportPaperVariantOptions" :key="item.value" :value="item.value">{{ item.label }}</option>
                </select>
              </label>
            </div>
            <button v-if="filtersInUse.length" type="button" class="export-text-button" @click="clearExportFilters">清除导出筛选</button>
          </div>

          <div v-show="settingsTab === 'sheet'" id="score-export-panel-sheet" role="tabpanel"
            aria-labelledby="score-export-tab-sheet" class="export-panel">
            <div class="export-pair">
              <label class="export-input-label">分表方式
                <select v-model="exportForm.sheetMode"><option value="single">合为一张表</option><option value="subject">按科目分表</option></select>
              </label>
              <label v-if="!isMatrixExport" class="export-input-label">明细顺序
                <select v-model="exportForm.order"><option value="source">跟随当前列表</option><option value="name">按试卷名称</option></select>
              </label>
              <label v-else class="export-input-label">试卷年份
                <select v-model="exportForm.mergeYears"><option :value="false">按年份分开</option><option :value="true">跨年份合并</option></select>
              </label>
            </div>
            <label class="export-check-line"><input v-model="exportForm.includeSummary" type="checkbox" />
              <span>包含成绩概览<small>按科目汇总得分、得分率和用时</small></span>
            </label>
            <div class="export-disclosure">
              <button type="button" class="export-disclosure-trigger" :aria-expanded="showFields" aria-controls="score-export-fields" @click="showFields = !showFields">
                <span>自选字段</span><span class="export-detail-value">{{ chosenFields.length }} 项</span><ChevronDown :size="16" />
              </button>
              <div v-if="showFields && settingsTab === 'sheet'" id="score-export-fields" class="export-disclosure-content">
                <div class="export-field-actions">
                  <button type="button" @click="isMatrixExport ? resetExportMatrixFields() : resetExportColumns()">恢复推荐</button>
                  <button v-if="!isMatrixExport" type="button" @click="selectAllExportColumns">全选字段</button>
                </div>
                <fieldset v-for="group in fieldGroups" :key="group.id" class="export-picker-field">
                  <legend v-if="group.label">{{ group.label }}</legend>
                  <div class="export-field-list">
                    <label v-for="field in group.columns" :key="field.id">
                      <input type="checkbox" :checked="chosenFields.includes(field.id)" :disabled="chosenFields.length === 1 && chosenFields[0] === field.id"
                        @change="isMatrixExport ? toggleExportMatrixField(field.id) : toggleExportColumn(field.id)" />{{ field.label }}
                    </label>
                  </div>
                </fieldset>
              </div>
            </div>
            <div v-if="isMatrixExport" class="export-disclosure">
              <button type="button" class="export-disclosure-trigger" :aria-expanded="showPapers" aria-controls="score-export-papers" @click="showPapers = !showPapers">
                <span>挑选卷内成绩</span><span class="export-detail-value">{{ exportMatrixExcludedCount ? '已排除 ' + exportMatrixExcludedCount + ' 条' : '全部保留' }}</span><ChevronDown :size="16" />
              </button>
              <div v-if="showPapers && settingsTab === 'sheet'" id="score-export-papers" class="export-disclosure-content">
                <div class="export-field-actions">
                  <button type="button" @click="keepAllMatrixRecords">全部保留</button>
                  <button type="button" @click="dropAllMatrixRecords">全部去掉</button>
                </div>
            <div v-if="exportMatrixAll.length" class="matrix-picker">
              <div v-for="group in exportMatrixAll" :key="group.key" class="matrix-picker-group">
                <div class="matrix-picker-head">
                  <strong :style="{ color: group.subjectColor || undefined }">{{ group.label }}</strong>
                  <span>{{ group.subjectName }} · {{ groupSelectedCount(group) }} / {{ group.records.length }} 条</span>
                  <div class="matrix-picker-actions">
                    <button type="button" @click="keepGroupRecords(group)">全选</button>
                    <button type="button" @click="dropGroupRecords(group)">清空</button>
                  </div>
                </div>
                <div class="matrix-picker-chips">
                  <button
                    v-for="record in group.records"
                    :key="record.id"
                    type="button"
                    class="matrix-picker-chip"
                    :class="{ 'is-off': isMatrixRecordExcluded(record.id) }"
                    :aria-pressed="!isMatrixRecordExcluded(record.id)"
                    :title="`${recordTitle(record)} · ${record.score} / ${record.fullScore}`"
                    @click="toggleMatrixRecord(record.id)"
                  >
                    <span class="matrix-picker-check">
                      <Check v-if="!isMatrixRecordExcluded(record.id)" :size="12" />
                    </span>
                    {{ recordTitle(record) }}
                  </button>
                </div>
              </div>
            </div>
                <p v-else class="section-meta">当前范围没有卷子。</p>
              </div>
            </div>
          </div>
          <div v-show="settingsTab === 'file'" id="score-export-panel-file" role="tabpanel"
            aria-labelledby="score-export-tab-file" class="export-panel">
            <label class="export-input-label">文件名
              <input v-model.trim="exportForm.filename" type="text" placeholder="成绩导出" />
            </label>
            <label class="export-input-label">工作簿配色
              <select v-model="exportForm.theme"><option v-for="theme in exportThemeOptions" :key="theme.id" :value="theme.id">{{ theme.label }}</option></select>
            </label>
          </div>
        </div>

        <div v-else class="export-preview-content" :style="{ '--export-header': previewHeaderColor }">
          <label v-if="exportForm.sheetMode === 'subject' && subjectGroups.length" class="export-input-label">预览工作表
            <select :value="previewSheet?.key" @change="previewSheetKey = $event.target.value">
              <option v-for="group in subjectGroups" :key="group.key" :value="group.key">{{ group.name }} · {{ group.records.length }} 条</option>
            </select>
          </label>
          <p v-if="totals.overlap || totals.unscored" class="section-meta">
            <span v-if="totals.overlap">{{ totals.overlap }} 条合成成绩与其他记录共用来源，仅保留在明细。</span>
            <span v-if="totals.unscored">{{ totals.unscored }} 条缺少有效分数，仅保留在明细。</span>
          </p>
          <p v-if="previewLimited" class="section-meta">仅预览前 {{ previewRowLimit }} 行{{ isMatrixExport ? '、前 ' + previewGroupLimit + ' 组' : '' }}，文件包含全部所选记录。</p>
          <div v-if="isMatrixExport" class="export-preview-table-wrap">
            <table v-if="exportMatrix.groups.length" class="export-preview-table export-preview-table-matrix">
              <thead>
                <tr class="matrix-group-row">
                  <th class="matrix-index-head" rowspan="2">#</th>
                  <th
                    v-for="group in exportMatrix.groups"
                    :key="group.key"
                    :colspan="group.span"
                    class="matrix-group-head"
                    :style="{ '--subject-color': group.subjectColor || previewHeaderColor }"
                    :title="`${group.subjectName} · ${group.label} · ${group.records.length} 条`"
                  >
                    <span class="matrix-group-name">{{ group.label }}</span>
                    <small>{{ group.subjectName }} · {{ group.records.length }} 条</small>
                  </th>
                </tr>
                <tr class="matrix-field-row">
                  <th
                    v-for="(column, index) in exportMatrixColumns"
                    :key="`${column.groupKey}-${column.fieldId}-${index}`"
                    :class="['matrix-field-head', `matrix-field-${column.fieldId}`]"
                  >
                    {{ column.fieldLabel }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in exportMatrix.rows" :key="row.key">
                  <td class="matrix-index-cell">{{ row.index }}</td>
                  <td
                    v-for="(cell, index) in row.cells"
                    :key="`${cell.groupKey}-${cell.fieldId}-${index}`"
                    :class="['preview-cell', `preview-cell-${cell.fieldId}`, { 'score-cell': cell.fieldId === 'scoreText' || cell.fieldId === 'score' }]"
                  >
                    {{ cell.text || " " }}
                  </td>
                </tr>
                <tr v-if="exportMatrix.average" class="summary-preview-row">
                  <td class="matrix-index-cell">平均</td>
                  <td
                    v-for="(cell, index) in exportMatrix.average.cells"
                    :key="`avg-${cell.groupKey}-${cell.fieldId}-${index}`"
                    :class="['preview-cell', `preview-cell-${cell.fieldId}`, { 'score-cell': cell.fieldId === 'scoreText' || cell.fieldId === 'score' }]"
                  >
                    {{ cell.text || " " }}
                  </td>
                </tr>
              </tbody>
            </table>
            <p v-else class="export-preview-empty">
              <template v-if="exportMatrixAll.length">当前范围的卷内成绩已全部排除。</template>
              <template v-else>当前范围没有可预览的成绩。</template>
            </p>
          </div>

          <div v-else class="export-preview-table-wrap">
            <table v-if="previewRecords.length" class="export-preview-table">
              <thead>
                <tr>
                  <th v-for="column in exportPreviewColumns" :key="column.id">{{ column.label }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in exportPreviewRows" :key="row.id">
                  <td
                    v-for="column in exportPreviewColumns"
                    :key="column.id"
                    :class="[
                      `preview-cell preview-cell-${column.id}`,
                      {
                        'subject-cell': column.id === 'subject',
                        'score-cell': column.id === 'scoreText' || column.id === 'score',
                        'is-summary': row.isSummary
                      }
                    ]"
                  >
                    {{ row[column.id] ?? " " }}
                  </td>
                </tr>
                <tr v-if="exportPreviewAverageRow" class="summary-preview-row">
                  <td
                    v-for="column in exportPreviewColumns"
                    :key="column.id"
                    :class="[
                      `preview-cell preview-cell-${column.id}`,
                      {
                        'subject-cell': column.id === 'subject',
                        'score-cell': column.id === 'scoreText' || column.id === 'score',
                        'is-summary': true
                      }
                    ]"
                  >
                    {{ exportPreviewAverageRow[column.id] ?? " " }}
                  </td>
                </tr>
              </tbody>
            </table>
            <p v-else class="export-preview-empty">当前范围没有可预览的成绩。</p>
          </div>
        </div>
      </div>

      <footer v-if="readyFile" class="export-dialog-footer export-share-footer">
        <button class="secondary-button" type="button" :disabled="isSharing" @click="downloadAndClose(readyFile)">下载 Excel</button>
        <button ref="primaryAction" class="primary-button" type="button" :disabled="isSharing" @click="shareFile"><Share2 :size="16" />分享或存到文件</button>
      </footer>
      <footer v-else class="export-dialog-footer">
        <div class="export-result" aria-live="polite" aria-atomic="true">
          <strong v-if="invalidDates" class="export-validation">结束日期应等于或晚于开始日期</strong>
          <strong v-else-if="!exportActualCount">没有符合条件的成绩</strong>
          <template v-else>
            <strong>{{ exportActualCount }} 条成绩</strong>
            <span>{{ totals.count !== exportActualCount ? totals.count + ' 条计分' : exportSubjectCount + ' 个科目' }}</span>
          </template>
          <button v-if="emptyAction && !(screen === 'settings' && settingsTab === 'filters' && (invalidDates || emptyAction === '清除导出筛选'))"
            type="button" class="export-text-button" @click="recoverEmptySelection">{{ emptyAction }}</button>
        </div>
        <button ref="primaryAction" data-autofocus class="primary-button" type="button" :disabled="isExporting || !exportReady" @click="exportExcel">
          <Download :size="16" />{{ isExporting ? "正在生成…" : "导出 Excel" }}
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.export-dialog {
  width: min(520px, 100%);
  max-height: min(760px, calc(100dvh - 40px));
  padding: 0;
  gap: 0;
}
.export-dialog.export-wide { width: min(880px, 100%); }
.export-dialog-head, .export-dialog-footer { padding: 16px 22px; }
.export-dialog-head { border-bottom: 0; }
.export-heading { display: flex; align-items: center; gap: 11px; min-width: 0; }
.export-heading h2 { margin: 0; font-size: 20px; line-height: 1.3; letter-spacing: -.02em; }
.export-heading h2:focus { outline: none; }
.export-file-icon {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: var(--blue-soft);
  color: var(--blue);
}
.export-dialog-head .icon-button { min-width: 40px; min-height: 40px; }
.export-close { color: var(--muted); }
.export-body {
  min-height: 0;
  min-width: 0;
  padding: 3px 22px 16px;
  overflow: auto;
  overscroll-behavior: contain;
}
.export-basics, .export-panel, .export-preview-content { display: grid; gap: 16px; min-width: 0; }
.export-scope-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 44px; }
.export-scope-row > :first-child, .export-format legend, .export-input-label, .export-picker-field legend {
  color: var(--ink);
  font-size: 14px;
  font-weight: 600;
}
.export-scope-row strong { font-size: 14px; font-weight: 500; }
.export-scope-row select { width: auto; max-width: 72%; }
.export-dialog select, .export-input-label input:not([type="checkbox"]) { min-height: 42px; min-width: 0; }
.export-format, .export-picker-field { min-width: 0; margin: 0; padding: 0; border: 0; }
.export-format legend, .export-picker-field legend { padding: 0; margin-bottom: 8px; }
.export-format-options {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 3px;
  padding: 3px;
  border-radius: 12px;
  background: var(--surface-soft);
}
.export-format-options button, .export-tools button, .export-settings-tabs button, .export-disclosure-trigger, .export-text-button, .export-subjects button {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  font: inherit;
}
.export-format-options button, .export-tools button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 42px;
  padding: 4px 8px;
  border-radius: 9px;
  font-size: 14px;
}
.export-format-options button[aria-pressed="true"] {
  color: var(--blue);
  background: var(--surface);
  box-shadow: var(--shadow-xs), inset 0 0 0 1px var(--line);
  font-weight: 650;
}
.export-tools { display: flex; flex-wrap: wrap; gap: 8px; }
.export-tools button { justify-content: flex-start; color: var(--blue); }
.export-tools button:hover, .export-text-button:hover { background: var(--surface-soft); }
.export-active-settings, .export-preview-content p, .export-file-ready p { margin: 0; color: var(--muted); font-size: 13px; overflow-wrap: anywhere; }
.export-active-settings { margin-top: -6px; }
.export-settings-tabs {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  border-bottom: 1px solid var(--line);
  margin-bottom: 18px;
}
.export-settings-tabs button { min-height: 42px; font-size: 14px; border-bottom: 2px solid transparent; }
.export-settings-tabs button[aria-selected="true"] { color: var(--blue); border-bottom-color: var(--blue); font-weight: 650; }
.export-pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.export-input-label { display: grid; align-content: start; gap: 6px; min-width: 0; }
.export-input-label select, .export-input-label input { width: 100%; font-weight: 400; }
.export-subjects, .export-field-list { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; }
.export-subjects button { padding: 5px 12px; min-height: 40px; border-radius: var(--r-sm); color: var(--ink); border: 1px solid var(--line); font-size: 14px; }
.export-subjects button[aria-pressed="true"] { background: var(--blue-soft); border-color: var(--blue); color: var(--blue); }
.export-text-button { width: fit-content; min-height: 36px; border-radius: var(--r-sm); padding: 2px 4px; color: var(--blue); font-size: 13px; text-decoration: underline; text-underline-offset: 3px; }
.export-check-line, .export-field-list label { display: inline-flex; align-items: center; gap: 8px; min-height: 40px; color: var(--ink); font-size: 14px; cursor: pointer; }
.export-check-line input, .export-field-list input { accent-color: var(--blue-fill); width: 16px; height: 16px; margin: 0; }
.export-check-line small { display: block; margin-top: 2px; color: var(--muted); font-weight: 400; }
.export-disclosure { min-width: 0; border-top: 1px solid var(--line); }
.export-disclosure-trigger { width: 100%; min-height: 44px; padding: 4px 0; display: flex; align-items: center; gap: 8px; color: var(--ink); text-align: left; font-size: 14px; }
.export-detail-value { margin-left: auto; font-size: 13px; color: var(--muted); }
.export-disclosure-trigger[aria-expanded="true"] svg { transform: rotate(180deg); }
.export-disclosure-content { display: grid; gap: 12px; padding-bottom: 8px; }
.export-disclosure-content .export-field-actions button, .export-disclosure-content .matrix-picker-actions button { min-height: 38px; }
.export-field-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(96px, 1fr)); }
.export-file-ready { display: grid; justify-items: center; text-align: center; gap: 10px; padding: 16px 0; color: var(--blue); }
.export-file-ready strong { color: var(--ink); overflow-wrap: anywhere; max-width: 100%; }
.export-dialog-footer { justify-content: space-between; gap: 10px; background: var(--surface); }
.export-dialog-footer .primary-button, .export-dialog-footer .secondary-button { flex: 0 0 auto; min-height: 44px; }
.export-share-footer { justify-content: flex-end; flex-wrap: wrap; }
.export-result { display: flex; flex-wrap: wrap; align-items: baseline; gap: 3px 8px; font-size: 13px; color: var(--muted); min-width: 0; }
.export-result strong { color: var(--ink); font-size: 14px; }
.export-result .export-validation { color: var(--red); }
.export-result .export-text-button { padding: 0; min-height: 32px; }
.export-preview-content .export-preview-table-wrap { max-height: min(53dvh, 460px); overflow: auto; }
.export-preview-content .export-preview-table:not(.export-preview-table-matrix) thead th { background: var(--export-header); color: #fff; }
.export-preview-content .matrix-field-row th { color: var(--ink); background: var(--surface-soft); }
@media (pointer: coarse) {
  .export-format-options button, .export-tools button, .export-dialog-head .icon-button,
  .export-settings-tabs button, .export-subjects button, .export-field-list label { min-height: 44px; }
  .export-dialog-head .icon-button { min-width: 44px; }
}
@media (max-width: 600px) {
  .export-dialog-backdrop { align-items: end; padding: 0; }
  .export-dialog, .export-dialog.export-wide {
    width: 100%;
    max-height: calc(100dvh - max(10px, env(safe-area-inset-top, 0px)));
    border-radius: 20px 20px 0 0;
    border-bottom: 0;
    padding: 0;
  }
  .export-dialog-head, .export-dialog-footer { padding: 12px max(16px, env(safe-area-inset-right, 0px)) 12px max(16px, env(safe-area-inset-left, 0px)); }
  .export-body { padding: 3px max(16px, env(safe-area-inset-right, 0px)) 12px max(16px, env(safe-area-inset-left, 0px)); }
  .export-dialog-footer { padding-bottom: max(12px, env(safe-area-inset-bottom, 0px)); }
  .export-dialog select, .export-input-label input:not([type="checkbox"]) { font-size: 16px; }
}
@media (max-width: 360px) {
  .export-pair { grid-template-columns: minmax(0, 1fr); }
}
@media (min-width: 601px) and (max-height: 460px) {
  .export-dialog-backdrop { padding: 8px; }
  .export-dialog { max-height: calc(100dvh - 16px); }
  .export-dialog-head, .export-dialog-footer { padding-top: 8px; padding-bottom: 8px; }
  .export-basics { gap: 8px; }
}
</style>
