// ===== このファイルについて =====
// 冒険者同士の出来事（来店した冒険者2人の相性イベント）と、
// 店主（プレイヤー）と冒険者の友好度（state.adventurerFriendship）の管理。
// 友好度は冒険者同士ではなく、店主と各冒険者の間のものを指す。
//
// 流れ：
//   1. 営業開始（openTavern）で、その日の来店者から2人を抽選する（setupTodaysPair）
//   2. その日の来客全員の対応が終わり、プレイヤーが「全員の対応を終える」
//      ボタンを押した時点で、1日1回だけ発生し、専用画面で
//      状況→会話→結果の順に表示する（tryFirePairEvent → tavern.js の
//      showPairEventStep。そのあと「営業結果を見る」でリザルトへ進む。
//      来客1人以下でペアが組めない日は、イベント画面を飛ばして直接リザルト）
//   3. 判定：2人の「16項目」（種族・ランク・能力4種・志向2種・料理の好み4種・
//      飲み物の好み4種）から PAIR_DRAW_COUNT 項目（現在6項目）を抽選し、
//      一致した項目数＋機嫌の補正で合計点を出す
//        種族・志向：同じなら +1
//        ランク・能力：差が1以内なら +1
//        料理・飲み物の好み：その項目で一番好きな値が同じで、2人とも評価点が
//                        PAIR_FAVORITE_MIN_RATING 以上なら +1
//                        （一番好きな値が同点で並ぶ場合は「一番好き」が定まらないので、一致にしない）
//        機嫌：どちらか一方でも機嫌が良ければ +1、それ以外は 0
//              （マイナス補正はなし。2026-12-08 分布調整のユーザー決定「候補A」）
//   4. 結果：
//        合計4点以上：良イベント（2人の友好度上昇／一般客がよく注文する／評判上昇のどれか1つ）。
//                     さらに、点が高いほど追加イベントが起きやすい
//        合計2〜3点：軽い挨拶だけ。効果なし
//        合計1点以下：険悪な雰囲気。一般客の注文確率が下がり、
//                     点が低いほど悪い追加イベントが起きやすい
// 一般客への影響は todaysGeneralOrderEffect に入り、その日の終わりの一般客の処理
// （tavern.js の processGeneralCustomers）で使われる。
// なお、出来事の文は「初対面」「久しぶり」のような、関係の状態に依存する
// 言い回しを使わない（店主と冒険者の関係は、文の側では決めつけない）。

// ===== その日の状態（保存しない） =====

// 今日のペア（adventurers の添字2つ）。来店者が2人未満の日は null
var todaysPairIndexes = null;

// 今日の出来事が、すでに発生したか
var todaysPairEventFired = false;

// その日の一般客の注文への影響（冒険者同士の出来事で変わる。標準は null）
//   "down"  ：険悪な雰囲気で、注文確率が GENERAL_CUSTOMER_ORDER_CHANCE_DOWN に下がる
//   "double"：良い出来事で、料理・飲み物それぞれ2回判定する（2回とも当たれば2つ注文）
var todaysGeneralOrderEffect = null;

// その日の出来事の結果（日次評判③の判定用。保存しない）
//   null      ：未発生／ペアが組めなかった
//   "good"    ：良イベント（合計4以上）
//   "normal"  ：挨拶のみ（合計2〜3）
//   "bad"     ：険悪（合計1以下）
//   "softened"：険悪になるはずが装飾品で和らいだ
var todaysPairEventOutcome = null;

// ===== 店主と冒険者の友好度 =====
// state.adventurerFriendship に、冒険者IDごとに保存する（0〜100）。
// 上がり方は config の「店主と冒険者の友好度の設定」を見ること（下がることはない）。

// その冒険者との友好度を返す（記録がなければ 0）
function getFriendship(adventurerId) {
  if (!state || !isPlainObject(state.adventurerFriendship)) return 0;

  const value = state.adventurerFriendship[adventurerId];

  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

// その冒険者との友好度を delta だけ変える。0〜100 の範囲に収め、保存して新しい値を返す
function addFriendship(adventurerId, delta) {
  if (!state) return 0;

  if (!isPlainObject(state.adventurerFriendship)) {
    state.adventurerFriendship = {};
  }

  const next = Math.min(
    FRIENDSHIP_MAX,
    Math.max(0, getFriendship(adventurerId) + delta),
  );

  state.adventurerFriendship[adventurerId] = next;

  if (typeof saveGame === "function") saveGame();

  return next;
}

// ===== 比較する16項目 =====

// 比較項目の一覧（16項目）を返す
// kind：race（種族）／rank（ランク）／ability（能力）／orientation（志向）／pref（好み）
function getPairCategoryDefs() {
  const defs = [
    { id: "race", label: "種族", kind: "race" },
    { id: "rank", label: "ランク", kind: "rank" },
  ];

  abilityFields.forEach(function (field) {
    defs.push({
      id: "ability:" + field.key,
      label: field.label,
      kind: "ability",
      abilityKey: field.key,
    });
  });

  personalityFields.forEach(function (field) {
    defs.push({
      id: "orientation:" + field.key,
      label: field.label,
      kind: "orientation",
      personalityKey: field.key,
    });
  });

  PREF_CATEGORY_NAMES.forEach(function (category) {
    const info = PREF_CATEGORIES[category];

    Object.keys(info.values).forEach(function (key) {
      defs.push({
        id: "pref:" + category + ":" + key,
        label: (category === "dish" ? "料理" : "飲み物") + "の" + info.tableLabels[key],
        kind: "pref",
        category: category,
        prefKey: key,
      });
    });
  });

  return defs;
}

// 16項目から、重ならないように count 項目を抽選する
function drawPairCategories(count) {
  const defs = getPairCategoryDefs();

  for (let i = defs.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = defs[i];
    defs[i] = defs[j];
    defs[j] = tmp;
  }

  return defs.slice(0, count);
}

// その項目で、その冒険者が一番好きな値を返す（{ value, rating }）
// 一番の評価点が同点で並ぶ場合は「一番好き」が定まらないので null を返す
function getFavoritePref(adventurer, category, key) {
  const ratings = adventurer.preferences[category][key];

  let best = null;
  let tied = false;

  Object.keys(ratings).forEach(function (value) {
    const rating = ratings[value];
    if (typeof rating !== "number") return;

    if (best === null || rating > best.rating) {
      best = { value: value, rating: rating };
      tied = false;
    } else if (rating === best.rating) {
      tied = true;
    }
  });

  return tied ? null : best;
}

// 抽選された1項目について、2人が一致しているかを返す
function scorePairCategory(def, adventurerA, adventurerB) {
  if (def.kind === "race") {
    return adventurerA.race === adventurerB.race;
  }

  if (def.kind === "rank") {
    const diff = Math.abs(
      QUEST_RANKS.indexOf(getAdventurerRank(adventurerA)) -
        QUEST_RANKS.indexOf(getAdventurerRank(adventurerB)),
    );
    return diff <= 1;
  }

  if (def.kind === "ability") {
    return (
      Math.abs(
        adventurerA.abilities[def.abilityKey] -
          adventurerB.abilities[def.abilityKey],
      ) <= 1
    );
  }

  if (def.kind === "orientation") {
    return (
      adventurerA.personality[def.personalityKey] ===
      adventurerB.personality[def.personalityKey]
    );
  }

  if (def.kind === "pref") {
    const favoriteA = getFavoritePref(adventurerA, def.category, def.prefKey);
    const favoriteB = getFavoritePref(adventurerB, def.category, def.prefKey);

    if (!favoriteA || !favoriteB) return false;

    return (
      favoriteA.value === favoriteB.value &&
      favoriteA.rating >= PAIR_FAVORITE_MIN_RATING &&
      favoriteB.rating >= PAIR_FAVORITE_MIN_RATING
    );
  }

  return false;
}

// 2人の機嫌からの補正を返す
// どちらか一方でも機嫌が良い → +1／それ以外（両方とも普通以下、両方悪い場合を含む）→ 0
// マイナス補正は一切なし（両方良い場合も +1 のまま）。
// （2026-12-08：険悪が多すぎたため、分布調整のユーザー決定「候補A」でこの形に変更。
//   従来は 両方良い +1／両方悪い -1／良×悪の混在 -2 だった）
function getPairMoodModifier(moodA, moodB) {
  if (moodA === "good" || moodB === "good") return 1;

  return 0;
}

// 2人の相性を判定する
// drawnDefs を渡すと、その項目で判定する（渡さなければ PAIR_DRAW_COUNT 項目を抽選する）
// 戻り値：{ drawn: [{ def, matched }], itemPoints, moodA, moodB, moodModifier, total }
function calculatePairScore(indexA, indexB, drawnDefs) {
  const adventurerA = adventurers[indexA];
  const adventurerB = adventurers[indexB];

  const defs =
    Array.isArray(drawnDefs) && drawnDefs.length > 0
      ? drawnDefs
      : drawPairCategories(PAIR_DRAW_COUNT);

  const drawn = defs.map(function (def) {
    return { def: def, matched: scorePairCategory(def, adventurerA, adventurerB) };
  });

  const itemPoints = drawn.filter(function (entry) {
    return entry.matched;
  }).length;

  const moodA = getTodaysMood(indexA);
  const moodB = getTodaysMood(indexB);
  const moodModifier = getPairMoodModifier(moodA, moodB);

  return {
    drawn: drawn,
    itemPoints: itemPoints,
    moodA: moodA,
    moodB: moodB,
    moodModifier: moodModifier,
    total: itemPoints + moodModifier,
  };
}

// ===== 今日のペアの抽選 =====

// 営業開始時に呼ぶ。その日の来店者から2人を抽選し、一般客への影響などを初期状態に戻す
function setupTodaysPair() {
  todaysGeneralOrderEffect = null;
  todaysPairEventFired = false;
  todaysPairIndexes = null;
  todaysPairEventOutcome = null;

  const visitors = Array.isArray(todaysVisitorIndexes)
    ? todaysVisitorIndexes
    : [];

  if (visitors.length < 2) return;

  const shuffled = visitors.slice();

  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = shuffled[i];
    shuffled[i] = shuffled[j];
    shuffled[j] = tmp;
  }

  todaysPairIndexes = [shuffled[0], shuffled[1]];
}

