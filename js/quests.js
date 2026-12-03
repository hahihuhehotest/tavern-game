// ===== このファイルについて =====
// 依頼（クエスト）の土台：依頼の生成、ランクと報酬の計算、
// ストックの管理（追加・期限）、依頼一覧の表示、
// 冒険者への紹介と受諾判定。
// 冒険の進行（日数経過・結果判定）は、まだここには無い（次の段階）。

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

// ===== 依頼の紹介・受諾判定（「⑭ 依頼の紹介・受諾判定」）=====
// 紹介は1回につき1件。断られたら同じ日にもう1件紹介できるが、
// 2回断られたら、その冒険者への紹介はその日は終わり。
// 冒険者は依頼を掛け持ちしない（受けたら、その日はもう紹介しない）。
// 願望・興味関心タグの一致加点は、冒険者データにタグがまだ無いので未実装。

// 冒険者ランク・依頼ランクの並び（強い順）
const QUEST_RANKS = ["S", "A", "B", "C", "D", "E", "F", "G"];

// 2つのランクの段差を返す
// 戻り値が正なら、冒険者ランクのほうが依頼ランクよりその段数だけ上（強い）
// 例：rankDifference("C", "D") = 1（冒険者が1段上）、rankDifference("E", "D") = -1（冒険者が1段下）
function rankDifference(adventurerRank, questRank) {
  return (
    QUEST_RANKS.indexOf(questRank) - QUEST_RANKS.indexOf(adventurerRank)
  );
}

// 冒険者の能力値（1〜10）を、能力ランク（S〜G）に直す
// 換算表は config の ABILITY_RANK_THRESHOLDS（仮置き）
function abilityValueToRank(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "G";

  for (const entry of ABILITY_RANK_THRESHOLDS) {
    if (value >= entry.min) return entry.rank;
  }

  return "G";
}

// 依頼の行き先の調査度（0〜100）を、受諾判定の4段階（高／普通／低／無）に直す
function getQuestSurveyBand(surveyLevel) {
  const level = typeof surveyLevel === "number" ? surveyLevel : 0;

  if (level >= QUEST_SURVEY_BANDS.high) return "高";
  if (level >= QUEST_SURVEY_BANDS.normal) return "普通";
  if (level >= QUEST_SURVEY_BANDS.low) return "低";
  return "無";
}

// 性格（行動志向×判断志向）と相性のいい依頼分類を返す
// 対応が無い組み合わせ（どちらかが「普通」など）は null
const QUEST_PERSONALITY_CATEGORIES = {
  "brave/intuition": "討伐",
  "cautious/intuition": "採取",
  "brave/deliberation": "調査",
  "cautious/deliberation": "研究",
};

function getPersonalityCategory(adventurer) {
  const personality = adventurer.personality || {};
  const key = personality.bravery + "/" + personality.judgment;
  return QUEST_PERSONALITY_CATEGORIES[key] || null;
}

// その日の、その冒険者の機嫌を返す（"good"／"normal"／"bad"）
// 来店時の評価（todaysDrinkOrders に保存してある evaluateMenu の結果）から決める：
//   好物 ＝ 平均が FAVORITE_AVERAGE 以上（dishFavorite／drinkFavorite）
//   両方とも好物 → "good"（ご機嫌）
//   両方とも注文しなかった（平均が ORDER_AVERAGE 未満）→ "bad"（不機嫌）
//   それ以外（片方だけ好物、注文はしたが好物ではない、など）→ "normal"
// todaysDrinkOrders は tavern.js の変数。営業が始まっていないときは "normal"。
function getTodaysMood(adventurerIndex) {
  if (typeof todaysDrinkOrders === "undefined") return "normal";

  const stored = todaysDrinkOrders[adventurerIndex];
  if (!stored || !stored.evaluation) return "normal";

  const evaluation = stored.evaluation;

  if (evaluation.dishFavorite && evaluation.drinkFavorite) return "good";
  if (!evaluation.dishOrdered && !evaluation.drinkOrdered) return "bad";
  return "normal";
}

// 機嫌の表示名
function getMoodLabel(mood) {
  if (mood === "good") return "ご機嫌";
  if (mood === "bad") return "不機嫌";
  return "普通";
}

