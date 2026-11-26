<script setup>
/**
 * 错题详情 = 连续复习界面。
 *
 * 设计目标：一题一题往下过，尽量不离开键盘、不来回跳页。
 * - 上一题 / 下一题沿用列表页的筛选与排序（条件通过 URL query 带过来），
 *   所以「筛出 5 道不熟的题」就能顺着这 5 道翻完。
 * - 状态可以就地切换，不用进编辑表单。
 * - 桌面端支持快捷键：← → 翻题，1–5 切换状态。
 * - 一轮复习按进入时的顺序翻题，评分和改期后仍能继续。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { ArrowLeft, BookOpenCheck, Check, ChevronLeft, ChevronRight, Edit3, RotateCcw, Trash2 } from "@lucide/vue";
import MistakeForm from "../components/MistakeForm.vue";
import DsEmptyState from "../components/ds/DsEmptyState.vue";
import DsPageHeader from "../components/ds/DsPageHeader.vue";
import { useConfirm } from "../composables/useConfirm";
import { useLocalDay } from "../composables/useLocalDay";
import { confirmDiscardChanges } from "../composables/useUnsavedChanges";
import { useTrackerStore } from "../stores/tracker";
import { imageRole, imageRoles } from "../utils/imageRoles";
import { isReviewDue, recordedReviews, REVIEW_HISTORY_LIMIT, reviewDateKey } from "../utils/mistakeReview";
import { MISTAKE_STATUS_OPTIONS, filterAndSortMistakes, readMistakeFilters, readMistakePage, toMistakeQuery } from "../utils/mistakeQueue";

const route = useRoute();
const router = useRouter();
const store = useTrackerStore();
const { confirm } = useConfirm();

const isEditing = ref(false);
const savingStatus = ref("");
const today = useLocalDay();
const showAnalysis = ref(false);
const reviewChoice = ref("");
const completedId = ref("");
const showAllReviews = ref(false);

const mistake = computed(() => store.mistakes.find((item) => item.id === route.params.id));
const images = computed(() =>
  mistake.value ? store.images.filter((item) => item.ownerType === "mistake" && item.ownerId === mistake.value.id) : []
);

const revealedImages = ref({});
const imageGroups = computed(() => Object.entries(imageRoles).map(([role, label]) => ({
  role, label, items: images.value.filter(item => imageRole(mistake.value?.imageRoles, item.id) === role)
})).filter(group => group.items.length));

// 只固定顺序。翻题仍读取最新内容，并跳过本轮中途被删除的题。
const queueIds = ref([]);
watch([() => JSON.stringify(readMistakeFilters(route.query)), () => store.isReady], () => {
  queueIds.value = filterAndSortMistakes(store.mistakes, readMistakeFilters(route.query), today.value)
    .map((item) => item.id);
}, { immediate: true });
const reviewQueue = computed(() => {
  const byId = new Map(store.mistakes.map((item) => [item.id, item]));
  return queueIds.value.map((id) => byId.get(id)).filter(Boolean);
});
const currentIndex = computed(() => reviewQueue.value.findIndex((item) => item.id === route.params.id));
const previousMistake = computed(() => (currentIndex.value > 0 ? reviewQueue.value[currentIndex.value - 1] : null));
const nextMistake = computed(() =>
  reviewQueue.value[currentIndex.value + 1] || null
);
const queueSize = computed(() => reviewQueue.value.length);

const listQuery = computed(() => toMistakeQuery(readMistakeFilters(route.query), readMistakePage(route.query)));

// 图片地址统一在 JS 里算好。
// 之前写成模板里的 `URL.createObjectURL(...)`，模板表达式会被编译成 `_ctx.URL`，
// 实例上没有这个属性，只要图片是 blob 且没有 url 就会直接抛错；而且每次重渲染都会
// 新建一个 object URL 造成泄漏。这里改成 computed + 显式回收。
const imageSources = ref({});
let objectUrls = [];

function rebuildImageSources(list) {
  releaseImageSources();
  const next = {};
  list.forEach((image) => {
    if (image.url && !image.blob) {
      next[image.id] = image.url;
      return;
    }
    if (image.blob) {
      const url = URL.createObjectURL(image.blob);
      objectUrls.push(url);
      next[image.id] = url;
    }
  });
  imageSources.value = next;
}

function releaseImageSources() {
  objectUrls.forEach((url) => URL.revokeObjectURL(url));
  objectUrls = [];
}

function imageSrc(image) {
  return imageSources.value[image.id] || "";
}

const reviewLog = computed(() => recordedReviews(mistake.value));
const reviewCountText = computed(() => reviewLog.value.length < REVIEW_HISTORY_LIMIT
  ? `已复习 ${reviewLog.value.length} 次` : `已保存最近 ${REVIEW_HISTORY_LIMIT} 次复习`);
const scheduledDay = computed(() => reviewDateKey(mistake.value?.nextReviewAt));
const selectedChoice = computed(() => reviewChoice.value || (isReviewDue(mistake.value || {}, today.value)
  ? "1" : scheduledDay.value ? "keep" : "none"));

const mistakeMetaLine = computed(() => {
  if (!mistake.value) return "";
  return [
    mistake.value.difficulty || "难度未填",
    reviewCountText.value,
    `下次复习 ${scheduledDay.value || "未安排"}`,
    mistake.value.sourceRecordId ? "已关联成绩" : ""
  ]
    .filter(Boolean)
    .join(" · ");
});

async function setStatus(status) {
  const item = mistake.value;
  if (!item || savingStatus.value || (item.status || "待复盘") === status) return;
  savingStatus.value = status;
  try {
    await store.setMistakeStatus(item.id, status);
  } catch (error) {
    store.notify(error.message || "保存复习状态失败，请重试。", "error", 6000);
  } finally {
    savingStatus.value = "";
  }
}

async function markReviewed() {
  const id = mistake.value?.id;
  if (!id || savingStatus.value || completedId.value === id) return;
  savingStatus.value = "review";
  try {
    await store.completeMistakeReview(id, selectedChoice.value);
    if (route.params.id === id) completedId.value = id;
    store.notify("已记录本次复习", "success");
  } catch (error) {
    store.notify(error.message || "保存复习记录失败，请重试。", "error");
  } finally {
    savingStatus.value = "";
  }
}

function goTo(target) {
  if (!target) return;
  router.push({ path: `/mistakes/${target.id}`, query: listQuery.value });
}

async function remove() {
  if (!mistake.value) return;
  const ok = await confirm({
    title: "删除这道错题？",
    message: `「${mistake.value.title}」及其图片会一起删除，此操作不可恢复。`,
    confirmText: "删除"
  });
  if (!ok) return;
  await store.removeMistake(mistake.value.id);
  router.push({ path: "/mistakes", query: listQuery.value });
}

function onSaved() {
  isEditing.value = false;
}

/**
 * 取消编辑。表单是 v-if 的，一取消就被拆掉，改过但没保存的内容一起没
 * —— 以前是静默丢弃。保存成功走的是 onSaved()，不用问。
 */
