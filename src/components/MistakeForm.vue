<script setup>
import { computed, nextTick, reactive, ref, watch } from "vue";
import { BookOpenCheck, Save, Sparkles } from "@lucide/vue";
import MistakeHistoryField from "./MistakeHistoryField.vue";
import { recordTitle } from "../utils/recordDisplay";
import ImageUploader from "./ImageUploader.vue";
import { useFormDraft } from "../composables/useFormDraft";
import { cleanImageRoles } from "../utils/imageRoles";
import { useUnsavedFields } from "../composables/useUnsavedChanges";
import { useTrackerStore } from "../stores/tracker";
import { analyzeMistakeImage, analyzeMistakeImageUrl } from "../services/aiReview";
import { MISTAKE_DIFFICULTY_OPTIONS } from "../utils/mistakeQueue";
import { reviewDateKey } from "../utils/mistakeReview";

const props = defineProps({
  mistake: { type: Object, default: null },
  initialDraft: { type: Object, default: null },
  /**
   * 「基于某条成绩新增错题」时传进来的成绩 id，用来预填标题和科目。
   *
   * 做成 prop 而不是自己去读 route.query：地址栏里的 query 随时会被别的东西
   * 冲掉（这个页面一改筛选就会 replace 掉整个 query），而它一变下面那个
   * 填充 watcher 就会重跑一遍，把已经填好的内容清空。让页面「读到就摘掉」
   * 反而更稳 —— 见 MistakesPage。
   */
  sourceRecordId: { type: String, default: "" }
});

const emit = defineEmits(["saved"]);
const store = useTrackerStore();
const files = ref([]);
const uploaderResetKey = ref(0);
const isSaving = ref(false);
const isAnalyzing = ref(false);
const aiMessage = ref("");
const formError = ref("");
const titleField = ref(null);
let draftVersion = 0;
const hiddenHistory = ref(readHiddenHistory());

function blankDraft() {
  return { subjectId: "", title: "", knowledgePoint: "", reason: "concept", status: "待复盘",
    difficulty: "中等", imageRoles: {}, sourceRecordId: "", questionText: "", analysis: "", nextReviewAt: "" };
}
const form = reactive(blankDraft());

/* ------------------------------------------------------------------ *
 * 「填了一半」保护
 *
 * 错题表单比成绩表单更容易被误关，因为它的成本更高：要传图、要跑一次
 * AI 解析。而 AI 解析是**代码写进去的**（analyzeWithAi 直接改
 * form.title / questionText / analysis），一个 input 事件都没有 ——
 * 所以判脏只能比字段值，不能看事件。
 *
 * 默认值填完后记录基线，之后手动修改的字段与图片分类都进入草稿。
 * 图片单独算一路：它是「已选但未保存」的文件，不在 form 里。
 * ------------------------------------------------------------------ */
const { isDirty, resetDirty } = useUnsavedFields(
  form,
  Object.keys(form),
  { extraDirty: () => files.value.length > 0, onDiscard: () => drafts.clear() }
);

const relatedImages = computed(() => (props.mistake ? store.images.filter((image) => image.ownerType === "mistake" && image.ownerId === props.mistake.id) : []));
const aiAvailable = computed(() => Boolean(files.value.length || relatedImages.value.some((image) => image.url || image.blob)));
function setFiles(next) {
  const kept = new Set(next.map(item => item.id));
  const removed = new Set(files.value.filter(item => !kept.has(item.id)).map(item => item.id));
  if (removed.size) form.imageRoles = Object.fromEntries(Object.entries(form.imageRoles).filter(([id]) => !removed.has(id)));
  files.value = next;
}
function setImageRole(id, role) { form.imageRoles = cleanImageRoles({ ...form.imageRoles, [id]: role }); }
const sourceRecord = computed(() => store.recordMap.get(props.mistake?.sourceRecordId || props.sourceRecordId));
const titleHistory = computed(() => store.mistakes.map(item => item.title));
const knowledgeHistory = computed(() => store.mistakes.map(item => item.knowledgePoint));
const analysisHistory = computed(() => store.mistakes.map(item => item.analysis));

function hideSuggestions(field, values) {
  const next = { ...hiddenHistory.value, [field]: [...new Set([...(hiddenHistory.value[field] || []), ...values])] };
  hiddenHistory.value = next;
  writeHiddenHistory(next);
}

function readHiddenHistory() {
  if (typeof localStorage === "undefined") return {};
  try {
    return JSON.parse(localStorage.getItem("exam-tracker-hidden-mistake-history") || "{}");
  } catch {
    return {};
  }
}

function writeHiddenHistory(value) {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem("exam-tracker-hidden-mistake-history", JSON.stringify(value));
}

