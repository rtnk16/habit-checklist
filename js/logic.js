// ロジック層：日付・週・達成率の計算。
// 保存先や画面に依存しない純粋な関数だけを置く（Node のテストからもそのまま読み込める）。
// 日付はすべて日本時間の "YYYY-MM-DD" 文字列で扱う。

export const TIME_ZONE = "Asia/Tokyo";

export const ITEM_TYPES = ["daily", "weekly_count", "monthly_count", "mindset"];

export const TYPE_LABELS = {
  daily: "毎日の習慣",
  weekly_count: "週の回数目標",
  monthly_count: "月の回数目標",
  mindset: "意識すること",
};

export const PILLARS = ["安心感", "活力", "自由", "達成感", "自信", "解放感"];

// 画面でのまとまり（今日・振り返り・項目の各画面で共通）
export const GROUPS = [
  { key: "daily", label: "毎日の習慣", types: ["daily"] },
  { key: "count", label: "回数目標", types: ["weekly_count", "monthly_count"] },
  { key: "mindset", label: "意識すること", types: ["mindset"] },
];

export function isCountType(type) {
  return type === "weekly_count" || type === "monthly_count";
}

export function groupKeyOf(type) {
  const g = GROUPS.find((g) => g.types.includes(type));
  return g ? g.key : "daily";
}

