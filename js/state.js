// ===== このファイルについて =====
// ゲームの状態（所持金、日数、所持品、冒険者の状態など）と、その保存・読み込み。
//
// セーブデータは1つにまとめて保存する（state）：
//   player      ：日数、所持金、借金、評判
//   items       ：食材・調味料・酒ごとの { unlocked（解禁）, owned（所持） }
//   drinkWarehouse：酒の倉庫。10スロット、各スロットに酒瓶1本（1本＝10人分）
//   dishes      ：作った料理
//   questStock  ：届いている依頼の一覧（questCounter は依頼IDの連番、
//                  questProcessedDay は、その日に依頼の追加・期限処理をしたかの記録）
//   activeQuests：冒険者が受けて、進行中の依頼の一覧
//   adventurerProgress：冒険者ごとの冒険の実績（今のランク、同ランクでの成功数、
//                  成功・受諾の累計、帰還直後で来店しない日の記録）
//   adventurerFriendship：店主（プレイヤー）と冒険者それぞれの友好度
//                  （冒険者IDごとに、0〜100 の数で保存する）
//   regionProgress：地方ごとの情報度・調査度（情報度、街道、場所ごと、
//                  大型モンスター、竜。どれも 0〜100。regions.js が管理する）
//   shopRequests：店主への依頼の一覧（斡旋する依頼とは別枠。shopRequestCounter は
//                  依頼IDの連番、requestProcessedDay は、その日に町の人からの
//                  依頼の追加・期限処理をしたかの記録）
//   adventurers ：冒険者ごとの { knowledge（情報の判明状況）, intimacy（親密さ）, flags }
//   rosterAdventurers：その周回用の冒険者名簿（固定コア＋生成冒険者）。
//                  新規ゲームのときに generation.js が生成し、
//                  ゲーム全体はこの名簿を adventurers として使う
//   flags       ：全体のフラグ（まだ使っていない）
//   world       ：世界の状況（まだ使っていない）
//
// 日数・所持金・借金・評判は、使いやすいように day、money、debt、reputation という変数でも持ち、
// 保存するときに state.player へ写している。

// ===== 実行中の状態（保存しない） =====
// 現在の段階
// morning：朝の行動 ／ cooking：酒場で仕込み ／ market：市場 ／ commerce：商会
// preparation：営業準備 ／ tavern：酒場の営業
let phase = "morning";
let todaysMenu = {};

// 対応が済んだ冒険者の人数（会話した人＋注文しなかった人）
let handledCount = 0;
let currentAdventurerIndex = 0;

// 同じ名前の料理ができて、どちらを残すか選んでいる最中の情報（選んでいないときは null）
let pendingDish = null;

// 今回の仕込みで、すでに料理を作ったか（仕込みで料理を作れるのは1回だけ）
let cookedThisVisit = false;

// データ読み込み時の警告（読み込み後に記録へ出す）
const dataWarnings = [];

// ===== ゲームの状態（保存する） =====
let day = 1;
let money = INITIAL_MONEY;
let debt = INITIAL_DEBT;
let reputation = INITIAL_REPUTATION;

// ゲーム中に作った料理の数（料理のIDをつけるために使う）
let generatedCounter = 0;

// セーブデータ本体
let state = null;

// 冒険者ごとの情報の判明状況（state.adventurers[id].knowledge と同じもの）
let knowledge = {};

// 持っている食材・調味料・酒・料理のID（state から作る）
let ownedIngredientIds = [];
let ownedSeasoningIds = [];
let ownedDrinkIds = [];
let ownedDishIds = [];

// ===== 状態の作成 =====

function isInitialOwnedDrink(id) {
  if (INITIAL_OWNED_DRINKS === "all") return true;
  return (
    Array.isArray(INITIAL_OWNED_DRINKS) && INITIAL_OWNED_DRINKS.includes(id)
  );
}

