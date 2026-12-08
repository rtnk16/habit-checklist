// 書き出しと取り込み。
// JSON：{version: 1, exportedAt, settings, items, records}、ファイル名 habit-checklist-YYYYMMDD.json
// CSV ：記録の一覧（列 date,itemId,itemName,type,value）、Excel 向けに UTF-8 の BOM をつける
// ファイルの保存は downloads 機能で、ボタンを押したときだけ行う。

import { todayJST, validateExport } from "./logic.js";

export function exportFilename(ext, today = todayJST()) {
  return `habit-checklist-${today.replace(/-/g, "")}.${ext}`;
}

export function buildJson(data) {
  return JSON.stringify(data, null, 2);
}

function csvField(value) {
  const s = value === null || value === undefined ? "" : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildCsv(data) {
  const byId = new Map(data.items.map((it) => [it.id, it]));
  const rows = [...data.records].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : (byId.get(a.itemId)?.order ?? 0) - (byId.get(b.itemId)?.order ?? 0),
  );
  const lines = [["date", "itemId", "itemName", "type", "value"].join(",")];
  for (const r of rows) {
    const it = byId.get(r.itemId);
    lines.push([r.date, r.itemId, it ? it.name : "", it ? it.type : "", r.value].map(csvField).join(","));
  }
  return "﻿" + lines.join("\r\n") + "\r\n";
}

/** downloads 機能を取得する。使えなければ null。 */
export async function getDownloads() {
  const c = globalThis.claude;
  if (!c || typeof c.use !== "function") return null;
  try {
    return (await c.use("downloads")) || null;
  } catch {
    return null;
  }
}

/** ファイルを保存する。断られたときなどは理由を表す文を返す（成功は null）。 */
export async function saveFile(downloads, filename, data) {
  try {
    await downloads.save({ filename, data });
    return null;
  } catch (e) {
    const code = e && e.code;
    if (code === "declined") return "保存をキャンセルしました。";
    if (code === "rate_limited") return "少し待ってからもう一度お試しください。";
    if (code === "host_unavailable") return "このアプリではファイルを保存できません。ブラウザかパソコンで開いてください。";
    return "ファイルを保存できませんでした。";
  }
}

/** 取り込むファイルを読み、形式を確かめて返す。 */
export async function readImportFile(file) {
  const text = await file.text();
  let data;
  try {
    data = JSON.parse(text.replace(/^﻿/, ""));
  } catch {
    throw new Error("JSONとして読み込めませんでした。");
  }
  return validateExport(data);
}
