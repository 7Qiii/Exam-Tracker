import { paperGroupName, parsePaperIdentity } from "../utils/paperIdentity.js";
export { paperGroupName } from "../utils/paperIdentity.js";
import { recordTitle } from "../utils/recordDisplay.js";
import { byId } from "../utils/sorting.js";
import {
  exportAverageValues, exportFieldValue, exportScoreEligibility, formatExportValue,
  groupExportSubjects, orderedExportRecords, scoreExportTotals
} from "../utils/scoreExport.js";

export const exportColumnGroups = [
  {
    id: "basic",
    label: "基础信息",
    columns: [
      { id: "subject", label: "科目", width: 14 },
      { id: "year", label: "年份", width: 10 },
      { id: "record", label: "名称", width: 32 },
      { id: "date", label: "日期", width: 14 },
      { id: "type", label: "记录类型", width: 12 },
      { id: "variant", label: "真题/模拟", width: 12 }
    ]
  },
  {
    id: "score",
    label: "成绩信息",
    columns: [
      { id: "scoreText", label: "分数", width: 14 },
      { id: "score", label: "得分", width: 12 },
      { id: "fullScore", label: "满分", width: 12 },
      { id: "rate", label: "得分率", width: 12 },
      { id: "counted", label: "计分状态", width: 18 }
    ]
  },
  {
    id: "exercise",
    label: "习题详情",
    columns: [
      { id: "exerciseBook", label: "习题册", width: 22 },
      { id: "exercisePage", label: "页码", width: 10 },
      { id: "exerciseQuestion", label: "题号", width: 10 }
    ]
  },
  {
    id: "review",
    label: "复盘信息",
    columns: [
      { id: "duration", label: "用时", width: 14 },
      { id: "reading", label: "阅读", width: 16 },
      { id: "sync", label: "同步状态", width: 14 },
      { id: "note", label: "备注", width: 38 }
    ]
  }
];

export const exportColumnOptions = exportColumnGroups.flatMap((group) => group.columns);

/**
 * 「按卷子分列」模式下，每一列里可以放哪些字段。
 * 只保留「同一条记录各不相同」的值字段 —— 科目 / 年份 / 卷型这类
 * 同组内基本一致的字段放进去只会重复占列。
 */
export const exportMatrixFieldOptions = [
  { id: "record", label: "名称", width: 22 },
  { id: "scoreText", label: "分数", width: 13 },
  { id: "score", label: "得分", width: 10 },
  { id: "fullScore", label: "满分", width: 10 },
  { id: "rate", label: "得分率", width: 10 },
  { id: "counted", label: "计分状态", width: 18 },
  { id: "date", label: "日期", width: 12 },
  { id: "duration", label: "用时", width: 12 },
  { id: "note", label: "备注", width: 22 }
];

export const defaultMatrixFields = ["record", "scoreText"];

function paperGroupSource(record) {
  if (record?.recordType === "exercise") return record.exerciseBookName || record.paperName || "";
  return record.paperName || "";
}

function naturalCompare(a, b) {
  return String(a ?? "").localeCompare(String(b ?? ""), "zh-Hans-CN", { numeric: true, sensitivity: "base" });
}

export function groupMatrixPapers(records, subjectMap, mergeYears) {
  const groupMap = new Map();
  records.forEach((record) => {
    const subject = subjectMap.get(record.subjectId);
    const label = paperGroupName(paperGroupSource(record), { mergeYears });
    const key = `${record.subjectId || "unknown"}::${record.recordType || "paper"}::${label}`;
    if (!groupMap.has(key)) {
      groupMap.set(key, {
        key,
        label,
        subjectName: subject?.name || "未分类",
        subjectColor: subject?.color || "",
        records: []
      });
    }
    groupMap.get(key).records.push(record);
  });

  return [...groupMap.values()]
    .sort((a, b) => naturalCompare(a.subjectName, b.subjectName) || naturalCompare(a.label, b.label))
    .map((group) => {
      group.records.sort(
        (a, b) =>
          naturalCompare(parsePaperIdentity(paperGroupSource(a)).year, parsePaperIdentity(paperGroupSource(b)).year) ||
          (parsePaperIdentity(paperGroupSource(a)).sequence ?? -1) - (parsePaperIdentity(paperGroupSource(b)).sequence ?? -1) ||
          naturalCompare(recordTitle(a), recordTitle(b)) ||
          String(a.date || "").localeCompare(String(b.date || "")) ||
          String(a.createdAt || "").localeCompare(String(b.createdAt || "")) || byId(a, b)
      );
      return group;
    });
}

