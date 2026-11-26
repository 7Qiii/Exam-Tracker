import assert from "node:assert/strict";
import { preview } from "vite";
import ExcelJS from "exceljs";
import { chromium, findBrowser } from "./lib/browser.mjs";

const server = await preview({ configFile: false, preview: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
const base = "http://127.0.0.1:" + server.httpServer.address().port + "/#";
const browser = await chromium.launch({ executablePath: findBrowser() });
try {
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 820, height: 1180 },
    timezoneId: "Asia/Shanghai", reducedMotion: "reduce" });
  await context.addInitScript(() => { if (location.protocol === "http:") localStorage.setItem("exam-tracker-demo-seeded", "1"); });
  const errors = [];
  context.on("page", tab => tab.on("pageerror", err => errors.push(err.message)));
  let page = await context.newPage();
  context.setDefaultTimeout(10000);
  const rows = table => page.evaluate(table => new Promise((resolve, reject) => {
    const open = indexedDB.open("exam-tracker-v3");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction(table);
      const result = tx.objectStore(table).getAll();
      tx.oncomplete = () => { db.close(); resolve(result.result); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }), table);
  await page.goto(base + "/");
  await page.locator(".dashboard-page").waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await page.getByRole("button", { name: "记录成绩", exact: true }).first().tap();
  const paperName = "27 超越第四套";
  let form = page.locator(".record-form");
  await form.getByLabel("试卷名称").fill(paperName);
  await form.getByLabel("得分", { exact: true }).fill("110");
  await form.getByLabel("备注").fill("复核第 22 题");
  await form.getByText("草稿已保存在此设备").waitFor();
  await context.setOffline(true);
  await page.close();
  page = await context.newPage();
  await page.goto(base + "/");
  await page.getByRole("link", { name: "继续上次录入" }).tap();
  form = page.locator(".record-form");
  assert.equal(await form.getByLabel("试卷名称").inputValue(), paperName);
  assert.equal(await form.getByLabel("得分", { exact: true }).inputValue(), "110");
  assert.equal(await form.getByLabel("备注").inputValue(), "复核第 22 题");
  await form.getByRole("button", { name: "保存成绩", exact: true }).tap();
  await page.waitForURL("**/#/records");
  const [grade] = await rows("records");
  assert.equal(grade.score, 110);
  assert.equal((await rows("drafts")).length, 0);
  await page.goto(base + "/records/" + grade.id);
  const editor = page.locator(".question-score-editor");
  await editor.locator("summary").tap();
  await editor.getByLabel("题号").fill("22");
  await editor.getByLabel("原得分").fill("6");
  await editor.getByLabel("复核得分").fill("8");
  await editor.getByText("卷面 110 → 112 / 150").waitFor();
  await editor.getByRole("button", { name: "保存改分" }).tap();
  await editor.getByText("已保存 · 卷面 112 / 150").waitFor();
  assert.equal(await editor.getByLabel("原得分").inputValue(), "8");
  await page.reload();
  await page.getByText("112 / 150", { exact: true }).waitFor();

  // Capture three actual input files. The first visit to the recovery route was offline.
  await page.getByRole("link", { name: "新增错题", exact: true }).tap();
  let mistake = page.locator(".mistake-form-anchor form");
  const title = "第 22 题 · 二重积分";
  await mistake.getByRole("textbox", { name: "错题标题" }).fill(title);
  await mistake.getByRole("textbox", { name: "解析与复盘" }).fill("先确定投影区域");
  const png = Buffer.from(await page.evaluate(() => document.createElement("canvas").toDataURL("image/png").split(",")[1]), "base64");
  const names = ["题目.png", "手写.png", "答案.png"];
  await mistake.locator("input[type=file]").setInputFiles(names.map(name => ({ name, mimeType: "image/png", buffer: png })));
  await mistake.getByLabel("手写.png的图片用途").selectOption("work");
  await mistake.getByLabel("答案.png的图片用途").selectOption("solution");
  await mistake.getByText("草稿已保存在此设备").waitFor();
  // Reading after prior queued IndexedDB writes proves all three original PNGs reached disk.
  await page.waitForFunction(() => new Promise(resolve => {
    const open = indexedDB.open("exam-tracker-v3");
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction("drafts");
      const request = tx.objectStore("drafts").getAll();
      tx.oncomplete = () => {
        db.close();
        resolve(request.result.some(row => row.fileIds.length === 3 && Object.values(row.values.imageRoles).includes("solution")));
      };
    };
  }));
  await page.close();
  page = await context.newPage();
  await page.goto(base + "/records/" + grade.id);
  await page.getByText("3 张图", { exact: false }).waitFor();
  await page.getByRole("link", { name: "继续上次录入" }).tap();
  mistake = page.locator("form.form-grid");
  assert.equal(await mistake.getByRole("textbox", { name: "错题标题" }).inputValue(), title);
  assert.equal(await mistake.getByRole("textbox", { name: "解析与复盘" }).inputValue(), "先确定投影区域");
  assert.deepEqual(await mistake.locator(".image-role").evaluateAll(els => els.map(el => el.value)), ["question", "work", "solution"]);
  assert.equal(await mistake.locator(".image-tile img").evaluateAll(els => els.every(el => el.complete && el.naturalWidth > 0)), true);
  await mistake.getByRole("button", { name: "新增错题", exact: true }).tap();
  await page.waitForURL("**/#/records/" + grade.id);
  const [saved] = await rows("mistakes");
  assert.equal(saved.sourceRecordId, grade.id);
  assert.equal((await rows("draftFiles")).length, 0);
  assert.equal((await rows("drafts")).length, 0);
  assert.equal((await rows("images")).length, 3);
  await page.goto(base + "/mistakes/" + saved.id);
  const pictures = page.locator(".mistake-image-grid img");
  await pictures.first().waitFor();
  assert.deepEqual(await pictures.evaluateAll(els => els.map(el => el.alt)), ["题目.webp"]);
  await page.getByRole("button", { name: "查看我的作答图片" }).tap();
  await page.getByRole("button", { name: "查看解析图片" }).tap();
  assert.equal(await pictures.count(), 3);
  await page.goto(base + "/mistakes?new=1");
  const another = page.locator(".mistake-form-anchor form");
  await another.getByRole("textbox", { name: "错题标题" }).fill("换题测试");
  await another.getByRole("button", { name: "新增错题", exact: true }).tap();
  await another.waitFor({ state: "detached" });
  await page.goto(base + "/mistakes/" + saved.id);
  await page.getByRole("button", { name: "查看解析图片" }).tap();
  const previous = page.getByRole("button", { name: "上一题" });
  const next = page.getByRole("button", { name: "下一题" });
  const before = await previous.isEnabled();
  await (before ? previous : next).tap();
  await page.getByRole("heading", { name: "换题测试", exact: true }).waitFor();
  await (before ? next : previous).tap();
  await page.getByRole("heading", { name: title, exact: true }).waitFor();
  await page.getByRole("button", { name: "查看解析图片" }).waitFor();
  assert.equal(await pictures.count(), 1);
  for (const width of [390, 820, 1180]) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: width === 390 ? "dark" : "light" });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await context.setOffline(false);
  await page.goto(base + "/");
  await page.getByText("累计 112 / 150 分", { exact: true }).waitFor();
  await page.getByRole("button", { name: "导出成绩 Excel" }).tap();
  const download = page.waitForEvent("download");
  await page.locator(".export-dialog").getByRole("button", { name: "导出 Excel", exact: true }).tap();
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(await (await download).path());
  const overview = book.getWorksheet("导出概览");
  assert.equal(overview.getCell("B5").value, 112);
  assert.equal(overview.getCell("B6").value, 150);
  assert.deepEqual(errors, []);
  console.log("PASS offline cold restart, linked drafts with three original image files, independent reveal, question correction and downloaded Excel");
} finally {
  await browser.close();
  await server.close();
}
