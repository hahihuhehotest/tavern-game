// ===== このファイルについて =====
// 依頼（クエスト）の土台：依頼の生成、ランクと報酬の計算、
// ストックの管理（追加・期限）、依頼一覧の表示。
// 冒険者への紹介・受諾判定や、冒険の進行は、まだここには無い（次の段階）。

// ===== 依頼の生成に使う言葉 =====

// 討伐の対象の呼び方（依頼名に使う）
const QUEST_TARGET_LABELS = {
  小型: "小型モンスター",
  大型: "大型モンスター",
  竜: "竜",
  群れ: "モンスターの群れ",
};

// 採取で集めるもの
const QUEST_GATHER_ITEMS = [
  "薬草",
  "月光草",
  "鉄鉱石",
  "丈夫な木材",
  "香木",
  "清水のしずく",
  "魔獣の牙",
  "上質な毛皮",
];

// 調査・研究の対象になる場所
const QUEST_PLACES = ["古い遺跡", "洞窟", "湖", "深い森", "廃村", "街道沿いの祠"];

// 分類ごとに対象タグの候補（null は「対象なし」）
// 竜は評判が QUEST_DRAGON_MIN_REPUTATION 以上のときだけ、討伐の候補に加わる
// 対象は1つだけなので、「竜」と「大型」が同時に対象になることはない
const QUEST_TARGET_POOLS = {
  討伐: ["小型", "小型", "群れ", "大型"],
  採取: ["特産品", "特産品", null],
  調査: [null, null, "特産品"],
  研究: [null],
};

// その他のタグ（性質タグ。最大2つまで付ける）
const QUEST_NATURE_TAGS = [
  "大群",
  "指名手配",
  "社会貢献",
  "特産品",
  "探検",
  "絶景",
  "新発見",
];

// 依頼の地方
const QUEST_AREAS = ["東", "西", "南", "北", "中央"];

// 推奨能力のランクの候補
const QUEST_ABILITY_RANKS = ["B", "C", "D", "E"];

// ===== 小さな関数 =====

// min 以上 max 以下の整数をランダムに返す
function questRandomInt(min, max) {
  return min + Math.floor(Math.random() * (max - min + 1));
}

// 依頼のストックを返す（state がまだ無いときは空）
function getQuestStock() {
  if (!state || !Array.isArray(state.questStock)) return [];
  return state.questStock;
}

// ===== 依頼ランクの算出 =====
// 「酒場ゲーム8」の加点式：
//   危険度（難易度）：低+0／普通+1／高+2
//   期間：6ターン以上で +1
//   推奨能力：ランク B・C の項目1つにつき +1（D・E は +0）
//   対象タグ：竜+2／大型+1
function getQuestRankPoints(quest) {
  let points = 0;

  if (quest.difficulty === "普通") points += 1;
  if (quest.difficulty === "高") points += 2;

  if (quest.durationTurns >= 6) points += 1;

  (quest.recommendedAbilities || []).forEach(function (ability) {
    if (ability.rank === "B" || ability.rank === "C") points += 1;
  });

  const target = quest.tags ? quest.tags.target : null;
  if (target === "竜") points += 2;
  if (target === "大型") points += 1;

  return points;
}

// 合計点から依頼ランクを返す（8=S、7=A、6=B、5=C、3〜4=D、2=E、1=F、0=G）
function calculateQuestRank(quest) {
  const points = getQuestRankPoints(quest);

  if (points >= 8) return "S";
  if (points === 7) return "A";
  if (points === 6) return "B";
  if (points === 5) return "C";
  if (points >= 3) return "D";
  if (points === 2) return "E";
  if (points === 1) return "F";
  return "G";
}

// ===== 依頼報酬の計算 =====
// 報酬 ＝ 100 × ランク係数 ×（100＋α）％
// α ＝ 難易度補正（低+0／普通+5／高+10）＋ 期間（ターン数）
//     ＋ 調査度補正（(10 − 調査度を10段階にした値) × 2）
//     ＋ 推奨能力の数 ＋ 依頼人補正
// 調査度（surveyLevel）は 0〜100 なので、10 で割って 0〜10 に直して使う
function calculateQuestReward(quest) {
  const rank = quest.rank || calculateQuestRank(quest);
  const rankCoefficient = QUEST_RANK_COEFFICIENTS[rank] || 1;

  let difficultyBonus = 0;
  if (quest.difficulty === "普通") difficultyBonus = 5;
  if (quest.difficulty === "高") difficultyBonus = 10;

  const surveyBonus = (10 - Math.round(quest.surveyLevel / 10)) * 2;
  const clientBonus = QUEST_CLIENT_BONUS[quest.client] || 0;

  const alpha =
    difficultyBonus +
    quest.durationTurns +
    surveyBonus +
    (quest.recommendedAbilities || []).length +
    clientBonus;

  return Math.round(((100 * rankCoefficient * (100 + alpha)) / 100));
}