async function analyzeWithAi() {
  if (isSaving.value || isAnalyzing.value) return;
  const version = draftVersion;
  const source = getAiImageSource();
  if (!source) {
    aiMessage.value = "请先上传一张错题图片。";
    return;
  }
  isAnalyzing.value = true;
  aiMessage.value = "";
  try {
    const context = {
      subjectName: store.subjectName(form.subjectId),
      currentTitle: form.title,
      currentKnowledgePoint: form.knowledgePoint,
      currentAnalysis: form.analysis
    };
    const result = source.type === "url" ? await analyzeMistakeImageUrl(source.value, context) : await analyzeMistakeImage(source.value, context);
    if (draftVersion !== version) return;
    form.title = result.title || form.title;
    form.knowledgePoint = result.knowledgePoint || form.knowledgePoint;
    form.questionText = result.questionText || form.questionText;
    form.analysis = result.analysis || form.analysis;
    aiMessage.value = "AI 解析已填入表单，请检查后保存。";
  } catch (error) {
    if (draftVersion === version) aiMessage.value = readableAiError(error);
  } finally {
    if (draftVersion === version) isAnalyzing.value = false;
  }
}

function getAiImageSource() {
  if (files.value[0]) return { type: "file", value: files.value[0].file };
  const existing = relatedImages.value.find((image) => image.url || image.blob);
  if (!existing) return null;
  if (existing.url) return { type: "url", value: existing.url };
  return { type: "file", value: existing.blob };
}

function readableAiError(error) {
  const message = String(error?.message || "");
  const parsed = parseErrorMessage(message);
  if (parsed) return `AI 解析失败：${parsed}`;
  if (/OPENAI_API_KEY/i.test(message)) return "AI 服务还没有配置 API Key。";
  if (/Missing auth token|Invalid auth token|401/i.test(message)) return "请先登录后使用 AI 解析。";
  if (/too large/i.test(message)) return "图片过大，请裁剪后再试。";
  return "AI 解析失败，请稍后再试。";
}

function parseErrorMessage(message) {
  try {
    const parsed = JSON.parse(message);
    if (typeof parsed.error === "string") return parsed.error;
    return parsed.error?.message || parsed.message || "";
  } catch {
    return "";
  }
}

function resetExtras() {
  draftVersion++;
  files.value = [];
  uploaderResetKey.value++;
  aiMessage.value = "";
  isAnalyzing.value = false;
  formError.value = "";
}

function fillSource(record) {
  const clean = !isDirty.value;
  form.subjectId = record.subjectId;
  if (clean && !form.title) {
    form.title = recordTitle(record) + " 错题";
    resetDirty();
  }
}

watch([() => props.mistake?.id, () => props.sourceRecordId], () => {
  resetExtras();
  const source = props.mistake || {};
  const defaults = blankDraft();
  for (const key of Object.keys(defaults)) form[key] = source[key] ?? defaults[key];
  form.subjectId = source.subjectId || store.visibleSubjects[0]?.id || "";
  form.sourceRecordId = source.sourceRecordId || props.sourceRecordId || "";
  form.nextReviewAt = reviewDateKey(source.nextReviewAt);
  resetDirty();
  if (!props.mistake && sourceRecord.value) fillSource(sourceRecord.value);
}, { immediate: true });

watch(() => sourceRecord.value?.id, (id) => {
  if (id && !props.mistake) fillSource(sourceRecord.value);
});
watch(() => store.visibleSubjects[0]?.id, (id) => {
  if (!form.subjectId && id) {
    const clean = !isDirty.value;
    form.subjectId = id;
    if (clean) resetDirty();
  }
});

async function submit(event) {
  if (isSaving.value || isAnalyzing.value) return;
  formError.value = "";
  if (!form.title.trim()) {
    formError.value = "请先填写错题标题。";
    titleField.value?.focus();
    return;
  }
  if (!props.mistake && props.sourceRecordId && !sourceRecord.value) {
    formError.value = "关联成绩尚未找到，请确认这条成绩仍在成绩列表中。";
    return;
  }
  const again = !props.mistake && event.submitter?.value === "continue";
  const version = draftVersion;
  isSaving.value = true;
  try {
    const payload = { ...form, imageRoles: cleanImageRoles(form.imageRoles), title: form.title.trim(), knowledgePoint: form.knowledgePoint.trim(), analysis: form.analysis.trim() };
    const draft = await drafts.beginCommit();
    if (props.mistake) await store.updateMistake(props.mistake.id, payload, files.value, draft);
    else await store.addMistake(payload, files.value, draft);
    drafts.committed();
    if (draftVersion !== version) return;
    if (again) Object.assign(form, blankDraft(), { subjectId: payload.subjectId, sourceRecordId: payload.sourceRecordId });
    resetExtras();
    resetDirty();
    if (again) {
      await nextTick();
      titleField.value?.focus();
    } else emit("saved");
  } catch (error) {
    if (draftVersion === version) formError.value = error.message || "错题保存失败，请重试。";
  } finally {
    isSaving.value = false;
    await drafts.restart();
  }
}

