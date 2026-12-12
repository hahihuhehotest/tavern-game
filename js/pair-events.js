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
//      酒の好み4種）から PAIR_DRAW_COUNT 項目（現在6項目）を抽選し、
//      一致した項目数＋機嫌の補正で合計点を出す
//        種族・志向：同じなら +1
//        ランク・能力：差が1以内なら +1
//        料理・酒の好み：その項目で一番好きな値が同じで、2人とも評価点が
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
//   "double"：良い出来事で、料理・酒それぞれ2回判定する（2回とも当たれば2つ注文）
var todaysGeneralOrderEffect = null;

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
        label: (category === "dish" ? "料理" : "酒") + "の" + info.tableLabels[key],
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

  knowledge[adventurer.id][PREF_CATEGORIES[picked.category].storeKey][
    picked.key
  ][picked.value] = picked.rating;

  if (typeof saveGame === "function") saveGame();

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
// 文面は仮置き。直すときはこのテーブルだけ書き換えればよい。
// {value} は話者の好みの値、{race} は種族名に置き換わる。
const PAIR_DIALOGUE_TEXTS = {
  // 普通（挨拶のみ）
  greeting: ["こんばんは", "ああ、こんばんは"],
  // 能力が近似していて、どちらか一方でも中以上（褒め合い）
  abilityPraise: {
    stamina: ["お前、強そうだな！", "お前こそ、よく鍛えられているな！"],
    magic: ["よく見ているな。観察眼が鋭い", "お前もな。細かい所によく気づく"],
    speed: ["身のこなしが軽いな", "お前も速そうだ。追いつく自信がないよ"],
    experience: ["場数を踏んでる顔だな", "お前も修羅場をくぐってきた口だろ"],
  },
  // 能力がどちらも低で一致（苦労の共有）
  abilityHardship: {
    stamina: ["力仕事がどうにも苦手でさ……", "わかる。重い荷物でいつも苦労する"],
    magic: [
      "相手の動きを読むのが苦手でさ",
      "わかるぞ。討伐の時に苦労する時あるよな",
    ],
    speed: ["逃げ足には自信がなくてね", "わかる。追いつかれそうでいつも冷や冷やする"],
    experience: ["まだまだ経験が足りなくて……", "わかるよ。知らないことばかりだ"],
  },
  // 能力批判：帯で優っている側が、劣っている側を批判する1行目
  abilityCriticism: {
    stamina: "そんな貧相な体で大丈夫か？",
    magic: "もう少し周りを見て動けよ",
    speed: "そんなにのろくて、逃げ切れるのか？",
    experience: "経験不足のひよっこが偉そうに",
  },
  // 能力批判への言い返し：言い返す側が優っている分野で返す2行目
  abilityRetort: {
    stamina: "そっちこそ、そんな貧相な体で大丈夫か？",
    magic: "そっちこそ、ものがちゃんと見えていないんじゃないか？",
    speed: "そっちこそ、そんなにのろくて大丈夫か？",
    experience: "そっちこそ、経験不足のひよっこが偉そうに",
  },
  // 言い返せる分野が無いときの返し
  noRetort: "ぐぬぬ……",
  // 険悪だが、互いに帯で勝る分野が無い（ほぼ同じパラメータ）場合。
  // 能力批判の形にせず、なんとなく合わない苛立ちとして描く。能力の判明もしない
  vagueIrritation: ["何見てるんだ", "そっちこそ"],
  vagueIrritationResult: "2人はなんとなく合わず苛立っているようだ。",
  // 志向が一致（気が合う）
  orientationMatch: {
    bravery: {
      brave: ["怖がってたら何も始まらないよな", "その通りだ！"],
      cautious: ["まずは下調べからだよな", "ああ、油断は禁物だ"],
      normal: ["無理はしないに限るよな", "うん、それが一番だ"],
    },
    judgment: {
      intuition: ["ごちゃごちゃ考えずに突っ込んだらいいんだよ", "その通りだ！"],
      deliberation: ["よく考えてから動くべきだよな", "ああ、計画が大事だ"],
      normal: ["考えすぎも考えなさすぎも良くないよな", "ほどほどが一番だ"],
    },
  },
  // 志向が正反対（批判）。1行目は brave／intuition の側、2行目は反対側
  orientationClash: {
    bravery: ["怖がってばかりじゃ何もできないぞ", "無謀なだけだ"],
    judgment: ["ごちゃごちゃ考えすぎだ", "考えなしが何を言う"],
  },
  // 志向が合わないが「普通」が絡む場合の、穏やかなすれ違い
  orientationMismatchNormal: ["考え方が合わないな……", "……そうだな"],
  // 種族が一致
  raceMatch: ["同じ{race}同士、気が楽だな", "ああ、話が通じやすいよ"],
  // ランクが近似
  rankMatch: ["同じくらいの腕前同士、気が楽だな", "ああ、背伸びしなくていい"],
  // ランク差（1行目はランクが上の側）
  rankMismatch: ["格下と同席か……", "見下すなよ"],
  // 好みが一致
  prefMatch: ["{value}が一番好きなんだよな", "わかる！あれは外せない"],
  // 好みが違う（1行目は自分の好み、2行目は相手の好み）
  prefMismatch: ["{value}の良さがわからないのか", "{value}の方がうまいだろ"],
  // 一番好きな値は同じだが、片方の評価が低い場合
  prefMismatchSameValue: ["{value}が一番うまいよな", "そこまで好きじゃないな"],
  // 好みの値が定まらない場合など、内容を特定しないすれ違い
  prefMismatchGeneric: ["好みが合わないな……", "……ああ"],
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
      PAIR_DIALOGUE_TEXTS.abilityCriticism[attack.field.key],
    ),
    retort
      ? pairDialogueLine(
          attack.defender,
          PAIR_DIALOGUE_TEXTS.abilityRetort[retort.field.key],
        )
      : pairDialogueLine(attack.defender, PAIR_DIALOGUE_TEXTS.noRetort),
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
      lines: [
        pairDialogueLine(adventurerA, texts[0]),
        pairDialogueLine(adventurerB, texts[1]),
      ],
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
      lines: [
        pairDialogueLine(adventurerA, texts[0]),
        pairDialogueLine(adventurerB, texts[1]),
      ],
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
      lines: [
        pairDialogueLine(
          adventurerA,
          fillPairTemplate(texts[0], { value: favorite.value }),
        ),
        pairDialogueLine(adventurerB, texts[1]),
      ],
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
      lines: [
        pairDialogueLine(
          adventurerA,
          fillPairTemplate(texts[0], { race: adventurerA.race }),
        ),
        pairDialogueLine(adventurerB, texts[1]),
      ],
      reveals: [],
    };
  }

  // rank（ランク近似）
  const texts = PAIR_DIALOGUE_TEXTS.rankMatch;
  return {
    lines: [
      pairDialogueLine(adventurerA, texts[0]),
      pairDialogueLine(adventurerB, texts[1]),
    ],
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
      lines = [
        pairDialogueLine(first, texts[0]),
        pairDialogueLine(second, texts[1]),
      ];
    } else {
      const texts = PAIR_DIALOGUE_TEXTS.orientationMismatchNormal;
      lines = [
        pairDialogueLine(adventurerA, texts[0]),
        pairDialogueLine(adventurerB, texts[1]),
      ];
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
        lines: [
          pairDialogueLine(adventurerA, texts[0]),
          pairDialogueLine(adventurerB, texts[1]),
        ],
        reveals: [],
      };
    }

    const texts =
      favoriteA.value === favoriteB.value
        ? PAIR_DIALOGUE_TEXTS.prefMismatchSameValue
        : PAIR_DIALOGUE_TEXTS.prefMismatch;
    return {
      lines: [
        pairDialogueLine(
          adventurerA,
          fillPairTemplate(texts[0], { value: favoriteA.value }),
        ),
        pairDialogueLine(
          adventurerB,
          fillPairTemplate(texts[1], { value: favoriteB.value }),
        ),
      ],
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
    lines: [
      pairDialogueLine(higher, texts[0]),
      pairDialogueLine(lower, texts[1]),
    ],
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
      lines: [
        pairDialogueLine(adventurerA, texts[0]),
        pairDialogueLine(adventurerB, texts[1]),
      ],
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
          lines: [
            pairDialogueLine(
              adventurerA,
              PAIR_DIALOGUE_TEXTS.vagueIrritation[0],
            ),
            pairDialogueLine(
              adventurerB,
              PAIR_DIALOGUE_TEXTS.vagueIrritation[1],
            ),
          ],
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
// 物を壊す場合は資金の損害になる（酒の在庫は廃止したので、瓶は割れない）。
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
    effectLines.push("2人は軽く挨拶を交わしただけで、静かに飲んでいる。");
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
        ? "が挨拶を交わした"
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
