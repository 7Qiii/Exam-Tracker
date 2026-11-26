import { localDateKey } from "./dateRange.js";
import { recordedReviews, reviewDateKey } from "./mistakeReview.js";

export function emptyStudyDay() {
  return { records: 0, mistakes: 0, reviews: [], minutes: 0 };
}

export function buildStudyActivity(records, mistakes, subjectId = "") {
  const days = new Map();
  function day(key) {
    if (!days.has(key)) days.set(key, emptyStudyDay());
    return days.get(key);
  }
  for (const record of records) {
    if (subjectId && record.subjectId !== subjectId) continue;
    const key = localDateKey(record.date);
    if (!key) continue;
    const entry = day(key);
    entry.records++;
    entry.minutes += Number(record.durationMinutes) || 0;
  }
  for (const mistake of mistakes) {
    if (subjectId && mistake.subjectId !== subjectId) continue;
    const created = localDateKey(mistake.createdAt);
    if (created) day(created).mistakes++;
    const dates = new Set(recordedReviews(mistake).map(review => reviewDateKey(review.at)));
    for (const key of dates) day(key).reviews.push(mistake);
  }
  return days;
}

export function studyStreak(days, today) {
  const cursor = new Date(today + "T12:00:00");
  if (!days.has(today)) cursor.setDate(cursor.getDate() - 1);
  let length = 0;
  while (days.has(localDateKey(cursor))) {
    length++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return length;
}
