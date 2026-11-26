import assert from "node:assert/strict";
import { chromium, findBrowser } from "./lib/browser.mjs";
import { readFile } from "node:fs/promises";
import { createServer } from "vite";
import vue from "@vitejs/plugin-vue";
import { isInDateRange, localDateKey } from "../src/utils/dateRange.js";

// Exercise calendar boundaries in both positive and negative UTC offsets.
const originalTimezone = process.env.TZ;
for (const timezone of ["Asia/Shanghai", "America/Los_Angeles"]) {
  process.env.TZ = timezone;
  const now = new Date(2026, 9, 30, 15);
  assert.equal(localDateKey("2026-10-30"), "2026-10-30");
  assert.equal(isInDateRange("2026-10-01", 30, now), true);
  assert.equal(isInDateRange("2026-09-30", 30, now), false);
  assert.equal(isInDateRange("2026-10-31", 30, now), false);
  assert.equal(isInDateRange("invalid", 0, now), false);
  assert.equal(isInDateRange(null, 0, now), false);
  assert.equal(isInDateRange("2020-01-01", 0, now), true);
}
if (originalTimezone === undefined) delete process.env.TZ;
else process.env.TZ = originalTimezone;
console.log("PASS local date boundaries in two timezones");

const executablePath = findBrowser();