// ===== 好みの判明（情報交換イベント用） =====

// その冒険者について、まだ判明していない好みを1つだけ判明させる
// 判明させたら、その内容の文を返す。全部判明していれば null
function revealRandomUnknownPreference(adventurer) {
  const store = knowledge[adventurer.id];
  if (!store) return null;

  const candidates = [];

  PREF_CATEGORY_NAMES.forEach(function (category) {
    const info = PREF_CATEGORIES[category];
    const saved = store[info.storeKey];
    if (!isPlainObject(saved)) return;

    Object.keys(info.values).forEach(function (key) {
      // 飲み物の数値項目は理想値が分かれば全値が分かるので、候補は1つだけ
      if (category === "drink" && DRINK_NUMERIC_PREF_KEYS.includes(key)) {
        const ideal = getDrinkIdeal(adventurer, key);
        if (isPlainObject(saved[key]) && saved[key][ideal] === null) {
          candidates.push({
            category: category,
            key: key,
            value: ideal,
            rating: 5,
            label: info.prefix + info.labels[key],
            numericIdeal: true,
          });
        }
        return;
      }
      info.values[key].forEach(function (value) {
        if (isPlainObject(saved[key]) && saved[key][value] === null) {
          candidates.push({
            category: category,
            key: key,
            value: value,
            rating: adventurer.preferences[category][key][value],
            label: info.prefix + info.labels[key],
          });
        }
      });
    });
  });

  if (candidates.length === 0) return null;

  const picked = pickRandom(candidates);

  if (picked.numericIdeal) {
    validDrinkValues[picked.key].forEach(function (value) {
      knowledge[adventurer.id].drinkPref[picked.key][value] =
        adventurer.preferences.drink[picked.key][value];
    });
  } else {
    knowledge[adventurer.id][PREF_CATEGORIES[picked.category].storeKey][
      picked.key
    ][picked.value] = picked.rating;
  }

  if (typeof saveGame === "function") saveGame();

  if (picked.numericIdeal) {
    return picked.label + "の理想は" + picked.value + "だと分かった。";
  }
  return (
    picked.label +
    "「" +
    picked.value +
    "」は" +
    getRatingLabel(picked.rating) +
    "（" +
    picked.rating +
    "）だと分かった。"
  );
}

// ===== 会話文（仮置き） =====
// 状況→会話→結果のうち、会話（2行のやりとり）の文面テーブル。
// 抽選6項目から、良イベントなら一致した項目を1つ、険悪なら合わなかった
// 項目を1つ選んで、その内容の会話を出す（能力批判だけは特例で、
// 抽選に関係なく帯で優っている分野で批判する。buildAbilityCriticism）。
// 各セリフは話者の性格の口調（getPersonalityTone：豪快／冷静／穏やか）で
// 出し分け、口調ごとの候補からランダムに選ぶ（pickPairDialogueText）。
// 豪快＝荒っぽく強気、冷静＝淡々・理屈っぽい、穏やか＝柔らかく受け流す。
// 口調で変わるのは言い回しだけで、会話の意味と判明の対象は変わらない。
// 「（苦虫を噛み潰した顔をしている）」のような括弧書きは、地の文・様子。
// 文面は仮置き。直すときはこのテーブルだけ書き換えればよい。
// {value} は話者の好みの値を会話向けの言い回しに変換したもの
// （PAIR_PREF_VALUE_PHRASES。例：度数「なし」→「ノンアル」）、
// {race} は種族名に置き換わる。

// 好みの値を会話に入る名詞句へ変換する対応表【仮置き】
// 値そのまま（「なし」「その他」「普通」など）では名詞として成立しないため、
// 軸ごとに「〜が一番好き」「〜っておいしいよね」の形に収まる言い回しにする。
// 度数「なし」は、アルコールを飲まない好みとして「ノンアル」と言う。
const PAIR_PREF_VALUE_PHRASES = {
  dish: {
    main: {
      "肉": "肉料理",
      "魚": "魚料理",
      "穀物": "穀物の料理",
      "野菜": "野菜料理",
    },
    richness: {
      "こってり": "こってりした料理",
      "濃いめ": "濃いめの味付け",
      "普通": "普通の味付け",
      "あっさり": "あっさりした料理",
    },
    cooking: {
      "焼き物": "焼き物",
      "汁物": "汁物",
      "煮込み": "煮込み料理",
      "生": "生もの",
    },
    style: {
      "豪快": "豪快な料理",
      "精緻": "精緻な料理",
      "素朴": "素朴な料理",
      "前衛的": "前衛的な料理",
    },
  },
  drink: {
    type: {
      "麦": "麦の飲み物",
      "米": "米の飲み物",
      "果実": "果実の飲み物",
      "その他": "変わった飲み物",
    },
    alcohol: {
      1: "ノンアル",
      2: "弱い飲み物",
      3: "普通の強さの飲み物",
      4: "強い飲み物",
      5: "とても強い飲み物",
    },
    smell: {
      1: "香りの軽い飲み物",
      2: "香りの控えめな飲み物",
      3: "香りのしっかりした飲み物",
      4: "香りの濃い飲み物",
    },
    mouthfeel: {
      1: "口当たりの軽い飲み物",
      2: "口当たりのやわらかい飲み物",
      3: "口当たりのしっかりした飲み物",
      4: "口当たりの重い飲み物",
    },
  },
};

// 好みの値を会話向けの言い回しにする（表に無ければ値そのまま）
function getPairPrefValuePhrase(category, prefKey, value) {
  const byCategory = PAIR_PREF_VALUE_PHRASES[category];
  const byKey = byCategory && byCategory[prefKey];
  return (byKey && byKey[value]) || value;
}

// 口調ごとのセリフ候補（豪快／冷静／穏やかの順に渡す）
function pairToneTexts(bold, calm, gentle) {
  return { "豪快": bold, "冷静": calm, "穏やか": gentle };
}

