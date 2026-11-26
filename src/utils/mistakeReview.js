import { localDateKey } from "./dateRange.js";

export const REVIEW_HISTORY_LIMIT = 50;

export function reviewDateKey(value) {
  if (typeof value !== "string") return "";
  const day = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || localDateKey(day) !== day) return "";
  if (value === day) return day;
  // 旧备份可能保存了带时区的完整时间。按设备日历展示，与当时的详情页一致。
  return /^T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value.slice(10)) ? localDateKey(value) : "";
}

export function isReviewDue(item, today) {
  const date = reviewDateKey(item.nextReviewAt);
  return Boolean(date && date <= today);
}

export function nextReviewDate(choice, existing, today) {
  if (choice === "keep") return reviewDateKey(existing);
  if (choice === "none") return "";
  if (!["1", "3", "7"].includes(choice)) throw new Error("请选择下次复习时间。");
  const day = new Date(`${today}T12:00:00`);
  day.setDate(day.getDate() + Number(choice));
  return localDateKey(day);
}

export function validReviewEntry(entry) {
  return Boolean(entry && typeof entry.status === "string" && entry.status.length > 0 && entry.status.length <= 64 &&
    reviewDateKey(entry.at));
}

export function recordedReviews(mistake) {
  const history = Array.isArray(mistake?.reviewHistory) ? mistake.reviewHistory.filter(validReviewEntry) : [];
  if (history.length || !reviewDateKey(mistake?.reviewedAt)) return history;
  // A legacy archive may know the day but have no timestamp or mastery rating.
  return [{ at: mistake.reviewedAt, status: "已复习" }];
}

export function mergeReviewHistory(...histories) {
  const entries = new Map();
  const identified = new Set();
  for (const history of histories) {
    for (const entry of history || []) {
      if (!validReviewEntry(entry)) continue;
      const at = entry.at.length === 10 ? entry.at : new Date(entry.at).toISOString();
      const legacy = at + "|" + entry.status;
      if (typeof entry.id === "string" && entry.id.length > 0 && entry.id.length <= 100) {
        identified.add(legacy);
        entries.delete(legacy);
        entries.set("id:" + entry.id, { at, status: entry.status, id: entry.id });
      } else if (!identified.has(legacy)) {
        entries.set(legacy, { at, status: entry.status });
      }
    }
  }
  return [...entries.values()].sort((a, b) => b.at.localeCompare(a.at) || a.status.localeCompare(b.status) || (a.id || "").localeCompare(b.id || ""))
    .slice(0, REVIEW_HISTORY_LIMIT);
}

export function legacyReviewHistory(id) {
  try {
    const entries = JSON.parse(localStorage.getItem(`exam-tracker-review-log-${id}`) || "[]");
    return Array.isArray(entries) ? mergeReviewHistory(entries) : [];
  } catch {
    return [];
  }
}