// Use a separate origin and in-memory Pinia fixtures; never touch the user's database.
const server = await createServer({
  configFile: false,
  optimizeDeps: {
    include: ["echarts/core", "echarts/charts", "echarts/components", "echarts/renderers"]
  },
  plugins: [vue()],
  server: { host: "127.0.0.1", port: 0 },
  define: {
    "import.meta.env.VITE_SUPABASE_URL": '""',
    "import.meta.env.VITE_SUPABASE_ANON_KEY": '""'
  }
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 480 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
  await page.waitForSelector(".dashboard-page");
  await page.evaluate(async () => {
    const { useTrackerStore } = await import("/src/stores/tracker.js");
    const store = useTrackerStore(document.querySelector("#app").__vue_app__.config.globalProperties.$pinia);
    const key = (offset) => {
      const date = new Date();
      date.setDate(date.getDate() + offset);
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    };
    window.dashboardStore = store;
    store.records = [
      { id: "check-math", subjectId: "math1", paperName: "Current mathematics", date: key(0), score: 90, fullScore: 150 },
      { id: "check-english", subjectId: "english1", paperName: "Current English", date: key(-1), score: 80, fullScore: 100 },
      { id: "check-old", subjectId: "math1", paperName: "Old mathematics", date: key(-120), score: 60, fullScore: 150 }
    ];
    store.mistakes = [{ id: "check-mistake", subjectId: "math1", title: "Review", createdAt: key(-2), status: "待复盘" }];
  });
  await page.waitForFunction(() => document.querySelectorAll(".ds-record-card").length === 2);
  assert.equal(await page.locator(".ds-stat-value").nth(3).innerText(), "3天");
  const days = page.getByRole("group", { name: "选择日期" }).getByRole("button");
  assert.equal(await days.count(), 7);
  assert.match(await days.last().getAttribute("aria-label"), /1 条成绩，0 道错题/);
  await days.nth(4).click();
  assert.match(await page.locator(".study-week [aria-live]").innerText(), /0 条成绩 · 1 道新增错题/);
  assert.equal(await days.nth(4).getAttribute("aria-pressed"), "true");
  await page.locator(".chart-status").first().waitFor();
  assert.equal(await page.locator(".chart-box canvas").count(), 0, "Charts stay deferred below the viewport");
  await page.locator(".chart-grid").scrollIntoViewIfNeeded();
  await page.waitForSelector(".chart-box canvas");
  await page.evaluate(async () => {
    window.dashboardCharts = await import("/src/services/scoreChartRuntime.js");
    window.chartOptions = () => [...document.querySelectorAll(".chart-box")].map((element) => window.dashboardCharts.getInstanceByDom(element)?.getOption());
  });
  await page.waitForFunction(() => window.chartOptions().every((option) => option?.series[0].data.length === 2));
  assert.deepEqual(await page.evaluate(() => window.chartOptions()[0].series[0].data), [80, 60]);
  await page.evaluate(() => { window.dashboardStore.records[0].score = 120; });
  await page.waitForFunction(() => window.chartOptions()[0].series[0].data[1] === 80);
  console.log("PASS filtered recent records, mistake activity, chart date range and score editing");

  await page.locator(".dashboard-filter select").selectOption("english1");
  await page.waitForFunction(() => document.querySelectorAll(".ds-record-card").length === 1);
  await page.waitForFunction(() => window.chartOptions()[0]?.series[0].data.length === 1);
  assert.match(await page.locator(".study-week [aria-live]").innerText(), /0 条成绩 · 0 道新增错题/);
  assert.equal(await page.locator(".ds-stat-value").nth(2).innerText(), "0道");
  await page.locator(".dashboard-filter select").selectOption("politics");
  await page.waitForSelector(".dashboard-page .ds-empty");
  assert.ok(await page.getByText("当前筛选范围内没有成绩").isVisible());
  await page.locator(".dashboard-filter select").selectOption("math1");
  await page.waitForFunction(() => window.chartOptions()[0]?.series[0].data[0] === 120);
  await page.getByRole("button", { name: "全部", exact: true }).click();
  await page.waitForFunction(() => window.chartOptions()[0]?.series[0].data.length === 2);
  assert.equal(await page.locator(".ds-record-card").count(), 2);
  await page.setViewportSize({ width: 390, height: 844 });
  const launcher = page.getByRole("button", { name: "打开搜索" });
  const search = page.getByRole("searchbox", { name: "搜索成绩和错题" });
  await launcher.click();
  assert.ok(await search.isVisible());
  await launcher.click();
  assert.ok(await search.isHidden());
  await page.keyboard.press("Control+k");
  await search.fill("mathematics");
  await search.press("ArrowDown");
  assert.match(await page.locator(":focus").innerText(), /mathematics/i);
  await page.keyboard.press("Escape");
  assert.ok(await search.isHidden());
  assert.equal(await launcher.evaluate((el) => document.activeElement === el), true);

  const manifest = JSON.parse(await readFile(new URL("../public/manifest.webmanifest", import.meta.url), "utf8"));
  for (const shortcut of manifest.shortcuts) {
    await page.goto(new URL(shortcut.url, page.url()).href);
    await page.getByRole("heading", { name: shortcut.name, exact: true }).waitFor();
    await page.waitForFunction(() => !location.hash.includes("new=1"));
  }
  console.log("PASS daily activity counts, subject scoping, narrow-screen search, keyboard focus and both home-screen shortcuts");
  const form = page.locator(".mistake-form-anchor form");
  const title = form.getByRole("textbox", { name: "错题标题" });
  for (const [id, draft] of [["late-blank", ""], ["late-edited", "手写草稿"]]) {
    const url = new URL(page.url());
    url.hash = "/mistakes?recordId=" + id;
    await page.goto(url.href);
    await page.waitForFunction(() => !location.hash.includes("recordId="));
    if (draft) await title.fill(draft);
    await page.evaluate(id => {
      window.dashboardStore.records.push({ id, paperName: "异步载入试卷", subjectId: "cs408", score: 100, fullScore: 150 });
    }, id);
    await form.getByText(/关联成绩.*异步载入试卷/).waitFor();
    assert.equal(await title.inputValue(), draft || "异步载入试卷 错题");
    assert.equal(await form.getByRole("combobox", { name: /^科目/ }).inputValue(), "cs408");
  }
  await page.getByRole("button", { name: "收起表单" }).click();
  const discard = page.getByRole("dialog");
  await discard.getByRole("button", { name: "继续编辑" }).click();
  assert.equal(await title.inputValue(), "手写草稿");
  console.log("PASS late linked paper, draft preservation and discard protection");
  assert.deepEqual(errors, []);
  console.log("PASS subject filters, empty state, chart disposal and recreation, all-time range");
} finally {
  await browser?.close();
  await server.close();
}
