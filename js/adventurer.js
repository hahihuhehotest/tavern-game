// ===== このファイルについて =====
// 冒険者まわりの判定と処理（好みの評価、注文の判定、好みの調査、情報の判明）。

// 冒険者が、ある項目のある値につけている評価点を返す
// （料理データの値が一覧にない場合は、「普通」の3点として扱う）
function getRating(adventurer, category, key, value) {
  const rating = adventurer.preferences[category][key][value];
  return typeof rating === "number" ? rating : 3;
}

// ===== 飲み物の数値好み（2026-12-16 再設計）=====
// 度数・香り・口当たりは「理想値」を持ち、理想値からの距離で評価する。
// preferences.drink[key] には値ごとの評価点（距離から導出）を入れるので、
// 平均計算や表示の汎用処理は従来どおり使える。理想値は評価5の値。

// 理想値と実際の値の距離から評価点を返す【仮置き：差0→5、1→4、2→3、3以上→0】
function drinkDistanceRating(ideal, value) {
  const diff = Math.abs(ideal - value);
  return DRINK_DISTANCE_RATINGS[Math.min(diff, DRINK_DISTANCE_RATINGS.length - 1)];
}

// 数値項目1つ分の、値ごとの評価点を作る
function buildDrinkNumericRatings(key, ideal) {
  const entry = {};
  validDrinkValues[key].forEach(function (value) {
    entry[value] = drinkDistanceRating(ideal, value);
  });
  return entry;
}

// 理想値を重み付きで抽選する（config の DRINK_IDEAL_WEIGHTS）
function drawDrinkIdeal(key) {
  const values = validDrinkValues[key];
  const weights = DRINK_IDEAL_WEIGHTS[key] || values.map(function () { return 1; });
  const total = weights.reduce(function (sum, w) { return sum + w; }, 0);
  let roll = Math.random() * total;
  for (let i = 0; i < values.length; i++) {
    roll -= weights[i];
    if (roll < 0) return values[i];
  }
  return values[values.length - 1];
}

// その冒険者の数値項目の理想値（評価5の値）を返す。定まらなければ null
function getDrinkIdeal(adventurer, key) {
  const ratings =
    adventurer && adventurer.preferences && adventurer.preferences.drink
      ? adventurer.preferences.drink[key]
      : null;
  if (!ratings) return null;
  let ideal = null;
  validDrinkValues[key].forEach(function (value) {
    if (ratings[value] === 5) ideal = value;
  });
  return ideal;
}

// 飲み物の好みを新方式（原料カテゴリ＋数値項目の理想値）にそろえる。
// 旧方式（度数「なし/低/普通/高」・香り・口当たりのカテゴリ好み）の
// セーブ／マスターでは、一番好きだった旧値から理想値を導く
// （度数：なし1・低2・普通3・高4、香り：軽快1・繊細2・穏やか3・芳醇4、
//   口当たり：ピュア1・キレ2・ツヤ3・コク4）。
// すでに新方式ならそのまま。形が壊れていれば抽選で作り直す。
function normalizeDrinkPreferences(adventurer) {
  if (!adventurer || !adventurer.preferences) return adventurer;
  if (!isPlainObject(adventurer.preferences.drink)) {
    adventurer.preferences.drink = {};
  }
  const drink = adventurer.preferences.drink;

  // 原料（カテゴリ好み）：全値に評価があればそのまま、無ければ作り直す
  const typeOk =
    isPlainObject(drink.type) &&
    validDrinkValues.type.every(function (value) {
      return VALID_RATINGS.includes(drink.type[value]);
    });
  if (!typeOk) {
    const ratings = shuffledCopy([5, 4, 3, Math.random() < 0.5 ? -1 : -2]);
    drink.type = {};
    validDrinkValues.type.forEach(function (value, index) {
      drink.type[value] = ratings[index];
    });
  }

  const OLD_VALUE_TO_IDEAL = {
    alcohol: { "なし": 1, "低": 2, "普通": 3, "高": 4 },
    smell: { "軽快": 1, "繊細": 2, "穏やか": 3, "芳醇": 4 },
    mouthfeel: { "ピュア": 1, "キレ": 2, "ツヤ": 3, "コク": 4 },
  };

  DRINK_NUMERIC_PREF_KEYS.forEach(function (key) {
    const entry = isPlainObject(drink[key]) ? drink[key] : {};
    // 新方式として整っているか（全値に数値評価があり、評価5がちょうど1つ）
    const values = validDrinkValues[key];
    const numericOk =
      values.every(function (value) {
        return typeof entry[value] === "number";
      }) &&
      values.filter(function (value) { return entry[value] === 5; }).length === 1;
    if (numericOk) {
      // 理想値から評価表を作り直して、距離評価と必ず一致させる
      drink[key] = buildDrinkNumericRatings(key, getDrinkIdeal(adventurer, key));
      return;
    }
    // 旧方式：一番好きだった旧値から理想値を導く
    let ideal = null;
    let bestRating = -Infinity;
    Object.keys(OLD_VALUE_TO_IDEAL[key]).forEach(function (oldValue) {
      const rating = entry[oldValue];
      if (typeof rating === "number" && rating > bestRating) {
        bestRating = rating;
        ideal = OLD_VALUE_TO_IDEAL[key][oldValue];
      }
    });
    if (ideal === null) ideal = drawDrinkIdeal(key);
    drink[key] = buildDrinkNumericRatings(key, ideal);
  });

  return adventurer;
}

