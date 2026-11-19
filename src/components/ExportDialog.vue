<script setup>
/**
 * Excel 导出面板。
 *
 * 从 RecordsPage.vue 里抽出来 —— 它有 400 多行模板、20 多个 computed，
 * 混在成绩列表里既看不清边界，也没法单独验证。抽出来之后页面只管
 * 「用哪些成绩导出」，剩下的事（范围、筛选、布局、分列、配色）全在这里。
 *
 * 对外只需要三样东西：
 *   - 当前筛选结果（范围选「当前查询」时用）
 *   - 已勾选的成绩（范围选「已选记录」时用）
 *   - 筛选是否生效（只影响文案是「当前筛选」还是「当前列表」）
 * 科目名 / 科目颜色 / 全部成绩 / 提示条都直接从 store 取。
 */
import { computed, nextTick, reactive, ref, shallowRef, watch } from "vue";
import { Check, FileSpreadsheet, X } from "@lucide/vue";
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
  /** 页面筛选栏是否有生效条件，只用来决定范围按钮上的文案 */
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
  { value: "rows", label: "明细行", hint: "一行一条成绩，字段做列" },
  { value: "matrix", label: "按卷子分列", hint: "一套卷子占一列，竖着对比" }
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
  { value: "all", label: "全部类型", hint: "试卷、习题、合成" },
  { value: "paper", label: "试卷", hint: "成套成绩" },
  { value: "exercise", label: "习题", hint: "单题或习题册" },
  { value: "composite", label: "合成", hint: "汇总成绩" }
];
const exportPaperVariantOptions = [
  { value: "all", label: "全部卷型", hint: "不限制真题/模拟" },
  { value: "true", label: "真题", hint: "历年真题" },
  { value: "mock", label: "模拟卷", hint: "模考套卷" }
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
const exportSelectionLabel = computed(() => {
  if (exportForm.scope === "selected") return `已选 ${props.selectedRecords.length} 条`;
  if (exportForm.scope === "all") return `全部 ${store.records.length} 条`;
  if (props.scopeLabel) return `${props.scopeLabel} · ${props.filteredRecords.length} 条`;
  return props.hasActiveFilters ? `当前筛选 ${props.filteredRecords.length} 条` : `当前列表 ${props.filteredRecords.length} 条`;
});
const exportSubjectLabel = computed(() => {
  if (!exportForm.subjectIds.length && subjectGroups.value.length === 1) return subjectGroups.value[0].name;
  if (!exportForm.subjectIds.length) return "全部科目";
  if (exportForm.subjectIds.length === 1) return store.subjectName(exportForm.subjectIds[0]);
  return `${exportForm.subjectIds.length} 个科目`;
});
const exportTypeLabel = computed(() => {
  const type = exportRecordTypeOptions.find((option) => option.value === exportForm.recordType)?.label || "全部类型";
  const variant = exportPaperVariantOptions.find((option) => option.value === exportForm.paperVariant)?.label || "全部卷型";
  return exportForm.paperVariant === "all" ? type : `${type} · ${variant}`;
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
const exportMatrixGroupCount = computed(() => exportMatrix.value.groupCount);
const exportMatrixColumnCount = computed(() => exportMatrixGroupCount.value * exportMatrix.value.fields.length);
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
const exportPreviewCount = computed(() => {
  const rows = isMatrixExport.value ? exportMatrix.value.rowCount : previewRecords.value.length;
  return rows ? rows + 1 : 0;
});
const previewLimited = computed(() => isMatrixExport.value
  ? exportMatrix.value.rowCount > previewRowLimit || exportMatrix.value.groupCount > previewGroupLimit
  : previewRecords.value.length > previewRowLimit);
const invalidDates = computed(() => Boolean(exportForm.from && exportForm.to && exportForm.from > exportForm.to));
const exportReady = computed(() => !invalidDates.value && exportActualCount.value > 0 &&
  (isMatrixExport.value ? exportForm.matrixFields.length > 0 : exportForm.columns.length > 0));
const exportLayoutHint = computed(() => isMatrixExport.value
  ? `每套 ${exportForm.matrixFields.length} 个字段，组内按套号排列`
  : "一行一条成绩，可在 Excel 中筛选和排序");

watch(() => exportForm.mergeYears, merge => saveSetting(exportYearModeStorageKey, merge ? "merge" : "separate"));
watch(() => props.modelValue, open => {
  readyFile.value = null;
  if (!open) return;
  exportForm.scope = props.showSelection && props.selectedRecords.length ? "selected" : "filtered";
  Object.assign(exportForm, { subjectIds: [], recordType: "all", paperVariant: "all", from: "", to: "" });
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

function clearExportSubjects() {
  exportForm.subjectIds = [];
}

function setExportRecordType(value) {
  exportForm.recordType = value;
  if (value !== "all" && value !== "paper") {
    exportForm.paperVariant = "all";
  }
}

function chooseExportPaperVariant(value) {
  if (exportForm.recordType !== "all" && exportForm.recordType !== "paper") return;
  exportForm.paperVariant = value;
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
    <section ref="dialogRef" class="export-dialog" role="dialog" aria-modal="true" aria-labelledby="export-dialog-title">
      <div class="export-dialog-head">
        <div>
          <h2 id="export-dialog-title">{{ readyFile ? "Excel 文件已就绪" : "Excel 表格预览" }}</h2>
          <span class="section-meta">{{ exportSelectionLabel }} · {{ exportSubjectCount }} 个科目</span>
        </div>
        <button class="icon-button" type="button" title="关闭预览" aria-label="关闭预览" @click="closeExportDialog">
          <X :size="17" />
        </button>
      </div>

      <div v-if="readyFile" class="export-file-ready" role="status">
        <FileSpreadsheet :size="32" /><strong>{{ readyFile.name }}</strong>
        <p>工作簿已生成，可以下载，或在系统分享菜单中选取存储位置。</p>
      </div>
      <div v-else class="export-dialog-layout">
        <div class="export-dialog-main">
          <div class="export-summary-strip">
            <article>
              <span>预览明细</span>
              <strong>{{ exportActualCount }}</strong>
              <small>{{ exportSubjectLabel }} · {{ exportTypeLabel }}</small>
            </article>
            <article>
              <span>{{ isMatrixExport ? "当前表数据列" : "当前表数据行" }}</span>
              <strong>{{ isMatrixExport ? exportMatrixColumnCount : exportPreviewCount }}</strong>
              <small>{{ isMatrixExport ? `${exportMatrixGroupCount} 套卷子 · 每套 ${exportMatrix.fields.length} 列` : "底部附平均分" }}</small>
            </article>
          </div>

          <div class="export-option-section">
            <div class="export-option-title">
              <strong>导出范围</strong>
              <span>选择要放进文件的成绩</span>
            </div>
            <div class="export-segmented">
              <button type="button" :class="{ active: exportForm.scope === 'filtered' }" @click="exportForm.scope = 'filtered'">
                {{ scopeLabel ? "首页当前范围" : "当前查询" }}
                <small>{{ filteredRecords.length }} 条</small>
              </button>
              <button v-if="showSelection" type="button" :class="{ active: exportForm.scope === 'selected' }" :disabled="!selectedRecords.length" @click="exportForm.scope = 'selected'">
                已选记录
                <small>{{ selectedRecords.length }} 条</small>
              </button>
              <button type="button" :class="{ active: exportForm.scope === 'all' }" @click="exportForm.scope = 'all'">
                全部成绩
                <small>{{ store.records.length }} 条</small>
              </button>
            </div>
          </div>

          <div class="export-option-section">
            <div class="export-option-title">
              <strong>导出筛选</strong>
              <span>按练习日期、科目或卷型缩小范围</span>
            </div>
            <div class="export-date-fields">
              <label>开始日期<input v-model="exportForm.from" type="date" :max="exportForm.to || undefined" /></label>
              <label>结束日期<input v-model="exportForm.to" type="date" :min="exportForm.from || undefined" /></label>
              <button v-if="exportForm.from || exportForm.to" type="button" class="text-link"
                @click="exportForm.from = ''; exportForm.to = ''">清除日期</button>
            </div>
            <p v-if="invalidDates" class="export-validation" role="alert">结束日期应等于或晚于开始日期。</p>
            <div class="export-filter-block">
              <div class="export-filter-head">
                <strong>科目</strong>
                <button type="button" :class="{ active: !exportForm.subjectIds.length }" @click="clearExportSubjects">
                  全部科目
                </button>
              </div>
              <div class="export-subject-grid">
                <button
                  v-for="subject in exportAvailableSubjects"
                  :key="subject.id"
                  class="export-subject-option"
                  type="button"
                  :class="{ active: exportForm.subjectIds.includes(subject.id) }"
                  :style="{ '--subject-color': subject.color }"
                  @click="toggleExportSubject(subject.id)"
                >
                  <span class="subject-dot"></span>
                  <span>{{ subject.name }}</span>
                  <small>{{ subject.count }} 条</small>
                  <Check v-if="exportForm.subjectIds.includes(subject.id)" :size="14" />
                </button>
              </div>
            </div>
            <div class="export-filter-split">
              <div class="export-filter-block">
                <div class="export-filter-head">
                  <strong>记录类型</strong>
                </div>
                <div class="export-choice-grid">
                  <button
                    v-for="option in exportRecordTypeOptions"
                    :key="option.value"
                    class="export-choice-option"
                    type="button"
                    :class="{ active: exportForm.recordType === option.value }"
                    @click="setExportRecordType(option.value)"
                  >
                    <span>{{ option.label }}</span>
                    <small>{{ option.hint }}</small>
                  </button>
                </div>
              </div>
              <div class="export-filter-block">
                <div class="export-filter-head">
                  <strong>卷型</strong>
                </div>
                <div class="export-choice-grid">
                  <button
                    v-for="option in exportPaperVariantOptions"
                    :key="option.value"
                    class="export-choice-option"
                    type="button"
                    :disabled="exportForm.recordType !== 'all' && exportForm.recordType !== 'paper'"
                    :class="{ active: exportForm.paperVariant === option.value }"
                    @click="chooseExportPaperVariant(option.value)"
                  >
                    <span>{{ option.label }}</span>
                    <small>{{ option.hint }}</small>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div class="export-option-section">
            <div class="export-option-title">
              <strong>工作表布局</strong>
              <span>按你习惯的方式显示单表或分科目</span>
            </div>
            <div class="export-segmented two">
              <button type="button" :class="{ active: exportForm.sheetMode === 'single' }" @click="exportForm.sheetMode = 'single'">
                单表明细
                <small>适合汇总查看</small>
              </button>
              <button type="button" :class="{ active: exportForm.sheetMode === 'subject' }" @click="exportForm.sheetMode = 'subject'">
                按科目分表
                <small>适合分类复盘</small>
              </button>
            </div>
          </div>

          <div class="export-option-section">
            <div class="export-option-title">
              <strong>表格布局</strong>
              <span>{{ exportLayoutHint }}</span>
            </div>
            <div class="export-segmented two">
              <button
                v-for="option in exportLayoutOptions"
                :key="option.value"
                type="button"
                :class="{ active: exportForm.layout === option.value }"
                @click="setExportLayout(option.value)"
              >
                {{ option.label }}
                <small>{{ option.hint }}</small>
              </button>
            </div>
          </div>

          <div v-if="isMatrixExport" class="export-option-section">
            <div class="export-option-title">
              <strong>年份识别</strong>
              <span>自动识别简称、全称与套号；没有年份的名称单独归组，不用练习日期猜年份。</span>
            </div>
            <div class="export-segmented two" role="group" aria-label="年份分组方式">
              <button type="button" :class="{ active: !exportForm.mergeYears }" :aria-pressed="!exportForm.mergeYears" @click="exportForm.mergeYears = false">
                按年份分开（推荐）<small>26张八与27张八各占一组</small>
              </button>
              <button type="button" :class="{ active: exportForm.mergeYears }" :aria-pressed="exportForm.mergeYears" @click="exportForm.mergeYears = true">
                跨年份合并<small>适合把历年真题放在同一组</small>
              </button>
            </div>
            <p class="export-recognition-example">{{ exportForm.mergeYears ? '26张八1、27张宇八套卷第2套 → 张宇八套卷' : '26张八1、2026张宇八套卷第2套 → 2026 张宇八套卷；27张八 → 2027 张宇八套卷' }}</p>
          </div>

          <div v-if="!isMatrixExport" class="export-option-section">
            <div class="export-option-title">
              <strong>导出字段</strong>
              <span>至少保留一项，可按需要精简</span>
            </div>
            <div class="export-field-actions">
              <button type="button" @click="resetExportColumns">恢复推荐</button>
              <button type="button" @click="selectAllExportColumns">全选字段</button>
            </div>
            <div class="export-field-groups">
              <div v-for="group in exportColumnGroups" :key="group.id" class="export-field-group">
                <strong>{{ group.label }}</strong>
                <div class="export-field-grid">
                  <button
                    v-for="column in group.columns"
                    :key="column.id"
                    class="export-field-option"
                    type="button"
                    :class="{ active: exportForm.columns.includes(column.id) }"
                    @click="toggleExportColumn(column.id)"
                  >
                    <span class="export-field-check">
                      <Check v-if="exportForm.columns.includes(column.id)" :size="13" />
                    </span>
                    {{ column.label }}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div v-else class="export-option-section">
            <div class="export-option-title">
              <strong>每组包含</strong>
              <span>每套卷子下面并排显示的字段，至少保留一项</span>
            </div>
            <div class="export-field-actions">
              <button type="button" @click="resetExportMatrixFields">恢复推荐</button>
            </div>
            <div class="export-field-grid export-field-grid-flat">
              <button
                v-for="field in exportMatrixFieldOptions"
                :key="field.id"
                class="export-field-option"
                type="button"
                :class="{ active: exportForm.matrixFields.includes(field.id) }"
                @click="toggleExportMatrixField(field.id)"
              >
                <span class="export-field-check">
                  <Check v-if="exportForm.matrixFields.includes(field.id)" :size="13" />
                </span>
                {{ field.label }}
              </button>
            </div>
          </div>

          <div v-if="isMatrixExport" class="export-option-section">
            <div class="export-option-title">
              <strong>每列包含哪些成绩</strong>
              <span>点一下把不需要的从这一列去掉 —— 比如阅读只保留 11 年往后的，其它列同理</span>
            </div>
            <div class="export-field-actions">
              <button type="button" @click="keepAllMatrixRecords">全部保留</button>
              <button type="button" @click="dropAllMatrixRecords">全部去掉</button>
              <span v-if="exportMatrixExcludedCount" class="export-selection-note">已排除 {{ exportMatrixExcludedCount }} 条</span>
            </div>

            <div v-if="exportMatrixAll.length" class="matrix-picker">
              <div v-for="group in exportMatrixAll" :key="group.key" class="matrix-picker-group">
                <div class="matrix-picker-head">
                  <strong :style="{ color: group.subjectColor || undefined }">{{ group.label }}</strong>
                  <span>{{ group.subjectName }} · 已选 {{ groupSelectedCount(group) }} / {{ group.records.length }}</span>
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
            <p v-else class="export-preview-empty">当前范围内还没有可以分组的成绩。</p>
          </div>

          <div class="export-option-section export-preview-section">
            <div class="export-option-title">
              <strong>在线表格预览</strong>
              <span v-if="isMatrixExport">{{ exportForm.mergeYears ? '同科目、同系列跨年份合并。' : '每个科目按年份和系列分组。' }}组内按套号排列，底部显示平均分。</span>
              <span v-else>最后一行显示计入统计的成绩平均值。</span>
            </div>

            <div v-if="exportForm.sheetMode === 'subject' && subjectGroups.length" class="export-sheet-picker" role="group" aria-label="预览科目工作表">
              <button v-for="group in subjectGroups" :key="group.key" type="button" class="secondary-button compact"
                :aria-pressed="previewSheet?.key === group.key" @click="previewSheetKey = group.key">{{ group.name }} · {{ group.records.length }}</button>
            </div>
            <label v-if="!isMatrixExport" class="export-order">明细顺序
              <select v-model="exportForm.order"><option value="source">跟随来源列表</option><option value="name">按试卷名称</option></select>
            </label>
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
                      :style="{ '--subject-color': group.subjectColor || '#2563eb' }"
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
                <template v-if="exportMatrixAll.length">所有成绩都被排除了 —— 点上面「全部保留」就能恢复。</template>
                <template v-else>当前范围内没有可以按卷子分组的数据，换成「明细行」试试。</template>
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
              <p v-else class="export-preview-empty">没有符合条件的成绩。可调整日期或导出范围。</p>
            </div>
          </div>
        </div>

        <aside class="export-dialog-side">
          <label class="export-input-label">
            文件名
            <input v-model.trim="exportForm.filename" placeholder="成绩导出" />
          </label>
          <div class="export-option-title">
            <strong>表格颜色</strong>
            <span>科目颜色会同步到科目列与得分率</span>
          </div>
          <div class="export-theme-list">
            <button
              v-for="theme in exportThemeOptions"
              :key="theme.id"
              class="export-theme-option"
              type="button"
              :class="{ active: exportForm.theme === theme.id }"
              @click="exportForm.theme = theme.id"
            >
              <span class="export-theme-preview" :style="{ '--theme-color': `#${theme.header}`, '--theme-accent': `#${theme.accent}` }"></span>
              <span>{{ theme.label }}</span>
              <Check v-if="exportForm.theme === theme.id" class="export-theme-selected" :size="15" />
            </button>
          </div>
          <label class="export-switch-row">
            <input v-model="exportForm.includeSummary" type="checkbox" />
            <span>
              <strong>包含导出概览</strong>
              <small>按科目列出计分条数、累计得分、加权得分率和用时</small>
            </span>
          </label>
          <div class="export-preview-card">
            <FileSpreadsheet :size="20" />
            <strong aria-live="polite">{{ exportActualCount }} 条明细 · {{ totals.count }} 条计分</strong>
            <span v-if="totals.overlap">{{ totals.overlap }} 条合成成绩与其他计分记录共用来源，仅保留在明细。</span>
            <span v-if="totals.unscored">{{ totals.unscored }} 条缺少有效得分或满分，仅保留在明细。</span>
            <span>{{ isMatrixExport ? `当前表 ${exportMatrixColumnCount} 个数据列` : `${exportForm.columns.length} 个字段` }}</span>
            <span>{{ exportForm.sheetMode === "subject" ? `${exportSubjectCount} 个科目分表` : "1 个明细表" }}</span>
            <span>{{ isMatrixExport ? `当前表按 ${exportMatrixGroupCount} 套卷子分列` : "明细行" }}</span>
          </div>
        </aside>
      </div>

      <div v-if="readyFile" class="export-dialog-footer">
        <button class="secondary-button" type="button" :disabled="isSharing" @click="showFileActions(null)">返回设置</button>
        <button class="secondary-button" type="button" :disabled="isSharing" @click="downloadAndClose(readyFile)">下载 Excel</button>
        <button ref="primaryAction" class="primary-button" type="button" :disabled="isSharing" @click="shareFile">分享或存到文件</button>
      </div>
      <div v-else class="export-dialog-footer">
        <button class="secondary-button" type="button" :disabled="isExporting" @click="closeExportDialog">关闭</button>
        <button ref="primaryAction" class="primary-button" type="button" :disabled="isExporting || !exportReady" @click="exportExcel">
          <FileSpreadsheet :size="17" />
          {{ isExporting ? "正在导出..." : "导出 Excel" }}
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.export-date-fields, .export-sheet-picker, .export-order { display: flex; flex-wrap: wrap; align-items: end; gap: 10px; margin-bottom: 14px; }
.export-date-fields label { display: grid; flex: 1 1 140px; gap: 4px; min-width: 0; }
.export-date-fields input { width: 100%; min-width: 0; }
.export-order { align-items: center; }
.export-order select { width: auto; }
.export-sheet-picker button[aria-pressed="true"] { color: var(--blue); background: var(--blue-soft); border-color: var(--blue); }
.export-validation { color: var(--red); }
.export-file-ready { display: grid; justify-items: center; text-align: center; gap: 10px; padding: 32px 20px; overflow-wrap: anywhere; }
.export-file-ready p { margin: 0; }
.export-dialog-footer { flex-wrap: wrap; }

.export-recognition-example {
  margin: 12px 0 0;
  padding: 12px 14px;
  border-left: 3px solid var(--blue);
  border-radius: var(--r-sm);
  background: var(--blue-soft);
  color: var(--ink);
  font-size: 12px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
</style>
