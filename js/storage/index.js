// データ層の窓口。使う保存先を選び、どの保存先でも同じ関数を公開する。
// 画面層とロジック層はここの関数だけを使い、保存先の仕組みには直接触れない。
//
// 保存先の選び方
//   既定           … claude-db（Claude の自分専用ページのデータ保存機能）
//   ?storage=memory … memory（動作確認用。ページを閉じると消える）
// 将来 Supabase などへ移すときは、同じ関数を持つファイルを storage/ に足し、ここで選ぶだけにする。

import { createClaudeDbStorage, LoadError } from "./claude-db.js";
import { createMemoryStorage } from "./memory.js";

function pickBackend() {
  const params = new URLSearchParams(globalThis.location ? globalThis.location.search : "");
  if (params.get("storage") === "memory") return createMemoryStorage();
  return createClaudeDbStorage();
}

const backend = pickBackend();

export { LoadError };
export const storageName = backend.name;

/** 保存先に接続する。使えなければ false を返す。options.onChange でデータの変化を受け取る。 */
export const init = (options) => backend.init(options);
/** 項目一覧を表示順で返す。 */
export const listItems = (options) => backend.listItems(options);
/** 項目を追加または更新する。 */
export const saveItem = (item) => backend.saveItem(item);
/** deletedAt に今日の日付を入れる（記録は消さない）。 */
export const deleteItem = (id) => backend.deleteItem(id);
/** 渡された順に order を振り直す。 */
export const reorderItems = (ids) => backend.reorderItems(ids);
/** 期間内の記録を返す。 */
export const getRecords = (from, to) => backend.getRecords(from, to);
/** 記録を保存する。value が null なら記録を消す。 */
export const setRecord = (date, itemId, value) => backend.setRecord(date, itemId, value);
/** 設定の読み書き。 */
export const getSettings = () => backend.getSettings();
export const saveSettings = (s) => backend.saveSettings(s);
/** 全データの書き出しと取り込み。 */
export const exportAll = () => backend.exportAll();
export const importAll = (data, options) => backend.importAll(data, options);
