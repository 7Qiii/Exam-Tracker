<script setup>
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { ChevronLeft, ChevronRight, ImagePlus, Maximize2, Trash2, X } from "@lucide/vue";
import { imageRole, imageRoles } from "../utils/imageRoles";
import { useDialogA11y } from "../composables/useDialogA11y";

const props = defineProps({
  images: { type: Array, default: () => [] },
  picked: { type: Array, default: () => [] },
  roles: { type: Object, default: () => ({}) },
  resetKey: { type: [String, Number], default: 0 }
});

const emit = defineEmits(["files", "remove", "role"]);
const activeIndex = ref(-1);
const warning = ref("");
const isDragging = ref(false);
const persistedUrls = new Map();

function imageUrl(image) {
  if (!image.blob) return image.url || "";
  const existing = persistedUrls.get(image.id);
  if (existing?.blob === image.blob) return existing.url;
  if (existing) URL.revokeObjectURL(existing.url);
  const url = URL.createObjectURL(image.blob);
  persistedUrls.set(image.id, { blob: image.blob, url });
  return url;
}

const previews = computed(() => [
  ...props.images.map((image) => ({
    id: image.id,
    name: image.name,
    url: imageUrl(image),
    size: image.size || image.blob?.size || 0,
    pendingUpload: Boolean(image.pendingUpload),
    uploadError: image.uploadError || "",
    persisted: true
  })),
  ...props.picked.map(({ id, file }) => ({ id, name: file.name, size: file.size, url: imageUrl({ id, blob: file }) }))
]);
const activeImage = computed(() => previews.value[activeIndex.value] || null);
const totalSize = computed(() => previews.value.reduce((sum, image) => sum + Number(image.size || 0), 0));
const summary = computed(() => `${previews.value.length} 张 / ${formatBytes(totalSize.value)}`);

watch(() => [props.images, props.picked], ([images, picked]) => {
  const blobs = new Map([...images.map(image => [image.id, image.blob]), ...picked.map(item => [item.id, item.file])]);
  for (const [id, entry] of persistedUrls) {
    if (blobs.get(id) === entry.blob) continue;
    URL.revokeObjectURL(entry.url);
    persistedUrls.delete(id);
  }
});

onBeforeUnmount(() => {
  for (const { url } of persistedUrls.values()) URL.revokeObjectURL(url);
});

watch(
  () => props.resetKey,
  () => {
    activeIndex.value = -1;
    warning.value = "";
  }
);

function onPick(event) {
  const picked = [...event.target.files || []];
  addPickedFiles(picked);
  event.target.value = "";
}

function onDrop(event) {
  isDragging.value = false;
  const picked = [...event.dataTransfer?.files || []];
  addPickedFiles(picked);
}

function onDragEnter() {
  isDragging.value = true;
}

function onDragLeave(event) {
  if (!event.currentTarget.contains(event.relatedTarget)) {
    isDragging.value = false;
  }
}

function addPickedFiles(picked) {
  const files = picked.filter((file) => file.type.startsWith("image/"));
  const ignored = picked.length - files.length;
  warning.value = ignored ? `${ignored} 个非图片文件已忽略。` : "";
  if (!files.length) return;
  emit("files", [...props.picked, ...files.map(file => ({ id: crypto.randomUUID(), file }))]);
}

function openPreview(index) {
  activeIndex.value = index;
}

function removePreview(image, index) {
  if (image.persisted) {
    emit("remove", image.id);
    return;
  }

  emit("files", props.picked.filter(item => item.id !== image.id));
  if (activeIndex.value >= previews.value.length - 1) activeIndex.value = -1;
}

function closePreview() {
  activeIndex.value = -1;
}

/**
 * 灯箱也是个弹窗，Escape 得能关、Tab 不能跑到背后的页面上。
 * 这里必须传「布尔」而不是 activeImage 本身：翻页时 activeImage 会换成另一个
 * 对象，直接传会让 watcher 以为重新打开了，焦点被反复抢回第一张。
 */
const lightboxRef = ref(null);
useDialogA11y(
  computed(() => Boolean(activeImage.value)),
  lightboxRef,
  { onClose: closePreview }
);

function stepPreview(offset) {
  if (!previews.value.length) return;
  activeIndex.value = (activeIndex.value + offset + previews.value.length) % previews.value.length;
}

function formatBytes(bytes) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value >= 10 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`;
}

function imageStatus(image) {
  if (image.uploadError) return "云端失败";
  if (image.pendingUpload) return "同步中";
  return formatBytes(image.size);
}
</script>

<template>
  <div class="uploader">
    <label
      class="upload-drop"
      :class="{ dragging: isDragging }"
      @dragenter.prevent="onDragEnter"
      @dragover.prevent="isDragging = true"
      @dragleave.prevent="onDragLeave"
      @drop.prevent="onDrop"
    >
      <ImagePlus :size="24" />
      <span>上传题目截图、解析图或草稿图</span>
      <small>{{ previews.length ? summary : "点击选择，或在 PC 端拖拽图片到这里" }}</small>
      <input type="file" accept="image/*" multiple @change="onPick" />
    </label>
    <p v-if="warning" class="form-tip danger-text">{{ warning }}</p>

    <div v-if="previews.length" class="image-grid">
      <figure v-for="(image, index) in previews" :key="image.id" class="image-tile">
        <button class="image-preview-button" type="button" @click="openPreview(index)" :title="`查看 ${image.name}`">
          <img :src="image.url" :alt="image.name" />
          <span><Maximize2 :size="14" />查看大图</span>
        </button>
        <figcaption>
          <span>{{ image.name }}</span>
          <small :class="{ 'danger-text': image.uploadError }">{{ imageStatus(image) }}</small>
          <button type="button" @click="removePreview(image, index)" :title="image.persisted ? '删除图片' : '取消上传'">
            <Trash2 :size="15" />
          </button>
        </figcaption>
        <select class="image-role" :aria-label="image.name + '的图片用途'" :value="imageRole(roles, image.id)"
          @change="emit('role', image.id, $event.target.value)">
          <option v-for="(label, role) in imageRoles" :key="role" :value="role">{{ label }}</option>
        </select>
      </figure>
    </div>

    <div v-if="activeImage" ref="lightboxRef" class="lightbox" role="dialog" aria-modal="true" @click.self="closePreview">
      <div class="lightbox-card">
        <div class="lightbox-head">
          <strong>{{ activeImage.name }}</strong>
          <span>{{ activeIndex + 1 }} / {{ previews.length }}</span>
          <button type="button" @click="closePreview" title="关闭预览"><X :size="18" /></button>
        </div>
        <button class="lightbox-nav prev" type="button" title="上一张" @click="stepPreview(-1)">
          <ChevronLeft :size="22" />
        </button>
        <img :src="activeImage.url" :alt="activeImage.name" />
        <button class="lightbox-nav next" type="button" title="下一张" @click="stepPreview(1)">
          <ChevronRight :size="22" />
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.image-role { width: 100%; min-width: 0; margin-top: 4px; }
</style>