// ---- 日付 ----

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isDateString(s) {
  if (typeof s !== "string") return false;
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/** 日本時間での今日の日付。 */
export function todayJST(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function toUTC(dateStr) {
  const m = DATE_RE.exec(dateStr);
  if (!m) throw new TypeError(`日付の形式が正しくありません: ${dateStr}`);
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
}

function fromUTC(d) {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function addDays(dateStr, n) {
  const d = toUTC(dateStr);
  d.setUTCDate(d.getUTCDate() + n);
  return fromUTC(d);
}

/** 0=日曜 … 6=土曜 */
export function dayOfWeek(dateStr) {
  return toUTC(dateStr).getUTCDay();
}

export function compareDates(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function minDate(a, b) {
  return a <= b ? a : b;
}

export function maxDate(a, b) {
  return a >= b ? a : b;
}

/** from〜to（両端を含む）の日数。from > to なら 0。 */
export function daysBetweenInclusive(from, to) {
  if (from > to) return 0;
  return Math.round((toUTC(to) - toUTC(from)) / 86400000) + 1;
}

export function listDates(from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** 週の始まり（月曜日）。 */
export function weekStart(dateStr) {
  const dow = dayOfWeek(dateStr); // 0=日
  const back = (dow + 6) % 7; // 月曜からの経過日数
  return addDays(dateStr, -back);
}

export function weekRange(dateStr) {
  const from = weekStart(dateStr);
  return { kind: "week", from, to: addDays(from, 6) };
}

export function daysInMonth(dateStr) {
  const d = toUTC(dateStr);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
}

export function monthRange(dateStr) {
  const from = dateStr.slice(0, 8) + "01";
  const to = dateStr.slice(0, 8) + String(daysInMonth(dateStr)).padStart(2, "0");
  return { kind: "month", from, to };
}

export function periodRange(kind, dateStr) {
  return kind === "month" ? monthRange(dateStr) : weekRange(dateStr);
}

/** 前後の期間へ移動する（step = -1 / +1）。 */
export function shiftPeriod(period, step) {
  if (period.kind === "month") {
    const d = toUTC(period.from);
    d.setUTCMonth(d.getUTCMonth() + step);
    return monthRange(fromUTC(d));
  }
  return weekRange(addDays(period.from, 7 * step));
}

const WEEKDAYS_JA = ["日", "月", "火", "水", "木", "金", "土"];

export function formatDateJa(dateStr, { withYear = false } = {}) {
  const d = toUTC(dateStr);
  const md = `${d.getUTCMonth() + 1}月${d.getUTCDate()}日（${WEEKDAYS_JA[d.getUTCDay()]}）`;
  return withYear ? `${d.getUTCFullYear()}年${md}` : md;
}

export function formatPeriodJa(period) {
  if (period.kind === "month") {
    const d = toUTC(period.from);
    return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月`;
  }
  const f = toUTC(period.from);
  const t = toUTC(period.to);
  return `${f.getUTCMonth() + 1}/${f.getUTCDate()}（月）〜${t.getUTCMonth() + 1}/${t.getUTCDate()}（日）`;
}

// ---- 項目と対象日 ----

/** その日に項目が存在していたか（追加日から削除日の前日まで）。 */
export function itemExistsOn(item, date) {
  if (item.createdAt && date < item.createdAt) return false;
  if (item.deletedAt && date >= item.deletedAt) return false;
  return true;
}

/**
 * 対象日：期間のうち、その項目が存在していた日で、今日以前の日。
 * 連続した範囲になるので {from, to, count} で返す（該当なしは null）。
 */
export function targetRange(item, period, today) {
  let from = period.from;
  let to = minDate(period.to, today);
  if (item.createdAt) from = maxDate(from, item.createdAt);
  if (item.deletedAt) to = minDate(to, addDays(item.deletedAt, -1));
  if (from > to) return null;
  return { from, to, count: daysBetweenInclusive(from, to) };
}

/** 項目を表示順に並べる（order → createdAt → id）。 */
export function sortItems(items) {
  return [...items].sort(
    (a, b) =>
      (a.order ?? 0) - (b.order ?? 0) ||
      compareDates(a.createdAt || "", b.createdAt || "") ||
      String(a.id).localeCompare(String(b.id)),
  );
}

// ---- 記録 ----

export function recordId(date, itemId) {
  return `${date}_${itemId}`;
}

/** records 配列を "date_itemId" → value の Map にする。 */
export function indexRecords(records) {
  const map = new Map();
  for (const r of records) map.set(recordId(r.date, r.itemId), r.value);
  return map;
}

function recordsOf(records, itemId, from, to) {
  return records.filter((r) => r.itemId === itemId && r.date >= from && r.date <= to);
}

/** 期間内（対象日に限らない）で実施した回数。今日の画面の「1／2回」用。 */
export function countDone(records, itemId, from, to) {
  return recordsOf(records, itemId, from, to).filter((r) => r.value === 1).length;
}

// ---- 達成率 ----

/**
 * 月の画面で週の回数目標を換算するときの日数。
 * 今月は月初から今日まで（今日を含む）、過去の月はその月の日数。
 * today を省くと月の日数を返す。
 */
export function monthTargetDays(period, today) {
  const full = daysInMonth(period.from);
  if (!today || today > period.to) return full;
  if (today < period.from) return 0;
  return daysBetweenInclusive(period.from, today);
}

/**
 * 回数目標の、その期間での目標回数。
 * - 期間の種類と項目の種類が同じ：項目の目標回数
 * - 月の画面で週の回数目標：週の目標 × 日数 ÷ 7
 *   （日数は、今月なら月初から今日まで、過去の月はその月の日数）
 * - 週の画面で月の回数目標：月の目標 × 7 ÷ 月の日数（週の始まりの日が属する月）
 * 小数のまま返す。
 */
export function countTargetFor(item, period, today) {
  const target = Number(item.target) || 0;
  if (item.type === "weekly_count" && period.kind === "month") {
    return (target * monthTargetDays(period, today)) / 7;
  }
  if (item.type === "monthly_count" && period.kind === "week") {
    return (target * 7) / daysInMonth(period.from);
  }
  return target;
}

export function toPercent(rate) {
  if (rate == null || Number.isNaN(rate)) return null;
  return Math.round(Math.min(1, Math.max(0, rate)) * 100);
}

/**
 * 1項目の達成率を計算する。
 * 戻り値: { rate, percent, days, done?, target?, score? }（対象日がなければ null）
 * - 毎日の習慣：できた日数 ÷ 対象日数
 * - 意識すること：点数（1 / 0.5 / 0）の合計 ÷ 対象日数
 * - 回数目標：実施回数 ÷ 目標回数（上限100％）
 * 未入力の日は 0 点として数える。
 */
export function computeItemRate(item, records, period, today) {
  const range = targetRange(item, period, today);
  if (!range) return null;
  const rs = recordsOf(records, item.id, range.from, range.to);

  if (isCountType(item.type)) {
    const done = rs.filter((r) => r.value === 1).length;
    const target = countTargetFor(item, period, today);
    const rate = target > 0 ? Math.min(1, done / target) : done > 0 ? 1 : 0;
    return { rate, percent: toPercent(rate), days: range.count, done, target };
  }

  let score = 0;
  for (const r of rs) {
    const v = Number(r.value);
    if (item.type === "mindset") {
      if (v === 1 || v === 0.5) score += v;
    } else if (v === 1) {
      score += 1;
    }
  }
  const rate = score / range.count;
  return { rate, percent: toPercent(rate), days: range.count, score };
}

/**
 * 振り返り画面の行を作る。
 * 表示するのは、削除されていない項目のうち期間内に対象日があるものと、
 * 削除済みの項目のうち期間内に記録があるもの。
 */
export function buildReview(items, records, period, today) {
  const inPeriod = records.filter((r) => r.date >= period.from && r.date <= period.to);
  const rows = [];
  for (const item of sortItems(items)) {
    const hasRecords = inPeriod.some((r) => r.itemId === item.id);
    if (item.deletedAt && !hasRecords) continue;
    const result = computeItemRate(item, records, period, today);
    if (!result && !hasRecords) continue;
    rows.push({ item, result, deleted: Boolean(item.deletedAt) });
  }
  return GROUPS.map((g) => ({
    ...g,
    rows: rows.filter((row) => g.types.includes(row.item.type)),
  })).filter((g) => g.rows.length > 0);
}

/** 今日の画面に出す項目（その日に存在していた項目）をまとまりごとに返す。 */
export function itemsForDate(items, date) {
  const list = sortItems(items).filter((it) => itemExistsOn(it, date));
  return GROUPS.map((g) => ({ ...g, items: list.filter((it) => g.types.includes(it.type)) })).filter(
    (g) => g.items.length > 0,
  );
}

/** 小数の目標回数を表示用に整える（例 8.857… → "8.9"）。 */
export function formatCount(n) {
  if (Number.isInteger(n)) return String(n);
  return (Math.round(n * 10) / 10).toFixed(1);
}

// ---- データの形をそろえる（どの保存先でも同じ形で保存するため） ----

export const DEFAULT_SETTINGS = Object.freeze({ weekStart: "monday", timeZone: TIME_ZONE });

/** 項目を基本設計書 3.1 の完全な形にする。 */
export function normalizeItem(item) {
  const type = ITEM_TYPES.includes(item.type) ? item.type : "daily";
  const pillar = Array.isArray(item.pillar)
    ? item.pillar.filter((p) => typeof p === "string" && p)
    : typeof item.pillar === "string" && item.pillar
      ? [item.pillar]
      : [];
  const target = isCountType(type) ? Math.max(1, Math.floor(Number(item.target) || 1)) : null;
  return {
    id: String(item.id),
    name: String(item.name ?? "").trim(),
    type,
    target,
    pillar,
    priority: Boolean(item.priority),
    order: Number.isFinite(Number(item.order)) ? Number(item.order) : 0,
    createdAt: isDateString(item.createdAt) ? item.createdAt : null,
    deletedAt: isDateString(item.deletedAt) ? item.deletedAt : null,
  };
}

/** 保存先のパスに使える ID か（英数字と _ - . ~ : @ + のみ）。 */
export function isValidId(id) {
  return typeof id === "string" && /^[A-Za-z0-9_\-.~:@+]{1,100}$/.test(id) && id !== "." && id !== "..";
}

export function isValidValue(value) {
  return value === 1 || value === 0 || value === 0.5;
}

/** 記録を基本設計書 3.2 の完全な形にする。 */
export function normalizeRecord(r, updatedAt) {
  return {
    id: recordId(r.date, r.itemId),
    date: r.date,
    itemId: String(r.itemId),
    value: Number(r.value),
    updatedAt: updatedAt ?? r.updatedAt ?? new Date().toISOString(),
  };
}

/** 書き出した JSON を取り込める形か確かめる。問題があれば Error を投げる。 */
export function validateExport(data) {
  if (!data || typeof data !== "object") throw new Error("JSONの形式が正しくありません。");
  if (data.version !== 1) throw new Error(`対応していない版です（version: ${String(data.version)}）。`);
  if (!Array.isArray(data.items) || !Array.isArray(data.records)) {
    throw new Error("items と records が見つかりません。");
  }
  for (const it of data.items) {
    if (!it || !isValidId(it.id) || typeof it.name !== "string") {
      throw new Error("項目のデータに不足があります。");
    }
  }
  for (const r of data.records) {
    if (!r || !isDateString(r.date) || !isValidId(r.itemId) || !isValidValue(r.value)) {
      throw new Error("記録のデータに不足があります。");
    }
  }
  return data;
}
