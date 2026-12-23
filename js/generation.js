// ===== このファイルについて =====
// 新しい周回を始めるときの、冒険者の生成。
// 名簿は「固定コア（マスターの冒険者）＋ランダム生成 GENERATED_COUNT 人」で、
// 生成した名簿はセーブ側（state.rosterAdventurers）に持つ（state.js の
// applyRosterToGame が適用する）。マスターには書き戻さない。
// 設定は config.js の「冒険者の生成の設定」、名前は data/names.json、
// 性格は data/personalities.json を使う。

// オブジェクトのディープクローン（データは JSON にできる形だけなので、これで足りる）
function cloneGameData(value) {
  return JSON.parse(JSON.stringify(value));
}

// 配列をシャッフルしたコピーを返す
function shuffledCopy(list) {
  const result = list.slice();

  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = result[i];
    result[i] = result[j];
    result[j] = tmp;
  }

  return result;
}

// 重み付きで1つ選ぶ（entries は { ..., weight } の一覧）
function pickWeighted(entries) {
  const total = entries.reduce(function (sum, entry) {
    return sum + entry.weight;
  }, 0);

  let roll = Math.random() * total;

  for (const entry of entries) {
    roll -= entry.weight;
    if (roll < 0) return entry;
  }

  return entries[entries.length - 1];
}

// 性格の口調（豪快／冷静／穏やか）を、性格の種類から返す
// （adventurer.js の getPersonalityTone と同じ引き方。読み込み順の都合でここにも持つ）
function getGeneratedTone(personalityType) {
  if (personalitiesData && Array.isArray(personalitiesData.types)) {
    const found = personalitiesData.types.find(function (entry) {
      return entry.name === personalityType;
    });

    if (found) return found.tone;
  }

  return "穏やか";
}

// ===== 能力 =====

// 冒険者1人ぶんの能力を生成する
// 各能力を 3〜8 で振り、得意 +2・苦手 −2 を付け、合計をランクの帯に収める
function generateAbilities(rank, race) {
  const keys = abilityFields.map(function (field) {
    return field.key;
  });

  const abilities = {};

  keys.forEach(function (key) {
    abilities[key] =
      GENERATED_ABILITY_BASE_MIN +
      Math.floor(
        Math.random() *
          (GENERATED_ABILITY_BASE_MAX - GENERATED_ABILITY_BASE_MIN + 1)
      );
  });

  // 得意な能力（種族の傾向がある能力は、抽選の重みを2倍にする）
  const forteAbility = GENERATED_RACE_FORTE_ABILITY[race];
  const forte = pickWeighted(
    keys.map(function (key) {
      return { key: key, weight: key === forteAbility ? 2 : 1 };
    })
  ).key;

  // 苦手な能力（得意とは別のもの）
  const weak = pickRandom(
    keys.filter(function (key) {
      return key !== forte;
    })
  );

  abilities[forte] = Math.min(10, abilities[forte] + 2);
  abilities[weak] = Math.max(1, abilities[weak] - 2);

  // 合計をランクの帯に収める（一番高い／低い能力を ±1 ずつ調整する）
  const band = GENERATED_ABILITY_SUM_BANDS[rank];

  if (band) {
    let total = keys.reduce(function (sum, key) {
      return sum + abilities[key];
    }, 0);

    while (total > band.max) {
      const highest = keys.reduce(function (best, key) {
        return abilities[key] > abilities[best] ? key : best;
      }, keys[0]);
      abilities[highest]--;
      total--;
    }

    while (total < band.min) {
      const lowest = keys.reduce(function (best, key) {
        return abilities[key] < abilities[best] ? key : best;
      }, keys[0]);
      abilities[lowest]++;
      total++;
    }
  }

  return abilities;
}

// 生成プール全体の点検：4能力それぞれについて、
// 「しきい値以上を持つ冒険者が最低人数以上」いるようにする。
// 足りない能力は、その能力がプール内で一番高い（ただし、しきい値未満の）
// 冒険者を、しきい値まで引き上げて補う（合計の帯より点検を優先する）
function ensureGeneratedPoolBalance(generated) {
  abilityFields.forEach(function (field) {
    const key = field.key;

    let count = generated.filter(function (a) {
      return a.abilities[key] >= GENERATED_POOL_ABILITY_THRESHOLD;
    }).length;

    while (count < GENERATED_POOL_ABILITY_MIN_COUNT) {
      let target = null;

      generated.forEach(function (a) {
        if (a.abilities[key] >= GENERATED_POOL_ABILITY_THRESHOLD) return;
        if (!target || a.abilities[key] > target.abilities[key]) {
          target = a;
        }
      });

      if (!target) return;

      target.abilities[key] = GENERATED_POOL_ABILITY_THRESHOLD;
      count++;
    }
  });
}