// ===== 依頼の生成 =====

// 分類を、出現割合（config の QUEST_CATEGORY_RATES）に沿って1つ選ぶ
function pickQuestCategory() {
  const total = QUEST_CATEGORY_RATES.reduce(function (sum, entry) {
    return sum + entry.rate;
  }, 0);

  let roll = Math.random() * total;

  for (const entry of QUEST_CATEGORY_RATES) {
    roll -= entry.rate;
    if (roll < 0) return entry.category;
  }

  return QUEST_CATEGORY_RATES[QUEST_CATEGORY_RATES.length - 1].category;
}

// 依頼名を作る（分類と対象・行き先から）
function buildQuestName(category, target, area) {
  if (category === "討伐") {
    const targetLabel = QUEST_TARGET_LABELS[target] || "モンスター";
    return pickRandom([
      targetLabel + "の討伐",
      area + "の" + targetLabel + "討伐",
    ]);
  }

  if (category === "採取") {
    const item = pickRandom(QUEST_GATHER_ITEMS);
    return pickRandom([item + "の採取", area + "で" + item + "を集める"]);
  }

  if (category === "調査") {
    const place = pickRandom(QUEST_PLACES);
    return pickRandom([
      area + "の" + place + "の調査",
      place + "の様子を調べてほしい",
    ]);
  }

  // 研究
  const topic = pickRandom(QUEST_GATHER_ITEMS.concat(QUEST_PLACES));
  return pickRandom([topic + "の研究", area + "の" + topic + "についての研究"]);
}

// 推奨能力を 1〜4 項目作る（能力の重複なし）
function buildRecommendedAbilities() {
  const keys = abilityFields.map(function (field) {
    return field.key;
  });

  const shuffled = keys.slice().sort(function () {
    return Math.random() - 0.5;
  });

  const count = questRandomInt(1, Math.min(4, shuffled.length));

  return shuffled.slice(0, count).map(function (key) {
    return { key: key, rank: pickRandom(QUEST_ABILITY_RANKS) };
  });
}

// その他のタグ（性質タグ）を 0〜2 つ選ぶ（重複なし）
function buildNatureTags() {
  const shuffled = QUEST_NATURE_TAGS.slice().sort(function () {
    return Math.random() - 0.5;
  });

  return shuffled.slice(0, questRandomInt(0, 2));
}

// 依頼を1件作る（ID は state.questCounter の連番）
function generateQuest() {
  const category = pickQuestCategory();

  // 対象タグ：分類ごとの候補から選ぶ。竜は評判が足りるときだけ討伐の候補に入る
  const targetPool = QUEST_TARGET_POOLS[category].slice();
  if (category === "討伐" && reputation >= QUEST_DRAGON_MIN_REPUTATION) {
    targetPool.push("竜");
  }
  const target = pickRandom(targetPool);

  const area = pickRandom(QUEST_AREAS);

  const quest = {
    id: "q" + (state ? ++state.questCounter : 0),
    name: buildQuestName(category, target, area),
    client: pickRandom(Object.keys(QUEST_CLIENT_BONUS)),
    category: category,
    difficulty: pickRandom(["低", "普通", "高"]),
    durationTurns: questRandomInt(3, 8),
    deadlineTurns: questRandomInt(3, 7),
    recommendedAbilities: buildRecommendedAbilities(),
    tags: {
      area: area,
      target: target,
      others: buildNatureTags(),
    },
    // 行き先の調査度（0〜100）。地域の仕組みがまだ無いので、今はランダム
    surveyLevel: questRandomInt(0, 100),
    rank: null,
    reward: 0,
  };

  quest.rank = calculateQuestRank(quest);
  quest.reward = calculateQuestReward(quest);

  return quest;
}

// 今日新しく届く依頼を作る（まだストックに入れない）
// 件数は評判が高いほど上限（QUEST_NEW_PER_TURN_MAX）に近づく：
//   追加の1件ごとに、確率 min(1, 評判/20) で成功したら +1 件（仮の目安）
// ストックの空きが足りなければ、その分だけ少なく作る
function generateDailyQuests() {
  let count = QUEST_NEW_PER_TURN_MIN;

  const chance = Math.min(1, Math.max(0, reputation / 20));
  for (let i = QUEST_NEW_PER_TURN_MIN; i < QUEST_NEW_PER_TURN_MAX; i++) {
    if (Math.random() < chance) count++;
  }

  const space = Math.max(0, QUEST_STOCK_MAX - getQuestStock().length);
  count = Math.min(count, space);

  const quests = [];
  for (let i = 0; i < count; i++) {
    quests.push(generateQuest());
  }
  return quests;
}