// 普通（挨拶のみ）の結果文：何も起きていない・穏やかであることが
// 分かるように、軽い雑談をしている様子と店内の空気を添える
const PAIR_NORMAL_RESULT_TEXTS = [
  "軽い雑談と情報交換をしている。穏やかな夜だ。",
  "2人は軽く言葉を交わし、それぞれ静かに飲んでいる。店内は穏やかな空気だ。",
  "特に何も起きず、2人は穏やかに杯を傾けている。",
  "2人は少し世間話をして、穏やかな時間を過ごしている。",
];

const PAIR_DIALOGUE_TEXTS = {
  // 普通（挨拶のみ）
  greeting: [
    pairToneTexts(
      ["おう、来てたか！", "よう、今夜も飲んでるな！"],
      ["こんばんは", "どうも、こんばんは"],
      ["こんばんは", "こんばんは、いい夜だね"],
    ),
    pairToneTexts(
      ["おう！", "おう、元気か！"],
      ["ああ、こんばんは", "ええ、こんばんは"],
      ["ああ、こんばんは", "うん、こんばんは"],
    ),
  ],
  // 能力が近似していて、どちらか一方でも中以上（褒め合い）
  abilityPraise: {
    stamina: [
      pairToneTexts(
        ["お前、強そうだな！", "その体格、なかなかやるな！"],
        ["鍛えられた体つきですね", "体力には自信がありそうだ"],
        ["いい体格してるね", "頼りになりそうな体だね"],
      ),
      pairToneTexts(
        ["お前こそ、よく鍛えられているな！", "はは、お前も負けてないじゃないか！"],
        ["あなたも十分に鍛えていますよ", "互いに、体力はある方でしょう"],
        ["お前も強そうだよ", "ありがとう、君も頼もしそうだね"],
      ),
    ],
    magic: [
      pairToneTexts(
        ["よく見てるな！観察眼が鋭い！", "その目、なかなか鋭いな！"],
        ["よく見ていますね。観察眼が鋭い", "細部への気づきが的確ですね"],
        ["よく見てるね、すごいなあ", "観察眼が鋭くて頼りになるね"],
      ),
      pairToneTexts(
        ["お前もな！細かい所によく気づく！", "はは、目ざとさじゃ負けてないな！"],
        ["あなたもです。細かい所によく気づく", "互いに、見落としは少なそうですね"],
        ["君もよく気づくよね", "ありがとう、君も目が利くね"],
      ),
    ],
    speed: [
      pairToneTexts(
        ["身のこなしが軽いな！", "その足さばき、速そうだな！"],
        ["身のこなしが軽いですね", "無駄のない動きをしています"],
        ["身のこなしが軽やかだね", "速そうで、見ていて気持ちいいな"],
      ),
      pairToneTexts(
        ["お前も速そうだ！追いつく自信がねえよ！", "はは、お前の速さにも驚いたぜ！"],
        ["あなたも速い。追いつくのは難しそうだ", "互いに、足の速さは互角でしょう"],
        ["君も速そうだよ、追いつけないかも", "ありがとう、君の動きも軽やかだね"],
      ),
    ],
    experience: [
      pairToneTexts(
        ["場数を踏んでる顔だな！", "修羅場をくぐってきた顔つきだな！"],
        ["場数を踏んでいますね", "経験に裏打ちされた落ち着きがあります"],
        ["経験豊富そうで頼りになるね", "場数を踏んでる感じがするなあ"],
      ),
      pairToneTexts(
        ["お前も修羅場をくぐってきた口だろ！", "はは、お前もベテランの顔だぜ！"],
        ["あなたも修羅場をくぐってきたのでしょう", "互いに、経験は積んでいるようですね"],
        ["君も経験豊富だよね", "ありがとう、君も頼りになるよ"],
      ),
    ],
  },
  // 能力がどちらも低で一致（苦労の共有）
  abilityHardship: {
    stamina: [
      pairToneTexts(
        ["力仕事がどうにも苦手でな……", "重い荷物は勘弁してくれって感じだ"],
        ["力仕事は、どうにも苦手でして", "体力勝負になると分が悪いんです"],
        ["力仕事が苦手でさ……", "重いものを持つとすぐ疲れちゃうんだ"],
      ),
      pairToneTexts(
        ["わかる！重い荷物でいつも苦労する！", "ああ、力任せは俺も苦手だ！"],
        ["分かります。重い荷物には苦労します", "同じく、体力では苦労しています"],
        ["わかるよ、重い荷物は大変だよね", "うん、無理しないのが一番だね"],
      ),
    ],
    magic: [
      pairToneTexts(
        ["相手の動きを読むのが苦手でな", "考えるより先に手が出ちまうんだ"],
        ["相手の動きを読むのが苦手でして", "洞察というものが、どうにも働かない"],
        ["相手の動きを読むのが苦手でさ", "どうしても読み違えちゃうんだ"],
      ),
      pairToneTexts(
        ["わかるぞ！討伐の時に苦労する時あるよな！", "ああ、読み合いじゃいつも後手だ！"],
        ["分かります。討伐では苦労しますね", "同じく、読み違えて痛い目を見ます"],
        ["わかるよ、討伐の時に苦労するよね", "うん、そういう時あるよね"],
      ),
    ],
    speed: [
      pairToneTexts(
        ["逃げ足には自信がなくてな", "速さ勝負はどうにも分が悪い"],
        ["逃げ足には自信がありません", "速さでは、どうしても劣ってしまう"],
        ["逃げ足には自信がなくてね", "走るのはあんまり得意じゃないんだ"],
      ),
      pairToneTexts(
        ["わかる！追いつかれそうで冷や冷やする！", "ああ、逃げ切れる気がしねえ時がある！"],
        ["分かります。追いつかれそうで冷や冷やします", "同じく、速さには苦労しています"],
        ["わかるよ、追いつかれそうで冷や冷やするよね", "うん、無理に逃げない方がいい時もあるね"],
      ),
    ],
    experience: [
      pairToneTexts(
        ["まだまだ経験が足りなくてな", "知らねえことばっかりだ"],
        ["まだ経験が足りていません", "知らないことが多くて困ります"],
        ["まだまだ経験が足りなくて……", "知らないことばかりで不安なんだ"],
      ),
      pairToneTexts(
        ["わかる！知らないことばかりだ！", "ああ、経験の差はでかいよな！"],
        ["分かります。知らないことばかりです", "同じく、経験不足を痛感します"],
        ["わかるよ、知らないことばかりだよね", "うん、少しずつ覚えていこうね"],
      ),
    ],
  },
  // 能力批判：帯で優っている側が、劣っている側を批判する1行目
  abilityCriticism: {
    stamina: pairToneTexts(
      ["そんな貧相な体で大丈夫か？", "その細腕で何ができるんだ？"],
      ["その体格では、体力面が心配ですね", "体力が不足しているように見えます"],
      ["その体じゃ、ちょっと心配だなあ", "体力、もう少しつけた方がいいかもね"],
    ),
    magic: pairToneTexts(
      ["もう少し周りを見て動けよ！", "てめえ、全然見えてねえじゃねえか！"],
      ["もう少し周囲を見て動くべきです", "観察が足りていないようですね"],
      ["もう少し周りを見た方がいいかも", "ちょっと見落としが多い気がするなあ"],
    ),
    speed: pairToneTexts(
      ["そんなにのろくて、逃げ切れるのか？", "その足で追いつけるわけねえだろ！"],
      ["その速さでは、逃げ切れないでしょう", "速度が不足しているように見えます"],
      ["その速さだと、逃げる時が心配だね", "もう少し速く動けるといいかもね"],
    ),
    experience: pairToneTexts(
      ["経験不足のひよっこが偉そうに！", "場数も踏んでねえくせに口だけは達者だな！"],
      ["経験不足なのに、随分と自信がありますね", "実績に見合わない発言ですね"],
      ["まだ経験が浅いのに、偉そうだなあ", "もう少し経験を積んでから言ってほしいな"],
    ),
  },
  // 能力批判への言い返し：言い返す側が優っている分野で返す2行目
  abilityRetort: {
    stamina: pairToneTexts(
      ["そっちこそ、そんな貧相な体で大丈夫か？", "言ってくれるな。その細腕でか？"],
      ["そちらこそ、体格に不安がありますね", "体力の面では、あなたの方が心配です"],
      ["そっちこそ、その体で大丈夫？", "君の方こそ、体力が心配だなあ"],
    ),
    magic: pairToneTexts(
      ["そっちこそ、ものがちゃんと見えていないんじゃないか？", "てめえこそ、目が節穴じゃねえか！"],
      ["そちらこそ、見えていないのではありませんか", "観察眼では、あなたの方が劣っています"],
      ["そっちこそ、ちゃんと見えてる？", "君の方こそ、見落としが多いんじゃないかな"],
    ),
    speed: pairToneTexts(
      ["そっちこそ、そんなにのろくて大丈夫か？", "その足で俺に言えた義理かよ！"],
      ["そちらこそ、速さに不安がありますね", "速度では、あなたの方が劣っています"],
      ["そっちこそ、その速さで大丈夫？", "君の方こそ、のんびりしてる気がするなあ"],
    ),
    experience: pairToneTexts(
      ["そっちこそ、経験不足のひよっこが偉そうに！", "場数を踏んでねえのはてめえの方だろ！"],
      ["そちらこそ、経験不足ではないですか", "実績では、あなたの方が浅いでしょう"],
      ["そっちこそ、経験が浅いんじゃないかな", "君の方こそ、まだひよっこだと思うなあ"],
    ),
  },
  // 言い返せる分野が無いときの返し
  noRetort: pairToneTexts(
    ["ちっ", "ぐぬぬ", "（苦虫を噛み潰した顔をしている）"],
    ["……なるほど", "（黙って飲んでいる）", "反論の材料がありませんね"],
    ["はいはい", "考えが合わないな", "（…無視）"],
  ),
  // 険悪だが、互いに帯で勝る分野が無い（ほぼ同じパラメータ）場合。
  // 能力批判の形にせず、なんとなく合わない苛立ちとして描く。能力の判明もしない
  vagueIrritation: [
    pairToneTexts(
      ["何見てるんだ、こら", "何か文句あんのか？"],
      ["何か、御用ですか", "何を見ているんですか"],
      ["何見てるの？", "何か気になることでもあるのかな"],
    ),
    pairToneTexts(
      ["そっちこそ何見てんだ", "てめえこそだろ"],
      ["そちらこそ、何を", "あなたこそ見ていたでしょう"],
      ["そっちこそ", "君こそ見てたじゃないか"],
    ),
  ],
  vagueIrritationResult: "2人はなんとなく合わず苛立っているようだ。",
  // 志向が一致（気が合う）
  orientationMatch: {
    bravery: {
      brave: [
        pairToneTexts(
          ["怖がってたら何も始まらないよな！", "危険を恐れてちゃ冒険者失格だ！"],
          ["怖がっていては、何も始まりません", "リスクを取る判断も必要ですね"],
          ["怖がってたら何も始まらないよね", "勇気を出すのも大事だよね"],
        ),
        pairToneTexts(
          ["その通りだ！", "ああ、突っ込むしかねえ！"],
          ["その通りです", "同意します。踏み込むべき場面があります"],
          ["その通りだね", "うん、勇気って大事だね"],
        ),
      ],
      cautious: [
        pairToneTexts(
          ["まずは下調べからだよな！", "油断して突っ込むのは馬鹿のやることだ！"],
          ["まずは下調べからですね", "事前の確認が何より重要です"],
          ["まずは下調べからだよね", "慎重にいくのが安心だね"],
        ),
        pairToneTexts(
          ["ああ、油断は禁物だ！", "その通り、命あっての物種だ！"],
          ["ええ、油断は禁物です", "同意します。慎重さが身を守ります"],
          ["うん、油断は禁物だね", "そうだね、安全第一だよ"],
        ),
      ],
      normal: [
        pairToneTexts(
          ["無理はしないに限るよな！", "身の丈に合った冒険が一番だ！"],
          ["無理はしないに限ります", "身の丈に合った判断が大切ですね"],
          ["無理はしないに限るよね", "ほどほどが一番だよね"],
        ),
        pairToneTexts(
          ["おう、それが一番だ！", "ああ、無茶は禁物だ！"],
          ["ええ、それが一番です", "同意します。無理のない範囲が良い"],
          ["うん、それが一番だね", "そうだね、無理はよくないよ"],
        ),
      ],
    },
    judgment: {
      intuition: [
        pairToneTexts(
          ["ごちゃごちゃ考えずに突っ込んだらいいんだよ！", "理屈より勘だ、勘！"],
          ["考えすぎず、直感に従うべき場面もあります", "理屈より勘が当たることもありますね"],
          ["あんまり考えずに突っ込んじゃえばいいんだよ", "勘を信じるのも大事だよね"],
        ),
        pairToneTexts(
          ["その通りだ！", "ああ、迷ってる暇はねえ！"],
          ["その通りです", "同意します。直感も判断材料です"],
          ["その通りだね", "うん、勘って大事だね"],
        ),
      ],
      deliberation: [
        pairToneTexts(
          ["よく考えてから動くべきだよな！", "頭を使わねえ奴から死んでいくんだ！"],
          ["よく考えてから動くべきです", "計画を立ててから行動しましょう"],
          ["よく考えてから動くのがいいよね", "落ち着いて考えるの、大事だね"],
        ),
        pairToneTexts(
          ["ああ、計画が大事だ！", "その通り、段取り八分だ！"],
          ["ええ、計画が大事です", "同意します。熟慮が結果を左右します"],
          ["うん、計画って大事だね", "そうだね、よく考えるのが一番だよ"],
        ),
      ],
      normal: [
        pairToneTexts(
          ["考えすぎも考えなさすぎも良くないよな！", "ほどほどに考えて、ほどほどに動くのが一番だ！"],
          ["考えすぎも、考えなさすぎも良くありません", "バランスの取れた判断が大切ですね"],
          ["考えすぎも考えなさすぎも良くないよね", "ほどほどが一番だよね"],
        ),
        pairToneTexts(
          ["おう、ほどほどが一番だ！", "ああ、その加減が大事だ！"],
          ["ええ、ほどほどが一番です", "同意します。加減が重要ですね"],
          ["うん、ほどほどが一番だね", "そうだね、その加減だよね"],
        ),
      ],
    },
  },
  // 志向が正反対（批判）。1行目は brave／intuition の側、2行目は反対側
  orientationClash: {
    bravery: [
      pairToneTexts(
        ["怖がってばかりじゃ何もできないぞ！", "びくびくしてんじゃねえよ！"],
        ["怖がってばかりでは、何もできませんよ", "慎重すぎて機会を逃しています"],
        ["怖がってばかりじゃ、何もできないよ", "もう少し勇気を出してもいいんじゃないかな"],
      ),
      pairToneTexts(
        ["無謀なだけだ！", "死に急いでんじゃねえよ！"],
        ["無謀なだけです", "勇気と無謀は違いますよ"],
        ["それは無謀だと思うなあ", "もう少し慎重でもいいんじゃないかな"],
      ),
    ],
    judgment: [
      pairToneTexts(
        ["ごちゃごちゃ考えすぎだ！", "理屈ばっかり並べてんじゃねえ！"],
        ["考えすぎです。機を逸していますよ", "理屈に縛られすぎていますね"],
        ["ちょっと考えすぎじゃないかな", "もう少し気楽にいこうよ"],
      ),
      pairToneTexts(
        ["考えなしが何を言う！", "勘だけで生き残れるかよ！"],
        ["考えなしですね。根拠がありません", "直感だけでは危険ですよ"],
        ["考えなしなのは心配だなあ", "もう少し考えた方がいいと思うよ"],
      ),
    ],
  },
  // 志向が合わないが「普通」が絡む場合の、穏やかなすれ違い
  orientationMismatchNormal: [
    pairToneTexts(
      ["考え方が合わないな……", "てめえとは話が合わねえ"],
      ["考え方が合いませんね", "価値観が異なるようです"],
      ["考えが合わないな", "ちょっと考え方が違うみたいだね"],
    ),
    pairToneTexts(
      ["……そうだな", "ああ、合わねえな"],
      ["……そうですね", "ええ、合わないようです"],
      ["……そうだね", "うん、合わないかもね"],
    ),
  ],
  // 種族が一致
  raceMatch: [
    pairToneTexts(
      ["同じ{race}同士、気が楽だな！", "{race}同士だと話が早いぜ！"],
      ["同じ{race}同士、気が楽ですね", "{race}同士だと、話が通じやすい"],
      ["同じ{race}同士、気が楽だね", "{race}同士だとほっとするなあ"],
    ),
    pairToneTexts(
      ["ああ、話が通じやすいよ！", "おう、同族は心強いぜ！"],
      ["ええ、話が通じやすいです", "同族がいると心強いですね"],
      ["うん、話が通じやすいよね", "そうだね、心強いよ"],
    ),
  ],
  // ランクが近似
  rankMatch: [
    pairToneTexts(
      ["同じくらいの腕前同士、気が楽だな！", "互角の相手は話しやすいぜ！"],
      ["同じくらいの腕前同士、気が楽ですね", "実力が近いと、話しやすいものです"],
      ["同じくらいの腕前同士、気が楽だね", "腕前が近いとほっとするなあ"],
    ),
    pairToneTexts(
      ["ああ、背伸びしなくていい！", "おう、対等に話せるのがいい！"],
      ["ええ、背伸びしなくていい", "対等に話せるのは良いことです"],
      ["うん、背伸びしなくていいね", "そうだね、対等なのが一番だよ"],
    ),
  ],
  // ランク差（1行目はランクが上の側）
  rankMismatch: [
    pairToneTexts(
      ["格下と同席か……", "ふん、格下が隣とはな"],
      ["格下と同席ですか……", "実力差のある相手ですね"],
      ["格下の子と同席かあ……", "ちょっと腕前に差があるなあ"],
    ),
    pairToneTexts(
      ["見下すなよ！", "格上ぶってんじゃねえ！"],
      ["見下さないでください", "格上ぶるのは感心しませんね"],
      ["見下さないでほしいな", "格上ぶられると悲しいなあ"],
    ),
  ],
  // 好みが一致
  prefMatch: [
    pairToneTexts(
      ["{value}が一番好きなんだよな！", "{value}こそ至高だぜ！"],
      ["{value}が一番好きなんです", "{value}の良さは格別ですね"],
      ["{value}が一番好きなんだよね", "{value}っておいしいよね"],
    ),
    pairToneTexts(
      ["わかる！あれは外せない！", "おう、{value}は最高だ！"],
      ["分かります。あれは外せません", "{value}は私も好みです"],
      ["わかる、あれは外せないよね", "うん、{value}大好きだよ"],
    ),
  ],
  // 好みが違う（1行目は自分の好み、2行目は相手の好み）
  prefMismatch: [
    pairToneTexts(
      ["{value}の良さがわからないのか！", "{value}こそ一番うまいだろ！"],
      ["{value}の良さが分かりませんか", "{value}の方が優れていると思いますが"],
      ["{value}の良さ、わからないのかな", "{value}っておいしいと思うんだけどな"],
    ),
    pairToneTexts(
      ["{value}の方がうまいだろ！", "いや、{value}が一番だ！"],
      ["{value}の方が美味しいでしょう", "いえ、{value}の方が好みです"],
      ["{value}の方がおいしいと思うな", "ううん、{value}の方が好きだな"],
    ),
  ],
  // 一番好きな値は同じだが、片方の評価が低い場合
  prefMismatchSameValue: [
    pairToneTexts(
      ["{value}が一番うまいよな！", "{value}こそ至高だぜ！"],
      ["{value}が一番美味しいですよね", "{value}の良さは格別です"],
      ["{value}が一番おいしいよね", "{value}って最高だよね"],
    ),
    pairToneTexts(
      ["そこまで好きじゃねえな", "ふん、普通だろ"],
      ["そこまで好きではありません", "評価するほどではないと思います"],
      ["そこまで好きじゃないなあ", "うーん、普通かなあ"],
    ),
  ],
  // 好みの値が定まらない場合など、内容を特定しないすれ違い
  prefMismatchGeneric: [
    pairToneTexts(
      ["好みが合わないな……", "てめえとは好みが合わねえ"],
      ["好みが合いませんね", "嗜好が異なるようです"],
      ["好みが合わないなあ", "ちょっと好みが違うみたいだね"],
    ),
    pairToneTexts(
      ["……ああ", "合わねえな"],
      ["……ええ", "合わないようですね"],
      ["……うん", "そうだね、合わないかも"],
    ),
  ],
};

