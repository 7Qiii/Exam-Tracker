import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { preview } from "vite";
import { chromium, findBrowser } from "./lib/browser.mjs";
import { previousSeriesPaper } from "../src/utils/paperIdentity.js";
import { buildStudyActivity, studyStreak } from "../src/utils/studyActivity.js";

const paper = (id, subjectId, paperName, score, fullScore, extra = {}) => ({
  id, subjectId, paperName, score, fullScore, date: "2026-11-25", ...extra
});
const fourth = paper("fourth", "math1", "27超越第四套", 109, 150, { durationMinutes: 175 });
const fifth = paper("fifth", "math1", "27超越第五套", 115, 150, { durationMinutes: 162 });
const third = { ...fourth, id: "third", paperName: "2027 超越第3套" };
const distractors = [
  { ...fourth, subjectId: "cs408" }, { ...fourth, paperName: "26超越第四套" },
  { ...fourth, paperName: "超越第四套" }, { ...fourth, recordType: "exercise" },
  { ...fourth, paperName: "27超越精选第四套" }, { ...fifth, id: "retake" }
];
assert.equal(previousSeriesPaper(fifth, [third, ...distractors]), third);
const later = { ...fourth, id: "later", createdAt: "2026-11-25T16:00:00Z" };
for (const pool of [[fourth, later, third], [third, later, fourth]]) assert.equal(previousSeriesPaper(fifth, pool), later);
assert.equal(previousSeriesPaper(fifth, distractors), null);
assert.equal(previousSeriesPaper({ ...fifth, recordType: "exercise" }, [fourth]), null);
assert.equal(previousSeriesPaper({ ...fifth, paperName: "2027 张宇8套卷第五套" },
  [{ ...fourth, paperName: "27张八4" }])?.id, fourth.id);

const timezone = process.env.TZ;
for (const [tz, day] of [["Asia/Shanghai", "2026-11-26"], ["America/Los_Angeles", "2026-11-25"]]) {
  process.env.TZ = tz;
  const entries = [{ at: "2026-11-25T18:00:00Z", status: "不熟" }, { at: "2026-11-25T18:10:00Z", status: "不会" }];
  const map = buildStudyActivity([], [
    { id: "a", reviewHistory: entries, reviewedAt: "2026-10-22" },
    { id: "b", reviewedAt: day, updatedAt: "2026-11-30", nextReviewAt: "2026-11-28" },
    { id: "c", reviewedAt: "2026-02-31", reviewHistory: [{ at: "bad", status: "不会" }] }
  ]);
  assert.deepEqual([...map.keys()], [day]);
  assert.deepEqual(map.get(day).reviews.map(item => item.id), ["a", "b"]);
  assert.equal(studyStreak(map, day), 1);
}
if (timezone == null) delete process.env.TZ;
else process.env.TZ = timezone;

const records = [
  paper("choice", "cs408", "选择", 60, 80, { date: "2026-11-24" }),
  paper("written", "cs408", "大题", 50, 70, { date: "2026-11-24" }),
  paper("sum", "cs408", "分项合成", 110, 150, { recordType: "composite", compositeSourceIds: ["choice", "written"] }),
  paper("whole", "cs408", "整卷", 130, 150), fourth, fifth,
  paper("sixth", "math1", "2027超越第6套", 80, 100, { durationMinutes: "" })
];
const mistake = (id, subjectId, title, extra = {}) => ({
  id, subjectId, title, difficulty: "中等", status: "不熟", createdAt: "2025-02-10", ...extra
});
const mistakes = [
  mistake("review", "cs408", "多级页表", { analysis: "区分两级索引", knowledgePoint: "TLB 命中",
    reviewHistory: [{ at: "2026-11-25T18:05:00Z", status: "不会" }, { at: "2026-11-26T03:00:00Z", status: "不熟" }] }),
  mistake("other", "math1", "曲面积分", { sourceRecordId: fourth.id, reviewedAt: "2026-11-26" }),
  mistake("only-edited", "cs408", "未重做", { updatedAt: "2026-11-26", nextReviewAt: "2026-11-26" }),
  ...Array.from({ length: 58 }, (_, i) => mistake("newer-" + i, "math1", "无关历史 " + i, { createdAt: "2026-01-20" }))
];