// 料理（または飲み物）の、各項目の評価点の平均を返す
// item が無い（例：その日は飲み物を出していない）ときは 0
function averageRating(adventurer, category, item) {
  if (!item) return 0;

  const keys = Object.keys(PREF_CATEGORIES[category].values);
  let sum = 0;

  keys.forEach(function (key) {
    sum += getRating(adventurer, category, key, item[key]);
  });

  return sum / keys.length;
}

// 冒険者の特殊な好み（特殊タグの大好き／苦手）を返す
// データに無い冒険者は、どちらも空にする
function getSpecialPrefs(adventurer) {
  const prefs = adventurer.specialPrefs || {};

  return {
    love: Array.isArray(prefs.love) ? prefs.love : [],
    hate: Array.isArray(prefs.hate) ? prefs.hate : [],
  };
}

// ===== 来店解禁 =====
// 評判がしきい値（config.js の RANK_UNLOCK_REPUTATION）に達した
// ランク帯の冒険者だけが、来店・広場の候補・広場の噂話の対象になる。
// ランク判定はマスターの初期ランク（adventurer.rank）で行うので、
// ランクアップで対象から外れることはない。
// 一度解禁したランク帯は state.unlockedRanks に記録し、評判が
// 下がっても解禁のままにする。解禁の通知は出さない。

// 固定コア（マスターの冒険者）かどうか。コアはランクによらず
// 最初から来店できる
function isCoreAdventurer(adventurer) {
  if (!adventurer) return false;
  const master = typeof adventurerMaster !== "undefined" ? adventurerMaster : [];
  return master.some(function (a) {
    return a.id === adventurer.id;
  });
}

// その冒険者が来店などの対象として解禁されているか
function isAdventurerUnlocked(adventurer) {
  if (!adventurer) return false;
  if (isCoreAdventurer(adventurer)) return true;

  // 一度解禁したランク帯は、評判が下がっても解禁のまま
  if (
    state &&
    Array.isArray(state.unlockedRanks) &&
    state.unlockedRanks.includes(adventurer.rank)
  ) {
    return true;
  }

  // 記録がまだ更新されていなくても、今の評判がしきい値に
  // 達していれば解禁として扱う（記録は checkRankUnlocks が追いつく）
  return reputation >= requiredReputationForRank(adventurer.rank);
}

// 今の評判で新しく解禁されたランク帯があれば、記録に加える
// （通知は出さない）。来店・広場・噂話の抽選前に呼ばれる。
// 戻り値は新しく解禁されたランク帯の一覧
function checkRankUnlocks() {
  if (!state) return [];

  const current = computeUnlockedRanks(reputation);

  // 記録が無い（想定外の経路で作られた state など）ときは、
  // 現在の解禁状態で初期化するだけにする
  if (!Array.isArray(state.unlockedRanks)) {
    state.unlockedRanks = current;
    return [];
  }

  const newly = current.filter(function (rank) {
    return !state.unlockedRanks.includes(rank);
  });

  if (newly.length === 0) return [];

  state.unlockedRanks = state.unlockedRanks.concat(newly);

  if (typeof saveGame === "function") saveGame();

  return newly;
}

// ===== 性格の種類・口調・一人称 =====

// 勇敢さ×判断傾向の組み合わせに対する、性格の候補（性格マスターの matrix）
// 性格データが読み込まれていないときは空
function getPersonalityCandidates(bravery, judgment) {
  if (!personalitiesData || !personalitiesData.matrix) return [];

  const candidates = personalitiesData.matrix[bravery + "|" + judgment];
  return Array.isArray(candidates) ? candidates.slice() : [];
}

// 冒険者の性格の種類を返す
// データに書かれていればそれを、無ければマトリクスの候補の先頭を使う
function getPersonalityType(adventurer) {
  if (
    typeof adventurer.personalityType === "string" &&
    adventurer.personalityType !== ""
  ) {
    return adventurer.personalityType;
  }

  const candidates = getPersonalityCandidates(
    adventurer.personality.bravery,
    adventurer.personality.judgment,
  );
  return candidates.length > 0 ? candidates[0] : null;
}

// 冒険者の性格の口調（豪快／冷静／穏やか）を返す
// 種類が分からないときは「穏やか」
function getPersonalityTone(adventurer) {
  const type = getPersonalityType(adventurer);

  if (type !== null && personalitiesData && personalitiesData.types) {
    const found = personalitiesData.types.find(function (entry) {
      return entry.name === type;
    });

    if (found) return found.tone;
  }

  return "穏やか";
}