// 受諾判定のポイントを計算する（「⑭」のポイント式）
// 戻り値：{ points, breakdown: [{ label, points }], impossible, reason, line, accept, mood }
// ランクが足りないときは impossible = true で、points は数えない
function calculateAcceptancePoints(adventurer, quest, mood) {
  const line =
    typeof QUEST_ACCEPTANCE_LINES[mood] === "number"
      ? QUEST_ACCEPTANCE_LINES[mood]
      : QUEST_ACCEPTANCE_LINES.normal;

  const breakdown = [];
  const add = function (label, pts) {
    breakdown.push({ label: label, points: pts });
    return pts;
  };

  // ランク：冒険者ランクが依頼ランクより低ければ受注不可
  // 同じか、1段上まで +1。それより上だと加点なし
  const diff = rankDifference(adventurer.rank, quest.rank);
  if (diff < 0) {
    return {
      points: 0,
      breakdown: breakdown,
      impossible: true,
      reason:
        "冒険者ランク（" +
        adventurer.rank +
        "）が、依頼ランク（" +
        quest.rank +
        "）より低い",
      line: line,
      accept: false,
      mood: mood,
    };
  }

  let points = 0;
  points += add(
    "ランク（冒険者" + adventurer.rank + "／依頼" + quest.rank + "）",
    diff <= 1 ? 1 : 0,
  );

  // 行動志向×難易度：勇敢↔高、普通↔普通、慎重↔低 が適合で +1
  const personality = adventurer.personality || {};
  const difficultyMatch = { brave: "高", normal: "普通", cautious: "低" };
  points += add(
    "行動志向×難易度（" + quest.difficulty + "）",
    difficultyMatch[personality.bravery] === quest.difficulty ? 1 : 0,
  );

  // 判断志向×情報度：直感は常に0、普通は 高+2／普通+1／低+1／無+0、
  // 熟考は 高+2／普通+2／低+0／無−1
  const band = getQuestSurveyBand(quest.surveyLevel);
  let surveyPoints = 0;
  if (personality.judgment === "normal") {
    surveyPoints = { 高: 2, 普通: 1, 低: 1, 無: 0 }[band];
  } else if (personality.judgment === "deliberation") {
    surveyPoints = { 高: 2, 普通: 2, 低: 0, 無: -1 }[band];
  }
  points += add("判断志向×情報度（" + band + "）", surveyPoints);

  // 性格×分類：性格の組み合わせに対応する分類なら +1
  const personalityCategory = getPersonalityCategory(adventurer);
  points += add(
    "性格×分類（" + quest.category + "）",
    personalityCategory !== null && personalityCategory === quest.category
      ? 1
      : 0,
  );

  // 能力×推奨能力：推奨ランクと2段差以内なら、1項目につき +1
  (quest.recommendedAbilities || []).forEach(function (recommended) {
    const field = abilityFields.find(function (f) {
      return f.key === recommended.key;
    });
    const label = field ? field.label : recommended.key;
    const value = adventurer.abilities
      ? adventurer.abilities[recommended.key]
      : undefined;
    const adventurerRank = abilityValueToRank(value);
    const abilityDiff = Math.abs(
      QUEST_RANKS.indexOf(adventurerRank) -
        QUEST_RANKS.indexOf(recommended.rank),
    );

    points += add(
      "能力×推奨能力（" +
        label +
        "：" +
        adventurerRank +
        "／推奨" +
        recommended.rank +
        "）",
      abilityDiff <= 2 ? 1 : 0,
    );
  });

  return {
    points: points,
    breakdown: breakdown,
    impossible: false,
    reason: "",
    line: line,
    accept: points >= line,
    mood: mood,
  };
}

// 受諾判定の内訳を、表示用の文章にする
function formatAcceptanceBreakdown(result) {
  const lines = result.breakdown.map(function (entry) {
    return (
      "・" +
      entry.label +
      "：" +
      (entry.points > 0 ? "+" + entry.points : String(entry.points)) +
      "点"
    );
  });

  lines.push(
    "合計 " +
      result.points +
      "点（受諾ライン " +
      result.line +
      "点、機嫌：" +
      getMoodLabel(result.mood) +
      "）",
  );

  return lines.join("\n");
}

// ===== 紹介の状態（その日だけ。保存しない）=====
// { 冒険者ID: { attempts: 断られた回数, accepted: 今日すでに受けたか } }
var todaysIntroductions = {};

function resetTodaysIntroductions() {
  todaysIntroductions = {};
}