const server = await preview({ configFile: false, preview: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
let browser;
try {
  browser = await chromium.launch({ executablePath: findBrowser() });
  const page = await browser.newPage({ viewport: { width: 820, height: 1180 }, hasTouch: true, timezoneId: "Asia/Shanghai", reducedMotion: "reduce" });
  page.setDefaultTimeout(9000);
  await page.clock.setFixedTime(new Date("2026-11-26T05:10:00Z"));
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem("exam-tracker-demo-seeded", "1"));
  const base = "http://127.0.0.1:" + server.httpServer.address().port + "/#";
  await page.goto(base + "/");
  await page.locator(".dashboard-page").waitFor();
  await page.evaluate(async ({ records, mistakes }) => {
    await new Promise((resolve, reject) => {
      const request = indexedDB.open("exam-tracker-v3");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(["records", "mistakes"], "readwrite");
        for (const [name, rows] of Object.entries({ records, mistakes })) {
          const table = tx.objectStore(name);
          table.clear();
          for (const row of rows) table.put(row);
        }
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
  }, { records, mistakes });
  await page.reload();
  await page.locator(".dashboard-filter select").selectOption("cs408");
  await page.getByText("累计 240 / 300 分", { exact: true }).waitFor();
  assert.equal(await page.locator(".ds-stat-value").nth(1).innerText(), "80%");
  assert.equal(await page.locator(".ds-stat-value").nth(3).innerText(), "3天");
  const week = page.locator(".study-week");
  assert.match(await week.locator("[aria-live]").innerText(), /0 条成绩 · 0 道新增错题 · 重做 1 题/);
  assert.deepEqual(await week.getByRole("link").allTextContents(), ["多级页表"]);
  await page.getByRole("button", { name: /学习贡献/ }).click();
  await page.locator(".heatmap-cell.is-today").tap();
  const detail = page.locator(".day-details");
  assert.deepEqual(await detail.getByRole("link").allTextContents(), ["多级页表"]);
  await detail.getByRole("link").tap();
  await page.getByRole("button", { name: "完成本次复习", exact: true }).click();
  await page.getByRole("complementary").getByRole("button", { name: "已记录本次复习", exact: true }).waitFor();
  await page.goBack();
  await week.getByRole("link", { name: "多级页表" }).waitFor();
  assert.match(await week.innerText(), /重做 1 题/);
  await page.getByRole("button", { name: "导出成绩 Excel" }).click();
  const download = page.waitForEvent("download");
  await page.locator(".export-dialog").getByRole("button", { name: "导出 Excel", exact: true }).click();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await (await download).path());
  const overview = workbook.getWorksheet("导出概览");
  assert.deepEqual(["B3", "B5", "B6", "B7", "B8", "B9"].map(cell => overview.getCell(cell).value), [4, 240, 300, .8, 3, 1]);
  console.log("PASS home, review-only streak, weekly view, tappable heatmap, real review and downloaded 408 workbook");

  await page.goto(base + "/records/sixth");
  const comparison = page.locator(".paper-comparison");
  await comparison.getByText("得分率提高 3.3 个百分点").waitFor();
  await comparison.getByText("用时待补充").waitFor();
  await comparison.getByRole("link", { name: fifth.paperName }).tap();
  await comparison.getByText("得分提高 6 分").waitFor();
  await comparison.getByText("节省 13 分钟").waitFor();
  await comparison.locator("summary").tap();
  assert.equal(await comparison.getByRole("link", { name: "曲面积分" }).getAttribute("href"), "#/mistakes/other");
  await page.getByRole("link", { name: "新增错题", exact: true }).tap();
  const form = page.locator(".mistake-form-anchor form");
  const title = form.getByRole("textbox", { name: "错题标题" });
  const knowledge = form.getByRole("textbox", { name: "知识点" });
  const analysis = form.getByRole("textbox", { name: "解析与复盘" });
  const finish = form.getByRole("button", { name: "新增错题", exact: true });
  const again = form.getByRole("button", { name: "保存并再记一题" });
  assert.equal(await title.inputValue(), fifth.paperName + " 错题");
  assert.equal(await form.getByRole("combobox", { name: /^科目/ }).inputValue(), "math1");
  await title.fill("");
  assert.equal(await form.locator(".field-suggestions").count(), 0);
  await title.fill(" 页表 ");
  const suggestions = form.locator(".field-suggestions");
  assert.deepEqual(await suggestions.locator("[data-choice]").allTextContents(), ["多级页表"]);
  await title.press("ArrowDown");
  await page.keyboard.press("Enter");
  assert.equal(await title.inputValue(), "多级页表");
  await knowledge.fill("tlb");
  await suggestions.getByRole("button", { name: "TLB 命中", exact: true }).tap();
  await analysis.focus();
  assert.equal(await suggestions.count(), 0);
  await form.getByRole("button", { name: "历史解析" }).tap();
  await suggestions.getByRole("button", { name: "区分两级索引", exact: true }).tap();
  assert.equal(await analysis.inputValue(), "区分两级索引");
  await title.fill("第一道连续错题");
  await form.getByLabel("下次复习").fill("2026-11-30");
  await form.getByRole("combobox", { name: /^难度/ }).selectOption("困难");
  const png = Buffer.from(await page.evaluate(() => document.createElement("canvas").toDataURL("image/png").split(",")[1]), "base64");
  await form.locator("input[type=file]").setInputFiles({ name: "question.png", mimeType: "image/png", buffer: png });
  // A failed image write must roll back the question, preserve its draft and allow one clean retry.
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === "images") {
        IDBObjectStore.prototype.put = put;
        throw new DOMException("图片写入测试失败", "QuotaExceededError");
      }
      return put.apply(this, args);
    };
  });
  await again.tap();
  await form.locator(".inline-alert").waitFor();
  assert.equal(await title.inputValue(), "第一道连续错题");
  await again.tap();
  await page.waitForFunction(() => document.activeElement?.value === "" && document.activeElement?.required);
  assert.equal(await analysis.inputValue(), "");
  assert.equal(await knowledge.inputValue(), "");
  assert.equal(await form.getByLabel("下次复习").inputValue(), "");
  assert.equal(await form.getByRole("combobox", { name: /^难度/ }).inputValue(), "中等");
  assert.equal(await form.getByRole("combobox", { name: /^科目/ }).inputValue(), "math1");
  assert.equal(await form.getByRole("button", { name: "AI 解析图片" }).isDisabled(), true);
  await title.fill("第二道连续错题");
  await finish.tap();
  await form.waitFor({ state: "detached" });
  await page.goto(base + "/records/fifth");
  await comparison.locator("summary").last().tap();
  const both = comparison.locator("article").last().getByRole("link");
  assert.deepEqual((await both.allTextContents()).sort(), ["第一道连续错题", "第二道连续错题"]);
  await both.filter({ hasText: "第一道连续错题" }).tap();
  await page.getByRole("heading", { name: "第一道连续错题", exact: true }).waitFor();
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert.equal(await page.locator(".mistake-image-grid img").count(), 1);
  await page.getByRole("button", { name: "完成本次复习", exact: true }).waitFor();
  await page.goto(base + "/records/fifth");
  await page.getByRole("link", { name: "新增错题", exact: true }).tap();
  await page.getByRole("button", { name: "收起表单" }).tap();
  await page.getByRole("button", { name: "新增错题", exact: true }).tap();
  assert.equal(await title.inputValue(), "");
  assert.equal(await form.getByRole("combobox", { name: /^科目/ }).isEnabled(), true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(base + "/records/fifth");
  await comparison.waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
  console.log("PASS same-series deltas, subject and edition isolation, touch/keyboard suggestions, image rollback and two linked saves");
} finally {
  await browser?.close();
  await server.close();
}