// ===== 酒の倉庫 =====
// 酒は料理と違い、在庫（瓶）で管理する。B方式：瓶1本で1スロットを使う。
// 倉庫は10スロット、最大で酒瓶10本まで（全部違う種類なら10種類まで）。
// 1本は10人分。注文で1人分減り、0になった瓶はスロットから消える。
// 仕入れのタイミングは食材と同じ（朝の行動）。仕入れたら addDrinkBottle() で倉庫に入れる。
const DRINK_WAREHOUSE_SLOTS = 10;
const DRINK_SERVINGS_PER_BOTTLE = 10;

function createEmptyDrinkWarehouse() {
  return Array(DRINK_WAREHOUSE_SLOTS).fill(null);
}

// 倉庫の空きスロットに瓶を1本置く（保存はしない、内部用）。置けたら true
function placeDrinkBottle(warehouse, drinkId) {
  const index = warehouse.indexOf(null);
  if (index === -1) return false;
  warehouse[index] = {
    drinkId: drinkId,
    servingsLeft: DRINK_SERVINGS_PER_BOTTLE,
  };
  return true;
}

// 保存データの倉庫を整える。倉庫そのものが無い古いセーブでは、
// 持っている酒から1本ずつ入れて引き継ぐ（全部飲み切った空の倉庫は、そのまま空にする）
function normalizeDrinkWarehouse(raw, fallbackOwnedDrinkIds) {
  const warehouse = createEmptyDrinkWarehouse();

  if (Array.isArray(raw)) {
    for (let i = 0; i < Math.min(raw.length, DRINK_WAREHOUSE_SLOTS); i++) {
      const entry = raw[i];
      if (!isPlainObject(entry)) continue;
      if (
        !drinks.some(function (d) {
          return d.id === entry.drinkId;
        })
      )
        continue;
      if (
        !Number.isInteger(entry.servingsLeft) ||
        entry.servingsLeft < 1 ||
        entry.servingsLeft > DRINK_SERVINGS_PER_BOTTLE
      ) {
        continue;
      }
      warehouse[i] = {
        drinkId: entry.drinkId,
        servingsLeft: entry.servingsLeft,
      };
    }
    return warehouse;
  }

  (fallbackOwnedDrinkIds || []).forEach(function (id) {
    placeDrinkBottle(warehouse, id);
  });
  return warehouse;
}

function getDrinkWarehouse() {
  if (!state || !Array.isArray(state.drinkWarehouse))
    return createEmptyDrinkWarehouse();
  return state.drinkWarehouse;
}

function isDrinkWarehouseFull() {
  return getDrinkWarehouse().indexOf(null) === -1;
}

// その酒の残り（瓶の本数と、合計の人分）
function countDrinkBottles(drinkId) {
  return getDrinkWarehouse().filter(function (slot) {
    return slot && slot.drinkId === drinkId;
  }).length;
}

function getDrinkServingsLeft(drinkId) {
  return getDrinkWarehouse().reduce(function (sum, slot) {
    return sum + (slot && slot.drinkId === drinkId ? slot.servingsLeft : 0);
  }, 0);
}

// 倉庫に入っている酒のID一覧（重複なし、残りがあるものだけ）
function getWarehouseDrinkIds() {
  const ids = [];
  getDrinkWarehouse().forEach(function (slot) {
    if (slot && slot.servingsLeft > 0 && !ids.includes(slot.drinkId)) {
      ids.push(slot.drinkId);
    }
  });
  return ids;
}

// 酒瓶を1本、倉庫に仕入れる。倉庫が一杯か、無い酒なら false
function addDrinkBottle(drinkId) {
  if (!state) return false;
  if (
    !drinks.some(function (d) {
      return d.id === drinkId;
    })
  )
    return false;
  if (!placeDrinkBottle(getDrinkWarehouse(), drinkId)) return false;

  const record = state.items && state.items.drinks[drinkId];
  if (record) {
    record.owned = true;
    record.unlocked = true;
  }
  refreshOwnedLists();
  saveGame();
  return true;
}

// 酒を1人分出す。出した瓶が空になったらスロットを空ける。出せなければ false
function consumeDrinkServing(drinkId) {
  if (!state) return false;
  const warehouse = getDrinkWarehouse();
  const slot = warehouse.find(function (s) {
    return s && s.drinkId === drinkId && s.servingsLeft > 0;
  });
  if (!slot) return false;

  slot.servingsLeft--;
  if (slot.servingsLeft <= 0) {
    warehouse[warehouse.indexOf(slot)] = null;
  }
  saveGame();
  return true;
}