// 冒険者の一人称を返す
// データに書かれていればそれを、無ければ性別×口調から決める（最後は「私」）
function getFirstPerson(adventurer) {
  if (
    typeof adventurer.firstPerson === "string" &&
    adventurer.firstPerson !== ""
  ) {
    return adventurer.firstPerson;
  }

  const tone = getPersonalityTone(adventurer);

  if (adventurer.gender === "male") {
    if (tone === "豪快") return "俺";
    if (tone === "冷静") return "私";
    return "僕";
  }

  if (adventurer.gender === "female") {
    if (tone === "豪快") return "あたし";
    return "私";
  }

  return "私";
}

// その冒険者が食べる料理の、レア度の下限を返す（0 は制限なし）
// 今のランク（ランクアップ後を含む）で見る
function getDishMinRarity(adventurer) {
  const rank = getAdventurerRank(adventurer);
  const min = DISH_MIN_RARITY_BY_RANK[rank];
  return typeof min === "number" ? min : 0;
}

// メニューと冒険者の好みの相性を調べる
// 料理と飲み物を別々に判定する
//   平均が ORDER_AVERAGE 以上 → 注文する
//   平均が FAVORITE_AVERAGE 以上 → 好物
// どちらかでも注文すれば会話できる
// advances：会話で進む情報の段階（注文した料理・飲み物1つにつき1項目ぶん）
//
// 料理には、平均とは別の判定が2つある：
//   特殊タグ：大好きなタグが付いていれば、平均に関係なく注文して好物になる。
//             苦手なタグが付いていれば、注文しない（両方あれば苦手を優先）。
//   レア度の下限：今のランクで決まる下限より料理のレア度が低いと、
//             注文できそうでも注文しない（dishRarityBlocked が立つ）。
//             特殊タグで注文できそうな場合も、この下限は先に効く。
function evaluateMenu(adventurer, menu) {
  // 装飾品の evalBonus：料理と飲み物の好み評価の平均に加算する【仮置き】
  // （品が出ているときだけ加算する。出ていない品の平均は0のまま）
  const evalBonus =
    typeof getDecorationEffectValue === "function"
      ? getDecorationEffectValue("evalBonus")
      : 0;

  const dishAverage =
    averageRating(adventurer, "dish", menu.dish) + (menu.dish ? evalBonus : 0);
  const drinkAverage =
    averageRating(adventurer, "drink", menu.drink) + (menu.drink ? evalBonus : 0);

  let dishOrdered = dishAverage >= ORDER_AVERAGE;
  const drinkOrdered = drinkAverage >= ORDER_AVERAGE;
  let dishFavorite = dishAverage >= FAVORITE_AVERAGE;
  const drinkFavorite = drinkAverage >= FAVORITE_AVERAGE;

  // 特殊タグの判定（料理だけ）
  let dishTagLove = null;
  let dishTagHate = null;

  if (menu.dish && Array.isArray(menu.dish.tags)) {
    const special = getSpecialPrefs(adventurer);

    menu.dish.tags.forEach(function (tag) {
      if (dishTagHate === null && special.hate.includes(tag)) {
        dishTagHate = tag;
      }
      if (dishTagLove === null && special.love.includes(tag)) {
        dishTagLove = tag;
      }
    });
  }

  if (dishTagHate !== null) {
    // 苦手なタグがあれば、大好きなタグより優先して、注文しない
    dishOrdered = false;
    dishFavorite = false;
  } else if (dishTagLove !== null) {
    // 大好きなタグがあれば、平均に関係なく注文して、好物になる
    dishOrdered = true;
    dishFavorite = true;
  }

  // レア度の下限（注文できそうな場合だけ判定する）
  let dishRarityBlocked = false;

  if (menu.dish && dishOrdered) {
    const dishRarity =
      typeof menu.dish.rarity === "number" ? menu.dish.rarity : 1;

    if (dishRarity < getDishMinRarity(adventurer)) {
      dishOrdered = false;
      dishFavorite = false;
      dishRarityBlocked = true;
    }
  }

  const advances = [];

  if (dishOrdered) {
    advances.push(dishFavorite ? STAGE_ADVANCE_FAVORITE : STAGE_ADVANCE_NORMAL);
  }

  if (drinkOrdered) {
    advances.push(
      drinkFavorite ? STAGE_ADVANCE_FAVORITE : STAGE_ADVANCE_NORMAL,
    );
  }

  const ordered = dishOrdered || drinkOrdered;

  return {
    dishAverage: dishAverage,
    drinkAverage: drinkAverage,
    dishOrdered: dishOrdered,
    drinkOrdered: drinkOrdered,
    dishFavorite: dishFavorite,
    drinkFavorite: drinkFavorite,
    dishTagLove: dishTagLove,
    dishTagHate: dishTagHate,
    dishRarityBlocked: dishRarityBlocked,
    advances: advances,
    ordered: ordered,
    canTalk: ordered,
  };
}

// 料理（または飲み物）の状態を、言葉で返す（記録のテスト表示用）
function getItemStateLabel(ordered, favorite) {
  if (!ordered) return "注文せず";
  return favorite ? "好物" : "注文";
}