const drafts = useFormDraft({
  context: () => ({ kind: "mistake", account: store.user?.id || "local", editId: props.mistake?.id || "", sourceId: props.sourceRecordId || props.mistake?.sourceRecordId || "" }),
  form, files, dirty: isDirty, initial: props.initialDraft,
  restore: draft => { Object.assign(form, draft.values); files.value = draft.files; }
});
const draftMessage = drafts.message;
</script>

<template>
  <form class="form-grid" @submit.prevent="submit">
    <div v-if="formError" class="inline-alert danger">{{ formError }}</div>
    <div class="form-row two">
      <label>
        科目
        <select v-model="form.subjectId" :disabled="Boolean(sourceRecord) && !mistake" required>
          <option v-if="form.subjectId && !store.visibleSubjects.some(subject => subject.id === form.subjectId)" :value="form.subjectId">{{ store.subjectName(form.subjectId) }}</option>
          <option v-for="subject in store.visibleSubjects" :key="subject.id" :value="subject.id">{{ subject.name }}</option>
        </select>
      </label>
      <MistakeHistoryField :key="'knowledgePoint' + uploaderResetKey" v-model="form.knowledgePoint" label="知识点"
        :history="knowledgeHistory" :hidden="hiddenHistory.knowledgePoint" @hide="hideSuggestions('knowledgePoint', $event)" />
      <label>
        难度
        <!-- 取值来自 utils/mistakeQueue.js 的常量：筛选下拉用的是同一份，
             手写一份的话改了这边忘了那边，筛选就会选不出东西。 -->
        <select v-model="form.difficulty">
          <option v-for="level in MISTAKE_DIFFICULTY_OPTIONS" :key="level" :value="level">{{ level }}</option>
        </select>
      </label>
    </div>

    <div class="form-row two">
      <label>
        掌握状态
        <select v-model="form.status">
          <option value="待复盘">待复盘</option>
          <option value="不熟">不熟</option>
          <option value="不会">不会</option>
          <option value="已整理">已整理</option>
          <option value="已掌握">已掌握</option>
        </select>
      </label>
      <label>
        下次复习
        <input v-model="form.nextReviewAt" type="date" />
      </label>
    </div>

    <MistakeHistoryField :key="'title' + uploaderResetKey" v-model="form.title" label="错题标题" ref="titleField" required
        :history="titleHistory" :hidden="hiddenHistory.title" @hide="hideSuggestions('title', $event)" />

    <p v-if="sourceRecord" class="form-tip">
      <BookOpenCheck :size="16" />
      关联成绩：{{ recordTitle(sourceRecord) }} · {{ sourceRecord.score }} / {{ sourceRecord.fullScore }}
    </p>

    <MistakeHistoryField :key="'analysis' + uploaderResetKey" v-model="form.analysis" label="解析与复盘" manual
        :history="analysisHistory" :hidden="hiddenHistory.analysis" @hide="hideSuggestions('analysis', $event)" />

    <ImageUploader
      :images="relatedImages"
      :picked="files" :roles="form.imageRoles" :reset-key="uploaderResetKey"
      @role="setImageRole"
      @files="setFiles"
      @remove="store.removeImage"
    />

    <div class="ai-action-row">
      <button class="secondary-button" type="button" :disabled="isSaving || isAnalyzing || !aiAvailable" @click="analyzeWithAi">
        <Sparkles :size="17" :class="{ spinning: isAnalyzing }" />
        {{ isAnalyzing ? "解析中..." : "AI 解析图片" }}
      </button>
      <span v-if="aiMessage" class="ai-status">{{ aiMessage }}</span>
    </div>

    <small v-if="draftMessage" role="status">{{ draftMessage }}</small>
    <div class="mistake-save-actions">
      <button class="primary-button" type="submit" value="finish" :disabled="isSaving || isAnalyzing">
        <Save :size="17" />
        {{ isSaving ? "保存中..." : props.mistake ? "保存错题" : "新增错题" }}
      </button>
      <button v-if="!mistake" class="secondary-button" type="submit" value="continue" :disabled="isSaving || isAnalyzing">保存并再记一题</button>
    </div>
    <p class="form-tip">
      <BookOpenCheck :size="16" />
      {{ store.user ? "图片会压缩后上传到 Cloudflare R2，并在本地保留索引缓存。" : "未登录时图片只会离线保存到当前设备。" }}
    </p>
  </form>
</template>

<style scoped>
.mistake-save-actions { display: flex; flex-wrap: wrap; gap: 8px; }
</style>
