// 画面層：描画と操作の受け付け。
// データの読み書きは storage/index.js の関数だけを使い、計算は logic.js に任せる。
// 保存した文字列は必ず textContent で画面に出す（HTML として埋め込まない）。

import * as storage from "./storage/index.js";
import {
  GROUPS,
  PILLARS,
  TYPE_LABELS,
  addDays,
  buildReview,
  countDone,
  formatCount,
  formatDateJa,
  formatPeriodJa,
  groupKeyOf,
  indexRecords,
  isCountType,
  itemsForDate,
  minDate,
  maxDate,
  monthRange,
  monthTargetDays,
  periodRange,
  recordId,
  shiftPeriod,
  todayJST,
  weekRange,
} from "./logic.js";
import { buildCsv, buildJson, exportFilename, getDownloads, readImportFile, saveFile } from "./export.js";

// ---- 状態 ----

const state = {
  tab: "today", // today | review | items | settings
  date: todayJST(),
  periodKind: "week",
  period: weekRange(todayJST()),
  items: [], // 削除済みも含む
  records: [],
  settings: null,
  status: "loading", // loading | ready | blocked | timeout | error
  pending: new Map(), // 記録の key → { value, token }（保存中の表示用）
  dragging: false,
  downloads: null,
  editingId: null,
};

let pendingToken = 0;

// ---- 小さな道具 ----

const $ = (sel) => document.querySelector(sel);

/** 要素を作る。文字列の子は textContent として入る。 */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "dataset") Object.assign(node.dataset, v);
    else if (k === "style") node.style.cssText = v;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, "");
    else node.setAttribute(k, String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

function svgIcon(pathD, { stroke = true } = {}) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", pathD);
  if (stroke) {
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "3");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
  } else {
    path.setAttribute("fill", "currentColor");
  }
  svg.append(path);
  return svg;
}

/** 画面内の確認ダイアログ（このページでは confirm() が使えないため）。OK なら true。 */
function confirmDialog(message, okLabel = "OK") {
  const d = $("#confirm-dialog");
  $("#confirm-message").textContent = message;
  $("#confirm-ok").textContent = okLabel;
  return new Promise((resolve) => {
    const finish = (result) => {
      $("#confirm-ok").removeEventListener("click", onOk);
      $("#confirm-cancel").removeEventListener("click", onCancel);
      d.removeEventListener("cancel", onCancel);
      if (d.open) d.close();
      resolve(result);
    };
    const onOk = () => finish(true);
    const onCancel = (e) => {
      if (e) e.preventDefault();
      finish(false);
    };
    $("#confirm-ok").addEventListener("click", onOk);
    $("#confirm-cancel").addEventListener("click", onCancel);
    d.addEventListener("cancel", onCancel);
    d.showModal();
  });
}

let toastTimer = null;
function toast(message) {
  const t = $("#toast");
  t.textContent = message;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
}

const canInput = () => state.status === "ready";

function itemName(item) {
  return el(
    "span",
    { class: "row-name" },
    item.priority ? el("span", { class: "star", "aria-label": "重点" }, "★") : null,
    item.name,
  );
}

// ---- データの読み込み ----

function neededRange() {
  // 今日の画面は、選んだ日の週と月の両方の回数を出すので、その2つを合わせた範囲を読む
  const w = weekRange(state.date);
  const m = monthRange(state.date);
  let from = minDate(w.from, m.from);
  let to = maxDate(w.to, m.to);
  if (state.tab === "review") {
    from = minDate(from, state.period.from);
    to = maxDate(to, state.period.to);
  }
  return { from, to };
}

async function refresh() {
  try {
    const { from, to } = neededRange();
    const [items, records, settings] = await Promise.all([
      storage.listItems({ includeDeleted: true }),
      storage.getRecords(from, to),
      storage.getSettings(),
    ]);
    state.items = items;
    state.records = records;
    state.settings = settings;
  } catch (e) {
    console.error(e);
  }
  render();
}

let refreshScheduled = false;
function scheduleRefresh() {
  if (refreshScheduled) return;
  refreshScheduled = true;
  requestAnimationFrame(() => {
    refreshScheduled = false;
    if (state.dragging) {
      scheduleRefresh();
      return;
    }
    refresh();
  });
}