// 好物だったときの反応文を、口調ごとの言い回しで返す（無い口調では標準の言い回し）
function getReactionToneText(kind, tone, fallback) {
  const variants = REACTION_TONE_TEXTS[kind];

  if (variants && typeof variants[tone] === "string") {
    return variants[tone];
  }

  return fallback;
}

// 来店時の反応の文（冒険者の名前のあとに続く）。1文にまとめる。
// 例：「は「竜のテールスープ」と「狂犬エール」を頼み、かなり気に入ったようだ。」
// 好物だったときの言い回しは、冒険者の性格の口調で変わる。
// 機嫌を匂わせる文（「話してくれそうだ」系）は入れない（機嫌の計算自体は別にある）。
// served：{ dishName, dishMissReason, drinkName, fallbackDrinkName }
//   dishName は選ばれた料理の名前（拒否された場合も入る）。
//   dishMissReason は、足切りで料理を食べなかった場合の理由文。
//   fallbackDrinkName は、出ている飲み物が出なかったときの代わりの飲み物の名前
function buildReactionLine(evaluation, adventurer, served) {
  const tone = adventurer ? getPersonalityTone(adventurer) : null;
  const dishName = served && served.dishName ? served.dishName : null;
  const drinkName = served && served.drinkName ? served.drinkName : null;
  const fallbackDrinkName =
    served && served.fallbackDrinkName ? served.fallbackDrinkName : null;
  const dishMissReason =
    served && served.dishMissReason ? served.dishMissReason : null;
  const drinkMissReason =
    served && served.drinkMissReason ? served.drinkMissReason : null;

  const dishOrdered = !!evaluation.dishOrdered;
  const drinkOrdered = !!(evaluation.drinkOrdered && drinkName);

  // 料理を頼まなかった理由（短く）
  let dishMiss = null;
  if (!dishOrdered) {
    if (evaluation.dishRarityBlocked) {
      dishMiss = "料理は庶民的すぎて注文しなかった";
    } else if (evaluation.dishTagHate) {
      dishMiss = "料理の「" + evaluation.dishTagHate + "」な味が苦手だった";
    } else if (dishMissReason) {
      dishMiss = dishMissReason;
    } else if (dishName) {
      dishMiss = "勧めた料理は気に入らなかったようだ";
    } else {
      dishMiss = "料理には惹かれなかったようだ";
    }
  }

  // 好物・大好きタグの締め（あれば）
  let favoritePart = null;
  if (evaluation.dishTagLove && dishOrdered) {
    favoritePart =
      "「" + evaluation.dishTagLove + "」な味が大のお気に入りのようだ";
  } else if (evaluation.dishFavorite && evaluation.drinkFavorite) {
    favoritePart = getReactionToneText("favorite", tone, "大のお気に入りのようだ");
  } else if (evaluation.dishFavorite && dishOrdered) {
    favoritePart = getReactionToneText(
      "dishFavorite",
      tone,
      "料理を大のお気に入りの様子で食べている",
    );
  } else if (evaluation.drinkFavorite && drinkOrdered) {
    favoritePart = getReactionToneText("favorite", tone, "大のお気に入りのようだ");
  }

  const fallbackPart = fallbackDrinkName
    ? fallbackDrinkName + "を渋々飲んでいる"
    : null;

  // 両方頼んだ：1文にまとめる
  if (dishOrdered && drinkOrdered) {
    const ordered =
      "「" + (dishName || "料理") + "」と「" + drinkName + "」を頼ん";
    return favoritePart
      ? "は" + ordered.replace(/頼ん$/, "頼み") + "、" + favoritePart + "。"
      : "は" + ordered + "だ。";
  }

  // 料理だけ頼んだ
  if (dishOrdered) {
    let line = "は「" + (dishName || "料理") + "」を頼んだ";
    if (favoritePart) line += "。" + favoritePart;
    if (drinkMissReason) line += "が、" + drinkMissReason;
    else if (fallbackPart) line += "が、" + fallbackPart;
    else line += "が、飲み物は口に合わなかったようだ";
    return line + "。";
  }

  // 飲み物だけ頼んだ
  if (drinkOrdered) {
    let line = "は" + dishMiss + "が、「" + drinkName + "」を頼んだ";
    if (favoritePart) line += "。" + favoritePart;
    return line + "。";
  }

  // どちらも頼まなかった
  let line;
  if (drinkMissReason) {
    line = "は" + dishMiss + "。" + drinkMissReason;
  } else if (dishMissReason || evaluation.dishRarityBlocked || evaluation.dishTagHate) {
    line = "は" + dishMiss + "し、飲み物も口に合わなかったようだ";
  } else {
    line = "は料理も飲み物も口に合わなかったようだ";
  }
  if (fallbackPart) line += "。" + fallbackPart;
  return line + "。";
}

// 今回の料理（または飲み物）で、まだ評価が分からない項目を返す
// item が無い（例：その日は飲み物を出していない）ときは、判明できる項目なし
function getRevealablePrefKeys(adventurer, category, item) {
  if (!item) return [];

  const info = PREF_CATEGORIES[category];

  return Object.keys(info.values).filter(function (key) {
    const served = item[key];

    // 料理データの値が一覧にない場合は調べられない
    if (!info.values[key].includes(served)) return false;

    return knowledge[adventurer.id][info.storeKey][key][served] === null;
  });
}

