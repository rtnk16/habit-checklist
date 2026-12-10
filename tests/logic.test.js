// ロジック層のテスト。実行: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  addDays,
  buildReview,
  computeItemRate,
  countTargetFor,
  monthTargetDays,
  daysInMonth,
  itemExistsOn,
  itemsForDate,
  monthRange,
  normalizeItem,
  shiftPeriod,
  targetRange,
  toPercent,
  todayJST,
  validateExport,
  weekRange,
  weekStart,
} from "../js/logic.js";
import { buildSeedItems } from "../js/seed.js";
import { buildCsv, exportFilename } from "../js/export.js";

const item = (over = {}) =>
  normalizeItem({ id: "a", name: "テスト", type: "daily", createdAt: "2026-01-01", deletedAt: null, ...over });
const rec = (date, value, itemId = "a") => ({ date, itemId, value });

// ---- 日付 ----

test("今日の日付は日本時間で求める", () => {
  // UTC 15:00 は日本時間の翌日 0:00
  assert.equal(todayJST(new Date("2026-12-07T14:59:59Z")), "2026-12-07");
  assert.equal(todayJST(new Date("2026-12-07T15:00:00Z")), "2026-12-08");
});

test("週は月曜始まり", () => {
  assert.equal(weekStart("2026-12-07"), "2026-12-07"); // 月曜
  assert.equal(weekStart("2026-12-13"), "2026-12-07"); // 日曜は前の月曜からの週
  assert.equal(weekStart("2026-12-14"), "2026-12-14");
  assert.deepEqual(weekRange("2026-12-09"), { kind: "week", from: "2026-12-07", to: "2026-12-13" });
});

test("週と月の境目", () => {
  // 年をまたぐ週
  assert.deepEqual(weekRange("2026-12-31"), { kind: "week", from: "2026-12-28", to: "2027-01-03" });
  assert.deepEqual(weekRange("2027-01-03"), { kind: "week", from: "2026-12-28", to: "2027-01-03" });
  // 月の範囲（うるう年を含む）
  assert.deepEqual(monthRange("2026-12-15"), { kind: "month", from: "2026-12-01", to: "2026-12-31" });
  assert.deepEqual(monthRange("2028-02-10"), { kind: "month", from: "2028-02-01", to: "2028-02-29" });
  assert.equal(daysInMonth("2026-02-01"), 28);
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  // 期間の移動
  assert.deepEqual(shiftPeriod(monthRange("2026-12-15"), 1), { kind: "month", from: "2027-01-01", to: "2027-01-31" });
  assert.deepEqual(shiftPeriod(monthRange("2026-03-31"), -1), { kind: "month", from: "2026-02-01", to: "2026-02-28" });
  assert.deepEqual(shiftPeriod(weekRange("2026-12-31"), 1), { kind: "week", from: "2027-01-04", to: "2027-01-10" });
});

test("月の境目をまたぐ週の記録は、その週と各月に正しく振り分けられる", () => {
  const it = item();
  const records = [rec("2026-11-30", 1), rec("2026-12-01", 1)];
  const today = "2026-12-31";
  // 週（11/30〜12/6）：7日中2日
  assert.equal(computeItemRate(it, records, weekRange("2026-12-01"), today).score, 2);
  // 11月：30日中1日、12月：31日中1日
  const nov = computeItemRate(it, records, monthRange("2026-11-15"), today);
  const dec = computeItemRate(it, records, monthRange("2026-12-15"), today);
  assert.equal(nov.score, 1);
  assert.equal(nov.days, 30);
  assert.equal(dec.score, 1);
  assert.equal(dec.days, 31);
});

// ---- 対象日 ----

test("対象日は項目の追加日から削除日の前日まで、かつ今日以前", () => {
  const it = item({ createdAt: "2026-12-09", deletedAt: "2026-12-12" });
  assert.equal(itemExistsOn(it, "2026-12-08"), false);
  assert.equal(itemExistsOn(it, "2026-12-09"), true);
  assert.equal(itemExistsOn(it, "2026-12-11"), true);
  assert.equal(itemExistsOn(it, "2026-12-12"), false);
  assert.deepEqual(targetRange(it, weekRange("2026-12-09"), "2026-12-31"), {
    from: "2026-12-09",
    to: "2026-12-11",
    count: 3,
  });
  // 今日より先の日は含めない
  const alive = item({ createdAt: "2026-12-01" });
  assert.equal(targetRange(alive, weekRange("2026-12-09"), "2026-12-10").count, 4); // 12/7〜12/10
  // 期間内に存在しなければ null
  assert.equal(targetRange(item({ createdAt: "2026-12-20" }), weekRange("2026-12-09"), "2026-12-31"), null);
});

test("追加日と削除日をまたぐ期間の達成率", () => {
  // 12/9 追加、12/12 削除 → 12/7〜12/13 の週の対象日は 12/9〜12/11 の3日
  const it = item({ createdAt: "2026-12-09", deletedAt: "2026-12-12" });
  const records = [rec("2026-12-09", 1), rec("2026-12-10", 1), rec("2026-12-11", 0)];
  const r = computeItemRate(it, records, weekRange("2026-12-09"), "2026-12-31");
  assert.equal(r.days, 3);
  assert.equal(r.percent, 67);
});

