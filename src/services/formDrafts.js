import { db } from "./storage.js";

export function writeDraft(cursor, context, values, files) {
  return db.transaction("rw", db.drafts, db.draftFiles, async () => {
    let { id, revision } = cursor;
    let current = await db.drafts.get(id);
    // Two tabs may resume the same draft. Preserve both copies if one moved ahead.
    if ((current && current.account !== context.account) || (current?.revision || 0) !== revision) {
      id = crypto.randomUUID();
      revision = 0;
      current = null;
    }
    const fileIds = files.map(item => item.id);
    const oldIds = new Set(current?.fileIds || []);
    const added = files.filter(item => !oldIds.has(item.id));
    if (added.length) await db.draftFiles.bulkPut(added.map(({ id: fileId, file }) => ({ draftId: id, id: fileId, file, name: file.name, lastModified: file.lastModified })));
    const removed = [...oldIds].filter(fileId => !fileIds.includes(fileId));
    if (removed.length) await db.draftFiles.bulkDelete(removed.map(fileId => [id, fileId]));
    const next = { ...context, id, revision: revision + 1, updatedAt: Date.now(), values, fileIds };
    await db.drafts.put(next);
    return { id, revision: next.revision };
  });
}

export async function readDraft(id, account) {
  return db.transaction("r", db.drafts, db.draftFiles, async () => {
    const row = await db.drafts.get(id);
    if (!row || row.account !== account) return null;
    const attachments = await db.draftFiles.bulkGet(row.fileIds.map(fileId => [id, fileId]));
    return { ...row, files: attachments.filter(Boolean).map(({ id, file, name, lastModified }) => ({ id,
      file: name && !file.name ? new File([file], name, { type: file.type, lastModified }) : file })) };
  });
}

export function deleteDraft({ id, revision }, account) {
  return db.transaction("rw", db.drafts, db.draftFiles, async () => {
    const row = await db.drafts.get(id);
    if (!row || row.account !== account || row.revision !== revision) return;
    await db.draftFiles.where("draftId").equals(id).delete();
    await db.drafts.delete(id);
  });
}