export function buildExportMatrix({
  records = [], subjects = [], fields = defaultMatrixFields, mergeYears = false,
  included = exportScoreEligibility(records), rowLimit = Infinity, groupLimit = Infinity
} = {}) {
  const subjectMap = new Map(subjects.map(subject => [subject.id, subject]));
  const picked = exportMatrixFieldOptions.filter(field => fields.includes(field.id));
  const usedFields = picked.length ? picked : exportMatrixFieldOptions.filter(field => defaultMatrixFields.includes(field.id));
  const allGroups = groupMatrixPapers(records, subjectMap, mergeYears);
  const rowCount = allGroups.reduce((max, group) => Math.max(max, group.records.length), 0);
  if (groupLimit === Infinity && 1 + allGroups.length * usedFields.length > 16384) {
    throw new Error("当前分列超过 Excel 的列数上限，请按科目分表、减少字段或使用明细行。");
  }
  if (rowLimit === Infinity && rowCount + 3 > 1048576) {
    throw new Error("单个工作表超过 Excel 的行数上限，请缩小日期范围。");
  }
  const groups = allGroups.slice(0, groupLimit).map(group => ({ ...group, span: usedFields.length }));
  const rows = [];
  for (let index = 0; index < Math.min(rowCount, rowLimit); index++) {
    const cells = groups.flatMap(group => usedFields.map(field => {
      const record = group.records[index];
      const value = record ? exportFieldValue(field.id, record, subjectMap, included) : null;
      return { fieldId: field.id, groupKey: group.key, value, text: formatExportValue(field.id, value) };
    }));
    rows.push({ key: `matrix-row-${index}`, index: index + 1, cells });
  }
  const cells = groups.flatMap(group => {
    const average = exportAverageValues(group.records, included);
    return usedFields.map(field => {
      const value = average[field.id] ?? null;
      return { fieldId: field.id, groupKey: group.key, value, text: formatExportValue(field.id, value) };
    });
  });
  return { fields: usedFields, groups, groupCount: allGroups.length, rows, rowCount,
    average: groups.length ? { key: "matrix-average", index: null, cells } : null };
}

export const exportThemeOptions = [
  { id: "ocean", label: "清爽蓝", header: "2563EB", accent: "DBEAFE", stripe: "F8FBFF" },
  { id: "forest", label: "森林绿", header: "047857", accent: "D1FAE5", stripe: "F7FCF9" },
  { id: "sunset", label: "暖橙色", header: "C2410C", accent: "FFEDD5", stripe: "FFFBF7" },
  { id: "graphite", label: "石墨灰", header: "344054", accent: "E4E7EC", stripe: "F8F9FB" }
];

export async function buildScoreWorkbook({
  records = [],
  subjects = [],
  columns = exportColumnOptions.map((column) => column.id),
  sheetMode = "single",
  layout = "rows",
  matrixFields = defaultMatrixFields,
  mergeYears = false,
  theme = "ocean",
  order = "name",
  includeSummary = false
} = {}) {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  const themeConfig = exportThemeOptions.find((item) => item.id === theme) || exportThemeOptions[0];
  const subjectMap = new Map(subjects.map((subject) => [subject.id, subject]));
  const selectedColumns = exportColumnOptions.filter((column) => columns.includes(column.id));
  const isMatrix = layout === "matrix";
  const safeRecords = orderedExportRecords(records, order, subjectMap);
  const included = exportScoreEligibility(safeRecords);
  if (!isMatrix && !selectedColumns.length) throw new Error("请至少选择一个导出字段。");
  workbook.calcProperties.fullCalcOnLoad = true;
  workbook.creator = "Score Record";
  workbook.created = new Date();
  workbook.modified = new Date();
  workbook.properties.date1904 = false;

  let groups =
    sheetMode === "subject"
      ? groupExportSubjects(safeRecords, subjectMap)
      : [{ name: "成绩明细", records: safeRecords }];
  if (!groups.length) groups = [{ name: "成绩明细", records: [] }];

  groups.forEach((group) => {
    const name = normalizeSheetName(group.name, workbook, includeSummary ? ["导出概览"] : []);
    if (isMatrix) {
      addMatrixSheet(workbook, name, group.records, subjectMap, matrixFields, themeConfig, mergeYears, included);
    } else {
      addRecordSheet(workbook, name, group.records, subjectMap, selectedColumns, themeConfig, included);
    }
  });

  if (includeSummary) addSummarySheet(workbook, safeRecords, subjectMap, included, themeConfig);
  return workbook;
}

