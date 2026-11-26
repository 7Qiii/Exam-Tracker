import { nextTick, onBeforeUnmount, ref, shallowReactive, watch } from "vue";
import { deleteDraft, writeDraft } from "../services/formDrafts";

// Hide drafts that already have an open editor in this tab.
export const openDrafts = shallowReactive(new Set());

export function useFormDraft({ context, form, dirty, files, initial, restore }) {
  const message = ref("");
  let queue = Promise.resolve();
  let enabled = true;
  let generation = 0;
  let mounted = true;
  let owner = context();
  let cursor = initial ? { id: initial.id, revision: initial.revision } : fresh();
  openDrafts.add(cursor.id);

  function fresh() { return { id: crypto.randomUUID(), revision: 0 }; }
  function switchCursor(next) {
    openDrafts.delete(cursor.id);
    cursor = next;
    if (mounted) openDrafts.add(cursor.id);
  }
  function enqueue(action) {
    queue = queue.then(action).catch(() => {
      message.value = "这台设备暂时无法保存草稿，请先保存本次录入。";
    });
    return queue;
  }

  const snapshot = () => JSON.parse(JSON.stringify(form));
  if (initial) restore(initial);
  watch([snapshot, () => files?.value || [], dirty, () => JSON.stringify(context())],
    ([values, attachments, changed, scope]) => {
      if (!enabled) return;
      const nextOwner = JSON.parse(scope);
      const switched = Object.keys(nextOwner).some(key => owner[key] !== nextOwner[key]);
      if (nextOwner.account !== owner.account) { enabled = false; return; }
      owner = nextOwner;
      // Capture the files and context before the form can change again.
      const change = ++generation;
      if (changed) message.value = "正在保存草稿…";
      const picked = attachments.map(({ id, file }) => ({ id, file }));
      enqueue(async () => {
        if (switched) switchCursor(fresh());
        if (!changed) {
          if (cursor.revision) {
            await deleteDraft(cursor, nextOwner.account);
            switchCursor(fresh());
          }
          if (change === generation) message.value = "";
          return;
        }
        switchCursor(await writeDraft(cursor, nextOwner, values, picked));
        if (change === generation) message.value = "草稿已保存在此设备";
      });
    }, { flush: "pre" });

  async function clear() {
    enabled = false;
    await queue;
    if (cursor.revision) await deleteDraft(cursor, owner.account);
    switchCursor(fresh());
    message.value = "";
  }
  async function beginCommit() {
    await nextTick();
    enabled = false;
    await queue;
    return cursor.revision ? { ...cursor, account: owner.account } : null;
  }
  function committed() { switchCursor(fresh()); message.value = ""; }
  async function restart() {
    await nextTick();
    enabled = true;
  }
  onBeforeUnmount(() => { mounted = false; openDrafts.delete(cursor.id); });
  return { message, clear, beginCommit, committed, restart };
}