// 会話の1行を作る（話者と文面）
function pairDialogueLine(adventurer, text) {
  return { name: adventurer.name, text: text };
}

// テンプレートの {value} などを置き換える
function fillPairTemplate(text, replacements) {
  let result = text;
  Object.keys(replacements).forEach(function (key) {
    result = result.split("{" + key + "}").join(replacements[key]);
  });
  return result;
}

// 話者の口調に合うセリフ候補から1つ選ぶ（{value} などの差し込みも行う）
function pickPairDialogueText(adventurer, slot, replacements) {
  const tone =
    typeof getPersonalityTone === "function"
      ? getPersonalityTone(adventurer)
      : "穏やか";
  const candidates = slot[tone] || slot["穏やか"];
  const text = pickRandom(candidates);
  return replacements ? fillPairTemplate(text, replacements) : text;
}

// 2行のやりとりを作る（各行は話者それぞれの口調で選ぶ）
function pairDialoguePair(
  texts,
  adventurerA,
  adventurerB,
  replacementsA,
  replacementsB,
) {
  return [
    pairDialogueLine(
      adventurerA,
      pickPairDialogueText(adventurerA, texts[0], replacementsA),
    ),
    pairDialogueLine(
      adventurerB,
      pickPairDialogueText(adventurerB, texts[1], replacementsB),
    ),
  ];
}

