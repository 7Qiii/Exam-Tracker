import { countedScoreRecords as exportScoreEligibility, hasScore, scoreNumber, scoreTotals as scoreExportTotals } from "./scoreStats.js";
export { exportScoreEligibility, scoreExportTotals };
import { localDateKey } from "./dateRange.js";
import {
  normalizeDurationMinutes, readingCellText, recordTitle, recordTypeLabel,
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
    case "scoreText": return scorePair(scoreNumber(record.score), scoreNumber(record.fullScore));
    case "score": return scoreNumber(record.score);
    case "fullScore": return scoreNumber(record.fullScore);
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