function getIntroductionState(adventurerId) {
  if (!todaysIntroductions[adventurerId]) {
    todaysIntroductions[adventurerId] = { attempts: 0, accepted: false };
  }
  return todaysIntroductions[adventurerId];
}

// 冒険者が、進行中の依頼を持っているか
function isAdventurerOnQuest(adventurerId) {
  if (!state || !Array.isArray(state.activeQuests)) return false;

  return state.activeQuests.some(function (active) {
    return active.adventurerId === adventurerId;
  });
}

// 冒険者に依頼を紹介する
// 戻り値：{ ok, accepted, impossible, message, result（受諾判定）, quest }
// - ランク不足で受注できない依頼は「紹介できない」として返し、
//   紹介回数（attempts）は数えない（選ぶ前に分かることなので）
// - 受けた場合：ストックから消え、state.activeQuests に入る
//   （冒険の進行は次の段階。ここでは記録だけ）
function introduceQuest(adventurerIndex, questId) {
  const adventurer = adventurers[adventurerIndex];
  if (!adventurer) {
    return { ok: false, message: "冒険者がいません。" };
  }

  if (phase !== "tavern") {
    return { ok: false, message: "営業中ではありません。" };
  }

  const introState = getIntroductionState(adventurer.id);

  if (introState.accepted) {
    return {
      ok: false,
      message: adventurer.name + "は、今日はすでに依頼を受けています。",
    };
  }

  if (isAdventurerOnQuest(adventurer.id)) {
    return {
      ok: false,
      message: adventurer.name + "は、依頼を受けて冒険中です。",
    };
  }

  if (introState.attempts >= QUEST_INTRO_MAX_ATTEMPTS) {
    return {
      ok: false,
      message:
        adventurer.name +
        "には、今日はもう紹介できません（" +
        QUEST_INTRO_MAX_ATTEMPTS +
        "回断られました）。",
    };
  }

  const stock = getQuestStock();
  const stockIndex = stock.findIndex(function (quest) {
    return quest.id === questId;
  });

  if (stockIndex === -1) {
    return { ok: false, message: "その依頼は、もうありません。" };
  }

  const quest = stock[stockIndex];
  const mood = getTodaysMood(adventurerIndex);
  const result = calculateAcceptancePoints(adventurer, quest, mood);

  if (result.impossible) {
    addLog(
      day +
        "日目：" +
        adventurer.name +
        "に依頼「" +
        quest.name +
        "」は紹介できなかった（" +
        result.reason +
        "）。",
    );
    return {
      ok: false,
      impossible: true,
      message: "紹介できません：" + result.reason + "。",
      result: result,
      quest: quest,
    };
  }

  const breakdownText = formatAcceptanceBreakdown(result);

  if (result.accept) {
    stock.splice(stockIndex, 1);

    if (!Array.isArray(state.activeQuests)) state.activeQuests = [];
    state.activeQuests.push({
      questId: quest.id,
      quest: quest,
      adventurerId: adventurer.id,
      startDay: day,
      remainingTurns: quest.durationTurns,
    });

    introState.accepted = true;
    saveGame();

    addLog(
      day +
        "日目：" +
        adventurer.name +
        "が依頼「" +
        quest.name +
        "」を受けた（期間" +
        quest.durationTurns +
        "ターン、報酬" +
        quest.reward +
        "G）。受諾判定：" +
        result.points +
        "点／ライン" +
        result.line +
        "点。",
    );

    return {
      ok: true,
      accepted: true,
      message:
        adventurer.name +
        "は、依頼「" +
        quest.name +
        "」を受けた！\n" +
        breakdownText,
      result: result,
      quest: quest,
    };
  }

  introState.attempts++;

  addLog(
    day +
      "日目：" +
      adventurer.name +
      "は依頼「" +
      quest.name +
      "」を断った。受諾判定：" +
      result.points +
      "点／ライン" +
      result.line +
      "点（今日の紹介はあと" +
      (QUEST_INTRO_MAX_ATTEMPTS - introState.attempts) +
      "回）。",
  );

  return {
    ok: true,
    accepted: false,
    message:
      adventurer.name +
      "は、依頼「" +
      quest.name +
      "」を断った。\n" +
      breakdownText +
      "\n（今日の紹介はあと" +
      (QUEST_INTRO_MAX_ATTEMPTS - introState.attempts) +
      "回）",
    result: result,
    quest: quest,
  };
}