// ---- 描画 ----

const TITLES = { today: "今日", review: "振り返り", items: "項目", settings: "設定" };

function render() {
  if (state.dragging) return;
  // 日付が変わった後に開き直したとき、未来の日付のままにならないようにする
  const today = todayJST();
  if (state.date > today) state.date = today;

  $("#screen-title").textContent = TITLES[state.tab];
  $("#settings-btn").hidden = state.tab !== "items";
  $("#back-btn").hidden = state.tab !== "settings";
  for (const btn of document.querySelectorAll(".tab")) {
    const active = btn.dataset.tab === state.tab || (state.tab === "settings" && btn.dataset.tab === "items");
    if (active) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  }
  for (const name of ["today", "review", "items", "settings"]) {
    $(`#view-${name}`).hidden = state.tab !== name;
  }
  renderBanner();

  if (state.tab === "today") renderToday(today);
  else if (state.tab === "review") renderReview(today);
  else if (state.tab === "items") renderItems();
  else if (state.tab === "settings") renderSettings();
}

function renderBanner() {
  const banner = $("#banner");
  const messages = {
    loading: null,
    ready: null,
    blocked: "データを保存できません。Claude にサインインした状態で、このページを開いてください。",
    timeout: "データを読み込めませんでした（時間切れ）。通信状況を確かめてください。届きしだい表示します。",
    error: "データを読み込めませんでした。しばらくしてからページを開き直してください。",
  };
  const msg = messages[state.status];
  banner.hidden = !msg;
  banner.textContent = msg || "";
}

function recordValue(recordMap, date, itemId) {
  const key = recordId(date, itemId);
  if (state.pending.has(key)) return state.pending.get(key).value;
  return recordMap.has(key) ? recordMap.get(key) : null;
}

// ---- 今日のチェック ----

function renderToday(today) {
  const view = $("#view-today");
  const date = state.date;
  const recordMap = indexRecords(state.records);
  const groups = itemsForDate(state.items, date);
  const disabled = !canInput();

  // 日付の移動
  const picker = el("input", {
    type: "date",
    value: date,
    max: today,
    "aria-label": "日付を選ぶ",
    onchange: (e) => {
      const v = e.target.value;
      if (v && v <= today) setDate(v);
    },
  });
  const nav = el(
    "div",
    { class: "date-nav" },
    el("button", { type: "button", class: "nav-btn", "aria-label": "前の日", onclick: () => setDate(addDays(date, -1)) }, "‹"),
    el(
      "label",
      { class: "date-picker" },
      el("span", { class: "date-picker-label" }, formatDateJa(date)),
      el("span", { class: "date-picker-sub" }, date === today ? "今日" : `${date.slice(0, 4)}年 · タップで日付を選ぶ`),
      picker,
    ),
    el(
      "button",
      {
        type: "button",
        class: "nav-btn",
        "aria-label": "次の日",
        disabled: date >= today,
        onclick: () => setDate(minDate(addDays(date, 1), today)),
      },
      "›",
    ),
  );

  // 入力済みの数
  const all = groups.flatMap((g) => g.items);
  const filled = all.filter((it) => recordValue(recordMap, date, it.id) !== null).length;
  const pct = all.length ? Math.round((filled / all.length) * 100) : 0;
  const progress = el(
    "div",
    { class: "progress-line" },
    el("span", {}, `${filled}／${all.length} 入力`),
    el("div", { class: "progress-track" }, el("div", { class: "progress-fill", style: `width:${pct}%` })),
    date !== today
      ? el("button", { type: "button", class: "today-link", onclick: () => setDate(today) }, "今日へ")
      : null,
  );

  const sections = groups.map((g) =>
    el(
      "section",
      { class: "group" },
      el("h2", { class: "group-title" }, g.label),
      el("div", { class: "card" }, g.items.map((it) => (it.type === "mindset" ? mindRow(it, recordMap, disabled) : checkRow(it, recordMap, disabled)))),
    ),
  );

  const empty =
    groups.length === 0
      ? el(
          "div",
          { class: "card group" },
          el("p", { class: "empty" }, state.status === "loading" ? "読み込み中…" : "この日の項目はありません。"),
        )
      : null;

  view.replaceChildren(nav, progress, ...sections, empty || "");
}