// 新しい依頼をストックに加え、届いたことを記録に残す。加えた依頼を返す
function addDailyQuests() {
  if (!state) return [];

  const newQuests = generateDailyQuests();

  newQuests.forEach(function (quest) {
    state.questStock.push(quest);
    addLog(
      day +
        "日目：新しい依頼「" +
        quest.name +
        "」（依頼人：" +
        quest.client +
        "、ランク" +
        quest.rank +
        "、報酬" +
        quest.reward +
        "G）が届いた。",
    );
  });

  if (newQuests.length > 0) {
    saveGame();
  }

  return newQuests;
}

// ストックの依頼の期限を1ターン進める。期限切れの依頼は消える（ペナルティなし）
// deadlineTurns が数値でない依頼（期限なし）は、そのまま残す
function tickQuestDeadlines() {
  if (!state || !Array.isArray(state.questStock)) return;

  const remaining = [];

  state.questStock.forEach(function (quest) {
    if (typeof quest.deadlineTurns !== "number") {
      remaining.push(quest);
      return;
    }

    quest.deadlineTurns--;

    if (quest.deadlineTurns <= 0) {
      addLog(
        day + "日目：依頼「" + quest.name + "」は、期限を過ぎたので消えた。",
      );
    } else {
      remaining.push(quest);
    }
  });

  state.questStock = remaining;
}

// 1日に1回だけ、依頼の期限処理と新しい依頼の追加を行う
// 呼ぶタイミングは「朝の行動が終わって、営業準備へ進むとき」
// （morning.js の morning()／finishMarket()／finishCommerce()、dishes.js の finishCooking()）
// 先に期限を進めてから新しい依頼を足すので、届いたばかりの依頼の期限は減らない
function processDailyQuests() {
  if (!state) return;
  if (state.questProcessedDay === day) return;

  state.questProcessedDay = day;

  tickQuestDeadlines();
  addDailyQuests();

  saveGame();
}

// ===== 依頼の表示 =====

// 依頼1件を、短い文章にする（記録などに使う）
function questToText(quest) {
  return (
    "依頼「" +
    quest.name +
    "」（" +
    quest.category +
    "／ランク" +
    quest.rank +
    "／報酬" +
    quest.reward +
    "G／期間" +
    quest.durationTurns +
    "ターン／あと" +
    quest.deadlineTurns +
    "ターン）"
  );
}

// 推奨能力の表示（例：体力B、速さC）
function formatRecommendedAbilities(quest) {
  return (quest.recommendedAbilities || [])
    .map(function (ability) {
      const field = abilityFields.find(function (f) {
        return f.key === ability.key;
      });
      return (field ? field.label : ability.key) + ability.rank;
    })
    .join("、");
}

// タグの表示（例：東・竜・探検）
function formatQuestTags(quest) {
  if (!quest.tags) return "―";

  const parts = [quest.tags.area, quest.tags.target].concat(
    quest.tags.others || [],
  );

  const text = parts
    .filter(function (tag) {
      return !!tag;
    })
    .join("・");

  return text || "―";
}

// 依頼ストックを、表として表示する（営業結果の表と同じ summary-table を使う）
function renderQuestStock(container) {
  if (!container) return;

  container.replaceChildren();

  const stock = getQuestStock();

  if (stock.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = "現在、依頼はありません。";
    container.appendChild(empty);
    return;
  }

  const table = document.createElement("table");
  table.className = "summary-table";

  const addRow = function (cells, isHeader) {
    const tr = document.createElement("tr");
    cells.forEach(function (cell) {
      const el = document.createElement(isHeader ? "th" : "td");
      el.textContent = cell.text;
      if (cell.num) el.className = "num";
      tr.appendChild(el);
    });
    table.appendChild(tr);
  };

  addRow(
    [
      { text: "依頼名" },
      { text: "分類" },
      { text: "ランク" },
      { text: "報酬", num: true },
      { text: "期間" },
      { text: "期限" },
      { text: "推奨能力" },
      { text: "タグ" },
    ],
    true,
  );

  stock.forEach(function (quest) {
    addRow(
      [
        { text: quest.name },
        { text: quest.category },
        { text: quest.rank },
        { text: quest.reward + "G", num: true },
        { text: quest.durationTurns + "ターン" },
        {
          text:
            typeof quest.deadlineTurns === "number"
              ? "あと" + quest.deadlineTurns + "ターン"
              : "期限なし",
        },
        { text: formatRecommendedAbilities(quest) },
        { text: formatQuestTags(quest) },
      ],
      false,
    );
  });

  container.appendChild(table);
}