// ===== 好み =====

// 好みを生成する
// カテゴリ（料理・飲み物）×項目ごとに、その項目の値へ
// [5, 4, 3, −1か−2] をシャッフルして割り当てる
// （各項目に、大好き1・好き1・普通1・苦手1が必ずできる）
function generatePreferences() {
  const preferences = {};

  PREF_CATEGORY_NAMES.forEach(function (category) {
    preferences[category] = {};
    const info = PREF_CATEGORIES[category];

    Object.keys(info.values).forEach(function (key) {
      // 飲み物の数値項目（度数・香り・口当たり）は理想値を抽選し、
      // 距離で評価する（2026-12-16 飲み物再設計）
      if (category === "drink" && DRINK_NUMERIC_PREF_KEYS.includes(key)) {
        preferences[category][key] = buildDrinkNumericRatings(
          key,
          drawDrinkIdeal(key),
        );
        return;
      }

      const ratings = shuffledCopy([
        5,
        4,
        3,
        Math.random() < 0.5 ? -1 : -2
      ]);

      const entry = {};

      info.values[key].forEach(function (value, index) {
        entry[value] = ratings[index];
      });

      preferences[category][key] = entry;
    });
  });

  return preferences;
}

// 特殊な好みを生成する
// 大好きなタグは SPECIAL_TAGS から1つ、苦手なタグは確率で1つ（別のタグ）
function generateSpecialPrefs() {
  const love = pickRandom(SPECIAL_TAGS);
  const hate = [];

  if (Math.random() < GENERATED_SPECIAL_HATE_CHANCE) {
    hate.push(
      pickRandom(
        SPECIAL_TAGS.filter(function (tag) {
          return tag !== love;
        })
      )
    );
  }

  return { love: [love], hate: hate };
}

// ===== 名前 =====

// 名簿1回ぶんの、名前の引き方を管理するオブジェクトを作る
// セル（種族×性別）ごとにプールをシャッフルして、重複なしで引く。
// プールが尽きたら、姓プールと組み合わせた「名・姓」の名前で補う
function createNameDrawer(coreNames) {
  const usedNames = new Set(coreNames);
  const decks = {};
  const surnameDecks = {};

  function deckFor(key) {
    if (!decks[key]) {
      const pool =
        namesData && namesData.pools ? namesData.pools[key] || [] : [];
      decks[key] = shuffledCopy(pool);
    }
    return decks[key];
  }

  function surnameDeckFor(race) {
    if (!surnameDecks[race]) {
      const pool =
        namesData && namesData.surnames ? namesData.surnames[race] || [] : [];
      surnameDecks[race] = shuffledCopy(pool);
    }
    return surnameDecks[race];
  }

  // 名前を1つ引く。{ name（表示名）, romaji（IDのもと） } を返す
  function draw(race, gender) {
    const key = race + "|" + gender;
    const deck = deckFor(key);

    while (deck.length > 0) {
      const entry = deck.pop();
      if (!usedNames.has(entry.name)) {
        usedNames.add(entry.name);
        return { name: entry.name, romaji: entry.romaji };
      }
    }

    // プールが尽きた場合：名前プールをもう一度シャッフルし直して、
    // 姓プールと組み合わせた「名・姓」の名前を作る
    const pool =
      namesData && namesData.pools ? namesData.pools[key] || [] : [];
    const firsts = shuffledCopy(pool);
    const surnames = surnameDeckFor(race);

    for (const first of firsts) {
      for (const surname of surnames) {
        const display = first.name + "・" + surname.name;
        if (!usedNames.has(display)) {
          usedNames.add(display);
          return {
            name: display,
            romaji: first.romaji + "_" + surname.romaji
          };
        }
      }
    }

    // ここまで来るのは、名前プールも姓プールも尽きた場合だけ
    throw new Error(
      "名前プールが足りません（" + race + "・" + gender + "）。" +
        "data/names.json に名前を足してください。"
    );
  }

  return { draw: draw };
}