export async function prepareScoreFile(options = {}) {
  const workbook = await buildScoreWorkbook(options);
  const buffer = await workbook.xlsx.writeBuffer();
  return new File([buffer], normalizeFilename(options.filename) + ".xlsx",
    { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

export async function exportRecordsToExcel(options) {
  downloadScoreFile(await prepareScoreFile(options));
}

function addSummarySheet(workbook, records, subjectMap, included, theme) {
  const sheet = workbook.addWorksheet("导出概览");
  sheet.columns = [22, 14, 14, 14, 14, 16, 18].map(width => ({ width }));
  const total = scoreExportTotals(records, included);
  const groups = groupExportSubjects(records, subjectMap);
  const now = new Date();
  const localTime = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  sheet.addRows([
    ["项目", "数值"], ["导出时间（本地）", localTime], ["成绩记录", records.length], ["科目数量", groups.length],
    ["累计得分", total.count ? total.score : null], ["累计满分", total.count ? total.full : null],
    ["总体得分率", total.rate], ["计分记录", total.count], ["来源重叠的合成成绩", total.overlap],
    ["缺少有效分数", total.unscored]
  ]);
  sheet.getCell("B2").numFmt = "yyyy-mm-dd hh:mm";
  sheet.getColumn(2).width = 21;
  sheet.getCell("B7").numFmt = "0.0%";
  styleHeader(sheet.getRow(1), theme.header);
  sheet.addRow([]);
  const header = sheet.addRow(["科目", "明细条数", "计分条数", "累计得分", "累计满分", "加权得分率", "计分记录用时"]);
  styleHeader(header, theme.header);
  const writeTotals = (name, stats) => {
    const row = sheet.addRow([name, stats.rows, stats.count, stats.count ? stats.score : null,
      stats.count ? stats.full : null, stats.rate, stats.minutes === null ? null : stats.minutes / 1440]);
    row.getCell(6).numFmt = "0.0%";
    row.getCell(7).numFmt = "[h]:mm";
    return row;
  };
  groups.forEach(group => writeTotals(group.name, scoreExportTotals(group.records, included)));
  if (groups.length) sheet.autoFilter = { from: { row: header.number, column: 1 }, to: { row: sheet.rowCount, column: 7 } };
  styleHeader(writeTotals("合计", total), theme.header);
  const note = sheet.addRow(["统计为导出时快照。优先计入原始成绩。共用来源的合成成绩仅保留在明细。加权得分率 = 累计得分 ÷ 累计满分。"]);
  sheet.mergeCells(note.number, 1, note.number, 7);
  note.getCell(1).alignment = { wrapText: true, vertical: "middle" };
  note.height = 32;
  sheet.views = [{ state: "frozen", ySplit: 1 }];
}

function addRecordSheet(workbook, name, records, subjectMap, selectedColumns, theme, included) {
  if (records.length + 2 > 1048576) throw new Error("单个工作表超过 Excel 的行数上限，请缩小日期范围或按科目分表。");
  const sheet = workbook.addWorksheet(name);
  const headers = selectedColumns.map((column) => column.label);
  const keys = selectedColumns.map((column) => column.id);

  const formulaColumns = rateColumns(keys);
  sheet.addRow(headers);
  records.forEach((record, index) => {
    const row = sheet.addRow(keys.map((key) => exportFieldValue(key, record, subjectMap, included)));
    styleRecordRow(row, record, subjectMap, theme, index, keys);
    setRateFormula(row, formulaColumns);
  });

  const averageRow = exportAverageValues(records, included);
  if (averageRow) {
    const row = sheet.addRow(keys.map((key) => averageRow[key] ?? null));
    styleAverageRow(row, theme, keys);
  }

  selectedColumns.forEach((column, index) => {
    sheet.getColumn(index + 1).width = column.width;
  });
  styleHeader(sheet.getRow(1), theme.header);
  sheet.getRow(1).height = 25;
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.autoFilter = { from: "A1", to: `${columnName(Math.max(selectedColumns.length, 1))}${records.length + 1}` };
  sheet.pageSetup = {
    orientation: "landscape",
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    horizontalDpi: 200,
    verticalDpi: 200
  };
}

/**
 * 「按卷子分列」工作表：序号列 + 每个卷子组一列块。
 * 表头两行：第一行是组名（跨该组所有子列合并），第二行是子字段名。
 */
function addMatrixSheet(workbook, name, records, subjectMap, matrixFields, theme, mergeYears, included) {
  const sheet = workbook.addWorksheet(name);
  const matrix = buildExportMatrix({ records, subjects: [...subjectMap.values()], fields: matrixFields, mergeYears, included });
  const { groups, fields } = matrix;
  const formulaColumns = rateColumns(fields.map(field => field.id));

  if (!groups.length) {
    sheet.addRow(["没有可导出的成绩"]);
    sheet.getColumn(1).width = 28;
    return;
  }

  const topRow = sheet.addRow(["序号", ...groups.flatMap((group) => [group.label, ...Array(group.span - 1).fill("")])]);
  const subRow = sheet.addRow(["", ...groups.flatMap(() => fields.map((field) => field.label))]);
  topRow.height = 26;
  subRow.height = 20;

  // 序号列跨两行合并
  sheet.mergeCells(1, 1, 2, 1);

  let cursor = 2;
  groups.forEach((group) => {
    if (group.span > 1) sheet.mergeCells(1, cursor, 1, cursor + group.span - 1);
    const color = toArgb(group.subjectColor || theme.header);
    const master = topRow.getCell(cursor);
    master.fill = { type: "pattern", pattern: "solid", fgColor: { argb: color } };
    master.font = { name: "Microsoft YaHei UI", bold: true, size: 11, color: { argb: "FFFFFFFF" } };
    master.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    master.border = { bottom: { style: "thin", color: { argb: `FF${mixHex(color, "FFFFFF", 0.5)}` } } };
    cursor += group.span;
  });

  const indexHead = topRow.getCell(1);
  indexHead.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${theme.header}` } };
  indexHead.font = { name: "Microsoft YaHei UI", bold: true, size: 11, color: { argb: "FFFFFFFF" } };
  indexHead.alignment = { vertical: "middle", horizontal: "center" };

  subRow.eachCell({ includeEmpty: true }, (cell, columnNumber) => {
    if (columnNumber === 1) return;
    const groupIndex = Math.floor((columnNumber - 2) / fields.length);
    const group = groups[groupIndex];
    const color = toArgb(group?.subjectColor || theme.header);
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${mixHex(color, "FFFFFF", 0.82)}` } };
    cell.font = { name: "Microsoft YaHei UI", bold: true, size: 10, color: { argb: color } };
    cell.alignment = { vertical: "middle", horizontal: "center" };
  });

  const rowStyleByField = (cell, fieldId) => {
    cell.font = { name: "Microsoft YaHei UI", size: 11 };
    cell.alignment = { vertical: "middle", wrapText: fieldId === "record" || fieldId === "note" };
    cell.border = { bottom: { style: "hair", color: { argb: "FFE4E7EC" } } };
    setNumberFormat(cell, fieldId);
    if (fieldId === "record" || fieldId === "scoreText" || fieldId === "date" || fieldId === "duration") {
      cell.alignment = { vertical: "middle", horizontal: fieldId === "record" ? "left" : "center", wrapText: fieldId === "record" };
    }
  };

  matrix.rows.forEach((row, rowIndex) => {
    const sheetRow = sheet.addRow([row.index, ...row.cells.map(cell => cell.value)]);
    sheetRow.height = 22;
    sheetRow.getCell(1).alignment = { vertical: "middle", horizontal: "center" };
    sheetRow.getCell(1).font = { name: "Microsoft YaHei UI", size: 10, color: { argb: "FF98A2B3" } };
    row.cells.forEach((cell, cellIndex) => {
      const target = sheetRow.getCell(cellIndex + 2);
      rowStyleByField(target, cell.fieldId);
      if (rowIndex % 2 === 1) {
        target.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${theme.stripe}` } };
      }
      if (cell.fieldId === "scoreText" || cell.fieldId === "score") {
        const group = groups[Math.floor(cellIndex / fields.length)];
        const color = toArgb(group?.subjectColor || theme.header);
        target.font = { name: "Microsoft YaHei UI", bold: true, size: 11, color: { argb: color } };
      }
    });
    if (formulaColumns) {
      groups.forEach((group, i) => {
        if (group.records[rowIndex]) setRateFormula(sheetRow, formulaColumns, 1 + i * fields.length);
      });
    }
  });

  if (matrix.average) {
    const sheetRow = sheet.addRow(["平均", ...matrix.average.cells.map(cell => cell.value)]);
    sheetRow.height = 23;
    sheetRow.getCell(1).alignment = { vertical: "middle", horizontal: "center" };
    sheetRow.eachCell({ includeEmpty: true }, (cell, columnNumber) => {
      cell.font = { name: "Microsoft YaHei UI", bold: true, size: 11, color: { argb: `FF${theme.header}` } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${mixHex(toArgb(theme.header), "FFFFFF", 0.9)}` } };
      cell.border = { top: { style: "medium", color: { argb: `FF${theme.header}` } } };
      if (columnNumber === 1) return;
      setNumberFormat(cell, fields[(columnNumber - 2) % fields.length].id, true);
      cell.alignment = { vertical: "middle", horizontal: "center" };
    });
  }

  sheet.getColumn(1).width = 6;
  let widthCursor = 2;
  groups.forEach((group) => {
    fields.forEach((field) => {
      sheet.getColumn(widthCursor).width = field.width;
      widthCursor += 1;
    });
  });

  sheet.views = [{ state: "frozen", xSplit: 1, ySplit: 2 }];
  sheet.pageSetup = {
    orientation: "landscape",
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    horizontalDpi: 200,
    verticalDpi: 200
  };
}

