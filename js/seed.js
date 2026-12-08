// 初期項目（要件定義書 3章）。初回起動時に一度だけ登録する。
// ID は固定にしておき、万一二重に登録処理が走っても同じドキュメントを上書きするだけで済むようにする。

const SEED = [
  // 3.1 毎日の習慣（★は重点項目。各まとまりの中で重点項目を先頭に置く）
  { id: "seed-daily-01", type: "daily", priority: true, name: "惰性でタバコを吸わない（特に在宅ワーク中と寝る前）", pillar: ["活力"] },
  { id: "seed-daily-02", type: "daily", priority: true, name: "起きてすぐタバコを吸わない", pillar: ["活力"] },
  { id: "seed-daily-03", type: "daily", priority: true, name: "朝起きたらストレッチする", pillar: ["活力"] },
  { id: "seed-daily-04", type: "daily", priority: true, name: "筋トレをする（腕立て・腹筋・スクワット）", pillar: ["活力"] },
  { id: "seed-daily-05", type: "daily", priority: true, name: "タンパク質・ビタミン・野菜を意識してとる", pillar: ["活力", "自信"] },
  { id: "seed-daily-09", type: "daily", priority: true, name: "AIを活用して勉強する", pillar: ["達成感", "自信"] },
  { id: "seed-daily-06", type: "daily", priority: false, name: "よく噛んで食べる", pillar: ["活力"] },
  { id: "seed-daily-07", type: "daily", priority: false, name: "平日はお菓子・ジャンクフードを控える", pillar: ["活力"] },
  { id: "seed-daily-08", type: "daily", priority: false, name: "肌の乾燥・日焼けをケアする", pillar: ["自信"] },
  { id: "seed-daily-10", type: "daily", priority: false, name: "TOEICの勉強をする", pillar: ["達成感", "自信"] },
  { id: "seed-daily-11", type: "daily", priority: false, name: "ニュースなどの活字を読む", pillar: ["達成感", "自信"] },

  // 3.2 週ごとの回数目標
  { id: "seed-weekly-01", type: "weekly_count", target: 2, priority: false, name: "休肝日をつくる", pillar: ["活力"] },
  { id: "seed-weekly-02", type: "weekly_count", target: 3, priority: false, name: "散歩をする", pillar: ["活力"] },

  // 3.3 月ごとの目標
  { id: "seed-monthly-01", type: "monthly_count", target: 1, priority: false, name: "本を読む", pillar: ["達成感", "自信"] },
  {
    id: "seed-monthly-02",
    type: "monthly_count",
    target: 2,
    priority: false,
    name: "趣味の時間をとる（釣り・キャンプ・スノボ・サーフィン・温泉サウナ・読書）",
    pillar: ["解放感"],
  },

  // 3.4 意識すること（3段階）
  { id: "seed-mindset-04", type: "mindset", priority: true, name: "表現力と傾聴力を意識して話す", pillar: ["自信"] },
  { id: "seed-mindset-01", type: "mindset", priority: false, name: "敬意と感謝を忘れず、謙虚でいる", pillar: ["安心感", "達成感"] },
  { id: "seed-mindset-02", type: "mindset", priority: false, name: "適度な距離感とお互いの時間を大切にする", pillar: ["安心感"] },
  { id: "seed-mindset-03", type: "mindset", priority: false, name: "日々の会話と愛情表現を大切にする", pillar: ["安心感"] },
  { id: "seed-mindset-05", type: "mindset", priority: false, name: "知的好奇心を持つ", pillar: ["達成感", "自信"] },
];

/** 初期項目を、保存する完全な形で返す。createdAt は登録した日（今日）。 */
export function buildSeedItems(today) {
  return SEED.map((s, i) => ({
    id: s.id,
    name: s.name,
    type: s.type,
    target: s.target ?? null,
    pillar: [...s.pillar],
    priority: s.priority,
    order: i,
    createdAt: today,
    deletedAt: null,
  }));
}