// 新しいゲームの、最初の状態を作る
function createNewState() {
  const items = { ingredients: {}, seasonings: {}, drinks: {} };

  ingredients.forEach(function (item) {
    items.ingredients[item.id] = {
      unlocked: true,
      owned: item.rarity <= INITIAL_OWNED_MAX_RARITY,
    };
  });

  seasonings.forEach(function (item) {
    items.seasonings[item.id] = {
      unlocked: true,
      owned: item.rarity <= INITIAL_OWNED_MAX_RARITY,
    };
  });

  drinks.forEach(function (item) {
    items.drinks[item.id] = {
      unlocked: true,
      owned: isInitialOwnedDrink(item.id),
    };
  });

  // 最初から持っている酒は、倉庫に1本ずつ入れておく（10本まで）
  const drinkWarehouse = createEmptyDrinkWarehouse();
  drinks.forEach(function (item) {
    if (isInitialOwnedDrink(item.id)) {
      placeDrinkBottle(drinkWarehouse, item.id);
    }
  });

  return {
    version: STATE_VERSION,
    player: {
      day: 1,
      money: INITIAL_MONEY,
      debt: INITIAL_DEBT,
      reputation: INITIAL_REPUTATION,
    },
    items: items,
    drinkWarehouse: drinkWarehouse,
    dishes: { counter: 0, list: [] },
    questStock: [],
    questCounter: 0,
    questProcessedDay: 0,
    adventureProcessedDay: 0,
    activeQuests: [],
    shopRequests: [],
    shopRequestCounter: 0,
    requestProcessedDay: 0,
    adventurerProgress: {},
    adventurerFriendship: {},
    regionProgress: createAllRegionProgress(),
    adventurers: {},
    // 名簿は、データ読み込みのあとで applyRosterToGame が用意する
    // （この関数は data-loader.js より先に読み込まれるので、ここでは生成しない）
    rosterAdventurers: null,
    flags: {},
    world: { activeEffects: [] },
  };
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// 保存してあったデータを、今のマスターデータに合わせて整える
// マスターに新しく増えた食材・酒などは、「持っていない」状態で加わる
function normalizeState(saved) {
  const s = isPlainObject(saved) ? saved : {};
  const p = isPlainObject(s.player) ? s.player : {};

  const result = { version: STATE_VERSION };

  result.player = {
    day: Number.isInteger(p.day) && p.day >= 1 ? p.day : 1,
    money: Number.isFinite(p.money) ? p.money : INITIAL_MONEY,
    debt: Number.isFinite(p.debt) && p.debt >= 0 ? p.debt : INITIAL_DEBT,
    reputation: Number.isFinite(p.reputation)
      ? p.reputation
      : INITIAL_REPUTATION,
  };

  const savedItems = isPlainObject(s.items) ? s.items : {};
  result.items = { ingredients: {}, seasonings: {}, drinks: {} };

  [
    ["ingredients", ingredients],
    ["seasonings", seasonings],
    ["drinks", drinks],
  ].forEach(function (pair) {
    const kind = pair[0];
    const master = pair[1];
    const savedKind = isPlainObject(savedItems[kind]) ? savedItems[kind] : {};

    master.forEach(function (item) {
      const record = isPlainObject(savedKind[item.id])
        ? savedKind[item.id]
        : {};

      result.items[kind][item.id] = {
        unlocked: typeof record.unlocked === "boolean" ? record.unlocked : true,
        owned: typeof record.owned === "boolean" ? record.owned : false,
      };
    });
  });

  // 酒の倉庫（無い古いセーブでは、持っている酒から引き継ぐ）
  const ownedDrinkIdsForFallback = drinks
    .filter(function (item) {
      return result.items.drinks[item.id].owned;
    })
    .map(function (item) {
      return item.id;
    });
  result.drinkWarehouse = normalizeDrinkWarehouse(
    s.drinkWarehouse,
    ownedDrinkIdsForFallback,
  );

  const savedDishes = isPlainObject(s.dishes) ? s.dishes : {};
  result.dishes = {
    counter: Number.isInteger(savedDishes.counter) ? savedDishes.counter : 0,
    list: Array.isArray(savedDishes.list) ? savedDishes.list : [],
  };

  // 依頼のストック（無い古いセーブでは空にする）
  result.questStock = Array.isArray(s.questStock)
    ? s.questStock.filter(isPlainObject)
    : [];

  // 依頼IDの連番（壊れていたら、残っている依頼のIDから一番大きい番号を引き継ぐ）
  if (Number.isInteger(s.questCounter) && s.questCounter >= 0) {
    result.questCounter = s.questCounter;
  } else {
    result.questCounter = result.questStock.reduce(function (max, q) {
      const match = typeof q.id === "string" ? /^q(\d+)$/.exec(q.id) : null;
      return match ? Math.max(max, Number(match[1])) : max;
    }, 0);
  }

  result.questProcessedDay =
    Number.isInteger(s.questProcessedDay) && s.questProcessedDay >= 0
      ? s.questProcessedDay
      : 0;

  // 冒険の進行処理をした日の記録（依頼の追加処理とは別に数える）
  result.adventureProcessedDay =
    Number.isInteger(s.adventureProcessedDay) && s.adventureProcessedDay >= 0
      ? s.adventureProcessedDay
      : 0;

  // 進行中の依頼（無い古いセーブでは空にする）
  result.activeQuests = Array.isArray(s.activeQuests)
    ? s.activeQuests.filter(isPlainObject)
    : [];

  // 店主への依頼（無い古いセーブでは空にする）
  // 条件（spec）の4項目が正しい依頼だけを残す（一覧表示で壊れないように）
  result.shopRequests = Array.isArray(s.shopRequests)
    ? s.shopRequests.filter(function (request) {
        if (!isPlainObject(request) || !isPlainObject(request.spec)) {
          return false;
        }
        return Object.keys(validDishValues).every(function (field) {
          return validDishValues[field].includes(request.spec[field]);
        });
      })
    : [];

  // 店主への依頼IDの連番（壊れていたら、残っている依頼のIDから引き継ぐ）
  if (Number.isInteger(s.shopRequestCounter) && s.shopRequestCounter >= 0) {
    result.shopRequestCounter = s.shopRequestCounter;
  } else {
    result.shopRequestCounter = result.shopRequests.reduce(function (max, r) {
      const match = typeof r.id === "string" ? /^sr(\d+)$/.exec(r.id) : null;
      return match ? Math.max(max, Number(match[1])) : max;
    }, 0);
  }

  // 町の人からの依頼の追加・期限処理をした日の記録
  result.requestProcessedDay =
    Number.isInteger(s.requestProcessedDay) && s.requestProcessedDay >= 0
      ? s.requestProcessedDay
      : 0;

  // 冒険者ごとの冒険の実績（無い古いセーブでは空にする）
  // rank は「ランクが上がって、マスターと違う値になったとき」だけ入る（null はマスター通り）
  result.adventurerProgress = {};
  if (isPlainObject(s.adventurerProgress)) {
    Object.keys(s.adventurerProgress).forEach(function (id) {
      const saved = s.adventurerProgress[id];
      if (!isPlainObject(saved)) return;

      result.adventurerProgress[id] = {
        rank:
          typeof saved.rank === "string" && saved.rank !== ""
            ? saved.rank
            : null,
        successesAtRank:
          Number.isInteger(saved.successesAtRank) && saved.successesAtRank >= 0
            ? saved.successesAtRank
            : 0,
        totalSuccess:
          Number.isInteger(saved.totalSuccess) && saved.totalSuccess >= 0
            ? saved.totalSuccess
            : 0,
        totalAccepted:
          Number.isInteger(saved.totalAccepted) && saved.totalAccepted >= 0
            ? saved.totalAccepted
            : 0,
        awayUntilDay:
          Number.isInteger(saved.awayUntilDay) && saved.awayUntilDay >= 0
            ? saved.awayUntilDay
            : 0,
      };
    });
  }

  // 店主と冒険者の友好度（無い古いセーブでは空にする）
  // 冒険者IDごとに、0〜100 の整数で保存する（記録が無い冒険者は 0 として扱う）
  result.adventurerFriendship = {};
  if (isPlainObject(s.adventurerFriendship)) {
    Object.keys(s.adventurerFriendship).forEach(function (id) {
      const value = s.adventurerFriendship[id];
      if (typeof value !== "number" || !Number.isFinite(value)) return;

      result.adventurerFriendship[id] = Math.min(
        FRIENDSHIP_MAX,
        Math.max(0, Math.floor(value)),
      );
    });
  }

  // 地方ごとの情報度・調査度（無い古いセーブでは全地方が初期値になる。
  // 整え方は regions.js の normalizeRegionProgress が担当する）
  result.regionProgress = normalizeRegionProgress(s.regionProgress);

  result.adventurers = isPlainObject(s.adventurers) ? s.adventurers : {};

  // その周回用の冒険者名簿（無い古いセーブでは null のままにして、
  // あとで applyRosterToGame が固定コアだけの名簿を補う）
  // 形が整っていない冒険者は外す（外した結果が空なら、名簿が無い扱いになる）
  result.rosterAdventurers = null;
  if (Array.isArray(s.rosterAdventurers)) {
    const roster = s.rosterAdventurers.filter(function (a) {
      return (
        isPlainObject(a) &&
        typeof a.id === "string" &&
        a.id !== "" &&
        typeof a.name === "string" &&
        a.name !== "" &&
        isPlainObject(a.preferences)
      );
    });

    if (roster.length > 0) {
      result.rosterAdventurers = roster;
    }
  }

  result.flags = isPlainObject(s.flags) ? s.flags : {};

  result.world = Object.assign(
    { activeEffects: [] },
    isPlainObject(s.world) ? s.world : {},
  );

  if (!Array.isArray(result.world.activeEffects)) {
    result.world.activeEffects = [];
  }

  return result;
}

// 冒険者1人ぶんの状態を、整える（なければ作る）
function ensureAdventurerState(a) {
  if (!isPlainObject(state.adventurers[a.id])) {
    state.adventurers[a.id] = {};
  }

  const s = state.adventurers[a.id];

  if (typeof s.intimacy !== "number" || !Number.isFinite(s.intimacy)) {
    s.intimacy = 0;
  }

  if (!isPlainObject(s.flags)) {
    s.flags = {};
  }

  if (!isPlainObject(s.knowledge)) {
    s.knowledge = {};
  }

  const k = s.knowledge;

  abilityFields.concat(personalityFields).forEach(function (field) {
    const stage = k[field.key];

    if (!Number.isInteger(stage) || stage < 0 || stage > 3) {
      k[field.key] = 0;
    }
  });

  // 性格（勇敢さ・判断傾向）は1回で確定するので、途中段階のものは確定に直す
  personalityFields.forEach(function (field) {
    if (k[field.key] > 0) {
      k[field.key] = 3;
    }
  });

  // 料理・酒の好みの調査状況
  // 項目ごと・値ごとに、判明した評価点を保存する（未判明は null）
  // 例：foodPref.main = { "肉": 5, "魚": null, "穀物": null, "野菜": null }
  // 保存してある評価点が、今の冒険者データの評価点と違う場合は、未判明に戻す
  PREF_CATEGORY_NAMES.forEach(function (category) {
    const info = PREF_CATEGORIES[category];
    const savedStore = k[info.storeKey];
    const store = {};

    Object.keys(info.values).forEach(function (key) {
      const savedEntry =
        isPlainObject(savedStore) && isPlainObject(savedStore[key])
          ? savedStore[key]
          : {};

      const entry = {};

      info.values[key].forEach(function (value) {
        const rating = savedEntry[value];
        const actual = a.preferences[category][key][value];

        entry[value] =
          VALID_RATINGS.includes(rating) && rating === actual ? rating : null;
      });

      store[key] = entry;
    });

    k[info.storeKey] = store;
  });

  // 特殊な好み（特殊タグ）の調査状況
  // タグごとに、判明したら true、未判明は null を保存する
  // 例：specialPref.love = { "激辛": true, "甘い": null, ... }
  // 保存してある内容が、今の冒険者データの特殊な好みと違う場合は、未判明に戻す
  const savedSpecial = isPlainObject(k.specialPref) ? k.specialPref : {};
  const specialStore = { love: {}, hate: {} };

  ["love", "hate"].forEach(function (kind) {
    const savedKind = isPlainObject(savedSpecial[kind])
      ? savedSpecial[kind]
      : {};
    const actual =
      isPlainObject(a.specialPrefs) && Array.isArray(a.specialPrefs[kind])
        ? a.specialPrefs[kind]
        : [];

    SPECIAL_TAGS.forEach(function (tag) {
      specialStore[kind][tag] =
        savedKind[tag] === true && actual.includes(tag) ? true : null;
    });
  });

  k.specialPref = specialStore;

  knowledge[a.id] = k;
}

// 食材・調味料・酒が、それぞれ1つも手元にないと困るので、
// 空の場合は、いちばんレア度の低いものを1つ持たせる
function ensureOwnedStarters() {
  function ensureOne(kind, list) {
    if (list.length === 0) return;

    const hasOwned = list.some(function (item) {
      return state.items[kind][item.id].owned;
    });

    if (hasOwned) return;

    const lowest = list.slice().sort(function (a, b) {
      const ra = typeof a.rarity === "number" ? a.rarity : 0;
      const rb = typeof b.rarity === "number" ? b.rarity : 0;
      return ra - rb;
    })[0];

    state.items[kind][lowest.id].owned = true;
  }

  ensureOne("ingredients", ingredients);
  ensureOne("seasonings", seasonings);
  ensureOne("drinks", drinks);

  // 倉庫が空っぽなら、持っている酒のうち一番レア度の低いものを1本入れておく
  if (
    state.drinkWarehouse &&
    getDrinkWarehouse().every(function (slot) {
      return slot === null;
    })
  ) {
    const ownedDrinks = drinks.filter(function (item) {
      return state.items.drinks[item.id] && state.items.drinks[item.id].owned;
    });
    if (ownedDrinks.length > 0) {
      const lowest = ownedDrinks.slice().sort(function (a, b) {
        const ra = typeof a.rarity === "number" ? a.rarity : 0;
        const rb = typeof b.rarity === "number" ? b.rarity : 0;
        return ra - rb;
      })[0];
      placeDrinkBottle(state.drinkWarehouse, lowest.id);
    }
  }
}

// state の所持情報から、持っているもののIDの一覧を作り直す
function refreshOwnedLists() {
  function ownedIds(kind, list) {
    return list
      .filter(function (item) {
        return state.items[kind][item.id].owned;
      })
      .map(function (item) {
        return item.id;
      });
  }

  ownedIngredientIds = ownedIds("ingredients", ingredients);
  ownedSeasoningIds = ownedIds("seasonings", seasonings);
  ownedDrinkIds = ownedIds("drinks", drinks);
}

function isItemOwned(kind, id) {
  const record = state.items[kind][id];
  return !!(record && record.owned);
}

function isItemUnlocked(kind, id) {
  const record = state.items[kind][id];
  return !!(record && record.unlocked);
}

// 食材・調味料・酒を、1つ手に入れる（kind：ingredients、seasonings、drinks）
// 酒の場合は「手に入れる＝倉庫に瓶を1本仕入れる」。倉庫が一杯なら false を返す
function giveItem(kind, id) {
  if (kind === "drinks") {
    return addDrinkBottle(id);
  }

  const record = state.items[kind][id];
  if (!record) return false;

  record.owned = true;
  record.unlocked = true;

  refreshOwnedLists();
  saveGame();
  return true;
}

// 保存してある、作った料理を読み込んで、手持ちに加える
function loadGeneratedDishesFromState() {
  let maxCounter = state.dishes.counter;
  let skipped = 0;

  state.dishes.list.forEach(function (d) {
    const valid =
      d &&
      typeof d.id === "string" &&
      typeof d.name === "string" &&
      Object.keys(validDishValues).every(function (key) {
        return validDishValues[key].includes(d[key]);
      });

    if (!valid) {
      skipped++;
      return;
    }

    if (
      dishes.some(function (x) {
        return x.id === d.id;
      })
    ) {
      return;
    }

    dishes.push({
      id: d.id,
      name: d.name,
      main: d.main,
      richness: d.richness,
      cooking: d.cooking,
      style: d.style,
      generated: true,
      ingredientId: d.ingredientId || "",
      seasoningId: d.seasoningId || "",
      rarity: typeof d.rarity === "number" ? d.rarity : undefined,
      consumption: isPlainObject(d.consumption) ? d.consumption : undefined,
      profit: typeof d.profit === "number" ? d.profit : undefined,
      tags: Array.isArray(d.tags)
        ? d.tags.filter(function (tag) {
            return typeof tag === "string";
          })
        : [],
    });
    ownedDishIds.push(d.id);

    const match = /^generated_(\d+)$/.exec(d.id);
    if (match) {
      maxCounter = Math.max(maxCounter, Number(match[1]));
    }
  });

  generatedCounter = maxCounter;

  if (skipped > 0) {
    dataWarnings.push(
      "保存してあった、作った料理のうち " +
        skipped +
        " 品は、今のデータの値と合わなかったため、読み込みませんでした。",
    );
  }
}

// ===== 保存と読み込み =====

// ゲームの状態を保存する
function saveGame() {
  if (!state) return;

  state.player.day = day;
  state.player.money = money;
  state.player.debt = debt;
  state.player.reputation = reputation;

  state.dishes.counter = generatedCounter;
  state.dishes.list = dishes
    .filter(function (d) {
      return d.generated && ownedDishIds.includes(d.id);
    })
    .map(function (d) {
      return {
        id: d.id,
        name: d.name,
        main: d.main,
        richness: d.richness,
        cooking: d.cooking,
        style: d.style,
        ingredientId: d.ingredientId || "",
        seasoningId: d.seasoningId || "",
        rarity: typeof d.rarity === "number" ? d.rarity : undefined,
        consumption: isPlainObject(d.consumption) ? d.consumption : undefined,
        profit: typeof d.profit === "number" ? d.profit : undefined,
        tags: Array.isArray(d.tags) ? d.tags.slice() : [],
      };
    });

  try {
    localStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(state));
    setSaveStatus("ゲームの状態を保存しました。");
  } catch (error) {
    console.error("保存に失敗しました", error);
    setSaveStatus("保存に失敗しました。ブラウザの設定を確認してください。");
  }
}