function checkRow(item, recordMap, disabled) {
  const date = state.date;
  const value = recordValue(recordMap, date, item.id);
  const checked = value === 1;
  let meta = null;
  if (isCountType(item.type)) {
    const range = item.type === "weekly_count" ? weekRange(date) : monthRange(date);
    const done = countDoneWithPending(item.id, range);
    meta = `${item.type === "weekly_count" ? "今週" : "今月"} ${done}／${item.target}回`;
  }
  return el(
    "button",
    {
      type: "button",
      class: `check-row${item.priority ? " is-priority" : ""}`,
      "aria-pressed": checked ? "true" : "false",
      disabled,
      onclick: () => setValue(item, checked ? null : 1),
    },
    el("span", { class: "check-box" }, svgIcon("M5 12.5 10 17.5 19 7")),
    el("span", { class: "row-body" }, itemName(item), meta ? el("span", { class: "row-meta" }, meta) : null),
  );
}

function countDoneWithPending(itemId, range) {
  // 保存中の表示も回数に反映する
  const merged = new Map();
  for (const r of state.records) {
    if (r.itemId === itemId) merged.set(r.date, r.value);
  }
  for (const [key, p] of state.pending) {
    const [date, id] = [key.slice(0, 10), key.slice(11)];
    if (id === itemId) {
      if (p.value === null) merged.delete(date);
      else merged.set(date, p.value);
    }
  }
  const list = [...merged].map(([date, value]) => ({ date, itemId, value }));
  return countDone(list, itemId, range.from, range.to);
}

function mindRow(item, recordMap, disabled) {
  const value = recordValue(recordMap, state.date, item.id);
  const options = [
    { v: 1, label: "できた" },
    { v: 0.5, label: "まあまあ" },
    { v: 0, label: "できなかった" },
  ];
  return el(
    "div",
    { class: `mind-row${item.priority ? " is-priority" : ""}` },
    itemName(item),
    el(
      "div",
      { class: "segmented", role: "group", "aria-label": item.name },
      options.map((o) =>
        el(
          "button",
          {
            type: "button",
            class: "seg-btn",
            dataset: { value: String(o.v) },
            "aria-pressed": value === o.v ? "true" : "false",
            disabled,
            // 選んでいるボタンをもう一度押すと未入力に戻す
            onclick: () => setValue(item, value === o.v ? null : o.v),
          },
          o.label,
        ),
      ),
    ),
  );
}

function setDate(date) {
  state.date = date;
  refresh();
}

/** タップした瞬間に表示を切り替えてから保存する。失敗したら表示を戻してメッセージを出す。 */
async function setValue(item, value) {
  if (!canInput()) return;
  const date = state.date;
  const key = recordId(date, item.id);
  const token = ++pendingToken;
  state.pending.set(key, { value, token });
  render();
  try {
    await storage.setRecord(date, item.id, value);
    const { from, to } = neededRange();
    state.records = await storage.getRecords(from, to);
  } catch (e) {
    console.error(e);
    toast("保存できませんでした。もう一度お試しください。");
  } finally {
    if (state.pending.get(key)?.token === token) state.pending.delete(key);
    render();
  }
}

// ---- 振り返り ----

