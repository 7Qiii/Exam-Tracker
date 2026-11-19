import { localDateKey } from "./dateRange.js";
import {
  normalizeDurationMinutes, readingCellText, readNoteMeta, recordTitle, recordTypeLabel,
  recordVariantLabel, recordYear, stripNoteMeta
} from "./recordDisplay.js";
import { byId } from "./sorting.js";

const collator = new Intl.Collator("zh-Hans-CN", { numeric: true, sensitivity: "base" });

export function orderedExportRecords(records, order, subjectMap) {
  if (order === "source") return [...records];
  return [...records].sort((a, b) =>
    collator.compare(recordTitle(a), recordTitle(b)) ||
    collator.compare(subjectMap.get(a.subjectId)?.name || "", subjectMap.get(b.subjectId)?.name || "") ||
    String(a.date || "").localeCompare(String(b.date || "")) ||
    String(a.createdAt || "").localeCompare(String(b.createdAt || "")) || byId(a, b)
  );
}

export function exportDateKey(input) {
  if (!input) return "";
  const day = localDateKey(input);
  if (typeof input === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input) && input !== day) return "";
  return day;
}

export function withinExportDates(record, from, to) {
  if (!from && !to) return true;
  const day = exportDateKey(record.date);
  return Boolean(day && (!from || day >= from) && (!to || day <= to));
}

function numberValue(value) {
  if ((typeof value !== "number" && typeof value !== "string") || String(value).trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function hasScore(record) {
  return numberValue(record.score) !== null && numberValue(record.fullScore) > 0;
}

function compositeSourceIds(record) {
  const legacy = readNoteMeta(record.note, "composite")?.sources;
  const snapshots = Array.isArray(record.compositeSources) ? record.compositeSources : [];
  const ids = Array.isArray(record.compositeSourceIds) ? record.compositeSourceIds : [];
  return [...ids, ...snapshots.map(item => item?.id), ...(Array.isArray(legacy) ? legacy.map(item => item?.id) : [])]
    .filter(id => id !== null && id !== undefined && id !== "").map(String);
}

// Decide once for the final selection. Every subject sheet and matrix group uses that same decision.
export function exportScoreEligibility(records) {
  const included = new Set();
  const usedIds = new Set();
  const composites = [];
  for (const record of records) {
    if (!hasScore(record)) continue;
    if (record.recordType === "composite") composites.push(record);
    else {
      included.add(record);
      if (record.id != null) usedIds.add(String(record.id));
    }
  }
  composites.sort((a, b) =>
    String(b.date || "").localeCompare(String(a.date || "")) ||
    String(b.createdAt || "").localeCompare(String(a.createdAt || "")) || byId(a, b)
  );
  for (const record of composites) {
    const sources = compositeSourceIds(record);
    if (sources.some(id => usedIds.has(id))) continue;
    included.add(record);
    if (record.id != null) usedIds.add(String(record.id));
    for (const id of sources) usedIds.add(id);
  }
  return included;
}

export function scoreExportTotals(records, included) {
  let score = 0;
  let full = 0;
  let count = 0;
  let overlap = 0;
  let minutes = null;
  for (const record of records) {
    if (!included.has(record)) {
      if (hasScore(record)) overlap++;
      continue;
    }
    score += Number(record.score);
    full += Number(record.fullScore);
    count++;
    const duration = normalizeDurationMinutes(record.durationMinutes);
    if (duration !== "") minutes = (minutes ?? 0) + duration;
  }
  return { rows: records.length, count, overlap, unscored: records.length - count - overlap,
    score, full, rate: full ? score / full : null, minutes };
}

export function exportFieldValue(key, record, subjectMap, included) {
  switch (key) {
    case "subject": return subjectMap.get(record.subjectId)?.name || "未分类";
    case "year": return recordYear(record) || null;
    case "record": return recordTitle(record);
    case "date": {
      const day = exportDateKey(record.date);
      return day ? new Date(day + "T00:00:00Z") : (record.date || null);
    }
    case "type": return recordTypeLabel(record);
    case "variant": return recordVariantLabel(record);
    case "scoreText": return scorePair(numberValue(record.score), numberValue(record.fullScore));
    case "score": return numberValue(record.score);
    case "fullScore": return numberValue(record.fullScore);
    case "rate": return hasScore(record) ? Number(record.score) / Number(record.fullScore) : null;
    case "counted": return included.has(record) ? "计入统计" : hasScore(record) ? "合成来源重叠" : "缺少有效分数";
    case "exerciseBook": return record.exerciseBookName || "";
    case "exercisePage": return record.exercisePage ?? "";
    case "exerciseQuestion": return record.exerciseQuestion ?? "";
    case "duration": {
      const minutes = normalizeDurationMinutes(record.durationMinutes);
      return minutes === "" ? null : minutes / 1440;
    }
    case "reading": return readingCellText(record);
    case "sync": return record.pendingSync ? "待同步" : "已同步";
    case "note": return stripNoteMeta(record.note);
    default: return null;
  }
}

function scorePair(score, full) {
  if (score === null && full === null) return "";
  return [score, full].map(number => number === null ? "—" : formatExportValue("score", number)).join(" / ");
}

export function exportAverageValues(records, included) {
  if (!records.length) return null;
  const total = scoreExportTotals(records, included);
  const score = total.count ? total.score / total.count : null;
  const fullScore = total.count ? total.full / total.count : null;
  return { subject: "平均", record: "平均分", score, fullScore, scoreText: scorePair(score, fullScore),
    rate: total.rate, note: total.count === total.rows ? `共 ${total.rows} 条` : `${total.count} / ${total.rows} 条计分` };
}

export function formatExportValue(key, value) {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (key === "rate") return (Number(value) * 100).toFixed(1) + "%";
  if (key === "duration") {
    const minutes = Math.round(value * 1440);
    return Math.floor(minutes / 60) + ":" + String(minutes % 60).padStart(2, "0");
  }
  if (typeof value === "number") return String(Number(value.toFixed(2)));
  return String(value);
}

export function groupExportSubjects(records, subjectMap) {
  const groups = new Map();
  for (const record of records) {
    const key = record.subjectId || "";
    if (!groups.has(key)) groups.set(key, { key, name: subjectMap.get(key)?.name || "未分类", records: [] });
    groups.get(key).records.push(record);
  }
  return [...groups.values()];
}