// その周回用の冒険者名簿を用意して、グローバル adventurers に適用する
// データの読み込みが終わったあと（loadGame の中）で呼ぶこと。
// 名簿が無いときは：
//   新規ゲーム → generation.js で「固定コア＋生成冒険者」の名簿を生成する
//   旧セーブ   → 固定コア（マスター）だけの名簿を補い、従来通り遊べるようにする
// 「最初からやり直す」（resetAllGame）はセーブを消して再読み込みするので、
// 次回の loadGame が新規ゲームとして名簿を生成し直す。
function applyRosterToGame(isNewGame) {
  if (
    !Array.isArray(state.rosterAdventurers) ||
    state.rosterAdventurers.length === 0
  ) {
    state.rosterAdventurers = isNewGame
      ? generateRunRoster()
      : cloneGameData(adventurerMaster);
  }

  adventurers = state.rosterAdventurers;
}

// ゲームの状態を読み込む（保存データがなければ、新しいゲームを始める）
// 新しいゲームのときは true を返す
function loadGame() {
  let saved = null;

  try {
    const raw = localStorage.getItem(SAVE_STORAGE_KEY);
    if (raw) {
      saved = JSON.parse(raw);
    }
  } catch (error) {
    console.error("保存データの読み込みに失敗しました", error);
    saved = null;
  }

  let isNewGame = true;

  if (isPlainObject(saved) && saved.version === STATE_VERSION) {
    state = normalizeState(saved);
    isNewGame = false;
  } else {
    state = createNewState();
  }

  // 冒険者名簿を用意して、ゲーム全体が使う adventurers に適用する
  // （このあとの、冒険者ごとの状態の整理は、適用後の名簿に対して行う）
  applyRosterToGame(isNewGame);

  // 冒険者ごとの状態（データから消えた冒険者は外す）
  knowledge = {};

  Object.keys(state.adventurers).forEach(function (id) {
    if (
      !adventurers.some(function (a) {
        return a.id === id;
      })
    ) {
      delete state.adventurers[id];
    }
  });

  Object.keys(state.adventurerProgress).forEach(function (id) {
    if (
      !adventurers.some(function (a) {
        return a.id === id;
      })
    ) {
      delete state.adventurerProgress[id];
    }
  });

  // 店主と冒険者の友好度のうち、データから消えた冒険者のものは外す
  if (isPlainObject(state.adventurerFriendship)) {
    Object.keys(state.adventurerFriendship).forEach(function (id) {
      if (
        !adventurers.some(function (a) {
          return a.id === id;
        })
      ) {
        delete state.adventurerFriendship[id];
      }
    });
  }

  // 店主への依頼のうち、データから消えた冒険者が出したものは外す
  if (Array.isArray(state.shopRequests)) {
    state.shopRequests = state.shopRequests.filter(function (request) {
      return (
        request.requesterType !== "adventurer" ||
        adventurers.some(function (a) {
          return a.id === request.requesterId;
        })
      );
    });
  }

  adventurers.forEach(ensureAdventurerState);

  // 持ち物
  ensureOwnedStarters();
  refreshOwnedLists();

  // 作った料理
  loadGeneratedDishesFromState();

  // 日数・所持金・借金・評判
  day = state.player.day;
  money = state.player.money;
  debt = state.player.debt;
  reputation = state.player.reputation;

  saveGame();

  return isNewGame;
}

