<script setup>
import { computed, nextTick, ref, useId } from "vue";
import { X } from "@lucide/vue";
import { normalizeSearch } from "../utils/recordDisplay";

const props = defineProps({
  label: { type: String, required: true },
  history: { type: Array, required: true },
  hidden: { type: Array, default: () => [] },
  manual: Boolean,
  required: Boolean
});
const model = defineModel({ type: String, default: "" });
const emit = defineEmits(["hide"]);
const input = ref(null);
const panel = ref(null);
const open = ref(false);
const panelId = useId();
const matches = computed(() => {
  const query = normalizeSearch(model.value);
  if (!props.manual && !query) return [];
  const seen = new Set(props.hidden.map(normalizeSearch));
  const values = [];
  for (const raw of props.history) {
    const value = String(raw || "").trim();
    const key = normalizeSearch(value);
    if (!key || seen.has(key) || (!props.manual && !key.includes(query))) continue;
    seen.add(key);
    values.push(value);
    if (values.length === (props.manual ? 5 : 8)) break;
  }
  return values;
});

function select(value) {
  model.value = value;
  input.value?.focus();
  open.value = false;
}
function leave(event) {
  if (!event.currentTarget.contains(event.relatedTarget)) open.value = false;
}
async function move(event, step) {
  if (event.isComposing || (!open.value && props.manual) || !matches.value.length) return;
  event.preventDefault();
  open.value = true;
  await nextTick();
  const choices = [...panel.value.querySelectorAll("[data-choice]")];
  const index = choices.indexOf(document.activeElement);
  choices[(index < 0 ? (step > 0 ? 0 : choices.length - 1) : (index + step + choices.length) % choices.length)]?.focus();
}
function escape(event) {
  if (!open.value || event.isComposing) return;
  event.stopPropagation();
  input.value?.focus();
  open.value = false;
}
defineExpose({ focus: () => input.value?.focus() });
</script>

<template>
  <div class="mistake-history-field" @focusout="leave" @keydown.esc="escape"
    @keydown.down="move($event, 1)" @keydown.up="move($event, -1)">
    <label>
      {{ label }}
      <textarea v-if="manual" ref="input" v-model="model" rows="4" @focus="open = false"></textarea>
      <input v-else ref="input" v-model="model" :required="required" autocomplete="off"
        :aria-controls="open && matches.length ? panelId : undefined" @focus="open = true" @input="open = true" />
    </label>
    <button v-if="manual && matches.length" type="button" class="text-link history-toggle"
      :aria-expanded="open" :aria-controls="open ? panelId : undefined" @click="open = !open">历史解析</button>
    <div v-if="open && matches.length" :id="panelId" ref="panel" class="field-suggestions" role="group" :aria-label="label + '历史建议'">
      <div class="field-suggestions-head">
        <span>{{ manual ? '历史解析' : '匹配的历史记录' }}</span>
        <button type="button" @mousedown.prevent @click="emit('hide', matches); open = false">隐藏这些建议</button>
      </div>
      <div v-for="value in matches" :key="value" class="field-suggestion-row">
        <button type="button" data-choice @mousedown.prevent @click="select(value)">{{ value }}</button>
        <button type="button" :aria-label="'隐藏建议 ' + value" @mousedown.prevent @click="emit('hide', [value])"><X :size="14" /></button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mistake-history-field { position: relative; min-width: 0; }
.history-toggle { margin-top: 4px; padding: 4px 0; font-size: .8125rem; }
.field-suggestions { background: var(--surface, white); }
.field-suggestion-row button { overflow-wrap: anywhere; }
</style>
