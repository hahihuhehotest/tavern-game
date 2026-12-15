// ===== このファイルについて =====
// 依頼（クエスト）の土台：依頼の生成、ランクと報酬の計算、
// ストックの管理（追加・期限）、依頼一覧の表示、
// 冒険者への紹介と受諾判定、冒険の進行（日数経過・中間イベント・
// 最終結果の判定と支払い、冒険者ランクの上昇）。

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
const QUEST_PLACES = ["霧の谷", "洞窟", "湖", "深い森", "風の原", "巨岩の丘"];

// 分類ごとに対象タグの候補（null は「対象なし」）
// 竜はここには含めず、その地方の情報度が足りるときだけ、生成時に討伐の候補へ加える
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
  "賞金首",
  "慈善",
  "特産品",
  "探検",
  "絶景",
  "新発見",
];

// 依頼の地方（地方データが読み込めていないときの代用の一覧。
// 実際の生成では、解放済みの地方だけから選ぶ＝getQuestAreaPool）
const QUEST_AREAS = ["東", "西", "南", "北", "中央"];

// 依頼の行き先にできる地方の一覧を返す
// 未解放の地方には依頼は届かないので、解放済みの地方だけにする
// （regions.js の getUnlockedAreas。取れなければ従来の一覧で代用）
function getQuestAreaPool() {
  if (typeof getUnlockedAreas === "function") {
    const unlocked = getUnlockedAreas();
    if (unlocked.length > 0) return unlocked;
  }

  return QUEST_AREAS;
}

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

// ===== 依頼ランクの上限 =====
// 届く依頼のランクには上限があり、「評判による上限」と
// 「その地方の開拓度による上限」の低い方で決まる（段階表は config）。
// 評判が高くても、その地域の調査が進んでいなければ危険な依頼は来ないし、
// 地域の調査が進んでいても、評判が低い店に格の高い依頼は頼まれない。

// 段階表（{ min, rank } の並び）から、値に対応する上限ランクを返す
function questRankCapFromTable(table, value) {
  let cap = table[0].rank;

  table.forEach(function (entry) {
    if (value >= entry.min) cap = entry.rank;
  });

  return cap;
}

// その地方に届く依頼のランク上限を返す
// QUEST_RANKS は強い順（S→G）なので、添字の大きい方（弱い方）が上限になる
function getQuestRankCap(area) {
  const byReputation = questRankCapFromTable(
    QUEST_RANK_CAP_BY_REPUTATION,
    Math.max(0, reputation),
  );
  const byDevelopment = questRankCapFromTable(
    QUEST_RANK_CAP_BY_DEVELOPMENT,
    getDevelopmentRate(area),
  );

  return QUEST_RANKS[
    Math.max(QUEST_RANKS.indexOf(byReputation), QUEST_RANKS.indexOf(byDevelopment))
  ];
}

// 依頼のランクが、その地方の上限を超えているかを返す
function exceedsQuestRankCap(quest) {
  const cap = getQuestRankCap(quest.tags.area);
  return QUEST_RANKS.indexOf(quest.rank) < QUEST_RANKS.indexOf(cap);
}

// 依頼を1件作る（ID はまだ振らない）
// 地方を先に決めるのは、対象の候補（竜）とランク上限が地方で決まるため。
function buildQuestOnce() {
  const category = pickQuestCategory();

  const area = pickRandom(getQuestAreaPool());

  // 対象タグ：分類ごとの候補から選ぶ。竜は、その地方の情報度が
  // DRAGON_QUEST_MIN_AREA_INFO 以上のときだけ討伐の候補に入る
  const targetPool = QUEST_TARGET_POOLS[category].slice();
  if (
    category === "討伐" &&
    getRegionProgress(area).info >= DRAGON_QUEST_MIN_AREA_INFO
  ) {
    targetPool.push("竜");
  }
  const target = pickRandom(targetPool);

  const quest = {
    id: null,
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
    evalType: null,
  };

  quest.rank = calculateQuestRank(quest);
  quest.reward = calculateQuestReward(quest);
  quest.evalType = getQuestEvalType(quest);

  return quest;
}

// 依頼を1件作る（ID は state.questCounter の連番）
// ランクが上限を超えたら捨てて作り直し、上限回数まで繰り返しても
// 上限以下にならなければ、安全な低ランク依頼（ランクF）で代える。
// 保証用の低ランク依頼（generateQuestWithRank）は、この上限の対象外
// （F・G はどの上限でも常に範囲内）。
function generateQuest() {
  for (let attempt = 0; attempt < QUEST_RANK_CAP_RETRIES; attempt++) {
    const quest = buildQuestOnce();

    if (!exceedsQuestRankCap(quest)) {
      quest.id = "q" + (state ? ++state.questCounter : 0);
      return quest;
    }
  }

  return generateQuestWithRank("F");
}

