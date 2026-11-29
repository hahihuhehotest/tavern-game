// ===== このファイルについて =====
// ゲームの状態（所持金、日数、所持品、冒険者の状態など）と、その保存・読み込み。
//
// セーブデータは1つにまとめて保存する（state）：
//   player      ：日数、所持金、借金、評判
//   items       ：食材・調味料・酒ごとの { unlocked（解禁）, owned（所持） }
//   dishes      ：作った料理
//   adventurers ：冒険者ごとの { knowledge（情報の判明状況）, intimacy（親密さ）, flags }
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
  return Array.isArray(INITIAL_OWNED_DRINKS) && INITIAL_OWNED_DRINKS.includes(id);
}

// 新しいゲームの、最初の状態を作る
function createNewState() {
  const items = { ingredients: {}, seasonings: {}, drinks: {} };

  ingredients.forEach(function(item) {
    items.ingredients[item.id] = {
      unlocked: true,
      owned: item.rarity <= INITIAL_OWNED_MAX_RARITY
    };
  });

  seasonings.forEach(function(item) {
    items.seasonings[item.id] = {
      unlocked: true,
      owned: item.rarity <= INITIAL_OWNED_MAX_RARITY
    };
  });

  drinks.forEach(function(item) {
    items.drinks[item.id] = {
      unlocked: true,
      owned: isInitialOwnedDrink(item.id)
    };
  });

  return {
    version: STATE_VERSION,
    player: {
      day: 1,
      money: INITIAL_MONEY,
      debt: INITIAL_DEBT,
      reputation: INITIAL_REPUTATION
    },
    items: items,
    dishes: { counter: 0, list: [] },
    adventurers: {},
    flags: {},
    world: { activeEffects: [] }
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
    reputation: Number.isFinite(p.reputation) ? p.reputation : INITIAL_REPUTATION
  };

  const savedItems = isPlainObject(s.items) ? s.items : {};
  result.items = { ingredients: {}, seasonings: {}, drinks: {} };

  [
    ["ingredients", ingredients],
    ["seasonings", seasonings],
    ["drinks", drinks]
  ].forEach(function(pair) {
    const kind = pair[0];
    const master = pair[1];
    const savedKind = isPlainObject(savedItems[kind]) ? savedItems[kind] : {};

    master.forEach(function(item) {
      const record = isPlainObject(savedKind[item.id]) ? savedKind[item.id] : {};

      result.items[kind][item.id] = {
        unlocked: typeof record.unlocked === "boolean" ? record.unlocked : true,
        owned: typeof record.owned === "boolean" ? record.owned : false
      };
    });
  });

  const savedDishes = isPlainObject(s.dishes) ? s.dishes : {};
  result.dishes = {
    counter: Number.isInteger(savedDishes.counter) ? savedDishes.counter : 0,
    list: Array.isArray(savedDishes.list) ? savedDishes.list : []
  };

  result.adventurers = isPlainObject(s.adventurers) ? s.adventurers : {};
  result.flags = isPlainObject(s.flags) ? s.flags : {};

  result.world = Object.assign(
    { activeEffects: [] },
    isPlainObject(s.world) ? s.world : {}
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

  abilityFields.concat(personalityFields).forEach(function(field) {
    const stage = k[field.key];

    if (!Number.isInteger(stage) || stage < 0 || stage > 3) {
      k[field.key] = 0;
    }
  });

  // 性格（勇敢さ・判断傾向）は1回で確定するので、途中段階のものは確定に直す
  personalityFields.forEach(function(field) {
    if (k[field.key] > 0) {
      k[field.key] = 3;
    }
  });

  // 料理・酒の好みの調査状況
  // 項目ごと・値ごとに、判明した評価点を保存する（未判明は null）
  // 例：foodPref.main = { "肉": 5, "魚": null, "穀物": null, "野菜": null }
  // 保存してある評価点が、今の冒険者データの評価点と違う場合は、未判明に戻す
  PREF_CATEGORY_NAMES.forEach(function(category) {
    const info = PREF_CATEGORIES[category];
    const savedStore = k[info.storeKey];
    const store = {};

    Object.keys(info.values).forEach(function(key) {
      const savedEntry =
        isPlainObject(savedStore) && isPlainObject(savedStore[key])
          ? savedStore[key]
          : {};

      const entry = {};

      info.values[key].forEach(function(value) {
        const rating = savedEntry[value];
        const actual = a.preferences[category][key][value];

        entry[value] =
          VALID_RATINGS.includes(rating) && rating === actual
            ? rating
            : null;
      });

      store[key] = entry;
    });

    k[info.storeKey] = store;
  });

  knowledge[a.id] = k;
}

// 食材・調味料・酒が、それぞれ1つも手元にないと困るので、
// 空の場合は、いちばんレア度の低いものを1つ持たせる
function ensureOwnedStarters() {
  function ensureOne(kind, list) {
    if (list.length === 0) return;

    const hasOwned = list.some(function(item) {
      return state.items[kind][item.id].owned;
    });

    if (hasOwned) return;

    const lowest = list.slice().sort(function(a, b) {
      const ra = typeof a.rarity === "number" ? a.rarity : 0;
      const rb = typeof b.rarity === "number" ? b.rarity : 0;
      return ra - rb;
    })[0];

    state.items[kind][lowest.id].owned = true;
  }

  ensureOne("ingredients", ingredients);
  ensureOne("seasonings", seasonings);
  ensureOne("drinks", drinks);
}

// state の所持情報から、持っているもののIDの一覧を作り直す
function refreshOwnedLists() {
  function ownedIds(kind, list) {
    return list
      .filter(function(item) { return state.items[kind][item.id].owned; })
      .map(function(item) { return item.id; });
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
function giveItem(kind, id) {
  const record = state.items[kind][id];
  if (!record) return;

  record.owned = true;
  record.unlocked = true;

  refreshOwnedLists();
  saveGame();
}

// 保存してある、作った料理を読み込んで、手持ちに加える
function loadGeneratedDishesFromState() {
  let maxCounter = state.dishes.counter;
  let skipped = 0;

  state.dishes.list.forEach(function(d) {
    const valid =
      d &&
      typeof d.id === "string" &&
      typeof d.name === "string" &&
      Object.keys(validDishValues).every(function(key) {
        return validDishValues[key].includes(d[key]);
      });

    if (!valid) {
      skipped++;
      return;
    }

    if (dishes.some(function(x) { return x.id === d.id; })) {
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
      seasoningId: d.seasoningId || ""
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
      "保存してあった、作った料理のうち " + skipped +
      " 品は、今のデータの値と合わなかったため、読み込みませんでした。"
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
    .filter(function(d) {
      return d.generated && ownedDishIds.includes(d.id);
    })
    .map(function(d) {
      return {
        id: d.id,
        name: d.name,
        main: d.main,
        richness: d.richness,
        cooking: d.cooking,
        style: d.style,
        ingredientId: d.ingredientId || "",
        seasoningId: d.seasoningId || ""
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

  // 冒険者ごとの状態（データから消えた冒険者は外す）
  knowledge = {};

  Object.keys(state.adventurers).forEach(function(id) {
    if (!adventurers.some(function(a) { return a.id === id; })) {
      delete state.adventurers[id];
    }
  });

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

  adventurers.forEach(function(a) {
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
  if (!confirm(
    "持っている食材・調味料・酒を最初の状態に戻し、作った料理もすべて消します。よろしいですか？"
  )) {
    return;
  }

  state.items = createNewState().items;
  ensureOwnedStarters();
  refreshOwnedLists();

  // 作った料理を消す
  dishes = dishes.filter(function(d) { return !d.generated; });
  ownedDishIds = ownedDishIds.filter(function(id) {
    return dishes.some(function(d) { return d.id === id; });
  });
  generatedCounter = 0;
  pendingDish = null;

  saveGame();

  renderDishSelect();
  renderDrinkSelect();
  updateMenuPreview();

  addLog("持っている食材・調味料・酒を最初の状態に戻し、作った料理を消しました。");

  if (phase === "cooking") {
    updateCookingScreen();
  }
}

// セーブデータをすべて消して、最初からやり直す
function resetAllGame() {
  if (!confirm(
    "セーブデータをすべて消して、最初からやり直します。よろしいですか？"
  )) {
    return;
  }

  try {
    localStorage.removeItem(SAVE_STORAGE_KEY);
  } catch (error) {
    console.error("セーブデータの削除に失敗しました", error);
  }

  location.reload();
}