// ===== 会話による判明 =====
// 会話の内容になった項目がまだ「？」（未判明）なら、その分だけ判明させる。
// 能力は帯（低/中/高）までで、正確な数値までは判明しない。
// 志向は確定、好みはその値の評価が判明する。すでに分かっていれば何もしない。
// 判明した分は、結果文に出す「〜と分かった」の材料（clause）として返す。

// 能力値の帯の番号（低0／中1／高2）
function getAbilityBandIndex(value) {
  return ABILITY_TIERS.indexOf(getAbilityTier(value));
}

// 能力の帯を判明させる（未判明のときだけ段階1にする）
function revealPairAbilityBand(adventurer, field) {
  const store = knowledge[adventurer.id];
  if (!store || store[field.key] !== 0) return null;

  store[field.key] = 1;
  const display = getAbilityRevealDisplay(adventurer.abilities[field.key], 1);
  return {
    kind: "ability",
    fieldKey: field.key,
    display: display,
    clause: adventurer.name + "の" + field.label + "は" + display,
  };
}

// 志向を判明させる（未判明のときだけ確定させる）
function revealPairOrientation(adventurer, field) {
  const store = knowledge[adventurer.id];
  if (!store || store[field.key] !== 0) return null;

  store[field.key] = 3;
  const valueName = field.values[adventurer.personality[field.key]];
  return {
    kind: "orientation",
    fieldKey: field.key,
    display: valueName,
    clause: adventurer.name + "の" + field.label + "は「" + valueName + "」",
  };
}