test("未入力の日はできなかった（0点）として数える", () => {
  const it = item();
  // 7日のうち入力は2日（どちらもできた）→ 2/7
  const r = computeItemRate(it, [rec("2026-12-07", 1), rec("2026-12-08", 1)], weekRange("2026-12-07"), "2026-12-31");
  assert.equal(r.days, 7);
  assert.equal(r.score, 2);
  assert.equal(r.percent, 29);
  // 記録が1件もなければ 0%
  assert.equal(computeItemRate(it, [], weekRange("2026-12-07"), "2026-12-31").percent, 0);
});

test("意識すること：まあまあは0.5点", () => {
  const it = item({ type: "mindset" });
  const records = [rec("2026-12-07", 1), rec("2026-12-08", 0.5), rec("2026-12-09", 0), rec("2026-12-10", 0.5)];
  // 今日が 12/10 → 対象日4日、点数 2 → 50%
  const r = computeItemRate(it, records, weekRange("2026-12-07"), "2026-12-10");
  assert.equal(r.days, 4);
  assert.equal(r.score, 2);
  assert.equal(r.percent, 50);
});

test("毎日の習慣では 0.5 を「できた」に数えない", () => {
  const it = item();
  const r = computeItemRate(it, [rec("2026-12-07", 0.5)], weekRange("2026-12-07"), "2026-12-07");
  assert.equal(r.score, 0);
});

// ---- 回数目標 ----

test("回数目標：実施回数 ÷ 目標回数、上限100％", () => {
  const it = item({ type: "weekly_count", target: 3 });
  const two = [rec("2026-12-07", 1), rec("2026-12-09", 1)];
  const r = computeItemRate(it, two, weekRange("2026-12-07"), "2026-12-31");
  assert.equal(r.done, 2);
  assert.equal(r.target, 3);
  assert.equal(r.percent, 67);

  const five = [7, 8, 9, 10, 11].map((d) => rec(`2026-12-${String(d).padStart(2, "0")}`, 1));
  const capped = computeItemRate(it, five, weekRange("2026-12-07"), "2026-12-31");
  assert.equal(capped.done, 5);
  assert.equal(capped.rate, 1);
  assert.equal(capped.percent, 100);
});

test("過去の月で週の回数目標を見るときの目標は「週の目標 × 月の日数 ÷ 7」", () => {
  const it = item({ type: "weekly_count", target: 2 });
  // 12月は31日 → 2 × 31 ÷ 7 = 8.857…（小数のまま）
  const dec = monthRange("2026-12-01");
  assert.equal(countTargetFor(it, dec), (2 * 31) / 7);
  const records = [1, 2, 3, 4].map((d) => rec(`2026-12-0${d}`, 1));
  const r = computeItemRate(it, records, dec, "2026-12-31");
  assert.equal(r.done, 4);
  assert.equal(r.percent, Math.round((4 / ((2 * 31) / 7)) * 100)); // 45
  // 2月（28日）は 2 × 28 ÷ 7 = 8
  assert.equal(countTargetFor(it, monthRange("2026-02-10")), 8);
});

test("今月で週の回数目標を見るときの目標は「週の目標 × 月初から今日までの日数 ÷ 7」", () => {
  const it = item({ type: "weekly_count", target: 3 });
  const dec = monthRange("2026-12-01");
  // 今日が 12/10 → 3 × 10 ÷ 7（小数のまま）
  assert.equal(monthTargetDays(dec, "2026-12-10"), 10);
  assert.equal(countTargetFor(it, dec, "2026-12-10"), (3 * 10) / 7);
  const records = [rec("2026-12-02", 1), rec("2026-12-05", 1), rec("2026-12-09", 1)];
  const r = computeItemRate(it, records, dec, "2026-12-10");
  assert.equal(r.done, 3);
  assert.equal(r.target, 30 / 7);
  assert.equal(r.percent, 70); // 3 ÷ 4.285… = 0.7
  // 月初当日は1日分、上限100％も効く
  assert.equal(countTargetFor(it, dec, "2026-12-01"), 3 / 7);
  assert.equal(computeItemRate(it, [rec("2026-12-01", 1)], dec, "2026-12-01").percent, 100);
  // 月末が今日なら月の日数と同じ
  assert.equal(countTargetFor(it, dec, "2026-12-31"), (3 * 31) / 7);
});

test("過去の月は今日の日付にかかわらず月の日数で換算する", () => {
  const it = item({ type: "weekly_count", target: 2 });
  const nov = monthRange("2026-11-01");
  assert.equal(monthTargetDays(nov, "2026-12-10"), 30);
  assert.equal(countTargetFor(it, nov, "2026-12-10"), (2 * 30) / 7);
  const r = computeItemRate(it, [rec("2026-11-03", 1), rec("2026-11-20", 1)], nov, "2026-12-10");
  assert.equal(r.target, 60 / 7);
  assert.equal(r.percent, 23); // 2 ÷ 8.571… = 0.233…
});