function renderReview(today) {
  const view = $("#view-review");
  const period = state.period;
  const current = periodRange(state.periodKind, today);
  const isCurrent = period.from === current.from;

  const tabs = el(
    "div",
    { class: "period-tabs", role: "group", "aria-label": "期間の種類" },
    ["week", "month"].map((kind) =>
      el(
        "button",
        {
          type: "button",
          class: "period-tab",
          "aria-pressed": state.periodKind === kind ? "true" : "false",
          onclick: () => {
            state.periodKind = kind;
            state.period = periodRange(kind, today);
            refresh();
          },
        },
        kind === "week" ? "週" : "月",
      ),
    ),
  );

  const nav = el(
    "div",
    { class: "date-nav period-nav" },
    el("button", { type: "button", class: "nav-btn", "aria-label": "前の期間", onclick: () => movePeriod(-1) }, "‹"),
    el(
      "div",
      { class: "period-label" },
      formatPeriodJa(period),
      isCurrent ? el("div", { class: "date-picker-sub" }, state.periodKind === "week" ? "今週（今日まで）" : "今月（今日まで）") : null,
    ),
    el(
      "button",
      { type: "button", class: "nav-btn", "aria-label": "次の期間", disabled: isCurrent, onclick: () => movePeriod(1) },
      "›",
    ),
  );

  const groups = buildReview(state.items, state.records, period, today);
  const sections = groups.map((g) =>
    el(
      "section",
      { class: "group" },
      el("h2", { class: "group-title" }, g.label),
      el("div", { class: "card" }, g.rows.map((row) => reviewRow(row, period))),
    ),
  );

  const empty =
    groups.length === 0
      ? el("div", { class: "card group" }, el("p", { class: "empty" }, "この期間の記録はありません。"))
      : null;

  const note = el(
    "p",
    { class: "review-note" },
    "達成率は、項目があった日のうち今日までの日を対象に計算します。未入力の日は「できなかった」として数えます。",
  );

  view.replaceChildren(tabs, nav, ...sections, empty || "", note);
}

function reviewRow(row, period) {
  const { item, result, deleted } = row;
  const pct = result ? result.percent : null;
  let sub = null;
  if (result) {
    if (isCountType(item.type)) {
      const unit =
        item.type === "weekly_count" && period.kind === "month"
          ? `（週${item.target}回 × ${monthTargetDays(period, todayJST())}日 ÷ 7）`
          : item.type === "monthly_count" && period.kind === "week"
            ? `（月${item.target}回を週あたりに換算）`
            : "";
      sub = `実施 ${result.done}回 ／ 目標 ${formatCount(result.target)}回${unit}`;
    } else if (item.type === "mindset") {
      sub = `${formatCount(Math.round(result.score * 10) / 10)}点 ／ ${result.days}日`;
    } else {
      sub = `できた ${result.score}日 ／ ${result.days}日`;
    }
  }
  return el(
    "div",
    { class: `review-row${deleted ? " is-deleted" : ""}` },
    el(
      "div",
      { class: "review-head" },
      el("span", { class: "row-name" }, item.priority ? el("span", { class: "star" }, "★") : null, item.name, deleted ? el("span", { class: "badge" }, "削除済み") : null),
      el("span", { class: "review-pct" }, pct === null ? "—" : `${pct}%`),
    ),
    el(
      "div",
      { class: "bar", role: "img", "aria-label": pct === null ? "対象日なし" : `達成率 ${pct}%` },
      el("div", { class: "bar-fill", style: `width:${pct || 0}%` }),
    ),
    sub ? el("div", { class: "review-sub" }, sub) : null,
  );
}

function movePeriod(step) {
  const today = todayJST();
  const next = shiftPeriod(state.period, step);
  if (next.from > today) return;
  state.period = next;
  refresh();
}

// ---- 項目の管理 ----

function activeItems() {
  return state.items.filter((it) => !it.deletedAt);
}

function renderItems() {
  const view = $("#view-items");
  const disabled = !canInput();
  const active = activeItems();

  const head = el(
    "div",
    { class: "items-head" },
    el("button", { type: "button", class: "btn btn-primary", disabled, onclick: () => openItemDialog(null) }, "＋ 項目を追加"),
  );

  const sections = GROUPS.map((g) => {
    const list = active.filter((it) => g.types.includes(it.type));
    return el(
      "section",
      { class: "group" },
      el("h2", { class: "group-title" }, g.label),
      el(
        "div",
        { class: "card", dataset: { group: g.key } },
        list.length === 0
          ? el("p", { class: "empty" }, "項目はありません。")
          : list.map((it, i) => itemRow(it, i, list.length, disabled)),
      ),
    );
  });

  view.replaceChildren(head, ...sections);
}