// 出した料理の特殊タグのうち、その冒険者の特殊な好みで、まだ判明していないものを返す
// 戻り値は { kind: "love"／"hate", tag } の一覧
function getRevealableSpecialTags(adventurer, dish) {
  if (!dish || !Array.isArray(dish.tags)) return [];

  const store = knowledge[adventurer.id]
    ? knowledge[adventurer.id].specialPref
    : null;
  if (!store) return [];

  const special = getSpecialPrefs(adventurer);
  const result = [];

  dish.tags.forEach(function (tag) {
    ["love", "hate"].forEach(function (kind) {
      if (store[kind] && store[kind][tag] === null && special[kind].includes(tag)) {
        result.push({ kind: kind, tag: tag });
      }
    });
  });

  return result;
}

// 飲み物の度数について、出した飲み物が「強すぎる(over)」か「物足りない(under)」かを返す
// 理想度数より強ければ over、弱ければ under、同じなら null
function getDrinkDirection(adventurer, key, served) {
  const ideal = getDrinkIdeal(adventurer, key);
  if (ideal === null || typeof served !== "number") return null;
  if (served === ideal) return null;
  return served > ideal ? "over" : "under";
}

// セリフを作る
function buildHintText(adventurer, category, key, served, rating, ordered) {
  const tier = RATING_TIERS[String(rating)];
  const mode = ordered ? "ate" : "skip";
  const eat = category === "dish" ? "食べる" : "飲む";

  let templates = null;

  // 飲み物の度数が嫌い／大嫌いのときは、強すぎる／物足りないを言い分ける
  if (
    category === "drink" &&
    key === "alcohol" &&
    (tier === "dislike" || tier === "hate")
  ) {
    const direction = getDrinkDirection(adventurer, key, served);

    if (direction !== null) {
      templates = DRINK_DIRECTION_TEXTS[key][direction][mode][tier];
    }
  }

  if (templates === null) {
    // 口調ごとの言い回しがあれば、そちらを優先する
    const toneTexts = HINT_TEXTS_BY_TONE[getPersonalityTone(adventurer)];

    if (toneTexts && toneTexts[mode] && toneTexts[mode][tier]) {
      templates = toneTexts[mode][tier];
    } else {
      templates = HINT_TEXTS[mode][tier];
    }
  }

  const subject = HINT_SUBJECTS[category][key] || served;

  return pickRandom(templates)
    .split("{s}")
    .join(subject)
    .split("{eat}")
    .join(eat)
    .split("{fp}")
    .join(getFirstPerson(adventurer));
}

// 好みを1項目だけ判明させる。料理か飲み物のどちらかから選ぶ。判明できる項目がなければ null
// 判明の対象は「今日出して、注文された料理・飲み物」の値だけ：
//   出した料理・飲み物の項目（料理なら主食・濃さ・調理法・雰囲気の4値、飲み物も4値）について、
//   その値の評価だけが分かる。注文されなかったものについては何も分からないので、
//   好みを知るには、いろいろな料理・飲み物を出して注文してもらう必要がある。
// 出した料理に、その冒険者の特殊な好み（特殊タグ）と一致するタグがあれば、
// それも判明の候補に入る（特殊な好みは、大好きなほうを先に判明させる）
// evaluation：その料理・飲み物を注文したかどうかの判定結果
function discoverPreference(adventurer, menu, evaluation) {
  const items = { dish: menu.dish, drink: menu.drink };
  const orderedFlags = {
    dish: evaluation.dishOrdered,
    drink: evaluation.drinkOrdered,
  };

  // 判明できる項目が残っている側（料理・飲み物）だけを候補にする
  // 注文されなかった側は、出していても候補に入らない
  const candidates = PREF_CATEGORY_NAMES.filter(function (category) {
    if (!orderedFlags[category]) return false;

    return (
      getRevealablePrefKeys(adventurer, category, items[category]).length > 0
    );
  });

  // 特殊な好みの判明候補
  const specialCandidates = getRevealableSpecialTags(adventurer, menu.dish);

  if (candidates.length === 0 && specialCandidates.length === 0) {
    return null;
  }

  const pool = candidates.slice();
  if (specialCandidates.length > 0) {
    pool.push("special");
  }

  const category = pickRandom(pool);

  // 特殊な好みの判明
  if (category === "special") {
    // 大好きなタグを先に判明させる
    const loves = specialCandidates.filter(function (entry) {
      return entry.kind === "love";
    });
    const picked = pickRandom(loves.length > 0 ? loves : specialCandidates);

    knowledge[adventurer.id].specialPref[picked.kind][picked.tag] = true;
    saveGame();

    // セリフは口調ごとの言い回しを優先し、{tag} と {fp}（一人称）を差し替える
    const toneRevealTexts =
      SPECIAL_REVEAL_TEXTS_BY_TONE[getPersonalityTone(adventurer)];
    const revealTemplate =
      toneRevealTexts && toneRevealTexts[picked.kind]
        ? pickRandom(toneRevealTexts[picked.kind])
        : SPECIAL_REVEAL_TEXTS[picked.kind];

    return {
      category: "special",
      key: picked.kind,
      text: revealTemplate
        .split("{tag}")
        .join(picked.tag)
        .split("{fp}")
        .join(getFirstPerson(adventurer)),
      summary:
        "特殊な好み「" +
        picked.tag +
        "」は" +
        (picked.kind === "love" ? "大好き" : "苦手") +
        "だと分かった。",
    };
  }

  const info = PREF_CATEGORIES[category];
  const keys = getRevealablePrefKeys(adventurer, category, items[category]);
  const key = pickRandom(keys);

  const served = items[category][key];
  const rating = adventurer.preferences[category][key][served];
  const label = info.prefix + info.labels[key];

  // 飲み物の数値項目は、値ごとの評価ではなく理想値そのものが判明する
  // （理想値が分かれば全値の評価が分かるので、知識には全値分を入れる）
  if (category === "drink" && DRINK_NUMERIC_PREF_KEYS.includes(key)) {
    const ideal = getDrinkIdeal(adventurer, key);
    validDrinkValues[key].forEach(function (value) {
      knowledge[adventurer.id][info.storeKey][key][value] =
        adventurer.preferences.drink[key][value];
    });
    saveGame();

    return {
      category: category,
      key: key,
      text: buildHintText(
        adventurer,
        category,
        key,
        served,
        rating,
        orderedFlags[category],
      ),
      summary: label + "の理想は" + ideal + "だと分かった。",
    };
  }

  knowledge[adventurer.id][info.storeKey][key][served] = rating;
  saveGame();

  return {
    category: category,
    key: key,
    text: buildHintText(
      adventurer,
      category,
      key,
      served,
      rating,
      orderedFlags[category],
    ),
    summary:
      label +
      "「" +
      served +
      "」は" +
      getRatingLabel(rating) +
      "（" +
      rating +
      "）だと分かった。",
  };
}