// ===== 冒険者1人の生成 =====

function generateAdventurer(rank, nameDrawer, usedIds, purposes) {
  const race = pickWeighted(GENERATED_RACE_WEIGHTS).race;
  const gender = Math.random() < 0.5 ? "male" : "female";

  const drawn = nameDrawer.draw(race, gender);

  // IDはローマ字の名前から作る。重なったら連番を付ける
  let id = drawn.romaji;
  let suffix = 2;
  while (usedIds.has(id)) {
    id = drawn.romaji + "_" + suffix;
    suffix++;
  }
  usedIds.add(id);

  // 性格：勇敢さ×判断傾向を一様に振り、そのセルの候補から1つ選ぶ
  const bravery = pickRandom(validBravery);
  const judgment = pickRandom(validJudgment);
  const candidates =
    personalitiesData && personalitiesData.matrix
      ? personalitiesData.matrix[bravery + "|" + judgment] || []
      : [];
  const personalityType =
    candidates.length > 0 ? pickRandom(candidates) : "まじめ";
  const tone = getGeneratedTone(personalityType);

  // 一人称：種族×性別×口調の表で決める（二択のセルはランダム）
  const firstPersonCell =
    GENERATED_FIRST_PERSON_TABLE[race + "|" + gender + "|" + tone];
  const firstPerson = Array.isArray(firstPersonCell)
    ? pickRandom(firstPersonCell)
    : firstPersonCell || "私";

  // 目的：マスターの冒険者が使っている値の一覧から抽選する
  const purpose =
    purposes.length > 0 ? pickRandom(purposes) : "討伐依頼";

  const impression =
    GENERATED_IMPRESSION_TEMPLATES[purpose] ||
    GENERATED_IMPRESSION_TEMPLATES["default"];

  const toneTemplates =
    GENERATED_DIALOGUE_TEMPLATES[tone] ||
    GENERATED_DIALOGUE_TEMPLATES["穏やか"];
  const dialogueTemplate =
    toneTemplates[purpose] || toneTemplates["default"];
  const dialogue = dialogueTemplate
    .split("{name}")
    .join(drawn.name)
    .split("{fp}")
    .join(firstPerson);

  return {
    id: id,
    name: drawn.name,
    race: race,
    rank: rank,
    abilities: generateAbilities(rank, race),
    // スタミナは能力とは独立の派遣用パラメータ（dispatch.js）
    expeditionStamina: rollExpeditionStamina(rank),
    personality: { bravery: bravery, judgment: judgment },
    gender: gender,
    personalityType: personalityType,
    firstPerson: firstPerson,
    preferences: generatePreferences(),
    purpose: purpose,
    impression: impression,
    dialogue: dialogue,
    specialPrefs: generateSpecialPrefs()
  };
}

// ===== 名簿の生成 =====

// その周回用の冒険者名簿を作る
// [固定コア（マスターのディープクローン）, 生成 GENERATED_COUNT 人] を返す
function generateRunRoster() {
  const core = cloneGameData(adventurerMaster);

  // ランクの内訳ぶんの山札を作って、シャッフルして割り当てる
  const rankDeck = [];
  Object.keys(GENERATED_RANK_COUNTS).forEach(function (rank) {
    for (let i = 0; i < GENERATED_RANK_COUNTS[rank]; i++) {
      rankDeck.push(rank);
    }
  });
  const ranks = shuffledCopy(rankDeck).slice(0, GENERATED_COUNT);

  // 目的の一覧（マスターの冒険者が使っている値）
  const purposes = [];
  adventurerMaster.forEach(function (a) {
    if (a.purpose && !purposes.includes(a.purpose)) {
      purposes.push(a.purpose);
    }
  });

  const usedIds = new Set(
    core.map(function (a) {
      return a.id;
    })
  );
  const nameDrawer = createNameDrawer(
    core.map(function (a) {
      return a.name;
    })
  );

  const generated = [];
  for (let i = 0; i < GENERATED_COUNT; i++) {
    generated.push(
      generateAdventurer(ranks[i], nameDrawer, usedIds, purposes)
    );
  }

  ensureGeneratedPoolBalance(generated);

  return core.concat(generated);
}