function itemRow(item, index, count, disabled) {
  const meta = [
    TYPE_LABELS[item.type] + (isCountType(item.type) ? `・${item.target}回` : ""),
    item.pillar.length ? item.pillar.join("・") : null,
  ]
    .filter(Boolean)
    .join(" ／ ");
  const handle = el(
    "button",
    { type: "button", class: "drag-handle", "aria-label": "つまんで並べ替え", disabled },
    svgIcon("M5 8h14M5 12h14M5 16h14"),
  );
  handle.addEventListener("pointerdown", (e) => startDrag(e, handle));
  return el(
    "div",
    { class: `item-row${item.priority ? " is-priority" : ""}`, dataset: { id: item.id } },
    handle,
    el(
      "button",
      { type: "button", class: "item-main", disabled, onclick: () => openItemDialog(item.id) },
      itemName(item),
      el("span", { class: "row-meta" }, meta),
    ),
    el("button", { type: "button", class: "move-btn", "aria-label": "上へ", disabled: disabled || index === 0, onclick: () => moveItem(item.id, -1) }, "↑"),
    el(
      "button",
      { type: "button", class: "move-btn", "aria-label": "下へ", disabled: disabled || index === count - 1, onclick: () => moveItem(item.id, 1) },
      "↓",
    ),
  );
}

/** 全項目（削除済みを除く）の並び。まとまりの順 → 表示順。 */
function orderedActiveIds() {
  const active = activeItems();
  return GROUPS.flatMap((g) => active.filter((it) => g.types.includes(it.type)).map((it) => it.id));
}

async function saveOrder(ids) {
  // 楽観的に並びを反映してから保存する
  const prev = state.items;
  const pos = new Map(ids.map((id, i) => [id, i]));
  state.items = state.items.map((it) => (pos.has(it.id) ? { ...it, order: pos.get(it.id) } : it));
  state.items.sort((a, b) => a.order - b.order);
  render();
  try {
    await storage.reorderItems(ids);
  } catch (e) {
    console.error(e);
    state.items = prev;
    toast("並び順を保存できませんでした。");
  }
  refresh();
}

function moveItem(id, step) {
  const item = state.items.find((it) => it.id === id);
  if (!item) return;
  const key = groupKeyOf(item.type);
  const ids = orderedActiveIds();
  const groupIds = ids.filter((x) => groupKeyOf(state.items.find((it) => it.id === x).type) === key);
  const i = groupIds.indexOf(id);
  const j = i + step;
  if (j < 0 || j >= groupIds.length) return;
  [groupIds[i], groupIds[j]] = [groupIds[j], groupIds[i]];
  saveOrder(replaceGroup(ids, key, groupIds));
}

function replaceGroup(ids, key, groupIds) {
  const queue = [...groupIds];
  return ids.map((x) => (groupKeyOf(state.items.find((it) => it.id === x).type) === key ? queue.shift() : x));
}

// つまんで動かす並べ替え（ポインターイベント）
function startDrag(e, handle) {
  if (!canInput() || (e.pointerType === "mouse" && e.button !== 0)) return;
  const row = handle.closest(".item-row");
  const list = row.parentElement;
  const before = [...list.querySelectorAll(".item-row")].map((r) => r.dataset.id);
  let originY = e.clientY;
  state.dragging = true;
  row.classList.add("dragging");
  document.body.classList.add("is-dragging");
  handle.setPointerCapture(e.pointerId);
  e.preventDefault();

  const onMove = (ev) => {
    const y = ev.clientY;
    const prev = row.previousElementSibling;
    const next = row.nextElementSibling;
    if (prev && prev.classList.contains("item-row")) {
      const r = prev.getBoundingClientRect();
      if (y < r.top + r.height / 2) {
        list.insertBefore(row, prev);
        originY -= r.height;
      }
    }
    if (next && next.classList.contains("item-row")) {
      const r = next.getBoundingClientRect();
      if (y > r.top + r.height / 2) {
        list.insertBefore(next, row);
        originY += r.height;
      }
    }
    row.style.transform = `translateY(${y - originY}px)`;
  };

  const onEnd = () => {
    handle.removeEventListener("pointermove", onMove);
    handle.removeEventListener("pointerup", onEnd);
    handle.removeEventListener("pointercancel", onEnd);
    row.style.transform = "";
    row.classList.remove("dragging");
    document.body.classList.remove("is-dragging");
    state.dragging = false;
    const after = [...list.querySelectorAll(".item-row")].map((r) => r.dataset.id);
    if (after.join() !== before.join()) {
      const key = list.dataset.group;
      saveOrder(replaceGroup(orderedActiveIds(), key, after));
    } else {
      render();
    }
  };

  handle.addEventListener("pointermove", onMove);
  handle.addEventListener("pointerup", onEnd);
  handle.addEventListener("pointercancel", onEnd);
}

