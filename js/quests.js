// ===== このファイルについて =====
// 依頼（クエスト）の土台：依頼の生成（依頼傾向の指定つき）、ランクと報酬の計算、
// その日の依頼の提示（在庫管理は廃止。2026-12-17）、依頼一覧の表示、
// 冒険者の自動受注と受諾判定、冒険の進行（日数経過・中間イベント・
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

// その日に提示されている依頼の一覧を返す（state がまだ無いときは空）
// 受けられた依頼はこの一覧から消え、残りは翌日に新しい依頼へ入れ替わる
function getTodaysQuests() {
  if (!state || !Array.isArray(state.todaysQuests)) return [];
  return state.todaysQuests;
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

// ===== 依頼傾向（2026-12-18）=====
// プレイヤーが依頼状況画面で指定する生成傾向（state.questTendency）。
// 地域・種類は「出やすくなる」重み付け、ランク指定は中心±1の分布、
// ランク下限だけが禁止（下限未満は生成しない）。

// 今の依頼傾向を返す（state が無い・壊れているときは全て指定なし）
function getQuestTendency() {
  const tendency =
    state && isPlainObject(state.questTendency) ? state.questTendency : {};
  return {
    area: typeof tendency.area === "string" ? tendency.area : null,
    category: typeof tendency.category === "string" ? tendency.category : null,
    rank: typeof tendency.rank === "string" ? tendency.rank : null,
    rankFloor:
      typeof tendency.rankFloor === "string" ? tendency.rankFloor : null,
  };
}

// 依頼の行き先を1つ選ぶ（地域指定があれば、約半分はその地域になる）
// 指定地域が未解放のときは指定を無視する（解放済み地域にしか依頼は届かない）
function pickQuestArea() {
  const pool = getQuestAreaPool();
  const specified = getQuestTendency().area;

  if (
    specified &&
    pool.includes(specified) &&
    Math.random() < QUEST_TENDENCY_AREA_CHANCE
  ) {
    return specified;
  }

  return pickRandom(pool);
}

// 分類を1つ選ぶ（種類指定があれば約半分はその種類、
// 残りは出現割合 config の QUEST_CATEGORY_RATES に沿う）
function pickQuestCategory() {
  const specified = getQuestTendency().category;

  if (
    specified &&
    QUEST_CATEGORY_RATES.some(function (entry) {
      return entry.category === specified;
    }) &&
    Math.random() < QUEST_TENDENCY_CATEGORY_CHANCE
  ) {
    return specified;
  }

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

  const area = pickQuestArea();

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

// ランク指定があるとき、生成する依頼のランクを1つ抽選する
// 中心50％・上下1ランク25％ずつ（config の QUEST_TENDENCY_RANK_WEIGHTS）。
// その地域のランク上限より強い分と、ランク下限より弱い分は、
// 出せる範囲の端へ寄せる。下限が上限より強い（出せる範囲が無い）ときは
// 上限のランクにする（評判・開拓度が育てば下限どおりになる）。
function drawTendencyQuestRank(area) {
  const tendency = getQuestTendency();
  const centerIndex = QUEST_RANKS.indexOf(tendency.rank);
  if (centerIndex === -1) return null;

  const weights = QUEST_TENDENCY_RANK_WEIGHTS;
  const total = weights.center + weights.adjacent * 2;
  let roll = Math.random() * total;
  let index = centerIndex;
  if (roll < weights.adjacent) {
    index = centerIndex - 1;
  } else if (roll >= weights.adjacent + weights.center) {
    index = centerIndex + 1;
  }
  index = Math.min(Math.max(index, 0), QUEST_RANKS.length - 1);

  // 出せる範囲：地域の上限（強い側の端）〜ランク下限（弱い側の端）
  // （QUEST_RANKS は強い順なので、添字は上限 <= 対象 <= 下限）
  const floorIndex = tendency.rankFloor
    ? QUEST_RANKS.indexOf(tendency.rankFloor)
    : QUEST_RANKS.length - 1;
  const capIndex = QUEST_RANKS.indexOf(getQuestRankCap(area));
  if (capIndex > floorIndex) return QUEST_RANKS[capIndex];

  index = Math.min(Math.max(index, capIndex), floorIndex);
  return QUEST_RANKS[index];
}

// ランク下限より弱い依頼かどうか（下限が無ければ常に false）
function belowQuestRankFloor(quest) {
  const floor = getQuestTendency().rankFloor;
  if (!floor) return false;
  return QUEST_RANKS.indexOf(quest.rank) > QUEST_RANKS.indexOf(floor);
}

// 指定したランクちょうどの依頼を1件作る（ID はまだ振らない）
// ランクの合計点（getQuestRankPoints）になるよう、難易度・期間・
// 推奨能力のランク・対象タグの組み合わせを選んで作る。
// 地域・種類は傾向の重み付けで選ぶが、その種類では点数が届かない
// （例：研究でランクS）ときは討伐に替える。
function buildQuestWithExactRank(targetRank, fixedArea) {
  const pointsByRank = { G: 0, F: 1, E: 2, C: 5, B: 6, A: 7, S: 8 };
  const targetPoints =
    targetRank === "D" ? pickRandom([3, 4]) : pointsByRank[targetRank];

  let category = pickQuestCategory();
  const area = fixedArea || pickQuestArea();

  // 対象タグで稼げる点数の候補（分類ごと）
  // 竜（+2）は、その地方の情報度が足りるときだけ
  const targetOptionsFor = function (cat) {
    if (cat !== "討伐") return [{ points: 0, targets: QUEST_TARGET_POOLS[cat] }];
    const options = [
      { points: 0, targets: ["小型", "群れ"] },
      { points: 1, targets: ["大型"] },
    ];
    if (getRegionProgress(area).info >= DRAGON_QUEST_MIN_AREA_INFO) {
      options.push({ points: 2, targets: ["竜"] });
    }
    return options;
  };

  // 点数の配分の組み合わせを列挙する
  // 難易度0〜2／期間6ターン以上で1／推奨能力B・Cが1項目につき1（最大4項目）
  const combosFor = function (cat) {
    const combos = [];
    targetOptionsFor(cat).forEach(function (targetOption) {
      for (let difficultyPoints = 0; difficultyPoints <= 2; difficultyPoints++) {
        for (let durationPoints = 0; durationPoints <= 1; durationPoints++) {
          for (let abilityPoints = 0; abilityPoints <= 4; abilityPoints++) {
            if (
              difficultyPoints +
                durationPoints +
                abilityPoints +
                targetOption.points ===
              targetPoints
            ) {
              combos.push({
                difficultyPoints: difficultyPoints,
                durationPoints: durationPoints,
                abilityPoints: abilityPoints,
                targetOption: targetOption,
              });
            }
          }
        }
      }
    });
    return combos;
  };

  let combos = combosFor(category);
  if (combos.length === 0) {
    category = "討伐";
    combos = combosFor(category);
  }
  const combo = pickRandom(combos);

  const target = pickRandom(combo.targetOption.targets);

  // 推奨能力：abilityPoints 項目をランクB・Cにし、残りはD・Eにする
  const abilityCount = Math.max(
    combo.abilityPoints,
    questRandomInt(1, 4),
  );
  const shuffledKeys = abilityFields
    .map(function (field) {
      return field.key;
    })
    .sort(function () {
      return Math.random() - 0.5;
    });
  const recommendedAbilities = shuffledKeys
    .slice(0, abilityCount)
    .map(function (key, index) {
      return {
        key: key,
        rank:
          index < combo.abilityPoints
            ? pickRandom(["B", "C"])
            : pickRandom(["D", "E"]),
      };
    });

  const quest = {
    id: null,
    name: buildQuestName(category, target, area),
    client: pickRandom(Object.keys(QUEST_CLIENT_BONUS)),
    category: category,
    difficulty: ["低", "普通", "高"][combo.difficultyPoints],
    durationTurns:
      combo.durationPoints === 1 ? questRandomInt(6, 8) : questRandomInt(3, 5),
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

// 依頼を1件作る（ID は state.questCounter の連番）
// - ランク指定があるとき：中心±1の分布で抽選したランクちょうどで作る
// - ランク下限だけがあるとき：通常生成し、下限未満・上限超えは作り直す
// - どちらも無いとき：通常生成し、上限超えは作り直す
// 作り直しが上限回数まで続いたら、出せる範囲のランクで狙って作る。
// 保証用の低ランク依頼（generateQuestWithRank）は、この上限の対象外
// （F・G はどの上限でも常に範囲内）。
function generateQuest() {
  const tendency = getQuestTendency();

  if (tendency.rank) {
    // 地域はランク上限の判定に使うので先に決め、依頼自体の地域も
    // 傾向の抽選が偏らないよう、ここで決めた地域にそろえる
    const area = pickQuestArea();
    const targetRank = drawTendencyQuestRank(area);
    const quest = buildQuestWithExactRank(targetRank, area);
    quest.id = "q" + (state ? ++state.questCounter : 0);
    return quest;
  }

  for (let attempt = 0; attempt < QUEST_RANK_CAP_RETRIES; attempt++) {
    const quest = buildQuestOnce();

    if (!exceedsQuestRankCap(quest) && !belowQuestRankFloor(quest)) {
      quest.id = "q" + (state ? ++state.questCounter : 0);
      return quest;
    }
  }

  // 下限があるときは下限のランクで、無いときは安全な低ランク（F）で代える
  // （下限が地域の上限より強いときは上限のランクにする）
  if (tendency.rankFloor) {
    const area = pickQuestArea();
    const capIndex = QUEST_RANKS.indexOf(getQuestRankCap(area));
    const floorIndex = QUEST_RANKS.indexOf(tendency.rankFloor);
    const quest = buildQuestWithExactRank(
      QUEST_RANKS[Math.max(floorIndex, capIndex)],
      area,
    );
    quest.id = "q" + (state ? ++state.questCounter : 0);
    return quest;
  }

  return generateQuestWithRank("F");
}

// その日に提示する依頼を作る（まだ state には入れない）
// 件数は QUEST_DAILY_COUNT 件【仮置き】。うち QUEST_GUARANTEED_RANKS の
// ランクの依頼を1件ずつ混ぜ、残りは通常の生成（ランク上限つき）で作る。
// ただし依頼傾向でランク指定・ランク下限が設定されているときは、
// 指定を優先して低ランク保証は外す（2026-12-18 ユーザー決定）。
// 並び順はシャッフルして、保証ぶんがいつも同じ位置に来ないようにする
function generateDailyQuests() {
  const quests = [];
  const tendency = getQuestTendency();
  const useGuarantee = !tendency.rank && !tendency.rankFloor;

  if (useGuarantee) {
    QUEST_GUARANTEED_RANKS.forEach(function (rank) {
      if (quests.length < QUEST_DAILY_COUNT) {
        quests.push(generateQuestWithRank(rank));
      }
    });
  }

  while (quests.length < QUEST_DAILY_COUNT) {
    quests.push(generateQuest());
  }

  return quests.sort(function () {
    return Math.random() - 0.5;
  });
}

// ===== 低ランクの依頼の保証 =====
// 届く依頼のランクは偏りやすく、そのままだとランクの低い冒険者が
// 受けられる依頼がほとんど無くなる。そこで、その日の依頼
// （QUEST_DAILY_COUNT 件）の中に QUEST_GUARANTEED_RANKS のランクの依頼を
// 最低1件ずつ混ぜる（generateDailyQuests）。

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

  const area = pickQuestArea();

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

// 1日に1回だけ、その日の依頼を新しく提示する
// 呼ぶタイミングは「朝の行動が終わって、営業準備へ進むとき」
// （morning.js の morning()／finishMarket()／finishCommerce() など、dishes.js の finishCooking()）
// 前日の依頼のうち受け手がいなかったものは、ここで消えて入れ替わる
function processDailyQuests() {
  if (!state) return;
  if (state.questProcessedDay === day) return;

  state.questProcessedDay = day;
  state.todaysQuests = generateDailyQuests();

  addLog(
    day +
      "日目：今日の依頼が" +
      state.todaysQuests.length +
      "件届いた（" +
      state.todaysQuests
        .map(function (quest) {
          return "「" + quest.name + "」ランク" + quest.rank;
        })
        .join("、") +
      "）。",
  );
  pushTelop("今日の依頼が" + state.todaysQuests.length + "件届いた");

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

// 依頼傾向の設定欄を描く（依頼状況画面。変更はその場でセーブに保持し、
// 次に生成される依頼から反映される）
// updateStatus から毎回呼ばれるので、内容が変わっていないときは描き直さない
// （選択欄を開いている途中で消えないようにするため）
var questTendencyOpen = false;

function renderQuestTendencySettings(container) {
  if (!container) return;

  const tendency = getQuestTendency();
  const areas = getQuestAreaPool().slice();
  if (tendency.area && !areas.includes(tendency.area)) {
    areas.push(tendency.area);
  }

  const signature = JSON.stringify([areas, tendency]);
  if (container.dataset.signature === signature) return;
  container.dataset.signature = signature;

  container.replaceChildren();

  // 折りたたみにして、今日の依頼表が上に出るようにする。
  // 指定がある場合は、見出しでその内容が分かるようにする
  const details = document.createElement("details");
  details.className = "adventurer-info-details";
  details.open = !!questTendencyOpen;
  details.addEventListener("toggle", function () {
    questTendencyOpen = details.open;
  });

  const summary = document.createElement("summary");
  const specified = [];
  if (tendency.area) specified.push("地域：" + tendency.area);
  if (tendency.category) specified.push("種類：" + tendency.category);
  if (tendency.rank) specified.push("ランク：" + tendency.rank + "中心");
  if (tendency.rankFloor)
    specified.push("ランク下限：" + tendency.rankFloor + "以上");
  summary.textContent =
    "依頼の傾向（" +
    (specified.length > 0 ? "指定あり：" + specified.join("、") : "指定なし") +
    "）";
  details.appendChild(summary);
  container.appendChild(details);
  const body = details;

  const note = document.createElement("p");
  note.className = "action-note";
  note.textContent =
    "届く依頼の傾向を指定できます。冒険者は自分で受けたい依頼を受けます。設定は次に届く依頼から反映されます。";
  body.appendChild(note);

  const addSelect = function (labelText, key, options) {
    const label = document.createElement("label");
    label.textContent = labelText + "：";
    const select = document.createElement("select");
    options.forEach(function (option) {
      const el = document.createElement("option");
      el.value = option.value;
      el.textContent = option.label;
      select.appendChild(el);
    });
    select.value = tendency[key] || "";
    select.addEventListener("change", function () {
      if (!state) return;
      if (!isPlainObject(state.questTendency)) {
        state.questTendency = {
          area: null,
          category: null,
          rank: null,
          rankFloor: null,
        };
      }
      state.questTendency[key] = select.value || null;
      saveGame();
    });
    label.appendChild(select);
    body.appendChild(label);
  };

  addSelect(
    "地域",
    "area",
    [{ value: "", label: "指定なし" }].concat(
      areas.map(function (area) {
        return { value: area, label: area };
      }),
    ),
  );
  addSelect(
    "種類",
    "category",
    [{ value: "", label: "指定なし" }].concat(
      QUEST_CATEGORY_RATES.map(function (entry) {
        return { value: entry.category, label: entry.category };
      }),
    ),
  );
  // ランクは弱い順（G→S）に並べる
  const ranksWeakFirst = QUEST_RANKS.slice().reverse();
  addSelect(
    "ランク",
    "rank",
    [{ value: "", label: "指定なし" }].concat(
      ranksWeakFirst.map(function (rank) {
        return { value: rank, label: rank + "中心" };
      }),
    ),
  );
  addSelect(
    "ランク下限",
    "rankFloor",
    [{ value: "", label: "指定なし" }].concat(
      ranksWeakFirst
        .filter(function (rank) {
          return rank !== "G";
        })
        .map(function (rank) {
          return { value: rank, label: rank + "以上だけ" };
        }),
    ),
  );
}

// その日の依頼を、表として表示する（営業結果の表と同じ summary-table を使う）
function renderTodaysQuests(container) {
  if (!container) return;

  container.replaceChildren();

  // その日の依頼は営業準備へ進むときに届くので、それまでは前日の分を出さない
  const presented = state && state.questProcessedDay === day;
  const quests = presented ? getTodaysQuests() : [];

  if (quests.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = presented
      ? "今日の依頼は、すべて受けられました。"
      : "今日の依頼は、営業準備のときに届きます。";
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
      { text: "推奨能力" },
      { text: "タグ" },
    ],
    true,
  );

  quests.forEach(function (quest) {
    addRow(
      [
        { text: quest.name },
        { text: quest.category },
        { text: quest.rank },
        { text: String(quest.reward), num: true },
        { text: String(quest.durationTurns), num: true },
        { text: formatRecommendedAbilities(quest) },
        { text: formatQuestTags(quest) },
      ],
      false,
    );
  });

  container.appendChild(table);
}

// ===== 受諾判定（「⑭ 依頼の紹介・受諾判定」の判定式）=====
// 受注は自動化し、全員の対応の後の依頼斡旋フェイズで、来客が順番に
// 受諾ポイントの最も高い依頼を自分で受ける（2026-12-18。
// tavern.js の startQuestBrokerage、quests.js の runAutoQuestBrokerage）。
// 冒険者は依頼を掛け持ちしない（1人1件まで）。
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

// ===== 自動受注（2026-12-18 ユーザー決定）=====
// プレイヤーが来客それぞれに依頼を指定するのはテンポが悪いため、
// 依頼斡旋フェイズでは来客が順番に、今日の依頼の中から受諾ポイントが
// 最も高いもの（受諾ライン以上）を自分で受ける形にした。
// プレイヤーは依頼傾向（地域・種類・ランク・ランク下限）の指定だけを行う。
// 旧来の「紹介」機構と、断られた場合の能力判明は廃止した。

// 冒険者が、進行中の依頼を持っているか
function isAdventurerOnQuest(adventurerId) {
  if (!state || !Array.isArray(state.activeQuests)) return false;

  return state.activeQuests.some(function (active) {
    return active.adventurerId === adventurerId;
  });
}

// 依頼の受注を確定させる（その日の一覧から消し、進行中に入れる）
function acceptQuest(adventurer, quest) {
  const todaysQuests = getTodaysQuests();
  const questIndex = todaysQuests.findIndex(function (q) {
    return q.id === quest.id;
  });
  if (questIndex !== -1) todaysQuests.splice(questIndex, 1);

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

  const progress = getAdventurerProgress(adventurer.id);
  if (progress) progress.totalAccepted++;
}

// 来客が順番に依頼を自動で受ける（依頼斡旋フェイズの本体）
// visitorIndexes：来客の添字（来た順）。1人1件まで。
// ランク的に受けられない依頼は候補から外し、受諾ポイントが最も高い
// 依頼が受諾ライン以上なら受ける（同点なら報酬の高い方）。
// 機嫌が悪い冒険者も対象だが、受諾ラインが上がるので受けにくい。
// 戻り値：来客ごとの結果の一覧
//   { adventurerIndex, adventurer, quest（受けた依頼。受けなければ null）, result }
function runAutoQuestBrokerage(visitorIndexes) {
  const results = [];

  (visitorIndexes || []).forEach(function (index) {
    const adventurer = adventurers[index];
    if (!adventurer) return;

    if (isAdventurerOnQuest(adventurer.id)) {
      results.push({
        adventurerIndex: index,
        adventurer: adventurer,
        quest: null,
        result: null,
      });
      return;
    }

    const mood = getTodaysMood(index);
    let best = null;

    getTodaysQuests().forEach(function (quest) {
      const result = calculateAcceptancePoints(adventurer, quest, mood);
      if (result.impossible) return;
      if (
        !best ||
        result.points > best.result.points ||
        (result.points === best.result.points &&
          quest.reward > best.quest.reward)
      ) {
        best = { quest: quest, result: result };
      }
    });

    if (best && best.result.accept) {
      acceptQuest(adventurer, best.quest);
      addLog(
        day +
          "日目：" +
          adventurer.name +
          "が依頼「" +
          best.quest.name +
          "」を受けた（期間" +
          best.quest.durationTurns +
          "ターン、報酬" +
          best.quest.reward +
          "G）。受諾判定：" +
          best.result.points +
          "点／ライン" +
          best.result.line +
          "点。",
      );
      results.push({
        adventurerIndex: index,
        adventurer: adventurer,
        quest: best.quest,
        result: best.result,
      });
    } else {
      addLog(
        day + "日目：" + adventurer.name + "は依頼を受けなかった。",
      );
      results.push({
        adventurerIndex: index,
        adventurer: adventurer,
        quest: null,
        result: best ? best.result : null,
      });
    }
  });

  saveGame();
  return results;
}


// ===== 冒険の進行（「⑬ 依頼の進行・道中イベント・報酬評価」）=====
// 受けた依頼は、1日に1ターンずつ進む。処理のタイミングは依頼の追加と同じ
// 「朝の行動が終わって、営業準備へ進むとき」で、順番は
// 1. processDailyQuests()（その日の依頼の提示）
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

// ===== 冒険者の様子（その日だけ。保存しない）=====
// 冒険中の中間イベントと、その日に依頼を終えた冒険者の様子は、
// 記録に残すだけでなく、閉店の流れで営業結果の直前に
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

// 「その頃」シーンとして、営業結果の直前に出す（renderRoadEventScenes）
todaysRoadEventScenes.push({
day: day,
elapsedTurns: elapsedTurns,
durationTurns: active.quest.durationTurns,
completed: false,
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

// 完了した冒険者の様子も、営業結果の直前に出す
todaysRoadEventScenes.push({
day: day,
elapsedTurns: active.quest.durationTurns,
durationTurns: active.quest.durationTurns,
completed: true,
text:
"その頃、" +
(resolvedAdventurer? resolvedAdventurer.name: active.adventurerId) +
"は……\n" +
"依頼「" +
active.quest.name +
"」を終えて戻ってきた。結果は" +
resultLabel +
"で、支払いは" +
outcome.payment +
"Gだった。",
});
}
});

state.activeQuests = stillActive;

saveGame();
}

// 今日の冒険者の様子（中間イベント・依頼完了）があるかどうか
// （閉店の流れで、営業結果の直前のステップを出すかどうかの判定用）
function hasTodaysRoadEventScenes() {
return todaysRoadEventScenes.some(function (scene) {
return scene.day === day;
});
}

// 今日の冒険者の様子を、閉店の流れの専用ステップに出す
// （冒険の進行自体は営業準備へ進む時点で処理済み。表示だけを
//   営業結果の直前へ移した。各冒険者の末尾に進行状況を付ける）
function renderRoadEventScenes() {
const container = document.getElementById("roadEventScenes");
if (!container) return;

const todays = todaysRoadEventScenes.filter(function (scene) {
return scene.day === day;
});

if (todays.length === 0) {
container.hidden = true;
container.textContent = "";
return;
}

container.textContent = todays
.map(function (scene) {
const progress =
"（" +
(scene.completed? "依頼完了": "依頼遂行中") +
" " +
scene.elapsedTurns +
"/" +
scene.durationTurns +
"T）";
return scene.text + progress;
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
{ text: "分類"},
{ text: "ランク"},
{ text: "地域"},
{ text: "報酬", num: true},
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
{ text: active.quest? active.quest.category: "？"},
{ text: active.quest? active.quest.rank: "？"},
{
text:
active.quest && active.quest.tags && active.quest.tags.area
? active.quest.tags.area
: "？",
},
{
text: active.quest? String(active.quest.reward): "？",
num: true,
},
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
