import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { buildExportMatrix, prepareScoreFile } from "../src/services/excelExport.js";
import { appendNoteMeta } from "../src/utils/recordDisplay.js";
import {
  exportFieldValue, exportScoreEligibility, formatExportValue, orderedExportRecords,
  scoreExportTotals, withinExportDates
} from "../src/utils/scoreExport.js";

const subjects = [{ id: "math1", name: "数学一" }, { id: "english1", name: "英语一" }];
const subjectMap = new Map(subjects.map(subject => [subject.id, subject]));
const records = [
  { id: "math-a", subjectId: "math1", paperName: "示例 10", score: 35, fullScore: 50, durationMinutes: 30, date: "2026-11-18" },
  { id: "math-b", subjectId: "math1", paperName: "示例 2", score: 0, fullScore: 100, durationMinutes: 90, date: "2026-11-19" },
  { id: "combined", subjectId: "math1", recordType: "composite", paperName: "合成示例", score: 35, fullScore: 150,
    durationMinutes: 120, date: "2026-11-19", note: appendNoteMeta("两部分合成", "composite", { sources: [{ id: "math-a" }, { id: "math-b" }] }) },
  { id: "eng", subjectId: "english1", paperName: "英语示例", score: "72.5", fullScore: 100, date: "2026-11-18",
    note: appendNoteMeta("=1+1", "reading", { parts: [5, 4, null, 0] }) },
  { id: "missing", subjectId: "english1", paperName: "待评分", score: "", fullScore: 100, date: "2026-11-16" }
];
const included = exportScoreEligibility(records);
assert.deepEqual(scoreExportTotals(records, included), {
  rows: 5, count: 3, overlap: 1, unscored: 1, score: 107.5, full: 250, rate: 0.43, minutes: 120
});
const composite = records[2];
assert.equal(exportScoreEligibility([composite]).has(composite), true);
const old = { ...composite, id: "older", date: "2026-10-01", note: "", compositeSourceIds: ["math-a"] };
const recent = { ...composite, id: "newer", date: "2026-12-01", note: "", compositeSources: [{ id: "math-a" }] };
for (const set of [[old, recent], [recent, old]]) assert.deepEqual([...exportScoreEligibility(set)], [recent]);
assert.deepEqual([...exportScoreEligibility([old, records[0]])], [records[0]]);
assert.equal(scoreExportTotals([records[3]], included).minutes, null);
assert.equal(withinExportDates(records[0], "2026-11-18", "2026-11-18"), true);
assert.equal(withinExportDates(records[0], "2026-11-19", ""), false);
assert.equal(withinExportDates({ date: "2026-02-30" }, "", "2026-11-18"), false);
assert.equal(withinExportDates({ date: "" }, "", ""), true);
assert.deepEqual(orderedExportRecords(records, "source", subjectMap), records);
assert.deepEqual(orderedExportRecords(records.slice(0, 2), "name", subjectMap).map(r => r.id), ["math-b", "math-a"]);
assert.equal(formatExportValue("duration", exportFieldValue("duration", records[1], subjectMap, included)), "1:30");
console.log("PASS date boundaries, ordering, valid zero, weighted totals, missing scores and composite sources");

async function readFile(options) {
  const file = await prepareScoreFile({ records, subjects, includeSummary: true, order: "source", ...options });
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await file.arrayBuffer());
  return { file, book };
}
const { file, book } = await readFile({ filename: "测试/成绩.xlsx.xlsx" });
assert.equal(file.name, "测试_成绩.xlsx");
const detail = book.getWorksheet("成绩明细");
const summary = book.getWorksheet("导出概览");
const column = name => detail.getRow(1).values.indexOf(name);
const cell = (row, name) => detail.getCell(row, column(name));
// ExcelJS reads a cell with a time format back as a Date relative to Excel's epoch.
function elapsedMinutes(value) {
  return Math.round(value instanceof Date ? (value.getTime() - Date.UTC(1899, 11, 30)) / 60000 : value * 1440);
}
assert.equal(cell(2, "日期").value.toISOString(), "2026-11-18T00:00:00.000Z");
assert.equal(cell(2, "日期").numFmt, "yyyy-mm-dd");
assert.equal(cell(3, "用时").numFmt, "[h]:mm");
assert.equal(elapsedMinutes(cell(3, "用时").value), 90);
assert.equal(cell(3, "得分").value, 0);
assert.equal(cell(3, "得分率").result, 0);
assert.match(cell(2, "得分率").formula, /ISNUMBER/);
assert.equal(cell(5, "得分").value, 72.5);
assert.equal(cell(5, "阅读").value, "54-0（9/20）");
assert.equal(cell(5, "备注").type, ExcelJS.ValueType.String);
assert.equal(cell(5, "备注").value, "=1+1");
assert.equal(cell(4, "计分状态").value, "合成来源重叠");
assert.equal(cell(4, "备注").value, "两部分合成");
assert.equal(cell(6, "得分").value, null);
assert.equal(cell(6, "计分状态").value, "缺少有效分数");
assert.equal(cell(7, "得分率").value, 0.43);
assert.equal(detail.views[0].ySplit, 1);
assert.match(detail.autoFilter, /^A1:[A-Z]+6$/);
assert.deepEqual(["B3", "B4", "B5", "B6", "B7", "B8", "B9", "B10"].map(key => summary.getCell(key).value),
  [5, 2, 107.5, 250, 0.43, 3, 1, 1]);
assert.deepEqual(summary.getRow(13).values.slice(1, 7), ["数学一", 3, 2, 35, 150, 35 / 150]);
assert.equal(elapsedMinutes(summary.getCell("G13").value), 120);
console.log("PASS re-opened Excel file, date/duration cells, formulas, literal notes, reading scores, filters and per-subject overview");

const matrixRecords = records.slice(0, 2).map((r, i) => ({ ...r, paperName: `26张八${i + 1}` }));
const matrixFields = ["score", "fullScore", "rate", "duration"];
const clipped = buildExportMatrix({ records: matrixRecords, subjects, fields: matrixFields, rowLimit: 1 });
assert.equal(clipped.rows.length, 1);
assert.equal(clipped.rowCount, 2);
assert.equal(clipped.average.cells.find(c => c.fieldId === "score").value, 17.5);
const matrix = (await readFile({ records: matrixRecords, layout: "matrix", matrixFields })).book.worksheets[0];
assert.equal(matrix.getCell("B5").value, 17.5);
assert.equal(matrix.getCell("D5").value, 35 / 150);
assert.equal(matrix.getCell("D5").numFmt, "0.0%");
assert.match(matrix.getCell("D4").formula, /B4\/C4/);
assert.equal(matrix.getCell("D4").result, 0);
assert.equal(matrix.views[0].xSplit, 1);
const separate = (await readFile({ sheetMode: "subject", subjects: subjects.map(s => ({ ...s, name: "导出概览" })) })).book;
assert.deepEqual(separate.worksheets.map(s => s.name), ["导出概览-2", "导出概览-3", "导出概览"]);
const sameName = (await readFile({ sheetMode: "subject", subjects: [{ id: "math1", name: "'Test?'" }, { id: "english1", name: "test" }] })).book;
assert.deepEqual(sameName.worksheets.map(s => s.name), ["Test", "test-2", "导出概览"]);
const empty = (await readFile({ records: [], sheetMode: "subject" })).book;
assert.equal(empty.getWorksheet("导出概览").getCell("B7").value, null);
console.log("PASS matrix workbook, bounded preview, frozen headers, colliding sheet names and empty ranges");
