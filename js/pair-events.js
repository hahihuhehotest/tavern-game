// ===== このファイルについて =====
// 冒険者同士の出来事（来店した冒険者2人の相性イベント）と、
// 店主（プレイヤー）と冒険者の友好度（state.adventurerFriendship）の管理。
// 友好度は冒険者同士ではなく、店主と各冒険者の間のものを指す。
//
// 流れ：
//   1. 営業開始（openTavern）で、その日の来店者から2人を抽選する（setupTodaysPair）
//   2. 2人とも姿を見せた（showAdventurer が両方終わった）時点で、1日1回だけ発生する
//      （tryFirePairEvent。会話したかどうかは関係ない）
//   3. 判定：2人の「16項目」（種族・ランク・能力4種・志向2種・料理の好み4種・
//      酒の好み4種）から5項目を抽選し、一致した項目数＋機嫌の補正で合計点を出す
//        種族・志向：同じなら +1
//        ランク・能力：差が1以内なら +1
//        料理・酒の好み：その項目で一番好きな値が同じで、2人とも評価点が
//                        PAIR_FAVORITE_MIN_RATING 以上なら +1
//                        （一番好きな値が同点で並ぶ場合は「一番好き」が定まらないので、一致にしない）
//        機嫌：2人とも良ければ +1、2人とも悪ければ -1、
//              片方が良くてもう片方が悪ければ -2、それ以外は 0
//   4. 結果：
//        合計3点以上：良イベント（2人の友好度上昇／一般客の売上増加／評判上昇のどれか1つ）。
//                     さらに、点が高いほど追加イベントが起きやすい
//        合計2点   ：軽い挨拶だけ。効果なし
//        合計1点以下：険悪な雰囲気。一般客の売上が減り、
//                     点が低いほど悪い追加イベントが起きやすい
// 一般客の売上倍率は todaysGeneralSalesRate に入り、endDay の一般客の精算
// （tavern.js の processGeneralCustomers）で使われる。
// なお、出来事の文は「初対面」「久しぶり」のような、関係の状態に依存する
// 言い回しを使わない（店主と冒険者の関係は、文の側では決めつけない）。

// ===== その日の状態（保存しない） =====

// 今日のペア（adventurers の添字2つ）。来店者が2人未満の日は null
var todaysPairIndexes = null;

// ペアのうち、すでに姿を見せた冒険者（添字 → true）
var todaysPairShown = {};

// 今日の出来事が、すでに発生したか
var todaysPairEventFired = false;

// その日の一般客の売上倍率（冒険者同士の出来事で変わる。標準は1）
var todaysGeneralSalesRate = 1;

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
// 2人とも良い → +1／2人とも悪い → -1／片方が良くてもう片方が悪い → -2／それ以外 → 0
function getPairMoodModifier(moodA, moodB) {
  if (moodA === "good" && moodB === "good") return 1;
  if (moodA === "bad" && moodB === "bad") return -1;

  if (
    (moodA === "good" && moodB === "bad") ||
    (moodA === "bad" && moodB === "good")
  ) {
    return -2;
  }

  return 0;
}