function setNumberFormat(cell, key, average = false) {
  if (key === "rate") cell.numFmt = "0.0%";
  else if (key === "date") cell.numFmt = "yyyy-mm-dd";
  else if (key === "duration") cell.numFmt = "[h]:mm";
  else if (average && (key === "score" || key === "fullScore")) cell.numFmt = "0.00";
}

function rateColumns(keys) {
  const columns = ["score", "fullScore", "rate"].map(key => keys.indexOf(key) + 1);
  return columns.every(Boolean) ? columns : null;
}

function setRateFormula(row, columns, offset = 0) {
  if (!columns) return;
  const [score, full, rate] = columns.map(column => row.getCell(column + offset));
  const a = score.address, b = full.address;
  rate.value = { formula: `IF(AND(ISNUMBER(${a}),ISNUMBER(${b}),${a}>=0,${b}>0),${a}/${b},"")`, result: rate.value ?? "" };
  rate.numFmt = "0.0%";
}

function styleHeader(row, color) {
  row.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${color}` } };
    cell.font = { name: "Microsoft YaHei UI", bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    cell.alignment = { vertical: "middle", horizontal: "center" };
    cell.border = { bottom: { style: "medium", color: { argb: `FF${color}` } } };
  });
}

function styleRecordRow(row, record, subjectMap, theme, index, keys) {
  const subject = subjectMap.get(record.subjectId);
  const subjectColor = toArgb(subject?.color || theme.header);
  row.height = 22;

  row.eachCell((cell, number) => {
    const key = keys[number - 1];
    cell.font = { name: "Microsoft YaHei UI", size: 11 };
    cell.alignment = { vertical: "middle", wrapText: key === "record" || key === "note" };
    cell.border = { bottom: { style: "hair", color: { argb: "FFE4E7EC" } } };
    if (index % 2 === 1) {
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${theme.stripe}` } };
    }
    setNumberFormat(cell, key);
    if (key === "year" || key === "scoreText") cell.alignment = { vertical: "middle", horizontal: "center", wrapText: false };
  });

  const subjectColumn = keys.indexOf("subject") + 1;
  if (subjectColumn > 0) {
    const cell = row.getCell(subjectColumn);
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${mixHex(subjectColor, "FFFFFF", 0.82)}` } };
    cell.font = { name: "Microsoft YaHei UI", bold: true, size: 11, color: { argb: subjectColor } };
    cell.alignment = { vertical: "middle", horizontal: "center" };
  }

  const rateColumn = keys.indexOf("rate") + 1;
  if (rateColumn > 0) {
    const cell = row.getCell(rateColumn);
    cell.numFmt = "0.0%";
    cell.font = { name: "Microsoft YaHei UI", bold: true, size: 11, color: { argb: subjectColor } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${mixHex(subjectColor, "FFFFFF", 0.9)}` } };
  }

  for (const scoreKey of ["scoreText", "score"]) {
    const column = keys.indexOf(scoreKey) + 1;
    if (!column) continue;
    const cell = row.getCell(column);
    cell.font = { name: "Microsoft YaHei UI", bold: true, size: 11, color: { argb: subjectColor } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${mixHex(subjectColor, "FFFFFF", 0.91)}` } };
  }
}

function styleAverageRow(row, theme, keys) {
  row.height = 23;
  row.eachCell((cell, number) => {
    const key = keys[number - 1];
    cell.font = { name: "Microsoft YaHei UI", bold: true, size: 11, color: { argb: toArgb(theme.header) } };
    cell.alignment = { vertical: "middle", wrapText: key === "record" || key === "note" };
    cell.border = {
      top: { style: "medium", color: { argb: `FF${theme.header}` } },
      bottom: { style: "hair", color: { argb: "FFE4E7EC" } }
    };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${mixHex(toArgb(theme.header), "FFFFFF", 0.9)}` } };
    setNumberFormat(cell, key, true);
    if (key === "subject" || key === "record" || key === "scoreText") {
      cell.font = { name: "Microsoft YaHei UI", bold: true, size: 11, color: { argb: toArgb(theme.header) } };
    }
    if (key === "subject") cell.alignment = { vertical: "middle", horizontal: "center" };
    if (key === "scoreText") cell.alignment = { vertical: "middle", horizontal: "center" };
  });
}

