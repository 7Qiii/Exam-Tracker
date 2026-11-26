import { normalizeDurationMinutes, readNoteMeta } from "./recordDisplay.js";
import { byId } from "./sorting.js";

export function scoreNumber(value) {
  if ((typeof value !== "number" && typeof value !== "string") || String(value).trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

export function hasScore(record) {
  return scoreNumber(record.score) !== null && scoreNumber(record.fullScore) > 0;
}

function compositeSourceIds(record) {
  const legacy = readNoteMeta(record.note, "composite")?.sources;
  const snapshots = Array.isArray(record.compositeSources) ? record.compositeSources : [];
  const ids = Array.isArray(record.compositeSourceIds) ? record.compositeSourceIds : [];
  return [...ids, ...snapshots.map(item => item?.id), ...(Array.isArray(legacy) ? legacy.map(item => item?.id) : [])]
    .filter(id => id !== null && id !== undefined && id !== "").map(String);
}

// Apply eligibility after filtering. Originals take precedence over composites that include them.
export function countedScoreRecords(records) {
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

export function scoreTotals(records, included = countedScoreRecords(records)) {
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

export function ratePercent(rate) {
  return rate == null ? 0 : Math.round(rate * 1000) / 10;
}