// 項目の追加・編集ダイアログ
const dialog = () => $("#item-dialog");
const form = () => $("#item-form");

function setupItemDialog() {
  const box = $("#pillar-options");
  box.replaceChildren(
    ...PILLARS.map((p) =>
      el("label", { class: "chip" }, el("input", { type: "checkbox", name: "pillar", value: p }), el("span", {}, p)),
    ),
  );
  form().type.addEventListener("change", updateTargetField);
  $("#item-cancel").addEventListener("click", () => dialog().close());
  $("#item-delete").addEventListener("click", onDeleteItem);
  form().addEventListener("submit", onSubmitItem);
}

function updateTargetField() {
  const type = form().type.value;
  $("#target-field").hidden = !isCountType(type);
  $("#target-unit").textContent = type === "monthly_count" ? "回／月" : "回／週";
}

function openItemDialog(id) {
  const item = id ? state.items.find((it) => it.id === id) : null;
  state.editingId = item ? item.id : null;
  const f = form();
  f.reset();
  $("#item-dialog-title").textContent = item ? "項目を編集" : "項目を追加";
  f.name.value = item ? item.name : "";
  f.type.value = item ? item.type : "daily";
  f.target.value = item && item.target ? String(item.target) : "1";
  f.priority.checked = item ? item.priority : false;
  for (const cb of f.querySelectorAll('input[name="pillar"]')) cb.checked = item ? item.pillar.includes(cb.value) : false;
  $("#item-delete").hidden = !item;
  $("#item-form-error").hidden = true;
  updateTargetField();
  dialog().showModal();
  if (!item) f.name.focus();
}

function formError(msg) {
  const p = $("#item-form-error");
  p.textContent = msg;
  p.hidden = false;
}

async function onSubmitItem(e) {
  e.preventDefault();
  const f = form();
  const name = f.name.value.trim();
  if (!name) return formError("項目名を入力してください。");
  const type = f.type.value;
  const target = Number(f.target.value);
  if (isCountType(type) && !(Number.isInteger(target) && target >= 1 && target <= 31)) {
    return formError("目標回数は1〜31の整数で入力してください。");
  }
  const existing = state.editingId ? state.items.find((it) => it.id === state.editingId) : null;
  const item = {
    ...(existing || {}),
    name,
    type,
    target: isCountType(type) ? target : null,
    priority: f.priority.checked,
    pillar: [...f.querySelectorAll('input[name="pillar"]:checked')].map((cb) => cb.value),
  };
  $("#item-save").disabled = true;
  try {
    await storage.saveItem(item);
    dialog().close();
    toast(existing ? "項目を更新しました。" : "項目を追加しました。");
    refresh();
  } catch (err) {
    console.error(err);
    formError("保存できませんでした。もう一度お試しください。");
  } finally {
    $("#item-save").disabled = false;
  }
}

async function onDeleteItem() {
  const item = state.items.find((it) => it.id === state.editingId);
  if (!item) return;
  const ok = await confirmDialog(`「${item.name}」を削除しますか？\n過去の記録は残り、振り返りには表示されます。`, "削除する");
  if (!ok) return;
  try {
    await storage.deleteItem(item.id);
    dialog().close();
    toast("項目を削除しました。");
    refresh();
  } catch (err) {
    console.error(err);
    formError("削除できませんでした。もう一度お試しください。");
  }
}

// ---- 設定 ----