// まだ判明しきっていない情報項目の一覧
// （能力は段階2で正確な数字まで判明、性格は段階3で確定）
function getAvailableFields(adventurer) {
  return abilityFields
    .concat([expeditionStaminaField], personalityFields)
    .filter(function (field) {
      const maxStage =
        field.key in adventurer.abilities ||
        field.key === expeditionStaminaField.key
          ? ABILITY_KNOWLEDGE_MAX_STAGE
          : 3;
      return knowledge[adventurer.id][field.key] < maxStage;
    });
}

// 情報項目を amount 段階だけ進める
// 能力は2段階（段階1：低／中／高、段階2：正確な数字）で、それより先には進まない。
// 性格（勇敢さ・判断傾向）は段階に関係なく1回で確定する（段階3）
// すでに判明しきっている項目は進めず、開示文も出さない（空文字を返す）。
// 通常の呼び出し元は未判明の項目だけを候補にするので、これは安全網。
function advanceField(adventurer, field, amount) {
  const isStamina = field.key === expeditionStaminaField.key;
  const isAbility = field.key in adventurer.abilities || isStamina;
  const maxStage = isAbility ? ABILITY_KNOWLEDGE_MAX_STAGE : 3;
  const before = knowledge[adventurer.id][field.key];

  if (before >= maxStage) {
    return "";
  }

  let after = 3;
  if (isAbility) {
    after = Math.min(ABILITY_KNOWLEDGE_MAX_STAGE, before + amount);
  }

  knowledge[adventurer.id][field.key] = after;

  // 情報を更新した直後に保存
  saveGame();

  if (!isAbility) {
    const valueName = field.values[getFieldValue(adventurer, field)];
    return field.label + "は「" + valueName + "」だと確定した。";
  }

  const value = getFieldValue(adventurer, field);

  if (isStamina) {
    if (after === 1) {
      const tier = getExpeditionStaminaTier(value);
      return (
        field.label +
        "は" +
        tier.label +
        "（" +
        tier.min +
        "〜" +
        (tier.max >= 999 ? "" : tier.max) +
        "）とわかった。"
      );
    }
    return field.label + "の正確な値が " + value + " と判明した。";
  }

  const display = getAbilityRevealDisplay(value, after);

  if (after === 1) {
    return field.label + "は" + display + "とわかった。";
  }

  return field.label + "の正確な能力値が " + display + " と判明した。";
}

// ===== 対応の会話文（好みの会話・能力の会話）=====
// どちらも店主のセリフは出さず、冒険者自身の切り出しから始まる
// 短い会話ブロックを作る（2026-12-18）。
// セリフは config.js の表（口調ごと）から選ぶ。
// 戻り値は { dialogue, summary } で、dialogue は画面表示用、
// summary は要約1行（ログ用にも使う）。

function fillTalkTemplate(adventurer, template, valuePhrase) {
  let text = template.split("{fp}").join(getFirstPerson(adventurer));
  if (valuePhrase !== undefined) {
    text = text.split("{value}").join(valuePhrase);
  }
  return text;
}