// 2人の相性を判定する
// drawnDefs を渡すと、その項目で判定する（渡さなければ5項目を抽選する）
// 戻り値：{ drawn: [{ def, matched }], itemPoints, moodA, moodB, moodModifier, total }
function calculatePairScore(indexA, indexB, drawnDefs) {
  const adventurerA = adventurers[indexA];
  const adventurerB = adventurers[indexB];

  const defs =
    Array.isArray(drawnDefs) && drawnDefs.length > 0
      ? drawnDefs
      : drawPairCategories(5);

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

// 営業開始時に呼ぶ。その日の来店者から2人を抽選し、売上倍率などを初期状態に戻す
function setupTodaysPair() {
  todaysGeneralSalesRate = 1;
  todaysPairEventFired = false;
  todaysPairShown = {};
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

// ===== 酒瓶の破損 =====

// 倉庫に、割れる酒瓶が1本以上あるか
function hasDrinkBottleToBreak() {
  return getDrinkWarehouse().some(function (slot) {
    return slot && slot.servingsLeft > 0;
  });
}

// 倉庫で一番残りの少ない酒瓶を1本割る（瓶ごと無くなる）
// 割れた酒の名前を返す。割れる瓶がなければ null
function breakDrinkBottle() {
  const warehouse = getDrinkWarehouse();

  let targetIndex = -1;

  warehouse.forEach(function (slot, index) {
    if (slot && slot.servingsLeft > 0) {
      if (
        targetIndex === -1 ||
        slot.servingsLeft < warehouse[targetIndex].servingsLeft
      ) {
        targetIndex = index;
      }
    }
  });

  if (targetIndex === -1) return null;

  const drinkId = warehouse[targetIndex].drinkId;
  warehouse[targetIndex] = null;

  const drink = drinks.find(function (d) {
    return d.id === drinkId;
  });

  return drink ? drink.name : drinkId;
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
      "理解力の合う2人の情報交換に花が咲いた。" + notes.join("／"),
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
// 物を壊す場合、酒瓶が割れるか資金の損害かは、両方ありうるときは抽選で決める
// （倉庫に瓶がなければ、資金の損害になる）
function applyPairBadEvent(adventurerA, adventurerB, lines) {
  if (Math.random() < 0.5) {
    reputation -= 1;
    lines.push(
      "大声で口喧嘩が始まり、店の評判が下がった。（評判 -1）",
    );
    return;
  }

  if (hasDrinkBottleToBreak() && Math.random() < 0.5) {
    const brokenName = breakDrinkBottle();
    lines.push(
      "喧嘩で酒瓶が割れた！「" +
        brokenName +
        "」を1本失った。",
    );
    return;
  }

  money -= PAIR_BREAKAGE_GOLD;
  lines.push(
    "喧嘩で物を壊された。（所持金 -" +
      PAIR_BREAKAGE_GOLD +
      "G）",
  );
}

// 出来事を判定して、効果を適用し、表示用の文を返す
// drawnDefs を渡すと、その項目で判定する（テスト用）
// 戻り値：{ text, total, score }
function runPairEvent(indexA, indexB, drawnDefs) {
  const adventurerA = adventurers[indexA];
  const adventurerB = adventurers[indexB];

  const score = calculatePairScore(indexA, indexB, drawnDefs);
  const total = score.total;

  const lines = [];

  lines.push(
    "【冒険者同士の出来事】" +
      adventurerA.name +
      "と" +
      adventurerB.name +
      "が顔を合わせた。",
  );

  const itemsText = score.drawn
    .map(function (entry) {
      return entry.def.label + (entry.matched ? "○" : "×");
    })
    .join("・");

  lines.push(
    "2人の相性：" +
      itemsText +
      (score.moodModifier !== 0
        ? "　機嫌" + (score.moodModifier > 0 ? "+" : "") + score.moodModifier
        : "") +
      "　合計" +
      total +
      "点",
  );

  if (total >= 3) {
    // 良イベント：主な効果を1つ抽選する
    const main = pickRandom(["friendship", "sales", "reputation"]);

    if (main === "friendship") {
      addFriendship(adventurerA.id, PAIR_FRIENDSHIP_GAIN);
      addFriendship(adventurerB.id, PAIR_FRIENDSHIP_GAIN);
      lines.push(
        "店主も加わり、3人で楽しく飲んだ。2人と店主の仲が深まった。（2人の友好度 +" +
          PAIR_FRIENDSHIP_GAIN +
          "）",
      );
    } else if (main === "sales") {
      todaysGeneralSalesRate = PAIR_GOOD_SALES_RATE;
      lines.push(
        "楽しげな2人に釣られて、他の客も楽しんでいる。一般客の売上が増えそうだ。",
      );
    } else {
      reputation += 1;
      lines.push("明るい雰囲気が噂になり、店の評判が上がった。（評判 +1）");
    }

    // 追加イベント：合計点が高いほど起きやすい
    const chance = (total - 2) * PAIR_ADDITIONAL_CHANCE_PER_POINT;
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
        lines,
      );
    }
  } else if (total === 2) {
    lines.push("2人は軽く挨拶を交わしただけで、静かに飲んでいる。");
  } else {
    todaysGeneralSalesRate = PAIR_BAD_SALES_RATE;
    lines.push(
      "2人の間には険悪な雰囲気が漂っている。一般客の売上も減ってしまいそうだ。",
    );

    // 悪い追加イベント：合計点が低いほど起きやすい
    const chance = (2 - total) * PAIR_ADDITIONAL_CHANCE_PER_POINT;

    if (Math.random() < chance) {
      applyPairBadEvent(adventurerA, adventurerB, lines);
    }
  }

  if (typeof saveGame === "function") saveGame();

  return { text: lines.join("\n"), total: total, score: score };
}

// 冒険者が姿を見せたときに呼ぶ（tavern.js の showAdventurer から）
// ペアの2人とも姿を見せたら、出来事を1日1回だけ発生させる
// 結果は、今見せている冒険者の反応欄に追記し、記録にも出す
function tryFirePairEvent(index) {
  if (!Array.isArray(todaysPairIndexes) || todaysPairEventFired) return;
  if (!todaysPairIndexes.includes(index)) return;

  todaysPairShown[index] = true;

  const indexA = todaysPairIndexes[0];
  const indexB = todaysPairIndexes[1];

  if (!todaysPairShown[indexA] || !todaysPairShown[indexB]) return;

  todaysPairEventFired = true;

  const result = runPairEvent(indexA, indexB);

  const reaction = document.getElementById("reaction" + index);
  if (reaction) {
    reaction.textContent += "\n\n" + result.text;
    reaction.hidden = false;
  }

  addLog(day + "日目：" + result.text.split("\n").join(" "));

  // 情報交換で好みが判明した場合に備えて、2人の情報を描き直す
  [indexA, indexB].forEach(function (i) {
    const info = document.getElementById("info" + i);
    if (info) {
      renderAdventurerInfo(adventurers[i], info);
    }
  });

  updateStatus();
}