async function cancelEdit() {
  if (!(await confirmDiscardChanges())) return;
  isEditing.value = false;
}

function onKeydown(event) {
  if (isEditing.value || document.querySelector('[role="dialog"], dialog[open]')) return;
  const tag = event.target?.tagName;
  // 正在输入框里打字就不要抢快捷键
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || event.target?.isContentEditable) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;

  if (event.key === "ArrowLeft") {
    event.preventDefault();
    goTo(previousMistake.value);
    return;
  }
  if (event.key === "ArrowRight") {
    event.preventDefault();
    goTo(nextMistake.value);
    return;
  }
  const index = Number(event.key) - 1;
  if (index >= 0 && index < MISTAKE_STATUS_OPTIONS.length) {
    event.preventDefault();
    setStatus(MISTAKE_STATUS_OPTIONS[index]);
  }
}

watch(
  () => route.params.id,
  () => {
    showAnalysis.value = false;
    revealedImages.value = {};
    reviewChoice.value = "";
    completedId.value = "";
    showAllReviews.value = false;
    // 换题时退出编辑态并回到顶部，避免翻页后停在半空
    isEditing.value = false;
    window.scrollTo({ top: 0, behavior: "auto" });
  },
  { immediate: true }
);
watch(images, rebuildImageSources, { immediate: true });

onMounted(() => {
  window.addEventListener("keydown", onKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown);
  releaseImageSources();
});