// 能力の会話の1項目ぶん。before／after は判明の段階（能力は0〜2、志向は0→3）。
// 店主のセリフは出さず、冒険者自身の切り出し（withOpener のときだけ）
// から始まる形にする（複数項目のときは最初の1項目だけ切り出しを付ける。
// 好みの会話と同じ作り。2026-12-18）
function buildAbilityTalkBlock(adventurer, field, before, after, summary, withOpener) {
  const tone = getPersonalityTone(adventurer);
  const isStamina = field.key === expeditionStaminaField.key;
  const isAbility = field.key in adventurer.abilities || isStamina;

  let answer = null;

  if (isAbility) {
    const band = isStamina
      ? getExpeditionStaminaTier(ensureExpeditionStamina(adventurer)).label
      : getAbilityTier(adventurer.abilities[field.key]).label;
    const byBand = ABILITY_TALK_TEXTS[field.key][band];
    answer = pickRandom(byBand[tone] || byBand["穏やか"]);
  } else {
    const value = adventurer.personality[field.key];
    const byValue = ORIENTATION_TALK_TEXTS[field.key][value];
    answer = pickRandom(byValue[tone] || byValue["穏やか"]);
  }

  let line = fillTalkTemplate(adventurer, answer);
  const openerTable = ABILITY_TALK_OPENERS[field.key];
  if (withOpener && openerTable) {
    const opener = fillTalkTemplate(
      adventurer,
      openerTable[tone] || openerTable["穏やか"],
    );
    line = opener + line;
  }

  return {
    dialogue:
      adventurer.name + "「" + line + "」\n（→" + summary + "）",
    summary: summary,
  };
}

// 好みの会話の1項目ぶん。item は listUnknownPreferenceCandidates の候補、
// rating はその値の評価（数値項目の理想値は評価5として扱う）。
// 店主のセリフは出さず、冒険者自身の切り出し（withOpener のときだけ）
// から始まる形にする（複数項目のときは最初の1項目だけ切り出しを付ける）
function buildPreferenceTalkBlock(adventurer, item, rating, summary, withOpener) {
  const tone = getPersonalityTone(adventurer);
  let answer;
  let openerTable;

  if (item.type === "special") {
    const toneTexts = SPECIAL_REVEAL_TEXTS_BY_TONE[tone];
    const template =
      toneTexts && toneTexts[item.kind]
        ? pickRandom(toneTexts[item.kind])
        : SPECIAL_REVEAL_TEXTS[item.kind];
    answer = template
      .split("{tag}")
      .join(item.tag)
      .split("{fp}")
      .join(getFirstPerson(adventurer));
    openerTable = PREFERENCE_TALK_OPENERS.special;
  } else {
    const phrase = getPairPrefValuePhrase(item.category, item.key, item.value);

    let templates;
    if (item.numericIdeal) {
      templates =
        PREFERENCE_TALK_IDEAL_TEXTS[tone] ||
        PREFERENCE_TALK_IDEAL_TEXTS["穏やか"];
    } else {
      const tier = RATING_TIERS[String(rating)];
      const byTier = PREFERENCE_TALK_TEXTS[tier];
      templates = byTier[tone] || byTier["穏やか"];
    }

    answer = fillTalkTemplate(adventurer, pickRandom(templates), phrase);
    // 切り出しは軸の細部まで書かず、料理／飲み物の別だけにする
    // （2026-12-19。詳細は要約行で伝わる）
    openerTable = PREFERENCE_TALK_OPENERS[item.category];
  }

  let line = answer;
  if (withOpener && openerTable) {
    const opener = fillTalkTemplate(
      adventurer,
      openerTable[tone] || openerTable["穏やか"],
    );
    line = opener + answer;
  }

  return {
    dialogue:
      adventurer.name + "「" + line + "」\n（→" + summary + "）",
    summary: summary,
  };
}

// advances（例：[1, 2]）の数だけ、別々の情報項目を、それぞれの段階ぶん進める。
// 会話ブロック（{ dialogue, summary }）の一覧を返す
function discoverByAdvances(adventurer, advances) {
  const messages = [];
  const available = getAvailableFields(adventurer);

  // 進められる項目が足りないときは、大きい段階を優先して使う
  const amounts = advances.slice();
  if (available.length < amounts.length) {
    amounts.sort(function (a, b) {
      return b - a;
    });
  }

  amounts.forEach(function (amount) {
    if (available.length === 0) return;

    const pickedIndex = Math.floor(Math.random() * available.length);
    const field = available[pickedIndex];
    available.splice(pickedIndex, 1);

    const before = knowledge[adventurer.id][field.key];
    const summary = advanceField(adventurer, field, amount);
    const after = knowledge[adventurer.id][field.key];

    if (summary === "") return;
    messages.push(
      buildAbilityTalkBlock(
        adventurer,
        field,
        before,
        after,
        summary,
        messages.length === 0,
      ),
    );
  });

  if (messages.length === 0) {
    const text = "この冒険者について、能力と性格の情報はすべて判明している。";
    messages.push({ dialogue: text, summary: text });
  }

  return messages;
}