function normalizeFilename(value) {
  const base = String(value || "").trim().replace(/(?:\.xlsx)+$/i, "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").replace(/[. ]+$/g, "");
  return base || "成绩导出";
}

function normalizeSheetName(value, workbook, reserved = []) {
  const raw = String(value || "").replace(/[\\/*?:[\]\u0000-\u001f]/g, "").trim()
    .replace(/^'+|'+$/g, "");
  const base = raw && raw.toLowerCase() !== "history" ? raw : "成绩明细";
  const names = new Set([...reserved, ...workbook.worksheets.map(sheet => sheet.name)].map(name => name.toLowerCase()));
  let name = base.slice(0, 31).replace(/'+$/g, ""), suffix = 1;
  while (names.has(name.toLowerCase())) {
    const end = "-" + (++suffix);
    name = base.slice(0, 31 - end.length) + end;
  }
  return name;
}

function columnName(index) {
  let name = "";
  let value = index;
  while (value > 0) {
    const remainder = (value - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    value = Math.floor((value - 1) / 26);
  }
  return name;
}

function toArgb(color) {
  const value = String(color || "").replace("#", "").trim();
  return `FF${/^[0-9a-f]{6}$/i.test(value) ? value.toUpperCase() : "2563EB"}`;
}

function mixHex(firstArgb, secondHex, amount) {
  const first = firstArgb.slice(2);
  const second = secondHex.replace("#", "");
  const channel = (offset) =>
    Math.round(parseInt(first.slice(offset, offset + 2), 16) * (1 - amount) + parseInt(second.slice(offset, offset + 2), 16) * amount)
      .toString(16)
      .padStart(2, "0");
  return `${channel(0)}${channel(2)}${channel(4)}`.toUpperCase();
}

export function downloadScoreFile(file) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  try {
    link.href = url;
    link.download = file.name;
    link.hidden = true;
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
}