// 今日新しく届く依頼を作る（まだストックに入れない）
// 件数は評判が高いほど上限（QUEST_NEW_PER_TURN_MAX）に近づく：
//   追加の1件ごとに、確率 min(1, 評判 / QUEST_NEW_CHANCE_DIVISOR) で成功したら +1 件（仮の目安）
// ストックの空きが足りなければ、その分だけ少なく作る
function generateDailyQuests() {
  let count = QUEST_NEW_PER_TURN_MIN;

  const chance = Math.min(1, Math.max(0, reputation / QUEST_NEW_CHANCE_DIVISOR));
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

// ===== 低ランクの依頼の保証 =====
// 届く依頼のランクは偏りやすく、そのままだとランクの低い冒険者が
// 受けられる依頼がほとんど無くなる。そこで、ストックには
// QUEST_GUARANTEED_RANKS のランクの依頼を最低1件ずつ置いておく。
// 保証ぶんはストック上限（QUEST_STOCK_MAX）の枠の外で、上限に達していても加える
// （通常の追加は、generateDailyQuests の中で上限を守る）。
// 期限切れや受諾で無くなったら、翌日の processDailyQuests で補充される。

// 合計点が targetPoints（0 か 1）になるように狙って、依頼を1件作る
// 点数になる要素（難易度・期間6ターン以上・推奨能力のランクB／C・対象タグの
// 大型／竜）は抑え、targetPoints が 1 のときは出どころをちょうど1つだけ作る。
// ID はまだ振らない（振るのは generateQuestWithRank）。
function buildLowRankQuest(targetPoints) {
  const category = pickQuestCategory();

  // 対象タグ：点数にならないものだけ（大型は +1、竜は +2 になるので入れない）
  const targetPool = QUEST_TARGET_POOLS[category].filter(function (target) {
    return target !== "大型" && target !== "竜";
  });
  const target = pickRandom(targetPool);

  const area = pickRandom(getQuestAreaPool());

  let difficulty = "低";
  let durationTurns = questRandomInt(3, 5);

  // 推奨能力：ランク D・E だけなら点数にならない
  const recommendedAbilities = buildRecommendedAbilities().map(
    function (ability) {
      return {
        key: ability.key,
        rank:
          ability.rank === "B" || ability.rank === "C"
            ? pickRandom(["D", "E"])
            : ability.rank,
      };
    },
  );

  if (targetPoints === 1) {
    // 点数の出どころを、ちょうど1つだけ作る
    const source = pickRandom(["difficulty", "duration", "ability"]);

    if (source === "difficulty") {
      difficulty = "普通";
    } else if (source === "duration") {
      durationTurns = questRandomInt(6, 8);
    } else if (recommendedAbilities.length > 0) {
      recommendedAbilities[0].rank = pickRandom(["B", "C"]);
    } else {
      difficulty = "普通";
    }
  }

  const quest = {
    id: null,
    name: buildQuestName(category, target, area),
    client: pickRandom(Object.keys(QUEST_CLIENT_BONUS)),
    category: category,
    difficulty: difficulty,
    durationTurns: durationTurns,
    deadlineTurns: questRandomInt(3, 7),
    recommendedAbilities: recommendedAbilities,
    tags: {
      area: area,
      target: target,
      others: buildNatureTags(),
    },
    surveyLevel: questRandomInt(0, 100),
    rank: null,
    reward: 0,
    evalType: null,
  };

  quest.rank = calculateQuestRank(quest);
  quest.reward = calculateQuestReward(quest);
  quest.evalType = getQuestEvalType(quest);

  return quest;
}

// 指定したランク（"F" は1点、"G" は0点）の依頼を1件作る
// 狙って作った依頼の計算ランクが合わなければ作り直し、
// それでも合わなければ固定の安全な組み合わせ（難易度だけを変える）で作る
function generateQuestWithRank(targetRank) {
  const targetPoints = targetRank === "F" ? 1 : 0;

  for (
    let attempt = 0;
    attempt < QUEST_GUARANTEED_RANK_RETRIES;
    attempt++
  ) {
    const quest = buildLowRankQuest(targetPoints);

    if (quest.rank === targetRank) {
      quest.id = "q" + (state ? ++state.questCounter : 0);
      return quest;
    }
  }

  // 最後の手段：0点の依頼を作り、F が要るときは難易度「普通」で1点にする
  const quest = buildLowRankQuest(0);
  if (targetRank === "F") {
    quest.difficulty = "普通";
  }
  quest.rank = calculateQuestRank(quest);
  quest.reward = calculateQuestReward(quest);
  quest.evalType = getQuestEvalType(quest);
  quest.id = "q" + (state ? ++state.questCounter : 0);

  return quest;
}

// 保証対象のランクの依頼がストックに無ければ、1件ずつ補充する
// 補充した依頼を返す（記録は通常の追加と同じ文にする）
function ensureGuaranteedLowRankQuests() {
  if (!state) return [];

  const added = [];

  QUEST_GUARANTEED_RANKS.forEach(function (rank) {
    const exists = getQuestStock().some(function (quest) {
      return quest.rank === rank;
    });
    if (exists) return;

    const quest = generateQuestWithRank(rank);
    state.questStock.push(quest);
    added.push(quest);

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

  return added;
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
  const addedDaily = addDailyQuests();

  // 低ランクの依頼の保証（ストック上限の枠の外で補充する）
  const addedGuaranteed = ensureGuaranteedLowRankQuests();

  // 新しい依頼が届いたら、テロップで知らせる
  const addedCount = addedDaily.length + addedGuaranteed.length;
  if (addedCount > 0) {
    pushTelop("新しい依頼が" + addedCount + "件追加された");
  }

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

// タグの表示（1タグ1行。例：東\n竜\n探検）
function formatQuestTags(quest) {
  if (!quest.tags) return "―";

  const parts = [quest.tags.area, quest.tags.target].concat(
    quest.tags.others || [],
  );

  const text = parts
    .filter(function (tag) {
      return !!tag;
    })
    .join("\n");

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
      // 改行を含むセル（タグなど）は、1行ずつ <br> 区切りで表示する
      String(cell.text)
        .split("\n")
        .forEach(function (line, lineIndex) {
          if (lineIndex > 0) el.appendChild(document.createElement("br"));
          el.appendChild(document.createTextNode(line));
        });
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
      { text: "期間", num: true },
      { text: "期限", num: true },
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
        { text: String(quest.reward), num: true },
        { text: String(quest.durationTurns), num: true },
        {
          text:
            typeof quest.deadlineTurns === "number"
              ? String(quest.deadlineTurns)
              : "期限なし",
          num: true,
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
// 紹介は1回につき1件。紹介の回数上限は QUEST_INTRO_MAX_ATTEMPTS
// （2026-12-08 の「やりとり3択化」で1回になった。tavern.js の
// 1日1アクション消費とも連動する）。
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

// ===== 冒険者の実績とランク =====
// 実績は state.adventurerProgress[冒険者ID] に保存する：
//   rank           ：ランクアップ後の今のランク（null はマスターデータのランクのまま）
//   successesAtRank：今のランクと同じランクの依頼を成功した回数（ランクアップの進み具合）
//   totalSuccess   ：成功した依頼の累計
//   totalAccepted  ：受けた依頼の累計
//   awayUntilDay   ：この日までは依頼の都合で来店しない（帰還した日を含む）

// 冒険者の実績を返す（なければ初期値で作る）
function getAdventurerProgress(adventurerId) {
  if (!state) return null;

  if (!isPlainObject(state.adventurerProgress)) {
    state.adventurerProgress = {};
  }

  if (!isPlainObject(state.adventurerProgress[adventurerId])) {
    state.adventurerProgress[adventurerId] = {
      rank: null,
      successesAtRank: 0,
      totalSuccess: 0,
      totalAccepted: 0,
      awayUntilDay: 0,
    };
  }

  return state.adventurerProgress[adventurerId];
}

// 冒険者の今のランクを返す
// ランクアップで実績にランクが入っていればそちら、なければマスターデータの rank
function getAdventurerRank(adventurer) {
  if (!adventurer) return "G";

  if (state && isPlainObject(state.adventurerProgress)) {
    const progress = state.adventurerProgress[adventurer.id];
    if (
      progress &&
      typeof progress.rank === "string" &&
      QUEST_RANKS.includes(progress.rank)
    ) {
      return progress.rank;
    }
  }

  return adventurer.rank;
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
// 装飾品の moodSave：両方とも注文しなかった場合でも、確率で不機嫌にならず
// "normal" 扱いになる【仮置き】。抽選は、その冒険者のその日1回だけ行い、
// 結果は来店時の記録（stored.moodSaved）に保存して使い回す
// （ペアイベントや、情報交換・斡旋の制限判定と矛盾しないようにするため）。
// todaysDrinkOrders は営業開始のたびに作り直されるので、記録も日ごとに消える。
function getTodaysMood(adventurerIndex) {
  if (typeof todaysDrinkOrders === "undefined") return "normal";

  const stored = todaysDrinkOrders[adventurerIndex];
  if (!stored || !stored.evaluation) return "normal";

  const evaluation = stored.evaluation;

  if (evaluation.dishFavorite && evaluation.drinkFavorite) return "good";
  if (!evaluation.dishOrdered && !evaluation.drinkOrdered) {
    const saveChance =
      typeof getDecorationEffectValue === "function"
        ? getDecorationEffectValue("moodSave")
        : 0;

    if (saveChance > 0) {
      if (typeof stored.moodSaved !== "boolean") {
        stored.moodSaved = Math.random() < saveChance;
      }
      if (stored.moodSaved) return "normal";
    }

    return "bad";
  }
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
  // （冒険者ランクは、ランクアップを反映した今のランクで見る）
  const adventurerRank = getAdventurerRank(adventurer);
  const diff = rankDifference(adventurerRank, quest.rank);
  if (diff < 0) {
    return {
      points: 0,
      breakdown: breakdown,
      impossible: true,
      reason:
        "冒険者ランク（" +
        adventurerRank +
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
    "ランク（冒険者" + adventurerRank + "／依頼" + quest.rank + "）",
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

// 依頼を断られたときの「お土産」：その依頼の推奨能力の中で
// 最も不足していた能力が、段階名（低／中／高）の分かる段階（判明段階1）まで判明する。
// 「俺の体力じゃ厳しそうだ」と断られ方から、力量がうかがえる、という扱い。
// すでに段階名以上が判明している能力は飛ばして次点の能力にし、
// 対象が無ければ通常の好み開示（出した料理・飲み物に紐づくもの）にフォールバックする。
// servedMenu は、フォールバックの材料にする「今日出した料理・飲み物」の上書き。
// 省略したときは来店時の記録（todaysDrinkOrders）から取る（営業中の従来動作）。
// null を渡すと、フォールバックしない（朝の広場では料理・飲み物を出していないため）
// 戻り値：表示・記録用の1文（何も判明しなければ null）
function revealFromDeclinedQuest(adventurer, quest, servedMenu) {
  const recommended = Array.isArray(quest.recommendedAbilities)
    ? quest.recommendedAbilities
    : [];

  // 不足の大きい順に並べる（不足＝能力ランクが推奨ランクより何段下か。
  // QUEST_RANKS は強い順なので、添字は弱いほど大きい。
  // 同点なら、推奨能力の並び順で先のものを優先する）
  const candidates = recommended
    .map(function (rec, order) {
      const value = adventurer.abilities
        ? adventurer.abilities[rec.key]
        : undefined;
      const gap =
        QUEST_RANKS.indexOf(abilityValueToRank(value)) -
        QUEST_RANKS.indexOf(rec.rank);
      return { key: rec.key, gap: gap, order: order };
    })
    .sort(function (a, b) {
      return b.gap - a.gap || a.order - b.order;
    });

  for (let i = 0; i < candidates.length; i++) {
    const field = abilityFields.find(function (f) {
      return f.key === candidates[i].key;
    });
    if (!field) continue;

    const stage =
      knowledge[adventurer.id] &&
      typeof knowledge[adventurer.id][field.key] === "number"
        ? knowledge[adventurer.id][field.key]
        : 0;

    // 段階名が分かる段階（1）に達していない能力だけが対象
    if (stage < 1) {
      return "断られてしまったが、" + advanceField(adventurer, field, 1);
    }
  }

  // フォールバック：通常の好み開示（今日出して注文された料理・飲み物に紐づく項目）
  // servedMenu が null のとき（朝の広場）は、出した料理・飲み物が無いので行わない
  let stored = null;

  if (servedMenu !== undefined) {
    stored = servedMenu;
  } else if (typeof todaysDrinkOrders !== "undefined") {
    const index = adventurers.indexOf(adventurer);
    stored = index >= 0 ? todaysDrinkOrders[index] : null;
  }

  if (stored && stored.evaluation) {
    const hint = discoverPreference(
      adventurer,
      { dish: stored.dish, drink: stored.drink },
      stored.evaluation,
    );

    if (hint) {
      return "断られてしまったが、" + hint.summary;
    }
  }

  return null;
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
//   （冒険の進行は processActiveQuests() が担当する）
// options（朝の広場から呼ぶときだけ使う。省略時は営業中の従来動作）：
//   allowedPhases：紹介できるフェイズの一覧（既定は ["tavern"]）
//   mood：機嫌の上書き（広場は料理・飲み物を出していないので "normal"）
//   introState：紹介の状態（attempts／accepted）の上書き。
//               広場は夜のやりとりと別枠なので、広場専用の状態を渡す
//   servedMenu：断られたときの好み開示フォールバックの材料。
//               広場は null（フォールバックしない）
function introduceQuest(adventurerIndex, questId, options) {
  options = options || {};

  const adventurer = adventurers[adventurerIndex];
  if (!adventurer) {
    return { ok: false, message: "冒険者がいません。" };
  }

  const allowedPhases = options.allowedPhases || ["tavern"];
  if (!allowedPhases.includes(phase)) {
    return { ok: false, message: "営業中ではありません。" };
  }

  // 機嫌が悪い冒険者には、依頼を紹介できない
  // （広場では機嫌を "normal" として扱うので、この制限はかからない）
  const mood =
    typeof options.mood === "string"
      ? options.mood
      : getTodaysMood(adventurerIndex);

  if (mood === "bad") {
    return {
      ok: false,
      message: adventurer.name + "は機嫌が悪く、依頼を紹介できそうにない。",
    };
  }

  const introState = options.introState || getIntroductionState(adventurer.id);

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
      roadPoints: 0,
      infoPoints: 0,
      intermediateEvents: 0,
    });

    // 受けた件数を、冒険者の実績に数える
    const progress = getAdventurerProgress(adventurer.id);
    if (progress) progress.totalAccepted++;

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

  // 断られても、最も不足していた能力の力量がうかがえる（能力の範囲開示。
  // 対象が無ければ好み開示。revealFromDeclinedQuest を参照）
  const revealText = revealFromDeclinedQuest(
    adventurer,
    quest,
    options.servedMenu,
  );

  const remainingAttempts = QUEST_INTRO_MAX_ATTEMPTS - introState.attempts;
  const attemptsNote =
    remainingAttempts > 0
      ? "（今日の紹介はあと" + remainingAttempts + "回）"
      : "（今日の紹介はこれで終わり）";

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
      "点" +
      attemptsNote +
      "。" +
      (revealText ? " " + revealText : ""),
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
      "\n" +
      attemptsNote +
      (revealText ? "\n" + revealText : ""),
    result: result,
    quest: quest,
  };
}

// ===== 冒険の進行（「⑬ 依頼の進行・道中イベント・報酬評価」）=====
// 受けた依頼は、1日に1ターンずつ進む。処理のタイミングは依頼の追加と同じ
// 「朝の行動が終わって、営業準備へ進むとき」で、順番は
// 1. processDailyQuests()（依頼の期限・追加）
// 2. processActiveQuests()（冒険の進行）
// の順に呼ぶ（morning.js／dishes.js の4か所）。
// 進行中の冒険者は来店しない。結果が出た日も帰還直後として来店せず、
// 翌日からまた来店する（awayUntilDay に結果が出た日を入れておく）。

// 進行中の依頼の一覧を返す（state がまだ無いときは空）
function getActiveQuests() {
if (!state ||!Array.isArray(state.activeQuests)) return [];
return state.activeQuests;
}

// 依頼の評価タイプを返す（"goal"：目的達成型／"road"：道中評価型）
// 調査の依頼と、「探検」「新発見」のタグが付いた依頼が道中評価型。
// 依頼に evalType が入っていればそれを使い、無いもの（古い依頼）はその場で判定する
function getQuestEvalType(quest) {
if (!quest) return "goal";
if (quest.evalType === "road" || quest.evalType === "goal") {
return quest.evalType;
}

if (quest.category === "調査") return "road";

const others = quest.tags && Array.isArray(quest.tags.others)
? quest.tags.others
: [];
if (others.includes("探検") || others.includes("新発見")) return "road";

return "goal";
}

// 冒険者が今日は来店しない状態か（冒険中、または帰還した日）
// 実績の記録は作らない（読むだけ）
function isAdventurerAway(adventurerId) {
if (isAdventurerOnQuest(adventurerId)) return true;

if (!state ||!isPlainObject(state.adventurerProgress)) return false;

const progress = state.adventurerProgress[adventurerId];
return!!(
progress &&
typeof progress.awayUntilDay === "number" &&
progress.awayUntilDay >= day
);
}

// 中間イベントの結果を1つ選ぶ（config の QUEST_EVENT_OUTCOMES の割合で）
function rollQuestEventOutcome() {
const total = QUEST_EVENT_OUTCOMES.reduce(function (sum, entry) {
return sum + entry.rate;
}, 0);

let roll = Math.random() * total;

for (const entry of QUEST_EVENT_OUTCOMES) {
roll -= entry.rate;
if (roll < 0) return entry;
}

return QUEST_EVENT_OUTCOMES[QUEST_EVENT_OUTCOMES.length - 1];
}

// 中間イベントの短い文（分類ごと。無い分類は「共通」）
const QUEST_EVENT_TEXTS = {
討伐: {
great: ["群れの頭目を仕留めたそうだ", "思わぬ強敵を退けたそうだ"],
success: ["小型モンスターを何体か退治したそうだ", "街道の安全を確保したそうだ"],
none: ["魔物の気配はあったが、遭遇しなかったそうだ", "足跡を追ったが、見失ったそうだ"],
},
採取: {
great: ["貴重な素材の群生地を見つけたそうだ", "狙いの素材を大量に集めたそうだ"],
success: ["狙いの素材をいくつか集めたそうだ", "採取のついでに珍しい素材も手に入れたそうだ"],
none: ["狙いの素材は、まだ見つかっていないそうだ", "天候が悪く、採取は進まなかったそうだ"],
},
調査: {
great: ["重要な手がかりをつかんだそうだ", "誰も知らない場所を見つけたそうだ"],
success: ["周辺の様子を詳しく調べてきたそうだ", "道中の記録をしっかり残したそうだ"],
none: ["手がかりは少なく、調査は進まなかったそうだ", "道に迷って、時間を取られたそうだ"],
},
研究: {
great: ["研究が大きく進む発見があったそうだ", "新しい説を裏付ける材料が集まったそうだ"],
success: ["研究の材料が着実に集まったそうだ", "現地でしか分からないことが分かったそうだ"],
none: ["研究は足踏み状態だそうだ", "材料が足りず、調べ直しになったそうだ"],
},
共通: {
great: ["道中で大きな成果を上げたそうだ"],
success: ["道中で着実に成果を上げたそうだ"],
none: ["道中は特に何もなかったそうだ"],
},
};

function getQuestEventText(category, result) {
const byCategory = QUEST_EVENT_TEXTS[category] || QUEST_EVENT_TEXTS["共通"];
const texts = byCategory[result] || QUEST_EVENT_TEXTS["共通"][result];
return pickRandom(texts);
}

// 最終結果の成功率（％）を計算する
// 基本値 ＋（冒険者ランクが依頼ランクより上の段数 × 10）
// ＋（推奨能力と1段差以内だった項目数 × 5）
// を 5〜95％ に収める。推奨能力の判定には受諾判定と同じ換算（abilityValueToRank）を使う
// 装飾品の abilityBoost は、この解決判定でのみ能力値に加算する【仮置き】
// （受諾判定の calculateAcceptancePoints や、画面の表示には効かせない）
function calculateQuestSuccessChance(adventurer, quest) {
let chance = QUEST_SUCCESS_BASE_CHANCE;

const diff = rankDifference(getAdventurerRank(adventurer), quest.rank);
chance += diff * QUEST_SUCCESS_PER_RANK_STEP;

(quest.recommendedAbilities || []).forEach(function (recommended) {
const rawValue = adventurer.abilities
? adventurer.abilities[recommended.key]
: undefined;
const value =
typeof rawValue === "number" &&
typeof getDecorationAbilityBoost === "function"
? rawValue + getDecorationAbilityBoost(recommended.key)
: rawValue;
const adventurerAbilityRank = abilityValueToRank(value);
const abilityDiff = Math.abs(
QUEST_RANKS.indexOf(adventurerAbilityRank) -
QUEST_RANKS.indexOf(recommended.rank),
);

if (abilityDiff <= 1) chance += QUEST_SUCCESS_PER_ABILITY_MATCH;
});

return Math.min(
QUEST_SUCCESS_MAX_CHANCE,
Math.max(QUEST_SUCCESS_MIN_CHANCE, chance),
);
}

// 依頼の最終結果を判定し、支払いとランク処理を行う
// 戻り値：{ result: "great"|"success"|"failed", payment, reputationGain }
// activeQuests からの取り除きは、呼び出し側（processActiveQuests）が行う
function resolveQuest(active) {
const quest = active.quest;
const adventurer = adventurers.find(function (a) {
return a.id === active.adventurerId;
});
const adventurerName = adventurer? adventurer.name: active.adventurerId;
const progress = getAdventurerProgress(active.adventurerId);
const roadPoints = typeof active.roadPoints === "number"? active.roadPoints: 0;
const roadBonus = roadPoints * QUEST_ROAD_POINT_GOLD;

// 成功判定（冒険者データが無い異常時は、未達成として扱う）
let result = "failed";
let chance = null;
let roll = null;

if (adventurer) {
chance = calculateQuestSuccessChance(adventurer, quest);
roll = Math.random() * 100;

if (roll < chance) {
result = roll < chance * QUEST_GREAT_CHANCE_RATIO? "great": "success";
}

// 道中評価型は、成功したうえで道中評価が十分なら大成功に格上げする
if (
result === "success" &&
getQuestEvalType(quest) === "road" &&
roadPoints >= QUEST_ROAD_GREAT_THRESHOLD
) {
result = "great";
}
}

// 支払い：成功・大成功なら依頼報酬＋道中追加報酬、未達成なら道中追加報酬のみ
// 装飾品の questRewardBonus は、依頼報酬の部分にだけ乗算する【仮置き】
const rewardBonusRate =
typeof getDecorationEffectValue === "function"
? getDecorationEffectValue("questRewardBonus")
: 0;
const effectiveReward =
result === "failed"
? 0
: Math.round(quest.reward * (1 + rewardBonusRate));
const payment = result === "failed"? roadBonus: effectiveReward + roadBonus;
money += payment;

// 店の評判：成功で依頼ランクに応じた値、大成功でその1.5倍（端数切り上げ）上がる。
// 未達成では変わらない（config.js の QUEST_REPUTATION_BY_RANK）
const reputationGain =
result === "failed"
? 0
: Math.ceil(
(QUEST_REPUTATION_BY_RANK[quest.rank] || 0) *
(result === "great"? QUEST_GREAT_REPUTATION_MULTIPLIER: 1),
);
reputation += reputationGain;

// 実績とランク
// 成功・大成功：成功数を数え、今のランクと同じランクの依頼なら
// ランクアップの進み具合も進める。QUEST_RANK_UP_SUCCESSES 回で1段上昇（上限は S）。
// 未達成：ランクも進み具合も変えない（仕様に明記が無いので、据え置きにした）
let rankUpMessage = null;

if (adventurer && result!== "failed" && progress) {
progress.totalSuccess++;

const currentRank = getAdventurerRank(adventurer);

if (quest.rank === currentRank) {
progress.successesAtRank++;

if (progress.successesAtRank >= QUEST_RANK_UP_SUCCESSES) {
const rankIndex = QUEST_RANKS.indexOf(currentRank);

if (rankIndex > 0) {
progress.rank = QUEST_RANKS[rankIndex - 1];
progress.successesAtRank = 0;
rankUpMessage =
adventurerName +
"の冒険者ランクが " +
currentRank +
" から " +
progress.rank +
" に上がった！";
}
}
}
}

// 店主との友好度：成功・大成功で上がる（未達成では上がらない。下がることもない）
if (adventurer && result!== "failed") {
addFriendship(
active.adventurerId,
result === "great"
? FRIENDSHIP_GAIN_QUEST_GREAT
: FRIENDSHIP_GAIN_QUEST_SUCCESS,
);
}

// 冒険者の手土産：達成時（成功・大成功）、友好度に応じた確率で
// 装飾品をもらうことがある（decorations.js。記録とテロップで知らせる）
if (
adventurer &&
result!== "failed" &&
typeof maybeGiveDecorationGift === "function"
) {
maybeGiveDecorationGift(adventurer);
}

// 帰還した日は来店しない（翌日から来店する）
if (progress) {
progress.awayUntilDay = day;
}

const resultLabel =
result === "great"? "大成功": result === "success"? "成功": "未達成";

addLog(
day +
"日目：" +
adventurerName +
"が依頼「" +
quest.name +
"」を終えて戻ってきた。結果：" +
resultLabel +
(chance!== null
? "（成功率" + chance + "％、判定" + Math.floor(roll) + "）"
: "") +
"。支払い " +
payment +
"G（" +
(result === "failed"
? "道中評価 " + roadPoints + "点ぶんのみ"
: "依頼報酬 " +
effectiveReward +
"G" +
(rewardBonusRate > 0? "（装飾品の効果で増額）": "") +
"＋道中評価 " +
roadPoints +
"点ぶん " +
roadBonus +
"G") +
"）。" +
(reputationGain > 0
? "店の評判が上がった。（評判 +" + reputationGain + "）"
: ""),
);

if (rankUpMessage) {
addLog(day + "日目：" + rankUpMessage);
}

// 地方の情報・調査も進む（第4段階：regions.js）
applyQuestResolutionRegionGains(quest, result);

saveGame();

return { result: result, payment: payment, reputationGain: reputationGain};
}

// ===== 中間イベントの「その頃」シーン（その日だけ。保存しない）=====
// 冒険中の中間イベントは、記録に残すだけでなく、営業準備の画面にも
// 「その頃、○○は……」という場面として出す（renderRoadEventScenes）。
// その日の分だけを貯め、翌日の進行処理で空に戻す。
var todaysRoadEventScenes = [];

// 進行中の依頼を、1日ぶん進める（1日に1回だけ）
// 残りターンを1減らし、経過ターンが偶数で最終ターンでなければ中間イベントの判定、
// 残りターンが0になったら最終結果の判定をする
function processActiveQuests() {
if (!state) return;
if (state.adventureProcessedDay === day) return;

state.adventureProcessedDay = day;

// 「その頃」シーンは、その日の分だけを持つ
todaysRoadEventScenes = [];

const stillActive = [];

getActiveQuests().forEach(function (active) {
// 古いセーブの進行中依頼には無い項目を、初期値で補う
if (typeof active.remainingTurns!== "number") {
active.remainingTurns = active.quest? active.quest.durationTurns: 0;
}
if (typeof active.roadPoints!== "number") active.roadPoints = 0;
if (typeof active.infoPoints!== "number") active.infoPoints = 0;
if (typeof active.intermediateEvents!== "number") {
active.intermediateEvents = 0;
}

active.remainingTurns--;

if (active.remainingTurns > 0) {
// 中間イベント：経過ターンが偶数のときだけ判定し、最大で QUEST_EVENT_MAX 回まで
const elapsedTurns = active.quest.durationTurns - active.remainingTurns;

if (
elapsedTurns % 2 === 0 &&
active.intermediateEvents < QUEST_EVENT_MAX &&
Math.random() < QUEST_EVENT_CHANCE
) {
active.intermediateEvents++;

const outcome = rollQuestEventOutcome();
active.roadPoints += outcome.points;
active.infoPoints += outcome.points;

// 地域限定イベント（region-events.js）：行き先地域が一致し、発生条件を
// 満たし、未入手のものは、通常イベントより重み付けで優先される。
// 選ばれた場合は通常イベントの効果（道中評価・地方の調査）も従来どおり
// 付いたうえで、限定イベントの文章と報酬入手が加わる（置き換えではない）
const regionEvent =
typeof chooseRegionEventForQuest === "function"
? chooseRegionEventForQuest(active.quest)
: null;
const regionEventMaster = regionEvent
? grantRegionEventReward(regionEvent)
: null;
const regionEventText =
regionEvent && regionEventMaster
? regionEvent.text +
"（" +
formatRegionEventRewardText(regionEvent) +
"）"
: "";

if (regionEventText && typeof pushTelop === "function") {
pushTelop(formatRegionEventRewardText(regionEvent));
}

// 地方の調査も少し進む（第4段階：regions.js）
const regionGainText = applyQuestEventRegionGains(active.quest, outcome);

const adventurer = adventurers.find(function (a) {
return a.id === active.adventurerId;
});

const eventText =
getQuestEventText(active.quest.category, outcome.result) +
(regionEventText ? "\n" + regionEventText : "");

addLog(
day +
"日目：冒険中の" +
(adventurer? adventurer.name: active.adventurerId) +
"（依頼「" +
active.quest.name +
"」）：" +
eventText +
"（中間イベント：" +
outcome.label +
"、道中評価 +" +
outcome.points +
"点、合計 " +
active.roadPoints +
"点）" +
(regionGainText? " " + regionGainText: ""),
);

// 「その頃」シーンとして、営業準備の画面にも出す（renderRoadEventScenes）
todaysRoadEventScenes.push({
day: day,
text:
"その頃、" +
(adventurer? adventurer.name: active.adventurerId) +
"は……\n" +
eventText +
"（" +
outcome.label +
"）",
});
}

stillActive.push(active);
} else {
// 最終ターン：結果を判定する（stillActive に入れないことで一覧から外れる）
const outcome = resolveQuest(active);

// 結果をテロップで知らせる
const resolvedAdventurer = adventurers.find(function (a) {
return a.id === active.adventurerId;
});
const resultLabel =
outcome.result === "great"
? "大成功"
: outcome.result === "success"
? "成功"
: "未達成";
pushTelop(
(resolvedAdventurer? resolvedAdventurer.name: active.adventurerId) +
"の依頼「" +
active.quest.name +
"」は" +
resultLabel +
"に終わった" +
(outcome.reputationGain > 0
? "（評判 +" + outcome.reputationGain + "）"
: ""),
);
}
});

state.activeQuests = stillActive;

saveGame();
}

// 今日の中間イベントの「その頃」シーンを、営業準備の画面に出す
// （冒険の進行は仕込みの最中に起きるので、営業準備へ進んだときに見えるようにする）
function renderRoadEventScenes() {
const container = document.getElementById("roadEventScenesPrep");
if (!container) return;

const todays = todaysRoadEventScenes.filter(function (scene) {
return scene.day === day;
});

if (todays.length === 0) {
container.hidden = true;
container.textContent = "";
return;
}

container.textContent =
"【冒険の様子】\n" +
todays
.map(function (scene) {
return scene.text;
})
.join("\n\n");
container.hidden = false;
}

// ===== 進行中の依頼の表示 =====

// 進行中の依頼を、表として表示する（依頼一覧と同じ summary-table を使う）
function renderActiveQuests(container) {
if (!container) return;

container.replaceChildren();

const actives = getActiveQuests();

if (actives.length === 0) {
const empty = document.createElement("p");
empty.textContent = "進行中の依頼はありません。";
container.appendChild(empty);
return;
}

const table = document.createElement("table");
table.className = "summary-table";

const addRow = function (cells, isHeader) {
const tr = document.createElement("tr");
cells.forEach(function (cell) {
const el = document.createElement(isHeader? "th": "td");
el.textContent = cell.text;
if (cell.num) el.className = "num";
tr.appendChild(el);
});
table.appendChild(tr);
};

addRow(
[
{ text: "冒険者"},
{ text: "依頼名"},
{ text: "残り", num: true},
{ text: "道中評価", num: true},
],
true,
);

actives.forEach(function (active) {
const adventurer = adventurers.find(function (a) {
return a.id === active.adventurerId;
});

addRow(
[
{ text: adventurer? adventurer.name: active.adventurerId},
{ text: active.quest? active.quest.name: active.questId},
{
text:
typeof active.remainingTurns === "number"
? String(active.remainingTurns)
: "?",
num: true,
},
{
text:
(typeof active.roadPoints === "number"? active.roadPoints: 0) +
"点",
num: true,
},
],
false,
);
});

container.appendChild(table);
}