// ===== 好みの会話（2026-12-17 対応4種化）=====
// 料理と飲み物の好みのうち、まだ判明していないものの一覧
// （飲み物の数値項目は理想値が分かれば全値が分かるので候補は1つ。
//   特殊な好み（特殊タグの大好き／苦手）も候補に入れる。
//   includeSpecial が false のときは特殊な好みを除く＝広場の噂話用）
function listUnknownPreferenceCandidates(adventurer, includeSpecial) {
  const candidates = [];
  const store = knowledge[adventurer.id];
  if (!store) return candidates;

  PREF_CATEGORY_NAMES.forEach(function (category) {
    const info = PREF_CATEGORIES[category];

    Object.keys(info.values).forEach(function (key) {
      if (category === "drink" && DRINK_NUMERIC_PREF_KEYS.includes(key)) {
        const ideal = getDrinkIdeal(adventurer, key);
        if (ideal !== null && store[info.storeKey][key][ideal] === null) {
          candidates.push({
            type: "preference",
            category: category,
            key: key,
            value: ideal,
            numericIdeal: true,
          });
        }
        return;
      }
      info.values[key].forEach(function (value) {
        if (store[info.storeKey][key][value] === null) {
          candidates.push({
            type: "preference",
            category: category,
            key: key,
            value: value,
          });
        }
      });
    });
  });

  if (includeSpecial && store.specialPref) {
    const special = getSpecialPrefs(adventurer);
    ["love", "hate"].forEach(function (kind) {
      special[kind].forEach(function (tag) {
        if (store.specialPref[kind] && store.specialPref[kind][tag] === null) {
          candidates.push({ type: "special", kind: kind, tag: tag });
        }
      });
    });
  }

  return candidates;
}

// 好みの会話で、好みを count 項目ぶん判明させる（料理・飲み物・特殊な好み）。
// 能力・志向は判明しない。会話ブロック（{ dialogue, summary }）の一覧を返す
function discoverPreferencesByTalk(adventurer, count) {
  const messages = [];
  const candidates = listUnknownPreferenceCandidates(adventurer, true);
  const store = knowledge[adventurer.id];

  for (let i = 0; i < count && candidates.length > 0; i++) {
    const pickedIndex = Math.floor(Math.random() * candidates.length);
    const item = candidates[pickedIndex];
    candidates.splice(pickedIndex, 1);

    if (item.type === "special") {
      store.specialPref[item.kind][item.tag] = true;
      const summary =
        "特殊な好み「" +
        item.tag +
        "」は" +
        (item.kind === "love" ? "大好き" : "苦手") +
        "だと分かった。";
      messages.push(
        buildPreferenceTalkBlock(
          adventurer,
          item,
          item.kind === "love" ? 5 : -2,
          summary,
          messages.length === 0,
        ),
      );
      continue;
    }

    const info = PREF_CATEGORIES[item.category];
    const label = info.prefix + info.labels[item.key];

    if (item.numericIdeal) {
      validDrinkValues[item.key].forEach(function (value) {
        store[info.storeKey][item.key][value] =
          adventurer.preferences.drink[item.key][value];
      });
      const summary = label + "の理想は" + item.value + "だと分かった。";
      messages.push(
        buildPreferenceTalkBlock(adventurer, item, 5, summary, messages.length === 0),
      );
    } else {
      const rating = adventurer.preferences[item.category][item.key][item.value];
      store[info.storeKey][item.key][item.value] = rating;
      const summary =
        label +
        "「" +
        item.value +
        "」は" +
        getRatingLabel(rating) +
        "（" +
        rating +
        "）だと分かった。";
      messages.push(
        buildPreferenceTalkBlock(
          adventurer,
          item,
          rating,
          summary,
          messages.length === 0,
        ),
      );
    }
  }

  if (messages.length === 0) {
    const text = "この冒険者の好みは、すべて判明している。";
    messages.push({ dialogue: text, summary: text });
  } else {
    saveGame();
  }

  return messages;
}

// 雑談のセリフを口調に合わせて1つ返す（{fp} は一人称に差し替える）
function buildChatLine(adventurer) {
  const texts =
    CHAT_TEXTS_BY_TONE[getPersonalityTone(adventurer)] ||
    CHAT_TEXTS_BY_TONE["穏やか"];
  return pickRandom(texts).split("{fp}").join(getFirstPerson(adventurer));
}

// 情報交換の切り出しセリフを口調に合わせて1つ返す
// （{area} は地方名、{fp} は一人称に差し替える）
function buildInfoExchangeLine(adventurer, area) {
  const texts =
    INFO_EXCHANGE_TEXTS_BY_TONE[getPersonalityTone(adventurer)] ||
    INFO_EXCHANGE_TEXTS_BY_TONE["穏やか"];
  return pickRandom(texts)
    .split("{area}")
    .join(area)
    .split("{fp}")
    .join(getFirstPerson(adventurer));
}
