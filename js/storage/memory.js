// 動作確認とテスト用の保存先（メモリ上）。ページを閉じると消える。
// claude-db.js と同じ関数を同じ形で公開する。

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

export function createMemoryStorage({ seed = true, now = () => new Date() } = {}) {
  const items = new Map();
  const records = new Map();
  let settings = null;
  let onChange = () => {};

  const today = () => todayJST(now());
  const clone = (v) => structuredClone(v);
  const notify = () => onChange({ type: "data" });

  return {
    name: "memory",

    async init(options = {}) {
      onChange = options.onChange || (() => {});
      if (seed && !settings?.seeded && items.size === 0) {
        for (const it of buildSeedItems(today())) items.set(it.id, it);
        settings = { ...DEFAULT_SETTINGS, ...settings, seeded: true };
      }
      onChange({ type: "ready" });
      return true;
    },

    async listItems({ includeDeleted = false } = {}) {
      const list = [...items.values()].filter((it) => includeDeleted || !it.deletedAt);
      return sortItems(list).map(clone);
    },

    async saveItem(item) {
      const isNew = !item.id || !items.has(item.id);
      const base = isNew
        ? {
            id: item.id || newId(),
            createdAt: today(),
            order: Math.max(-1, ...[...items.values()].map((i) => i.order ?? 0)) + 1,
          }
        : items.get(item.id);
      const saved = normalizeItem({ ...base, ...item, id: base.id, createdAt: item.createdAt || base.createdAt });
      if (!saved.name) throw new Error("項目名を入力してください。");
      items.set(saved.id, saved);
      notify();
      return clone(saved);
    },

    async deleteItem(id) {
      const it = items.get(id);
      if (!it || it.deletedAt) return;
      items.set(id, { ...it, deletedAt: today() });
      notify();
    },

    async reorderItems(ids) {
      ids.forEach((id, i) => {
        const it = items.get(id);
        if (it && it.order !== i) items.set(id, { ...it, order: i });
      });
      notify();
    },

    async getRecords(from, to) {
      return [...records.values()]
        .filter((r) => r.date >= from && r.date <= to)
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.itemId.localeCompare(b.itemId)))
        .map(clone);
    },

    async setRecord(date, itemId, value) {
      const id = recordId(date, itemId);
      if (value === null || value === undefined) {
        if (records.delete(id)) notify();
        return;
      }
      if (!isValidValue(value)) throw new Error(`記録の値が正しくありません: ${value}`);
      if (records.get(id)?.value === value) return;
      records.set(id, normalizeRecord({ date, itemId, value }, now().toISOString()));
      notify();
    },

    async getSettings() {
      return { ...DEFAULT_SETTINGS, ...clone(settings || {}) };
    },

    async saveSettings(s) {
      settings = { ...DEFAULT_SETTINGS, ...clone(s) };
      notify();
    },

    async exportAll() {
      return {
        version: 1,
        exportedAt: now().toISOString(),
        settings: { ...DEFAULT_SETTINGS, ...clone(settings || {}) },
        items: sortItems([...items.values()]).map(clone),
        records: [...records.values()].sort((a, b) => (a.id < b.id ? -1 : 1)).map(clone),
      };
    },

    async importAll(data) {
      validateExport(data);
      for (const it of data.items) items.set(it.id, normalizeItem(it));
      for (const r of data.records) records.set(recordId(r.date, r.itemId), normalizeRecord(r));
      settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}), seeded: true };
      notify();
      return { items: data.items.length, records: data.records.length };
    },
  };
}

export function newId() {
  const rand =
    globalThis.crypto && typeof globalThis.crypto.randomUUID === "function"
      ? globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 16)
      : Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  return `it_${rand}`;
}