// 好みの値を判明させる（未判明のときだけ評価を入れる）
function revealPairPreference(adventurer, category, key, value) {
  const info = PREF_CATEGORIES[category];
  const store = knowledge[adventurer.id];
  if (!store || !isPlainObject(store[info.storeKey])) return null;
  if (!isPlainObject(store[info.storeKey][key])) return null;
  if (store[info.storeKey][key][value] !== null) return null;

  // 飲み物の数値項目は、理想値が分かれば全値の評価が分かる
  if (category === "drink" && DRINK_NUMERIC_PREF_KEYS.includes(key)) {
    const ideal = getDrinkIdeal(adventurer, key);
    if (store[info.storeKey][key][ideal] !== null) return null;
    validDrinkValues[key].forEach(function (v) {
      store[info.storeKey][key][v] = adventurer.preferences.drink[key][v];
    });
    return {
      kind: "pref",
      fieldKey: category + ":" + key,
      display: ideal,
      clause:
        adventurer.name +
        "の" +
        info.prefix +
        info.labels[key] +
        "の理想は" +
        ideal,
    };
  }

  const rating = adventurer.preferences[category][key][value];
  store[info.storeKey][key][value] = rating;
  return {
    kind: "pref",
    fieldKey: category + ":" + key,
    display: value,
    clause:
      adventurer.name +
      "の" +
      info.prefix +
      info.labels[key] +
      "「" +
      value +
      "」は" +
      getRatingLabel(rating) +
      "（" +
      rating +
      "）",
  };
}

// 判明した材料から、結果文の1行を作る（判明が無ければ null）
// 2人とも同じ能力で同じ帯なら「2人は体力が中（4〜6）だと分かった」の形にまとめる
function buildPairRevealNote(reveals) {
  const entries = reveals.filter(function (entry) {
    return entry !== null;
  });
  if (entries.length === 0) return null;

  if (
    entries.length === 2 &&
    entries[0].kind === entries[1].kind &&
    entries[0].fieldKey === entries[1].fieldKey &&
    entries[0].display === entries[1].display &&
    entries[0].kind !== "pref"
  ) {
    const field =
      entries[0].kind === "ability"
        ? abilityFields.find(function (f) {
            return f.key === entries[0].fieldKey;
          })
        : personalityFields.find(function (f) {
            return f.key === entries[0].fieldKey;
          });
    const subject =
      entries[0].kind === "ability"
        ? "2人は" + field.label + "が" + entries[0].display
        : "2人の" + field.label + "は「" + entries[0].display + "」";
    return subject + "だと分かった。";
  }

  return (
    entries
      .map(function (entry) {
        return entry.clause;
      })
      .join("、") + "と分かった。"
  );
}

// ===== 会話の組み立て =====

// 能力で帯の差がある分野の一覧（優っている側つき）を返す
function getPairAbilityBandGaps(adventurerA, adventurerB) {
  const gaps = [];
  abilityFields.forEach(function (field) {
    const bandA = getAbilityBandIndex(adventurerA.abilities[field.key]);
    const bandB = getAbilityBandIndex(adventurerB.abilities[field.key]);
    if (bandA === bandB) return;
    gaps.push({
      field: field,
      attacker: bandA > bandB ? adventurerA : adventurerB,
      defender: bandA > bandB ? adventurerB : adventurerA,
      diff: Math.abs(bandA - bandB),
    });
  });
  return gaps;
}

// 帯差の候補から1つ選ぶ。抽選に含まれた能力を優先し、帯差が大きいものを優先する
function pickPairAbilityGap(gaps, drawnAbilityKeys) {
  if (gaps.length === 0) return null;
  const drawn = gaps.filter(function (gap) {
    return drawnAbilityKeys.includes(gap.field.key);
  });
  const pool = drawn.length > 0 ? drawn : gaps;
  const maxDiff = Math.max.apply(
    null,
    pool.map(function (gap) {
      return gap.diff;
    }),
  );
  return pickRandom(
    pool.filter(function (gap) {
      return gap.diff === maxDiff;
    }),
  );
}

// 能力批判の会話を作る（ユーザー指定の特例）
// 抽選項目に関係なく、帯で相手に優っている分野で批判し、批判された側は
// 自分が優っている分野で言い返す。言い返せる分野が無ければ「ぐぬぬ……」。
// 帯差のある分野が1つも無ければ null（呼び出し側で「なんとなく合わない」形に替える）
function buildAbilityCriticism(score, adventurerA, adventurerB) {
  const gaps = getPairAbilityBandGaps(adventurerA, adventurerB);
  if (gaps.length === 0) return null;

  const drawnAbilityKeys = score.drawn
    .filter(function (entry) {
      return entry.def.kind === "ability";
    })
    .map(function (entry) {
      return entry.def.abilityKey;
    });

  const attack = pickPairAbilityGap(gaps, drawnAbilityKeys);
  const retort = pickPairAbilityGap(
    gaps.filter(function (gap) {
      return gap.attacker === attack.defender;
    }),
    drawnAbilityKeys,
  );

  const lines = [
    pairDialogueLine(
      attack.attacker,
      pickPairDialogueText(
        attack.attacker,
        PAIR_DIALOGUE_TEXTS.abilityCriticism[attack.field.key],
      ),
    ),
    retort
      ? pairDialogueLine(
          attack.defender,
          pickPairDialogueText(
            attack.defender,
            PAIR_DIALOGUE_TEXTS.abilityRetort[retort.field.key],
          ),
        )
      : pairDialogueLine(
          attack.defender,
          pickPairDialogueText(attack.defender, PAIR_DIALOGUE_TEXTS.noRetort),
        ),
  ];

  const reveals = [revealPairAbilityBand(attack.attacker, attack.field)];
  if (retort) {
    reveals.push(revealPairAbilityBand(attack.defender, retort.field));
  }

  return { lines: lines, reveals: reveals };
}

// 選ばれた項目から会話を作る（良イベント用）
function buildMatchedPairConversation(def, adventurerA, adventurerB) {
  if (def.kind === "ability") {
    const field = abilityFields.find(function (f) {
      return f.key === def.abilityKey;
    });
    const valueA = adventurerA.abilities[def.abilityKey];
    const valueB = adventurerB.abilities[def.abilityKey];
    // 両方とも低なら苦労の共有、どちらか一方でも中以上なら褒め合い
    // （低と中の混在＝3と4の近似は、褒め合いに寄せる）
    const texts =
      Math.max(valueA, valueB) <= ABILITY_TIERS[0].max
        ? PAIR_DIALOGUE_TEXTS.abilityHardship[def.abilityKey]
        : PAIR_DIALOGUE_TEXTS.abilityPraise[def.abilityKey];
    return {
      lines: pairDialoguePair(texts, adventurerA, adventurerB),
      reveals: [
        revealPairAbilityBand(adventurerA, field),
        revealPairAbilityBand(adventurerB, field),
      ],
    };
  }

  if (def.kind === "orientation") {
    const field = personalityFields.find(function (f) {
      return f.key === def.personalityKey;
    });
    const texts =
      PAIR_DIALOGUE_TEXTS.orientationMatch[def.personalityKey][
        adventurerA.personality[def.personalityKey]
      ];
    return {
      lines: pairDialoguePair(texts, adventurerA, adventurerB),
      reveals: [
        revealPairOrientation(adventurerA, field),
        revealPairOrientation(adventurerB, field),
      ],
    };
  }

  if (def.kind === "pref") {
    const favorite = getFavoritePref(adventurerA, def.category, def.prefKey);
    const texts = PAIR_DIALOGUE_TEXTS.prefMatch;
    return {
      lines: pairDialoguePair(
        texts,
        adventurerA,
        adventurerB,
        { value: getPairPrefValuePhrase(def.category, def.prefKey, favorite.value) },
        { value: getPairPrefValuePhrase(def.category, def.prefKey, favorite.value) },
      ),
      reveals: [
        revealPairPreference(
          adventurerA,
          def.category,
          def.prefKey,
          favorite.value,
        ),
        revealPairPreference(
          adventurerB,
          def.category,
          def.prefKey,
          favorite.value,
        ),
      ],
    };
  }

  if (def.kind === "race") {
    const texts = PAIR_DIALOGUE_TEXTS.raceMatch;
    return {
      lines: pairDialoguePair(
        texts,
        adventurerA,
        adventurerB,
        { race: adventurerA.race },
        { race: adventurerB.race },
      ),
      reveals: [],
    };
  }

  // rank（ランク近似）
  const texts = PAIR_DIALOGUE_TEXTS.rankMatch;
  return {
    lines: pairDialoguePair(texts, adventurerA, adventurerB),
    reveals: [],
  };
}