function formatDateTime(value) {
  if (value.length === 10) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
</script>

<template>
  <div class="page-stack">
    <div class="review-toolbar">
      <RouterLink class="text-link" :to="{ path: '/mistakes', query: listQuery }">
        <ArrowLeft :size="16" />返回错题库
      </RouterLink>
      <div class="review-toolbar-nav">
        <span v-if="currentIndex >= 0" class="review-position">{{ currentIndex + 1 }} / {{ queueSize }}</span>
        <button class="secondary-button compact" type="button" :disabled="!previousMistake" @click="goTo(previousMistake)">
          <ChevronLeft :size="16" />上一题
        </button>
        <button class="secondary-button compact" type="button" :disabled="!nextMistake" @click="goTo(nextMistake)">
          下一题<ChevronRight :size="16" />
        </button>
      </div>
    </div>

    <DsPageHeader
      v-if="mistake"
      :eyebrow="`${store.subjectName(mistake.subjectId)} · ${mistake.knowledgePoint || '未分类知识点'}`"
      :title="mistake.title"
      :description="mistakeMetaLine"
    >
      <template #actions>
        <button v-if="!isEditing" class="secondary-button" type="button" @click="isEditing = true">
          <Edit3 :size="16" />编辑
        </button>
        <button v-else class="secondary-button" type="button" @click="cancelEdit">取消编辑</button>
        <button class="secondary-button danger-text" type="button" @click="remove">
          <Trash2 :size="16" />删除
        </button>
      </template>
    </DsPageHeader>

    <section v-if="mistake" class="detail-panel mistake-detail-panel">
      <!-- 掌握状态就地切换：复习时最常用的动作放最前面 -->
      <div class="review-status-row">
        <span class="review-status-label">掌握状态</span>
        <div class="review-status-switch" role="group" aria-label="切换掌握状态">
          <button
            v-for="status in MISTAKE_STATUS_OPTIONS"
            :key="status"
            type="button"
            :class="{ active: (mistake.status || '待复盘') === status }"
            :aria-pressed="(mistake.status || '待复盘') === status"
            :disabled="isEditing || Boolean(savingStatus)"
            @click="setStatus(status)"
          >
            {{ status }}
          </button>
        </div>
        <span class="review-kbd">
          快捷键 <kbd>←</kbd><kbd>→</kbd> 翻题 · <kbd>1</kbd>–<kbd>5</kbd> 切状态
        </span>
      </div>

      <MistakeForm v-if="isEditing" :mistake="mistake" @saved="onSaved" />

      <div v-else class="mistake-reading-layout">
        <div class="mistake-reading-main">
          <article class="reading-block">
            <div class="reading-block-head">
              <h3>题目内容</h3>
              <span>{{ mistake.questionText ? "已填写" : "待补充" }}</span>
            </div>
            <p v-if="mistake.questionText">{{ mistake.questionText }}</p>
            <p v-else class="ds-muted">还没有补充题目内容。可以在编辑里粘贴题干、公式或图片说明。</p>
          </article>

          <article v-for="group in imageGroups" :key="group.role" class="reading-block">
            <div class="reading-block-head">
              <h3>{{ group.label }}图片 · {{ group.items.length }} 张</h3>
              <button v-if="group.role !== 'question'" class="secondary-button compact" type="button"
                :aria-expanded="Boolean(revealedImages[group.role])" @click="revealedImages[group.role] = !revealedImages[group.role]">
                {{ revealedImages[group.role] ? '收起' : '查看' }}{{ group.label }}图片
              </button>
            </div>
            <div v-if="group.role === 'question' || revealedImages[group.role]" class="mistake-image-grid">
              <img v-for="image in group.items" :key="image.id" :src="imageSrc(image)" :alt="image.name" loading="lazy" />
            </div>
          </article>

          <article class="reading-block">
            <div class="reading-block-head">
              <h3>解析与复盘</h3>
              <button v-if="mistake.analysis" type="button" class="secondary-button compact"
                :aria-expanded="showAnalysis" aria-controls="review-analysis" @click="showAnalysis = !showAnalysis">
                {{ showAnalysis ? "收起解析" : "查看解析" }}
              </button>
            </div>
            <p v-if="mistake.analysis" v-show="showAnalysis" id="review-analysis">{{ mistake.analysis }}</p>
            <p v-else class="ds-muted">建议写下错误原因、正确思路，以及下次遇到同类题的判断方法。</p>
          </article>
        </div>

        <aside class="mistake-review-aside">
          <div class="review-status-card">
            <RotateCcw :size="18" />
            <strong>复习进度</strong>
            <label class="ds-field">
              <span>完成后的下次安排</span>
              <select :value="selectedChoice" :disabled="Boolean(savingStatus) || completedId === mistake.id"
                @change="reviewChoice = $event.target.value">
                <option v-if="scheduledDay" value="keep">保留原日期（{{ scheduledDay }}）</option>
                <option value="1">明天</option>
                <option value="3">3 天后</option>
                <option value="7">7 天后</option>
                <option value="none">暂不安排</option>
              </select>
            </label>
            <button class="primary-button" type="button" :disabled="Boolean(savingStatus) || completedId === mistake.id" @click="markReviewed">
              <Check :size="16" />{{ completedId === mistake.id ? "已记录本次复习" : savingStatus === "review" ? "保存中" : "完成本次复习" }}
            </button>
          </div>

          <div v-if="reviewLog.length" class="review-history">
            <strong>复习历史</strong>
            <div class="review-history-list">
              <div v-for="entry in (showAllReviews ? reviewLog : reviewLog.slice(0, 5))" :key="entry.id || entry.at + entry.status" class="review-history-item">
                <strong>{{ entry.status || "已复习" }}</strong>
                <span>{{ formatDateTime(entry.at) }}</span>
              </div>
            </div>
            <button v-if="reviewLog.length > 5" type="button" class="secondary-button compact"
              :aria-expanded="showAllReviews" @click="showAllReviews = !showAllReviews">
              {{ showAllReviews ? "收起历史" : `查看全部 ${reviewLog.length} 条` }}
            </button>
          </div>
        </aside>
      </div>
    </section>

    <DsEmptyState
      v-else
      :icon="BookOpenCheck"
      title="没有找到这道错题"
      description="它可能已经被删除，或者链接已经失效。"
    >
      <template #action>
        <RouterLink class="secondary-button" :to="{ path: '/mistakes', query: listQuery }">
          <BookOpenCheck :size="16" />回到错题库
        </RouterLink>
      </template>
    </DsEmptyState>
  </div>
</template>
