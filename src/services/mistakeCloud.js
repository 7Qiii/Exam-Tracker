import { mergeReviewHistory, recordedReviews } from "../utils/mistakeReview.js";
import { cleanImageRoles } from "../utils/imageRoles.js";

// The deployed schema already has an analysis text column. Keep its user text separate
// from this versioned suffix on both reads and writes, including old rows with no suffix.
const marker = "\n\n<!-- exam-tracker-review-v1:";
function unpack(text) {
  const start = text.lastIndexOf(marker);
  if (start >= 0 && text.endsWith(" -->")) {
    try {
      const meta = JSON.parse(decodeURIComponent(text.slice(start + marker.length, -4)));
      if (meta?.version === 1 && Array.isArray(meta.history)) return { text: text.slice(0, start), meta };
    } catch { /* Preserve malformed or user-authored text verbatim. */ }
  }
  return { text, meta: {} };
}

export function fromMistakeRow(row) {
  const { text, meta } = unpack(row.analysis || "");
  const history = mergeReviewHistory(meta.history);
  const sameVersion = !meta.cloudVersion || Date.parse(meta.cloudVersion) === Date.parse(row.updated_at);
  return {
    id: row.id, syncAccount: row.user_id, subjectId: row.subject_id, title: row.title, knowledgePoint: row.knowledge_point || "",
    reason: row.reason || "concept", status: row.status || "待复盘", sourceRecordId: row.source_record_id || "",
    questionText: row.question_text || "", analysis: text, nextReviewAt: row.next_review_at || "",
    createdAt: row.created_at, updatedAt: sameVersion && meta.editedAt ? meta.editedAt : row.updated_at, reviewHistory: history,
    reviewedAt: history[0]?.at || "", difficulty: meta.difficulty || "", imageRoles: cleanImageRoles(meta.roles)
  };
}

function toMistakeRow(item, userId, version) {
  const meta = { version: 1, cloudVersion: version, editedAt: item.updatedAt || item.createdAt, history: mergeReviewHistory(recordedReviews(item)),
    difficulty: item.difficulty || "", roles: cleanImageRoles(item.imageRoles) };
  return {
    id: item.id, user_id: userId, subject_id: item.subjectId, title: item.title, knowledge_point: item.knowledgePoint || "",
    reason: item.reason || "concept", status: item.status || "待复盘", source_record_id: item.sourceRecordId || null,
    question_text: item.questionText || "", analysis: (item.analysis || "") + marker + encodeURIComponent(JSON.stringify(meta)) + " -->",
    next_review_at: item.nextReviewAt || null, created_at: item.createdAt, updated_at: version
  };
}

export function mergeMistakeReviews(preferred, other) {
  const history = mergeReviewHistory(recordedReviews(preferred), recordedReviews(other));
  return { ...preferred, syncAccount: preferred.syncAccount || other?.syncAccount, reviewHistory: history, reviewedAt: history[0]?.at || "",
    difficulty: preferred.difficulty || other?.difficulty || "",
    imageRoles: cleanImageRoles({ ...other?.imageRoles, ...preferred.imageRoles }) };
}

export async function writeCloudMistake(client, item, userId) {
  if (!userId || (item.syncAccount && item.syncAccount !== userId)) throw new Error("请使用记录所属账号同步。");
  const table = () => client.from("mistakes");
  const own = query => query.eq("user_id", userId).eq("id", item.id);
  for (let attempt = 0; attempt < 6; attempt++) {
    const read = await own(table().select("*")).maybeSingle();
    if (read.error) throw read.error;
    const previous = read.data;
    const remote = previous && fromMistakeRow(previous);
    const preferRemote = remote && Date.parse(remote.updatedAt) > Date.parse(item.updatedAt || item.createdAt);
    const merged = preferRemote ? mergeMistakeReviews(remote, item) : mergeMistakeReviews(item, remote);
    // Advance the comparison token even when two devices wrote at the same millisecond.
    const version = new Date(Math.max(Date.now(), previous ? Date.parse(previous.updated_at) + 1 : 0)).toISOString();
    const row = toMistakeRow(merged, userId, version);
    const write = previous
      ? await own(table().update(row)).eq("updated_at", previous.updated_at).select("*").maybeSingle()
      : await table().insert(row).select("*").maybeSingle();
    if (write.error) {
      if (!previous && write.error.code === "23505") continue;
      throw write.error;
    }
    if (write.data) return fromMistakeRow(write.data);
    // A concurrent writer changed the token. Re-read and union both histories.
  }
  throw new Error("另一台设备正在更新这道错题，已保留本地记录，稍后重新同步。");
}

export async function listCloudMistakes(client, userId, since = "") {
  const rows = [];
  for (let offset = 0; ; offset += 200) {
    let query = client.from("mistakes").select("*").eq("user_id", userId)
      .order("updated_at", { ascending: true }).order("id", { ascending: true });
    if (since) query = query.gte("updated_at", since);
    const { data, error } = await query.range(offset, offset + 199);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 200) return rows;
  }
}