// 選ばれた項目から会話を作る（険悪用。能力は buildAbilityCriticism が担当）
function buildMismatchedPairConversation(def, adventurerA, adventurerB) {
  if (def.kind === "orientation") {
    const field = personalityFields.find(function (f) {
      return f.key === def.personalityKey;
    });
    const valueA = adventurerA.personality[def.personalityKey];
    const valueB = adventurerB.personality[def.personalityKey];
    const positiveValue =
      def.personalityKey === "bravery" ? "brave" : "intuition";
    const negativeValue =
      def.personalityKey === "bravery" ? "cautious" : "deliberation";

    let lines;
    if (
      (valueA === positiveValue && valueB === negativeValue) ||
      (valueA === negativeValue && valueB === positiveValue)
    ) {
      const texts = PAIR_DIALOGUE_TEXTS.orientationClash[def.personalityKey];
      const first = valueA === positiveValue ? adventurerA : adventurerB;
      const second = valueA === positiveValue ? adventurerB : adventurerA;
      lines = pairDialoguePair(texts, first, second);
    } else {
      const texts = PAIR_DIALOGUE_TEXTS.orientationMismatchNormal;
      lines = pairDialoguePair(texts, adventurerA, adventurerB);
    }

    return {
      lines: lines,
      reveals: [
        revealPairOrientation(adventurerA, field),
        revealPairOrientation(adventurerB, field),
      ],
    };
  }

  if (def.kind === "pref") {
    const favoriteA = getFavoritePref(adventurerA, def.category, def.prefKey);
    const favoriteB = getFavoritePref(adventurerB, def.category, def.prefKey);

    if (!favoriteA || !favoriteB) {
      const texts = PAIR_DIALOGUE_TEXTS.prefMismatchGeneric;
      return {
        lines: pairDialoguePair(texts, adventurerA, adventurerB),
        reveals: [],
      };
    }

    const texts =
      favoriteA.value === favoriteB.value
        ? PAIR_DIALOGUE_TEXTS.prefMismatchSameValue
        : PAIR_DIALOGUE_TEXTS.prefMismatch;
    return {
      lines: pairDialoguePair(
        texts,
        adventurerA,
        adventurerB,
        { value: getPairPrefValuePhrase(def.category, def.prefKey, favoriteA.value) },
        { value: getPairPrefValuePhrase(def.category, def.prefKey, favoriteB.value) },
      ),
      reveals: [
        revealPairPreference(
          adventurerA,
          def.category,
          def.prefKey,
          favoriteA.value,
        ),
        revealPairPreference(
          adventurerB,
          def.category,
          def.prefKey,
          favoriteB.value,
        ),
      ],
    };
  }

  // rank（ランク差）。ランクが上の側が先に言う
  const rankIndexA = QUEST_RANKS.indexOf(getAdventurerRank(adventurerA));
  const rankIndexB = QUEST_RANKS.indexOf(getAdventurerRank(adventurerB));
  const higher = rankIndexA < rankIndexB ? adventurerA : adventurerB;
  const lower = rankIndexA < rankIndexB ? adventurerB : adventurerA;
  const texts = PAIR_DIALOGUE_TEXTS.rankMismatch;
  return {
    lines: pairDialoguePair(texts, higher, lower),
    reveals: [],
  };
}

// 判定結果から会話を組み立て、判明も適用する
// 戻り値：{ lines: [{name, text} ×2], revealNote: string|null,
//           vagueIrritation: boolean（帯差が無く、なんとなく合わない形か） }
function buildPairConversation(score, adventurerA, adventurerB) {
  let conversation;

  if (score.total >= 4) {
    const matchedDefs = score.drawn
      .filter(function (entry) {
        return entry.matched;
      })
      .map(function (entry) {
        return entry.def;
      });
    conversation = buildMatchedPairConversation(
      pickRandom(matchedDefs),
      adventurerA,
      adventurerB,
    );
  } else if (score.total >= 2) {
    // 普通：短い挨拶だけ。判明はしない
    const texts = PAIR_DIALOGUE_TEXTS.greeting;
    conversation = {
      lines: pairDialoguePair(texts, adventurerA, adventurerB),
      reveals: [],
    };
  } else {
    // 険悪：合わなかった項目から1つ選ぶ。種族の違いは批判の材料にしない
    const candidateDefs = score.drawn
      .filter(function (entry) {
        return !entry.matched && entry.def.kind !== "race";
      })
      .map(function (entry) {
        return entry.def;
      });

    const def = candidateDefs.length > 0 ? pickRandom(candidateDefs) : null;
    if (def && def.kind !== "ability") {
      conversation = buildMismatchedPairConversation(
        def,
        adventurerA,
        adventurerB,
      );
    } else {
      // 能力批判の形になる場合。ただし互いに帯で勝る分野が無い
      // （ほぼ同じパラメータ）ときは能力批判にせず、
      // なんとなく合わない苛立ちとして描く（能力の判明もしない）
      conversation =
        buildAbilityCriticism(score, adventurerA, adventurerB) || {
          lines: pairDialoguePair(
            PAIR_DIALOGUE_TEXTS.vagueIrritation,
            adventurerA,
            adventurerB,
          ),
          reveals: [],
          vagueIrritation: true,
        };
    }
  }

  const revealNote = buildPairRevealNote(conversation.reveals);
  if (revealNote && typeof saveGame === "function") saveGame();

  return {
    lines: conversation.lines,
    revealNote: revealNote,
    vagueIrritation: !!conversation.vagueIrritation,
  };
}

// ===== 出来事の実行 =====

// 良イベントの追加イベント（一致した項目ごとに内容が変わる）
// 種族・志向・ランクの一致には専用の例がないので、店主を交えて意気投合し、
// 2人と店主の友好度がさらに上がる扱いにした
function applyPairAdditionalEvent(def, adventurerA, adventurerB, lines) {
  if (def.kind === "ability" && def.abilityKey === "stamina") {
    money += PAIR_STAMINA_EVENT_GOLD;
    lines.push(
      "体力自慢の2人が、一般客も巻き込んで腕自慢大会を開いた。店は大賑わいだ。（所持金 +" +
        PAIR_STAMINA_EVENT_GOLD +
        "G）",
    );
    return;
  }

  if (def.kind === "ability" && def.abilityKey === "magic") {
    const notes = [adventurerA, adventurerB].map(function (adventurer) {
      const summary = revealRandomUnknownPreference(adventurer);
      return (
        adventurer.name +
        "：" +
        (summary || "好みはすでに全部判明している。")
      );
    });
    lines.push(
      "洞察の合う2人の情報交換に花が咲いた。" + notes.join("／"),
    );
    return;
  }

  if (def.kind === "ability" && def.abilityKey === "speed") {
    reputation += 1;
    lines.push(
      "速さ自慢の2人が、曲芸のような手捌きを見せて客を沸かせた。（評判 +1）",
    );
    return;
  }

  if (def.kind === "ability" && def.abilityKey === "experience") {
    reputation += 1;
    lines.push(
      "経験の合う2人が冒険譚を披露し、店中が聞き入った。（評判 +1）",
    );
    return;
  }

  if (def.kind === "pref") {
    money += PAIR_PREF_EVENT_GOLD;
    lines.push(
      "好みの合う2人が意気投合し、店主に奢ってくれた。大盤振る舞いだ。（所持金 +" +
        PAIR_PREF_EVENT_GOLD +
        "G）",
    );
    return;
  }

  addFriendship(adventurerA.id, PAIR_FRIENDSHIP_GAIN);
  addFriendship(adventurerB.id, PAIR_FRIENDSHIP_GAIN);
  lines.push(
    "店主を交えて意気投合し、店主との仲も深まった。（2人の友好度 +" +
      PAIR_FRIENDSHIP_GAIN +
      "）",
  );
}

