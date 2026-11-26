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

  const { readDraft, writeDraft, deleteDraft } = await import("../src/services/formDrafts.js");
  const context = { account: "a", kind: "mistake" };
  const file = { id: "photo", file: new Blob(["original pixels"], { type: "image/png" }) };
  const draft = await writeDraft({ id: "draft", revision: 0 }, context, { title: "页表" }, [file]);
  const current = await writeDraft(draft, context, { title: "二级页表" }, [file]);
  const fork = await writeDraft(draft, context, { title: "页表 · 另一窗口" }, [file]);
  assert.notEqual(current.id, fork.id);
  await deleteDraft(draft, "a");
  await deleteDraft(current, "b");
  assert.equal(await readDraft(current.id, "b"), null);
  assert.equal((await readDraft(current.id, "a")).values.title, "二级页表");
  assert.equal(await (await readDraft(fork.id, "a")).files[0].file.text(), "original pixels");
  const other = await writeDraft(current, { ...context, account: "b" }, { title: "新草稿" }, []);
  assert.notEqual(other.id, current.id);
  await deleteDraft(fork, "a");
  assert.equal(await db.draftFiles.where("draftId").equals(fork.id).count(), 0);
  console.log("PASS original draft file bytes, tab conflicts, stale deletion and account isolation");

  const { appendNoteMeta, readNoteMeta, stripNoteMeta } = await import("../src/utils/recordDisplay.js");
  const { questionKey, questionScores } = await import("../src/utils/questionScores.js");
  assert.deepEqual(["第22题（1）", "22(1)", "Q022(01)", "第22题第1问"].map(questionKey), Array(4).fill("22(1)"));
  const grade = { id: "written", subjectId: "cs408", score: 50, fullScore: 70, date: "2026-11-25", paperName: "大题",
    note: appendNoteMeta("保留文字", "reading", { parts: [5, 4, 3, 5] }) };
  const choice = { ...grade, id: "choice", paperName: "选择", score: 60, fullScore: 80, note: "" };
  const combined = { id: "sum", subjectId: "cs408", recordType: "composite", score: 110, fullScore: 150, compositeSourceIds: ["choice", "written"] };
  const fixed = { ...combined, id: "fixed", score: 112, compositeSources: [{ id: grade.id, score: 52, originalScore: 50 }] };
  const nested = { ...combined, id: "nested", score: 222, fullScore: 300, compositeSourceIds: ["sum", "fixed"] };
  await db.records.bulkPut([grade, choice, combined, fixed, nested]);
  const correct = (original, score, expectedTotal) => store.correctQuestionScore(grade.id, { question: "第２２题", original, score, expectedTotal });
  await correct(6, 8, 50);
  await correct(6, 8, 50);
  let row = await db.records.get(grade.id);
  assert.equal(row.score, 52);
  assert.deepEqual(questionScores(row), [{ question: "22", score: 8, original: 6 }]);
  assert.deepEqual(readNoteMeta(row.note, "reading").parts, [5, 4, 3, 5]);
  assert.equal(stripNoteMeta(row.note), "保留文字");
  assert.deepEqual((await db.records.bulkGet(["sum", "fixed", "nested"])).map(item => item.score), [112, 112, 224]);
  for (const [original, score, total] of [[6, 9, 50], ["", 9, 52], [8, 99, 52], [8, 0.001, 52]]) {
    await assert.rejects(correct(original, score, total));
  }
  await correct(8, 7.5, 52);
  row = await db.records.get(grade.id);
  assert.deepEqual((await db.records.bulkGet(["written", "sum", "fixed", "nested"])).map(item => item.score), [51.5, 111.5, 112, 223.5]);
  assert.equal((await db.records.get("fixed")).compositeSources[0].originalScore, 51.5);
  await store.updateRecord(row.id, { ...row, note: "新备注" });
  assert.deepEqual(questionScores(await db.records.get(row.id)), [{ question: "22", score: 7.5, original: 6 }]);
  console.log("PASS atomic question corrections, fractional scores, bounded totals, replays, composite overrides and preserved notes");

  const ownMistake = { id: "a-only", title: "A", subjectId: "cs408", syncAccount: "a" };
  const foreign = { ...ownMistake, id: "b-only", title: "B", syncAccount: "b" };
  await db.mistakes.bulkPut([ownMistake, foreign]);
  await db.images.put({ id: "b-image", ownerType: "mistake", ownerId: foreign.id });
  await replaceAllData({ mistakes: [ownMistake] }, "a");
  assert.ok(await db.mistakes.get(foreign.id));
  assert.ok(await db.images.get("b-image"));
  const scoped = await exportPortableData("a");
  assert.deepEqual(scoped.mistakes.map(item => item.id), ["a-only"]);
  assert.ok(!("syncAccount" in scoped.mistakes[0]));
  assert.equal(scoped.images.length, 0);
  console.log("PASS account-scoped review backups and preservation of another account's offline work");
} finally {
  legacy.close();
  db.close();
  env.cleanup();
}
