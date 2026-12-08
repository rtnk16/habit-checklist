// ベータ版の保存先：Claude の自分専用ページのデータ保存機能（db）。
// ページに宣言する権限：{db: {}, user: {}, downloads: true}
//
// 保存場所（本人だけが読み書きできる data/users/<id>/ 以下）
//   項目：コレクション data/users/<id>/lists/items   … 1項目1ドキュメント
//   記録：コレクション data/users/<id>/lists/records … 1記録1ドキュメント（ID は 日付_項目ID）
//   設定：ドキュメント data/users/<id>/settings
//
// 変更の購読（onSnapshot）は init() で1回だけ行い、以後は手元の写しから読む。
// 書き込みは値が変わったときだけ、同じドキュメントへは1件ずつ行い、set には完全な形を渡す。

import { buildSeedItems } from "../seed.js";
import {
  DEFAULT_SETTINGS,
  isValidValue,
  normalizeItem,
  normalizeRecord,
  recordId,
  sortItems,
  todayJST,
  validateExport,
} from "../logic.js";
import { newId } from "./memory.js";

const LOAD_TIMEOUT_MS = 10000;

export class LoadError extends Error {
  constructor(kind, cause) {
    super(kind === "timeout" ? "データの読み込みに時間がかかっています。" : "データを読み込めませんでした。");
    this.kind = kind; // "timeout" | "error"
    this.cause = cause;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const noop = () => {};

async function waitForClaude(ms) {
  const start = Date.now();
  while (!globalThis.claude || typeof globalThis.claude.use !== "function") {
    if (Date.now() - start > ms) return null;
    await sleep(100);
  }
  return globalThis.claude;
}

function sameJson(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function createClaudeDbStorage({ timeoutMs = LOAD_TIMEOUT_MS } = {}) {
  let db = null;
  let itemsCol = null;
  let recordsCol = null;
  let settingsRef = null;

  const items = new Map();
  const records = new Map();
  let settings = null; // null = ドキュメントがまだない

  const seen = { items: false, records: false, settings: false }; // 何らかのスナップショットを受け取った
  const confirmed = { items: false, records: false, settings: false }; // fromCache が false のものを受け取った
  let ready = false;
  let timedOut = false;
  let seeding = false;
  let onChange = noop;
  let emitScheduled = false;

  // 同じドキュメントへの書き込みを1件ずつ順に行うための待ち行列
  const queues = new Map();
  function enqueue(path, fn) {
    const prev = queues.get(path) || Promise.resolve();
    const next = prev.then(fn, fn);
    queues.set(path, next);
    const cleanup = () => {
      if (queues.get(path) === next) queues.delete(path);
    };
    next.then(cleanup, cleanup);
    return next;
  }

  // 一時的なエラー（unavailable）のときだけ、少し待って1回だけやり直す
  async function withRetry(fn) {
    try {
      return await fn();
    } catch (e) {
      if (e && e.code === "unavailable") {
        await sleep(300 + Math.random() * 700);
        return fn();
      }
      throw e;
    }
  }

  function writeDoc(ref, body) {
    return enqueue(ref.path, () => withRetry(() => ref.set(body)));
  }

  function deleteDoc(ref) {
    return enqueue(ref.path, () => withRetry(() => ref.delete()));
  }

  function emit(type = "data", extra = {}) {
    if (type !== "data") {
      onChange({ type, ...extra });
      return;
    }
    if (emitScheduled) return;
    emitScheduled = true;
    setTimeout(() => {
      emitScheduled = false;
      onChange({ type: "data" });
    }, 0);
  }

  const today = () => todayJST();

  async function maybeSeed() {
    // 初期項目の登録は、設定に seeded がなく、キャッシュでない読み込みで項目が0件と確認できたときだけ
    if (seeding || timedOut) return;
    if (!confirmed.items || !confirmed.settings) return;
    if (settings && settings.seeded) return;
    if (items.size > 0) return;
    seeding = true;
    try {
      for (const it of buildSeedItems(today())) {
        await writeDoc(itemsCol.doc(it.id), it);
        items.set(it.id, it);
      }
      const next = { ...DEFAULT_SETTINGS, ...(settings || {}), seeded: true };
      await writeDoc(settingsRef, next);
      settings = next;
      emit();
    } finally {
      seeding = false;
    }
  }

  function list(map) {
    return [...map.values()];
  }

  return {
    name: "claude-db",

    /**
     * 保存先に接続する。使えなければ false を返す。
     * 読み込みが10秒を超えたら LoadError("timeout") を投げる（購読はそのまま続け、
     * 後からデータが届いたら onChange({type:"ready"}) で知らせる）。
     */
    async init(options = {}) {
      onChange = options.onChange || noop;
      const claude = await waitForClaude(5000);
      if (!claude) return false;

      let user = null;
      try {
        [db, user] = await Promise.all([claude.use("db"), claude.use("user")]);
      } catch {
        return false;
      }
      if (!db || !user) return false;

      let uid = null;
      try {
        uid = await user.id();
      } catch {
        uid = null;
      }
      if (!uid) return false;

      try {
        const base = `data/users/${uid}`;
        itemsCol = db.collection(`${base}/lists/items`);
        recordsCol = db.collection(`${base}/lists/records`);
        settingsRef = db.doc(`${base}/settings`);
      } catch {
        return false;
      }

      return new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          timedOut = true;
          reject(new LoadError("timeout"));
        }, timeoutMs);

        const fail = (e) => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(new LoadError("error", e));
          } else {
            emit("error", { error: e });
          }
        };

        const check = () => {
          if (ready) return;
          // 項目と設定はキャッシュでない読み込みを待つ。記録は1件ずつ別ドキュメントなので、
          // 最初の写しが届けば表示を始める（確定した写しは後から届いて描き直す）。
          if (!(confirmed.items && confirmed.settings && seen.records)) return;
          ready = true;
          if (settled) {
            // 時間切れの後に届いた：初期項目の登録はしない
            emit("ready");
            return;
          }
          settled = true;
          clearTimeout(timer);
          maybeSeed().then(
            () => resolve(true),
            (e) => {
              emit("error", { error: e });
              resolve(true);
            },
          );
        };

        itemsCol.onSnapshot((snap) => {
          items.clear();
          for (const d of snap.docs) {
            const v = d.data();
            if (v) items.set(d.id, normalizeItem({ ...v, id: d.id }));
          }
          seen.items = true;
          if (!snap.metadata.fromCache) confirmed.items = true;
          check();
          emit();
        }, fail);

        recordsCol.onSnapshot((snap) => {
          records.clear();
          for (const d of snap.docs) {
            const v = d.data();
            if (v && isValidValue(v.value)) records.set(d.id, { ...v, id: d.id });
          }
          seen.records = true;
          if (!snap.metadata.fromCache) confirmed.records = true;
          check();
          emit();
        }, fail);

        settingsRef.onSnapshot((snap) => {
          settings = snap.exists ? { ...snap.data() } : null;
          seen.settings = true;
          if (!snap.metadata.fromCache) confirmed.settings = true;
          check();
          emit();
        }, fail);
      });
    },

    async listItems({ includeDeleted = false } = {}) {
      return sortItems(list(items).filter((it) => includeDeleted || !it.deletedAt)).map((it) => ({
        ...it,
        pillar: [...it.pillar],
      }));
    },

    async saveItem(item) {
      const existing = item.id ? items.get(item.id) : null;
      const base = existing || {
        id: item.id || newId(),
        createdAt: today(),
        order: Math.max(-1, ...list(items).map((i) => i.order ?? 0)) + 1,
      };
      const saved = normalizeItem({ ...base, ...item, id: base.id, createdAt: item.createdAt || base.createdAt });
      if (!saved.name) throw new Error("項目名を入力してください。");
      if (existing && sameJson(normalizeItem(existing), saved)) return saved;
      await writeDoc(itemsCol.doc(saved.id), saved);
      items.set(saved.id, saved);
      emit();
      return { ...saved, pillar: [...saved.pillar] };
    },

    async deleteItem(id) {
      const it = items.get(id);
      if (!it || it.deletedAt) return;
      const next = { ...it, deletedAt: today() };
      await writeDoc(itemsCol.doc(id), next);
      items.set(id, next);
      emit();
    },

    async reorderItems(ids) {
      const changes = [];
      ids.forEach((id, i) => {
        const it = items.get(id);
        if (it && it.order !== i) changes.push({ ...it, order: i });
      });
      // ドキュメントごとに1件ずつ。別々のドキュメントなので並行して書く
      await Promise.all(changes.map((it) => writeDoc(itemsCol.doc(it.id), it)));
      for (const it of changes) items.set(it.id, it);
      if (changes.length) emit();
    },

    async getRecords(from, to) {
      return list(records)
        .filter((r) => r.date >= from && r.date <= to)
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : String(a.itemId).localeCompare(b.itemId)))
        .map((r) => ({ ...r }));
    },

    async setRecord(date, itemId, value) {
      const id = recordId(date, itemId);
      const ref = recordsCol.doc(id);
      if (value === null || value === undefined) {
        if (!records.has(id)) return;
        await deleteDoc(ref);
        records.delete(id);
        emit();
        return;
      }
      if (!isValidValue(value)) throw new Error(`記録の値が正しくありません: ${value}`);
      if (records.get(id)?.value === value) return;
      const body = normalizeRecord({ date, itemId, value }, new Date().toISOString());
      await writeDoc(ref, body);
      records.set(id, body);
      emit();
    },

    async getSettings() {
      return { ...DEFAULT_SETTINGS, ...(settings || {}) };
    },

    async saveSettings(s) {
      const next = { ...DEFAULT_SETTINGS, ...(settings || {}), ...s };
      if (settings && sameJson(settings, next)) return;
      await writeDoc(settingsRef, next);
      settings = next;
      emit();
    },

    async exportAll() {
      return {
        version: 1,
        exportedAt: new Date().toISOString(),
        settings: { ...DEFAULT_SETTINGS, ...(settings || {}) },
        items: sortItems(list(items)),
        records: list(records).sort((a, b) => (a.id < b.id ? -1 : 1)),
      };
    },

    /** 取り込み：ID が同じものは置き換え、ないものは追加する。 */
    async importAll(data, { onProgress } = {}) {
      validateExport(data);
      const tasks = [];
      for (const raw of data.items) {
        const it = normalizeItem(raw);
        if (!sameJson(items.get(it.id), it)) tasks.push(() => writeDoc(itemsCol.doc(it.id), it).then(() => items.set(it.id, it)));
      }
      for (const raw of data.records) {
        const r = normalizeRecord(raw);
        const cur = records.get(r.id);
        if (!cur || cur.value !== r.value) {
          tasks.push(() => writeDoc(recordsCol.doc(r.id), r).then(() => records.set(r.id, r)));
        }
      }
      // 同時に書くのは4件まで
      let done = 0;
      let index = 0;
      const worker = async () => {
        while (index < tasks.length) {
          const t = tasks[index++];
          await t();
          done++;
          if (onProgress) onProgress(done, tasks.length);
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, tasks.length) }, worker));
      const nextSettings = { ...DEFAULT_SETTINGS, ...(settings || {}), ...(data.settings || {}), seeded: true };
      if (!settings || !sameJson(settings, nextSettings)) {
        await writeDoc(settingsRef, nextSettings);
        settings = nextSettings;
      }
      emit();
      return { items: data.items.length, records: data.records.length, written: tasks.length };
    },
  };
}