// ===== リセット =====

// 冒険者の調査情報（情報の判明状況）をリセットする
function resetKnowledge() {
  if (!confirm("冒険者の調査情報をすべてリセットしますか？")) {
    return;
  }

  adventurers.forEach(function (a) {
    if (isPlainObject(state.adventurers[a.id])) {
      state.adventurers[a.id].knowledge = {};
    }
  });

  knowledge = {};
  adventurers.forEach(ensureAdventurerState);
  saveGame();

  addLog("冒険者の調査情報をリセットしました。");
  renderAdventurers();
}

// 所持品をリセットする（持っている食材・調味料・酒を最初の状態に戻し、作った料理も消す）
function resetOwnedItems() {
  if (
    !confirm(
      "持っている食材・調味料・酒を最初の状態に戻し、作った料理もすべて消します。よろしいですか？",
    )
  ) {
    return;
  }

  const freshState = createNewState();
  state.items = freshState.items;
  state.drinkWarehouse = freshState.drinkWarehouse;
  ensureOwnedStarters();
  refreshOwnedLists();

  // 作った料理を消す
  dishes = dishes.filter(function (d) {
    return !d.generated;
  });
  ownedDishIds = ownedDishIds.filter(function (id) {
    return dishes.some(function (d) {
      return d.id === id;
    });
  });
  generatedCounter = 0;
  pendingDish = null;

  saveGame();

  renderDishSelect();
  renderDrinkSelect();
  updateMenuPreview();

  addLog(
    "持っている食材・調味料・酒を最初の状態に戻し、作った料理を消しました。",
  );

  if (phase === "cooking") {
    updateCookingScreen();
  }
}

// セーブデータをすべて消して、最初からやり直す
function resetAllGame() {
  if (
    !confirm(
      "セーブデータをすべて消して、最初からやり直します。よろしいですか？",
    )
  ) {
    return;
  }

  try {
    localStorage.removeItem(SAVE_STORAGE_KEY);
  } catch (error) {
    console.error("セーブデータの削除に失敗しました", error);
  }

  location.reload();
}