function renderSettings() {
  const view = $("#view-settings");
  const s = state.settings || {};
  const disabled = !canInput();
  const canSave = Boolean(state.downloads);

  const exportSection = el(
    "section",
    { class: "settings-section" },
    el("h2", { class: "group-title" }, "記録データの書き出し"),
    el(
      "div",
      { class: "card settings-body" },
      el("p", { class: "muted" }, "JSONは全データ（移行や復元用）、CSVは記録の一覧（Excelで開けます）です。"),
      canSave
        ? [
            el("button", { type: "button", class: "btn btn-block", disabled, onclick: () => exportFile("json") }, "JSONで書き出す"),
            el("button", { type: "button", class: "btn btn-block", disabled, onclick: () => exportFile("csv") }, "CSVで書き出す"),
          ]
        : el("p", { class: "small muted" }, "この表示ではファイルを保存できません。"),
    ),
  );

  const fileInput = el("input", {
    type: "file",
    accept: "application/json,.json",
    disabled,
    "aria-label": "取り込むJSONファイル",
    onchange: onImportFile,
  });
  const importSection = el(
    "section",
    { class: "settings-section" },
    el("h2", { class: "group-title" }, "JSONの取り込み"),
    el(
      "div",
      { class: "card settings-body" },
      el("p", { class: "muted" }, "書き出したJSONを読み込みます。IDが同じ項目と記録は置き換え、ないものは追加します。"),
      el("label", { class: "btn btn-block file-btn" }, "JSONファイルを選ぶ", fileInput),
    ),
  );

  const infoSection = el(
    "section",
    { class: "settings-section" },
    el("h2", { class: "group-title" }, "情報"),
    el(
      "div",
      { class: "card" },
      el("div", { class: "kv" }, el("span", {}, "週の始まり"), el("span", { class: "muted" }, s.weekStart === "monday" || !s.weekStart ? "月曜日" : s.weekStart)),
      el("div", { class: "kv" }, el("span", {}, "タイムゾーン"), el("span", { class: "muted" }, s.timeZone || "Asia/Tokyo")),
      el("div", { class: "kv" }, el("span", {}, "保存先"), el("span", { class: "muted" }, storage.storageName === "memory" ? "メモリ（動作確認用）" : "Claudeページのデータ保存")),
    ),
  );

  view.replaceChildren(exportSection, importSection, infoSection);
}

async function exportFile(kind) {
  if (!state.downloads) return;
  try {
    const data = await storage.exportAll();
    const today = todayJST();
    const content = kind === "json" ? buildJson(data) : buildCsv(data);
    const error = await saveFile(state.downloads, exportFilename(kind, today), content);
    if (error) toast(error);
  } catch (e) {
    console.error(e);
    toast("書き出しに失敗しました。");
  }
}

async function onImportFile(e) {
  const input = e.target;
  const file = input.files && input.files[0];
  input.value = "";
  if (!file) return;
  let data;
  try {
    data = await readImportFile(file);
  } catch (err) {
    toast(err.message || "読み込めませんでした。");
    return;
  }
  const ok = await confirmDialog(
    `項目 ${data.items.length}件・記録 ${data.records.length}件を取り込みます。\nIDが同じものは上書きされます。よろしいですか？`,
    "取り込む",
  );
  if (!ok) return;
  try {
    toast("取り込み中…");
    await storage.importAll(data);
    toast("取り込みが終わりました。");
  } catch (err) {
    console.error(err);
    toast("取り込みの途中で失敗しました。もう一度お試しください。");
  }
  refresh();
}

// ---- 起動 ----

function switchTab(tab) {
  state.tab = tab;
  if (tab === "review" && !state.period) state.period = periodRange(state.periodKind, todayJST());
  window.scrollTo(0, 0);
  refresh();
}

function onStorageChange(event) {
  if (event.type === "ready") {
    if (state.status === "timeout") state.status = "ready";
    scheduleRefresh();
  } else if (event.type === "error") {
    console.error(event.error);
    toast("データの同期でエラーが起きました。");
  } else {
    scheduleRefresh();
  }
}

async function main() {
  for (const btn of document.querySelectorAll(".tab")) {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  }
  $("#settings-btn").addEventListener("click", () => switchTab("settings"));
  $("#back-btn").addEventListener("click", () => switchTab("items"));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") render();
  });
  setupItemDialog();
  render();

  try {
    const ok = await storage.init({ onChange: onStorageChange });
    state.status = ok ? "ready" : "blocked";
  } catch (e) {
    console.error(e);
    state.status = e instanceof storage.LoadError && e.kind === "timeout" ? "timeout" : "error";
  }
  // window.claude は後から用意されるので、保存先への接続を待ってから downloads を取得する
  state.downloads = await getDownloads();
  await refresh();
}

main();
