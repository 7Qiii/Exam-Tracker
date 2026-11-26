import { readNoteMeta, replaceNoteMeta } from "./recordDisplay.js";

function points(value) {
  if ((typeof value !== "number" && typeof value !== "string") || String(value).trim() === "") return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || Math.abs(Math.round(number * 100) - number * 100) > 0.000001) return null;
  return Math.round(number * 100);
}

export function questionKey(value) {
  const text = String(value ?? "").normalize("NFKC").trim().replace(/\s+/g, "");
  const match = /^(?:第|q)?(\d+)题?(?:\((\d+)\)|第?(\d+)问)?$/i.exec(text);
  if (!match) return text.replace(/^第|题$/g, "");
  const number = match[1].replace(/^0+(?=\d)/, "");
  const part = (match[2] || match[3] || "").replace(/^0+(?=\d)/, "");
  return part ? number + "(" + part + ")" : number;
}

export function questionScores(record) {
  const items = readNoteMeta(record?.note, "question-scores")?.items;
  return Array.isArray(items) ? items.filter(item => typeof item?.question === "string" && points(item.score) !== null && points(item.original) !== null) : [];
}

export function adjustQuestion(record, { question, original, score, expectedTotal }) {
  if (!record || record.recordType === "composite") throw new Error("请选择需要改分的原始成绩。");
  const key = questionKey(question);
  if (!key || key.length > 40) throw new Error("请填写题号，例如 22 或 22(1)。");
  const items = questionScores(record);
  const known = items.find(row => row.question === key);
  const from = points(original), to = points(score), total = points(record.score), full = points(record.fullScore);
  if (from === null || to === null) throw new Error("请填写原得分和复核得分，最多保留两位小数。");
  if (total === null || full === null || !full) throw new Error("请先补全这条成绩的总分和满分。");
  if (known && points(known.score) === to) return null;
  if (points(expectedTotal) !== total || (known && points(known.score) !== from))
    throw new Error("这条成绩已更新，请核对最新的卷面分和原得分。");
  const next = total + to - from;
  if (from > total || to > full || next < 0 || next > full) throw new Error("改分后的分数超出卷面范围，请检查原得分和复核得分。");
  const item = { question: key, original: known?.original ?? from / 100, score: to / 100 };
  return { score: next / 100, note: replaceNoteMeta(record.note, "question-scores",
    { items: known ? items.map(row => row === known ? item : row) : [...items, item] }) };
}