// 悪い追加イベント（口喧嘩か、物を壊すか）。友好度には影響しない
// 物を壊す場合は資金の損害になる（飲み物の在庫は廃止したので、瓶は割れない）。
// 資金はマイナスにならないので、損害は今の所持金を上限にする
function applyPairBadEvent(adventurerA, adventurerB, lines) {
  if (Math.random() < 0.5) {
    reputation -= 1;
    lines.push(
      "大声で口喧嘩が始まり、店の評判が下がった。（評判 -1）",
    );
    return;
  }

  const damage = Math.min(money, PAIR_BREAKAGE_GOLD);
  money -= damage;
  lines.push(
    damage > 0
      ? "喧嘩で物を壊された。（所持金 -" + damage + "G）"
      : "喧嘩で物を壊されたが、失うお金はなかった。",
  );
}

// 出来事を判定して、効果を適用し、表示用の文を返す
// drawnDefs を渡すと、その項目で判定する（テスト用）
// 戻り値：{ text, situation, dialogueLines, resultLines, total, score, softened }
//   text：記録用の全文（相性の内訳を含む）
//   situation／dialogueLines／resultLines：専用画面の3部構成
//   （相性の内訳は画面に出さず、記録にだけ残す）
function runPairEvent(indexA, indexB, drawnDefs) {
  const adventurerA = adventurers[indexA];
  const adventurerB = adventurers[indexB];

  const score = calculatePairScore(indexA, indexB, drawnDefs);
  const total = score.total;

  let softened = false;
  const effectLines = [];

  const situation =
    adventurerA.name + "と" + adventurerB.name + "が隣同士で座っている。";

  // 会話を組み立てる（会話の内容になった項目の判明もここで適用される）
  const conversation = buildPairConversation(score, adventurerA, adventurerB);

  if (total >= 4) {
    // 良イベント：主な効果を1つ抽選する
    const main = pickRandom(["friendship", "sales", "reputation"]);

    if (main === "friendship") {
      addFriendship(adventurerA.id, PAIR_FRIENDSHIP_GAIN);
      addFriendship(adventurerB.id, PAIR_FRIENDSHIP_GAIN);
      effectLines.push(
        "店主も加わり、3人で楽しく飲んだ。2人と店主の仲が深まった。（2人の友好度 +" +
          PAIR_FRIENDSHIP_GAIN +
          "）",
      );
    } else if (main === "sales") {
      todaysGeneralOrderEffect = "double";
      effectLines.push(
        "楽しげな2人に釣られて、他の客も楽しんでいる。一般客がよく注文しそうだ。",
      );
    } else {
      reputation += 1;
      effectLines.push("明るい雰囲気が噂になり、店の評判が上がった。（評判 +1）");
    }

    // 追加イベント：合計点が高いほど起きやすい
    // （2026-12-08 候補Aで良の閾値が4点になったため、起点を（合計−2）から
    //   （合計−3）に変更：4点→25%、5点→50%、6点→75%、7点→100%。100%でキャップ）
    // 装飾品の pairExtraBonus は、この発生率に加算する【仮置き】
    const pairExtraBonus =
      typeof getDecorationEffectValue === "function"
        ? getDecorationEffectValue("pairExtraBonus")
        : 0;
    const chance = Math.min(
      1,
      (total - 3) * PAIR_ADDITIONAL_CHANCE_PER_POINT + pairExtraBonus,
    );
    const matchedDefs = score.drawn
      .filter(function (entry) {
        return entry.matched;
      })
      .map(function (entry) {
        return entry.def;
      });

    if (matchedDefs.length > 0 && Math.random() < chance) {
      applyPairAdditionalEvent(
        pickRandom(matchedDefs),
        adventurerA,
        adventurerB,
        effectLines,
      );
    }
  } else if (total >= 2) {
    effectLines.push(pickRandom(PAIR_NORMAL_RESULT_TEXTS));
  } else {
    // 装飾品の softenBad：険悪になるはずが、確率で「普通（挨拶のみ）」に
    // 緩和される【仮置き】。緩和したら、その日の客足への悪影響も無くなる
    const softenChance =
      typeof getDecorationEffectValue === "function"
        ? getDecorationEffectValue("softenBad")
        : 0;

    if (softenChance > 0 && Math.random() < softenChance) {
      softened = true;
      effectLines.push(
        "2人の間に険悪な空気が流れかけたが、店の雰囲気が場を和ませた。",
      );
    } else {
      todaysGeneralOrderEffect = "down";
      effectLines.push(
        conversation.vagueIrritation
          ? PAIR_DIALOGUE_TEXTS.vagueIrritationResult +
              "一般客の注文も減ってしまいそうだ。"
          : "2人の間には険悪な雰囲気が漂っている。一般客の注文も減ってしまいそうだ。",
      );

      // 悪い追加イベント：合計点が低いほど起きやすい（100%でキャップ）
      const chance = Math.min(
        1,
        (2 - total) * PAIR_ADDITIONAL_CHANCE_PER_POINT,
      );

      if (Math.random() < chance) {
        applyPairBadEvent(adventurerA, adventurerB, effectLines);
      }
    }
  }

  // その日の結果を控える（日次評判③：良イベントのときだけ成立。
  // 和らいだ日は良イベントではないので不成立）
  todaysPairEventOutcome = softened
    ? "softened"
    : total >= 4
      ? "good"
      : total >= 2
        ? "normal"
        : "bad";

  // 結果文：判明の旨を先に、効果の文をあとに並べる
  const resultLines = conversation.revealNote
    ? [conversation.revealNote].concat(effectLines)
    : effectLines;

  if (typeof saveGame === "function") saveGame();

  // 記録用の全文（相性の内訳は画面に出さず、ここにだけ残す）
  const itemsText = score.drawn
    .map(function (entry) {
      return entry.def.label + (entry.matched ? "○" : "×");
    })
    .join("・");
  const logLines = ["【冒険者同士の出来事】" + situation]
    .concat(
      conversation.lines.map(function (line) {
        return line.name + "「" + line.text + "」";
      }),
    )
    .concat([
      "2人の相性：" +
        itemsText +
        (score.moodModifier !== 0
          ? "　機嫌" + (score.moodModifier > 0 ? "+" : "") + score.moodModifier
          : "") +
        "　合計" +
        total +
        "点",
    ])
    .concat(resultLines);

  return {
    text: logLines.join("\n"),
    situation: situation,
    dialogueLines: conversation.lines,
    resultLines: resultLines,
    total: total,
    score: score,
    softened: softened,
  };
}

// 今日の出来事が、まだ発生していないペアとして残っているか
// （来客1人以下でペアが組めない日は false）
function hasPendingPairEvent() {
  return Array.isArray(todaysPairIndexes) && !todaysPairEventFired;
}

// 「全員の対応を終える」を押したときに呼ぶ（tavern.js の nextAdventurer）。
// 全員の対応が終わっていることを確認して、出来事を1日1回だけ発生させ、
// 専用画面（状況→会話→結果）に表示する。発生させたら結果を、
// ペアが無い・発生済み・対応が終わっていない場合は null を返す。
// 一般客への影響は、その日の終わりの一般客処理（リザルトへ進む時点）に間に合う
function tryFirePairEvent() {
  if (!hasPendingPairEvent()) return null;
  if (handledCount < getTodaysVisitorCount()) return null;

  todaysPairEventFired = true;

  const indexA = todaysPairIndexes[0];
  const indexB = todaysPairIndexes[1];

  const result = runPairEvent(indexA, indexB);

  addLog(day + "日目：" + result.text.split("\n").join(" "));

  // 出来事の要点をテロップでも知らせる
  const pairTone = result.softened
    ? "の険悪な空気が、店の雰囲気で和らいだ"
    : result.total >= 4
      ? "が意気投合した"
      : result.total >= 2
        ? "は穏やかに飲んでいる"
        : "の間が険悪になった";
  pushTelop(
    "冒険者同士の出来事：" +
      adventurers[indexA].name +
      "と" +
      adventurers[indexB].name +
      pairTone,
  );

  // 会話や情報交換で判明した場合に備えて、2人の情報を描き直す
  [indexA, indexB].forEach(function (i) {
    const info = document.getElementById("info" + i);
    if (info) {
      renderAdventurerInfo(adventurers[i], info);
    }
  });

  // 専用画面に表示する（tavern.js）
  if (typeof showPairEventStep === "function") {
    showPairEventStep(result);
  }

  updateStatus();

  return result;
}