test("月の回数目標は月の画面ではそのままの目標", () => {
  const it = item({ type: "monthly_count", target: 2 });
  const r = computeItemRate(it, [rec("2026-12-05", 1)], monthRange("2026-12-01"), "2026-12-31");
  assert.equal(r.target, 2);
  assert.equal(r.percent, 50);
});

test("回数目標は値が 1 の記録だけを数える", () => {
  const it = item({ type: "weekly_count", target: 2 });
  const r = computeItemRate(it, [rec("2026-12-07", 0), rec("2026-12-08", 1)], weekRange("2026-12-07"), "2026-12-31");
  assert.equal(r.done, 1);
});

test("達成率は整数の％に四捨五入し、上限は100％", () => {
  assert.equal(toPercent(0.666), 67);
  assert.equal(toPercent(0.125), 13);
  assert.equal(toPercent(1.4), 100);
  assert.equal(toPercent(0), 0);
  assert.equal(toPercent(null), null);
});

// ---- 振り返りと今日の画面 ----

test("削除済みの項目は、その期間に記録があれば振り返りに出る", () => {
  const kept = item({ id: "kept", order: 0 });
  const gone = item({ id: "gone", order: 1, deletedAt: "2026-12-10" });
  const goneNoRecord = item({ id: "gone2", order: 2, deletedAt: "2026-12-10" });
  const records = [rec("2026-12-08", 1, "gone")];
  const week = buildReview([kept, gone, goneNoRecord], records, weekRange("2026-12-08"), "2026-12-31");
  const ids = week.flatMap((g) => g.rows.map((r) => r.item.id));
  assert.deepEqual(ids, ["kept", "gone"]);
  assert.equal(week[0].rows[1].deleted, true);
  // 記録のない次の週には出ない
  const next = buildReview([kept, gone], records, weekRange("2026-12-15"), "2026-12-31");
  assert.deepEqual(
    next.flatMap((g) => g.rows.map((r) => r.item.id)),
    ["kept"],
  );
});

test("今日の画面はその日に存在した項目を、まとまりごとに表示順で並べる", () => {
  const items = [
    item({ id: "m", type: "mindset", order: 0 }),
    item({ id: "d2", type: "daily", order: 2 }),
    item({ id: "d1", type: "daily", order: 1 }),
    item({ id: "w", type: "weekly_count", target: 2, order: 3 }),
    item({ id: "old", type: "daily", order: 4, deletedAt: "2026-12-05" }),
  ];
  const groups = itemsForDate(items, "2026-12-08");
  assert.deepEqual(
    groups.map((g) => [g.key, g.items.map((i) => i.id)]),
    [
      ["daily", ["d1", "d2"]],
      ["count", ["w"]],
      ["mindset", ["m"]],
    ],
  );
  // 削除前の日付なら削除済みの項目も出る（過去の入力・修正のため）
  assert.ok(itemsForDate(items, "2026-12-04")[0].items.some((i) => i.id === "old"));
});

// ---- 初期データと書き出し ----

test("初期項目は要件定義書3章の20件で、各まとまりの先頭に重点項目がある", () => {
  const seed = buildSeedItems("2026-12-08");
  assert.equal(seed.length, 20);
  assert.equal(new Set(seed.map((s) => s.id)).size, 20);
  const byType = (t) => seed.filter((s) => s.type === t);
  assert.equal(byType("daily").length, 11);
  assert.equal(byType("weekly_count").length, 2);
  assert.equal(byType("monthly_count").length, 2);
  assert.equal(byType("mindset").length, 5);
  assert.equal(byType("daily").filter((s) => s.priority).length, 6);
  assert.ok(byType("mindset")[0].priority);
  assert.equal(seed.find((s) => s.name === "趣味の時間をとる（釣り・キャンプ・スノボ・サーフィン・温泉サウナ・読書）").target, 2);
  for (const s of seed) assert.deepEqual(normalizeItem(s), s);
});

test("CSV は BOM つきで、列は date,itemId,itemName,type,value", () => {
  const data = {
    items: [item({ id: "a", name: "読書, \"本\"" })],
    records: [rec("2026-12-08", 1)],
  };
  const csv = buildCsv(data);
  assert.ok(csv.startsWith("﻿date,itemId,itemName,type,value\r\n"));
  assert.ok(csv.includes('2026-12-08,a,"読書, ""本""",daily,1'));
  assert.equal(exportFilename("json", "2026-12-08"), "habit-checklist-20261208.json");
});

test("取り込む JSON の確認", () => {
  const ok = { version: 1, items: [item()], records: [rec("2026-12-08", 0.5)], settings: {} };
  assert.equal(validateExport(ok), ok);
  assert.throws(() => validateExport({ ...ok, version: 2 }));
  assert.throws(() => validateExport({ ...ok, records: [rec("2026-12-08", 2)] }));
  assert.throws(() => validateExport({ ...ok, items: [{ ...item(), id: "a/b" }] }));
});
