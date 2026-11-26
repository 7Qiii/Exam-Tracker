import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import "./lib/node-runner.mjs";
import { installBrowserEnv } from "./lib/browser-env.mjs";

const env = installBrowserEnv();
Object.assign(window, { indexedDB, IDBKeyRange });
const { default: Dexie } = await import("dexie");
const { createPinia, setActivePinia } = await import("pinia");
const { localDateKey } = await import("../src/utils/dateRange.js");
const { isReviewDue, mergeReviewHistory, nextReviewDate } = await import("../src/utils/mistakeReview.js");
const { filterAndSortMistakes, readMistakeFilters, toMistakeQuery } = await import("../src/utils/mistakeQueue.js");
const { db, exportPortableData, importPortableData, replaceAllData } = await import("../src/services/storage.js");
const { inspectBackupPayload } = await import("../src/services/backup.js");
const { useTrackerStore } = await import("../src/stores/tracker.js");
const { reactive } = await import("vue");

const today = "2026-03-08";
const rows = [
  { id: "overdue", subjectId: "cs408", title: "页表", nextReviewAt: "2026-03-07", status: "不熟" },
  { id: "today", subjectId: "cs408", title: "流水线", nextReviewAt: today, status: "已掌握" },
  { id: "future", nextReviewAt: "2026-03-09" }, { id: "blank" }, { id: "invalid", nextReviewAt: "2026-02-30" }
];
const filters = readMistakeFilters({ review: "due", subject: "cs408", page: "3" });
assert.deepEqual(toMistakeQuery(filters, 3), { subject: "cs408", review: "due", page: "3" });
assert.deepEqual(filterAndSortMistakes(rows, filters, today).map((item) => item.id), ["overdue", "today"]);
assert.equal(readMistakeFilters({ review: "other" }).due, false);
assert.equal(nextReviewDate("1", "", today), "2026-03-09");
assert.equal(nextReviewDate("3", "", "2026-12-30"), "2027-01-02");
assert.equal(nextReviewDate("7", "", "2028-02-23"), "2028-03-01");
assert.equal(nextReviewDate("keep", "2026-03-18", today), "2026-03-18");
assert.equal(nextReviewDate("keep", "2026-03-08T01:00:00Z", today), localDateKey(new Date("2026-03-08T01:00:00Z")));
console.log("PASS due dates, combined filters, URL round trip and calendar arithmetic");

const legacy = new Dexie("exam-tracker-v3");
legacy.version(1).stores({
  subjects: "id, name", records: "id, subjectId, date, createdAt",
  mistakes: "id, subjectId, status, sourceRecordId, createdAt, updatedAt", images: "id, ownerType, ownerId, createdAt"
});
legacy.version(2).stores({ deletedRecords: "id" });
const earlier = { at: "2026-03-01T04:05:00.000Z", status: "不会" };
try {
  await legacy.mistakes.bulkPut(rows.slice(0, 2));
  env.storage.setItem("exam-tracker-review-log-overdue", JSON.stringify([earlier, earlier, { at: "bad" }]));
  env.storage.setItem("exam-tracker-review-log-today", "{broken");
  legacy.close();
  await db.open();
  assert.deepEqual((await db.mistakes.get("overdue")).reviewHistory, [earlier]);
  assert.equal((await db.mistakes.get("today")).reviewHistory, undefined);
  console.log("PASS v2 database upgrade, duplicate history and damaged legacy entry");

  setActivePinia(createPinia());
  const store = useTrackerStore();
  await store.setMistakeStatus("overdue", "不熟");
  assert.deepEqual((await db.mistakes.get("overdue")).reviewHistory, [earlier]);
  await store.completeMistakeReview("overdue", "3");
  let saved = await db.mistakes.get("overdue");
  assert.equal(saved.status, "不熟");
  assert.equal(saved.reviewHistory.length, 2);
  assert.equal(saved.nextReviewAt, nextReviewDate("3", "", localDateKey(saved.reviewedAt)));
  assert.equal(isReviewDue(saved, localDateKey(saved.reviewedAt)), false);
  const beforeFailure = saved;
  await assert.rejects(store.completeMistakeReview("overdue", "invalid"), /请选择/);
  assert.deepEqual(await db.mistakes.get("overdue"), beforeFailure);
  await assert.rejects(store.completeMistakeReview("gone", "1"), /已被删除/);
  await Promise.all([store.setMistakeStatus("overdue", "不会"), store.completeMistakeReview("overdue", "none")]);
  saved = await db.mistakes.get("overdue");
  assert.equal(saved.reviewHistory[0].status, "不会");
  assert.equal(saved.reviewHistory.length, 3);
  assert.equal(saved.nextReviewAt, "");
  console.log("PASS independent mastery, review scheduling, serialized writes and transaction rollback");

  await db.mistakes.put({ ...rows[1], id: "legacy-day", reviewedAt: "2025-10-31" });
  await store.completeMistakeReview("legacy-day", "none");
  const legacyDay = await db.mistakes.get("legacy-day");
  assert.deepEqual(legacyDay.reviewHistory.at(-1), { at: "2025-10-31", status: "已复习" });
  assert.equal(inspectBackupPayload({ mistakes: [legacyDay] }).rejected.mistakes, 0);

  const archive = await exportPortableData();
  await replaceAllData(reactive(archive));
  const options = { merge: false, cloudConfigured: false };
  await importPortableData(inspectBackupPayload(archive), options);
  assert.deepEqual((await db.mistakes.get("overdue")).reviewHistory, saved.reviewHistory);
  const extra = { at: "2026-02-05T04:05:00.000Z", status: "不熟" };
  const old = { ...saved, status: "已掌握", updatedAt: "2026-01-01", reviewHistory: [extra] };
  const merge = () => importPortableData(inspectBackupPayload({ mistakes: [old] }));
  assert.equal((await merge()).updated, 1);
  assert.equal((await merge()).updated, 0);
  const merged = await db.mistakes.get("overdue");
  assert.equal(merged.status, saved.status);
  assert.deepEqual(merged.reviewHistory, mergeReviewHistory(saved.reviewHistory, [extra]));
  assert.equal(inspectBackupPayload({ mistakes: [{ ...saved, reviewHistory: [{}] }] }).rejected.mistakes, 1);
  const many = Array.from({ length: 60 }, (_, index) => ({ at: new Date(index * 1000).toISOString(), status: "不熟" }));
  assert.equal(mergeReviewHistory(many).length, 50);
  assert.equal(mergeReviewHistory(many)[0].at, many.at(-1).at);
  console.log("PASS backup round trip, additive merge, repeat import and history limit");
} finally {
  legacy.close();
  db.close();
  env.cleanup();
}
