# 生活習慣チェックリスト（ベータ版 v0.1）

毎日の習慣と心がけをチェックし、週ごと・月ごとに項目別の達成率を確認する、本人1名用のWebアプリ。

## 仕様の出どころ

- 要件定義書：https://claude.ai/artifact/8GyKDtJCBT21bHKGkUmrBA
- 基本設計書：https://claude.ai/artifact/6tvYpLyLAAHcrdDPBrNTWn
- 実装指示書：https://claude.ai/artifact/7UXymkYRGHVNHkMf9hHwtd

3つの間で食い違いがあれば、基本設計書を優先する。

## 決まりごと

- 素のHTML・CSS・JavaScript（ESモジュール）。ビルドの仕組み、外部ライブラリ、CDNは使わない。
- 3つの層に分ける。画面層（js/app.js）とロジック層（js/logic.js）は、データ層の窓口（js/storage/index.js）の関数だけでデータを読み書きし、保存先には直接触れない。
- ロジック層は保存先に依存しない純粋な関数だけにする。
- 保存した文字列を画面に出すときは textContent を使い、HTMLとして埋め込まない。
- 日付はすべて日本時間の `YYYY-MM-DD` 文字列。週は月曜始まり、月は暦の月。

## ファイル構成

```
index.html               画面の土台と下部タブ
css/style.css            スマホ向けのスタイル（幅375px基準、タップ部分は44px以上）
js/app.js                画面層：描画と操作の受け付け
js/logic.js              ロジック層：日付・週・達成率の計算
js/storage/index.js      データ層の窓口（?storage=memory でメモリ版に切り替え）
js/storage/claude-db.js  ベータ版の保存先（Claudeページのデータ保存機能）
js/storage/memory.js     動作確認とテスト用の保存先（メモリ上）
js/seed.js               初期項目（要件定義書3章）
js/export.js             書き出しと取り込み
tests/logic.test.js      ロジック層のテスト
```

## データ層の関数

`init()`、`listItems({includeDeleted})`、`saveItem(item)`、`deleteItem(id)`、`reorderItems(ids)`、`getRecords(from, to)`、`setRecord(date, itemId, value)`（value が null なら記録を消す）、`getSettings()` / `saveSettings(s)`、`exportAll()` / `importAll(data)`。

`init({onChange})` の onChange で、他の端末からの変更などデータの変化を受け取る（`{type: "data" | "ready" | "error"}`）。

## ベータ版の保存先（claude-db.js）

- ページに宣言する権限：`{db: {}, user: {}, downloads: true}`
- 項目：`data/users/<id>/lists/items`、記録：`data/users/<id>/lists/records`（ID は `日付_項目ID`）、設定：`data/users/<id>/settings`
- 購読（onSnapshot）は init で1回だけ。読み込みは10秒で時間切れにし、再読み込みはしない。
- 書き込みは値が変わったときだけ、同じドキュメントへは1件ずつ。`set` には完全な形を渡す。
- 初期項目の登録は、設定に seeded がなく、キャッシュでない読み込みで項目が0件と確認できたときだけ。

## 達成率（基本設計書4章）

- 対象日：期間のうち、項目が存在した日（追加日〜削除日の前日）で今日以前の日。未入力の日は0点。
- 毎日の習慣：できた日数 ÷ 対象日数。意識すること：点数（1 / 0.5 / 0）の合計 ÷ 対象日数。
- 回数目標：実施回数 ÷ 目標回数（上限100％）。月の画面で週の回数目標を見るときの目標は「週の目標 × 日数 ÷ 7」（小数のまま）。
  日数は、今月なら月初から今日まで（今日を含む）、過去の月はその月の日数。今月の途中でも達成率が低く出すぎないよう、利用者の指示でこの形にした（基本設計書の「月の日数」から変更）。
- 週の画面で月の回数目標を見るときは「月の目標 × 7 ÷ 月の日数」（資料に定めがないため補った）。
- 表示は整数の％に四捨五入。

## 確認のしかた

- テスト：`node --test tests/logic.test.js`
- 画面：`python3 -m http.server` で配信し、`index.html?storage=memory` を開く（データはメモリ上のみ）。
