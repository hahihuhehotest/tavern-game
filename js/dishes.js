// ===== このファイルについて =====
// 酒場での仕込み（食材と調味料から料理を作る）と、料理の管理（並び順、選択欄、同名の料理の選択）。

// ===== 食材・調味料の選択欄 =====

// 食材の選択欄を作る（持っている食材だけ。食材の種類ごとにグループ分け）
function renderIngredientSelect() {
  const select = document.getElementById("ingredientSelect");
  select.replaceChildren();

  INGREDIENT_FILES.forEach(function (def) {
    const group = document.createElement("optgroup");
    group.label = def.main;

    ingredients.forEach(function (item) {
      if (item.main !== def.main) return;
      if (!ownedIngredientIds.includes(item.id)) return;

      const option = document.createElement("option");
      option.value = item.id;
      option.textContent = item.name + "（レア度" + item.rarity + "）";
      group.appendChild(option);
    });

    if (group.children.length > 0) {
      select.appendChild(group);
    }
  });

  if (select.options.length > 0) {
    select.selectedIndex = 0;
  }
}

// 調味料の選択欄を作る（持っている調味料だけ。確定させる項目ごとにグループ分け）
function renderSeasoningSelect() {
  const select = document.getElementById("seasoningSelect");
  select.replaceChildren();

  SEASONING_FILES.forEach(function (def) {
    const group = document.createElement("optgroup");
    group.label = def.label;

    seasonings.forEach(function (item) {
      if (item.field !== def.field) return;
      if (!ownedSeasoningIds.includes(item.id)) return;

      const option = document.createElement("option");
      option.value = item.id;
      option.textContent = item.name + "（レア度" + item.rarity + "）";
      group.appendChild(option);
    });

    if (group.children.length > 0) {
      select.appendChild(group);
    }
  });

  if (select.options.length > 0) {
    select.selectedIndex = 0;
  }
}

function getSelectedIngredient() {
  const id = document.getElementById("ingredientSelect").value;

  return ingredients.find(function (item) {
    return item.id === id;
  });
}

function getSelectedSeasoning() {
  const id = document.getElementById("seasoningSelect").value;

  return seasonings.find(function (item) {
    return item.id === id;
  });
}

// 選んでいる食材・調味料の説明を表示する
function updateCookDetails() {
  const ingredient = getSelectedIngredient();
  const seasoning = getSelectedSeasoning();

  document.getElementById("ingredientDetail").textContent = ingredient
    ? ingredient.name +
      "\n" +
      ingredient.description +
      "\n確定する項目：食材＝" +
      ingredient.main
    : "食材を選んでください。";

  let seasoningText = seasoning
    ? seasoning.name +
      "\n" +
      seasoning.description +
      "\n確定する項目：" +
      seasoning.fieldLabel +
      "＝" +
      seasoning.dishValue +
      (seasoning.fixedTag
        ? "\n特殊タグ「" + seasoning.fixedTag + "」がつきやすい"
        : "")
    : "調味料を選んでください。";

  if (ingredient && seasoning) {
    const predictedRarity = calculateDishRarity(ingredient, seasoning);
    const predictedRange = getDishProfitRange(predictedRarity);
    seasoningText +=
      "\n予想レア度：" +
      predictedRarity +
      "・予想利益：" +
      predictedRange[0] +
      "〜" +
      predictedRange[1] +
      " G";
  }

  document.getElementById("seasoningDetail").textContent = seasoningText;
}

// 持っている食材・調味料の数を表示する
function updateOwnedMaterialSummary() {
  document.getElementById("ownedMaterialSummary").textContent =
    "持っている食材：" +
    ownedIngredientIds.length +
    " / " +
    ingredients.length +
    "種　調味料：" +
    ownedSeasoningIds.length +
    " / " +
    seasonings.length +
    "種";
}

// ===== レア度・利益 =====
// ルール：
//   ・レア度は1〜5。料理のレア度 ＝ 食材と調味料のレア度のうち高いほう
//   ・利益の基準値はレア度1〜5で 10/22/39/55/73G
//     （config.js の DISH_PROFIT_BASE_BY_RARITY【仮置き】。
//     2026-12-23に現実の利益水準へ寄せて旧45/100/175/248/330Gから÷4.5で縮小）
//   ・生成料理の利益は基準値で確定ではなく、レア度ごとの幅
//     （DISH_PROFIT_RANGE_BY_RARITY。基準値の約0.7〜1.45倍で、
//     隣のレア度と重なる）からランダムに決まる。
//     「利益が高いからメニューに入れる」という判断が出るのが狙い
//   ・手設定料理（マスターの4品）は data/dishes.json の固定値のまま

function clampRarity(value) {
  const n = Number(value);
  if (!isFinite(n)) return 1;
  return Math.max(1, Math.min(5, Math.round(n)));
}

function calculateDishRarity(ingredient, seasoning) {
  const ingredientRarity = ingredient ? clampRarity(ingredient.rarity) : 1;
  const seasoningRarity = seasoning ? clampRarity(seasoning.rarity) : 1;
  return Math.max(ingredientRarity, seasoningRarity);
}

// レア度ごとの利益の基準値を返す（予想表示や、利益が無い旧料理の救済に使う）
function calculateDishProfit(rarity) {
  return DISH_PROFIT_BASE_BY_RARITY[clampRarity(rarity) - 1];
}

// レア度ごとの利益の幅 [最小, 最大] を返す
function getDishProfitRange(rarity) {
  return DISH_PROFIT_RANGE_BY_RARITY[clampRarity(rarity) - 1];
}

// 生成料理の利益を、レア度ごとの幅からランダムに決める
function rollDishProfit(rarity) {
  const range = getDishProfitRange(rarity);
  return range[0] + Math.floor(Math.random() * (range[1] - range[0] + 1));
}

// 古いセーブデータ（レア度・利益がない料理）の救済。
// なければ素材から計算し直し、それも無理ならレア度1として補う。マスターの手設定値は上書きしない
// 旧セーブに残っている consumption（消費食材）は、概念ごと廃止したので読み込まない
function normalizeDish(dish) {
  if (!dish) return dish;

  delete dish.consumption;

  if (typeof dish.rarity !== "number") {
    const ingredient = dish.ingredientId
      ? ingredients.find(function (item) {
          return item.id === dish.ingredientId;
        })
      : null;
    const seasoning = dish.seasoningId
      ? seasonings.find(function (item) {
          return item.id === dish.seasoningId;
        })
      : null;
    dish.rarity =
      ingredient || seasoning ? calculateDishRarity(ingredient, seasoning) : 1;
  }
  dish.rarity = clampRarity(dish.rarity);

  if (typeof dish.profit !== "number") {
    dish.profit = calculateDishProfit(dish.rarity);
  }
  // 特殊タグ（無い料理は空の一覧にする）
  if (!Array.isArray(dish.tags)) {
    dish.tags = [];
  }
  // 旧パラメータの提供スピードは廃止済み。価格帯としては読み替えず、捨てる
  delete dish.speed;
  // 新パラメータ（量・温度・大衆向け度・価格帯。各1〜3）。
  // 値が無い・範囲外の料理（旧セーブの生成料理など）には、
  // ここでランダムに付与する。価格帯もレアリティ・利益とは相関させない。
  // 生成料理は次回の保存でセーブにも残る
  DISH_PARAM_KEYS.forEach(function (key) {
    if (!Number.isInteger(dish[key]) || dish[key] < 1 || dish[key] > 3) {
      // 大衆向け度だけは、レアリティと反比例の傾向で抽選する
      dish[key] =
        key === "popularity"
          ? rollDishPopularity(dish.rarity)
          : rollDishParam();
    }
  });
  return dish;
}

// 料理の新パラメータ1つをランダムに決める（1〜3。調理法などからは導出しない）
function rollDishParam() {
  return 1 + Math.floor(Math.random() * 3);
}

// 大衆向け度を、レアリティと反比例の傾向で抽選する（1〜3）
// 重みは config.js の POPULARITY_WEIGHTS_BY_RARITY【仮置き】
// （価格はレアリティ由来なので、レアリティ基準で足りる）
function rollDishPopularity(rarity) {
  const weights =
    POPULARITY_WEIGHTS_BY_RARITY[clampRarity(rarity)] || [1, 1, 1];
  const total = weights.reduce(function (sum, w) {
    return sum + w;
  }, 0);
  let roll = Math.random() * total;
  for (let i = 0; i < weights.length; i++) {
    roll -= weights[i];
    if (roll < 0) return i + 1;
  }
  return weights.length;
}

// 料理の新パラメータを、簡潔な1行の文字列にする
// 例：「量3・温度3・大衆向け度1・価格帯2」
function dishParamsToText(dish) {
  normalizeDish(dish);
  return DISH_PARAM_KEYS.map(function (key) {
    return dishParamLabels[key] + dish[key];
  }).join("・");
}

function getDishRarity(dish) {
  return normalizeDish(dish).rarity;
}

function getDishProfit(dish) {
  return normalizeDish(dish).profit;
}

// ===== 料理の生成 =====

// 料理名を作る
// 「食材」の「調味料」「調理法」（例：大マグロの濃厚醤油焼き）
// food_text の最後の「の」は、つなぎの「の」と重ならないよう取り除く
function buildDishName(ingredient, seasoning, cooking) {
  const ingredientText = ingredient.food_text.replace(/の$/, "");
  const seasoningText = seasoning.food_text.replace(/の$/, "");

  return ingredientText + "の" + seasoningText + COOKING_NAME_SUFFIX[cooking];
}

// 料理に特殊タグが付く確率（％）を返す
// 基本は「食材のレア度 × 調味料のレア度」（％）。
// 例：1×1＝1％、4×5＝20％、5×5＝25％。
// fixedTag を持つ調味料（裏路地の怪しい香辛料など）を使うと
// SEASONING_FIXED_TAG_CHANCE_BONUS ポイント加算され、上限も
// SEASONING_FIXED_TAG_CHANCE_CAP まで上がる【仮置き】。
// 装飾品の tagChanceBonus（調理場の品）も加算され、こちらだけなら
// 上限は DECORATION_TAG_CHANCE_CAP（30％）まで【仮置き】
function getDishTagChancePercent(ingredient, seasoning) {
  const baseChancePercent =
    clampRarity(ingredient ? ingredient.rarity : 1) *
    clampRarity(seasoning ? seasoning.rarity : 1);

  const decorationBonus =
    typeof getDecorationEffectValue === "function"
      ? getDecorationEffectValue("tagChanceBonus")
      : 0;
  const seasoningBonus =
    seasoning && typeof seasoning.fixedTag === "string" && seasoning.fixedTag
      ? SEASONING_FIXED_TAG_CHANCE_BONUS
      : 0;

  let chancePercent = baseChancePercent + decorationBonus + seasoningBonus;

  if (seasoningBonus > 0) {
    chancePercent = Math.min(chancePercent, SEASONING_FIXED_TAG_CHANCE_CAP);
  } else if (decorationBonus > 0) {
    chancePercent = Math.min(chancePercent, DECORATION_TAG_CHANCE_CAP);
  }

  return chancePercent;
}

// 料理につく特殊タグを抽選する
// 当たればタグは1つだけ。食材に fixedTag があればそれを優先し、
// なければ調味料の fixedTag、それもなければ SPECIAL_TAGS からランダムに1つ。
function rollDishTags(ingredient, seasoning) {
  const chancePercent = getDishTagChancePercent(ingredient, seasoning);

  if (Math.random() * 100 >= chancePercent) {
    return [];
  }

  if (ingredient && typeof ingredient.fixedTag === "string" && ingredient.fixedTag) {
    return [ingredient.fixedTag];
  }

  if (seasoning && typeof seasoning.fixedTag === "string" && seasoning.fixedTag) {
    return [seasoning.fixedTag];
  }

  return [pickRandom(SPECIAL_TAGS)];
}

// 食材と調味料から、料理を1つ作る
// 食材で「食材」、調味料で濃さ・調理法・スタンスのどれか1つが確定し、残りはランダム
function generateDish(ingredient, seasoning) {
  const dish = {
    main: ingredient.main,
    richness: null,
    cooking: null,
    style: null,
  };

  dish[seasoning.field] = seasoning.dishValue;

  const fixedFields = ["main", seasoning.field];

  ["richness", "cooking", "style"].forEach(function (field) {
    if (dish[field] === null) {
      dish[field] = pickRandom(validDishValues[field]);
    }
  });

  generatedCounter++;

  dish.id = "generated_" + generatedCounter;
  dish.name = buildDishName(ingredient, seasoning, dish.cooking);
  dish.generated = true;
  dish.ingredientId = ingredient.id;
  dish.seasoningId = seasoning.id;
  dish.rarity = calculateDishRarity(ingredient, seasoning);
  // 利益はレア度ごとの幅でばらつく（config.js の DISH_PROFIT_RANGE_BY_RARITY）
  dish.profit = rollDishProfit(dish.rarity);

  // 装飾品の dishProfitBonus（調理場の品）：ばらつき後の利益への上乗せは、
  // 生成した時点で料理そのものに焼き込む【仮置き】
  const profitBonus =
    typeof getDecorationEffectValue === "function"
      ? getDecorationEffectValue("dishProfitBonus")
      : 0;
  if (profitBonus > 0) {
    dish.profit = Math.round(dish.profit * (1 + profitBonus));
  }

  dish.tags = rollDishTags(ingredient, seasoning);

  // 新パラメータ（量・温度・大衆向け度・価格帯）はランダムに決める
  // （価格帯もレアリティ・利益とは相関させない。
  //   大衆向け度だけはレアリティと反比例の傾向で抽選する）
  DISH_PARAM_KEYS.forEach(function (key) {
    dish[key] =
      key === "popularity"
        ? rollDishPopularity(dish.rarity)
        : rollDishParam();
  });

  return {
    dish: dish,
    fixedFields: fixedFields,
  };
}

// 作った料理を、手持ちに加えて保存する。メニュー設定にも追加し、選んだ状態にする
function addGeneratedDish(dish) {
  dishes.push(dish);
  ownedDishIds.push(dish.id);
  saveGame();

  // 作った料理を選んだ状態にする（出せる種類数の上限を超える分は、
  // 前から選んでいた料理の後ろのほうから外れる）
  dishSelectionInitialized = true;
  selectedDishIds = [dish.id]
    .concat(
      selectedDishIds.filter(function (id) {
        return id !== dish.id;
      }),
    )
    .slice(0, getDishServeSlots());

  // メニュー設定の変更も含めて保存する
  saveGame();

  renderDishSelect();
  updateMenuPreview();
  renderOwnedDishList();

  // 店主への依頼は、料理を作っただけでは達成にならない。
  // その料理がメニューとして出された日（tavern.js の openTavern）か、
  // 冒険者が食べてくれた日（showAdventurer）に達成になる。
}

// 特殊タグの一覧を比べる（並び順は見ない）
function dishTagsEqual(a, b) {
  const tagsA = Array.isArray(a.tags) ? a.tags.slice().sort() : [];
  const tagsB = Array.isArray(b.tags) ? b.tags.slice().sort() : [];

  return (
    tagsA.length === tagsB.length &&
    tagsA.every(function (tag, i) {
      return tag === tagsB[i];
    })
  );
}

// 2つの料理の、4つの項目＋新パラメータ＋レア度・利益がすべて同じか
function dishValuesEqual(a, b) {
  const fieldsEqual = Object.keys(dishFieldLabels).every(function (field) {
    return a[field] === b[field];
  });
  normalizeDish(a);
  normalizeDish(b);
  const paramsEqual = DISH_PARAM_KEYS.every(function (key) {
    return a[key] === b[key];
  });
  return (
    fieldsEqual &&
    paramsEqual &&
    getDishRarity(a) === getDishRarity(b) &&
    getDishProfit(a) === getDishProfit(b) &&
    dishTagsEqual(a, b)
  );
}

// すでに持っている「作った料理」から、同じ名前のものを探す
function findOwnedGeneratedDishByName(name) {
  return getOwnedDishes().find(function (d) {
    return d.generated && d.name === name;
  });
}

// ===== 料理の並び順・選択欄 =====

// 料理を並べるための目安（小さいほど先に並ぶ）を、4つ返す
// 1. 食材の種類（肉・魚・穀物・野菜の順）
// 2. メイン食材（食材データに書いた順。作った料理だけ。ほかは最後）
// 3. 味付け（調味料データの順。作った料理だけ。ほかは最後）
// 4. 調理法（焼き物・汁物・煮込み・生の順）
function getDishSortKey(dish) {
  const mainIndex = validDishValues.main.indexOf(dish.main);

  const ingredientIndex = ingredients.findIndex(function (item) {
    return item.id === dish.ingredientId;
  });

  const seasoningIndex = seasonings.findIndex(function (item) {
    return item.id === dish.seasoningId;
  });

  const cookingIndex = validDishValues.cooking.indexOf(dish.cooking);

  return [
    mainIndex === -1 ? 99 : mainIndex,
    ingredientIndex === -1 ? 9999 : ingredientIndex,
    seasoningIndex === -1 ? 9999 : seasoningIndex,
    cookingIndex === -1 ? 99 : cookingIndex,
  ];
}

// 料理の並べ替え用の比較（目安が同じなら、名前の順）
function compareDishes(a, b) {
  const keyA = getDishSortKey(a);
  const keyB = getDishSortKey(b);

  for (let i = 0; i < keyA.length; i++) {
    if (keyA[i] !== keyB[i]) {
      return keyA[i] - keyB[i];
    }
  }

  return a.name.localeCompare(b.name, "ja");
}

// 料理の一覧を、食材の種類（肉・魚・穀物・野菜）ごとに分ける
// 一覧にない種類の料理は、「その他」にまとめる
function groupDishesByMain(list) {
  const groups = [];

  validDishValues.main.forEach(function (main) {
    const items = list.filter(function (d) {
      return d.main === main;
    });

    if (items.length > 0) {
      groups.push({ label: main, items: items });
    }
  });

  const others = list.filter(function (d) {
    return !validDishValues.main.includes(d.main);
  });

  if (others.length > 0) {
    groups.push({ label: "その他", items: others });
  }

  return groups;
}

// 手持ちの料理を、並べ替えて返す（食材の種類 → メイン食材 → 味付け → 調理法の順）
function getOwnedDishes() {
  return dishes
    .filter(function (d) {
      return ownedDishIds.includes(d.id);
    })
    .map(normalizeDish)
    .sort(compareDishes);
}

// ===== 料理の選択（店の情報「メニュー」タブ） =====
// 料理の一覧表で複数チェックする方式（ソート・絞り込み付き）。
// 選択中の料理のID（店の情報の「メニュー」タブの選択UIと連動する。
// state.menuSelection に保存され、読み込み時にここへ戻される）
// dishSelectionInitialized が false のあいだは「まだ何も選んでいない」扱いで、
// 先頭の手持ち料理を既定として出す。プレイヤーが明示的に全部外したら、
// その日は料理を出さない（0品でも営業はできる）
var selectedDishIds = [];
var dishSelectionInitialized = false;

// 選択中の料理を返す（手持ちにない・重複は除き、
// 今の増築段階で出せる種類数＝getDishServeSlots() まで）。
// まだ何も選んでいない（初期化前）ときは、先頭の手持ち料理を既定として返す。
// プレイヤーが明示的に全部外したときは、空の一覧（料理を出さない）になる
function getSelectedDishes() {
  const owned = getOwnedDishes();
  const slots = getDishServeSlots();

  if (!dishSelectionInitialized && selectedDishIds.length === 0) {
    return owned.slice(0, slots);
  }

  const selected = [];

  selectedDishIds.forEach(function (id) {
    const dish = owned.find(function (d) {
      return d.id === id;
    });
    if (dish && !selected.includes(dish)) {
      selected.push(dish);
    }
  });

  return selected.slice(0, slots);
}

// 選択中の料理のうち、先頭の1つを返す（互換用）
function getSelectedDish() {
  const selected = getSelectedDishes();
  return selected.length > 0 ? selected[0] : null;
}

// ===== 料理の一覧表（店の情報「メニュー」タブの選択UI） =====
// 手持ちの料理を表で並べ、チェックでメニュー料理を選ぶ。
// 列見出しタップでソート（降順▼→昇順▲→解除。冒険者の情報の表と同じ作り）、
// 食材とパラメータ条件で絞り込みができる。
// 絞り込み・ソートの状態は画面表示だけのもので、保存しない。
// チェック済みの料理は絞り込みの対象外でも常に表示する
// （比較とチェック外しをしやすくするため）。
// 普段は選択済み料理と「料理を入れ替える」ボタンだけを出し、
// ボタンを押したときだけ一覧表を開く（dishTableOpen）。
var dishTableOpen = false;
var dishTableSort = null; // { key, direction: "desc" | "asc" } または null（既定の並び）
var dishTableFilter = {
  main: "", // "" はすべて
  params: { quantity: "", temperature: "", popularity: "", priceBand: "" },
};

// 表の列定義。key はソートのキー、value はセル表示とソート値の取り出し方
const DISH_TABLE_COLUMNS = [
  { key: "name", label: "料理名" },
  { key: "main", label: "食材" },
  { key: "richness", label: "濃さ" },
  { key: "cooking", label: "調理法" },
  { key: "style", label: "スタンス" },
  { key: "rarity", label: "レア度" },
  { key: "profit", label: "利益" },
  { key: "quantity", label: "量" },
  { key: "temperature", label: "温度" },
  { key: "popularity", label: "大衆向け度" },
  { key: "priceBand", label: "価格帯" },
  { key: "tags", label: "特殊タグ" },
];

// パラメータ絞り込みの選択肢（足切り対策に使える形）
// "" は指定なし。"2+" は2以上、"2-" は2以下、"3" は3のみ、"1" は1のみ
const DISH_PARAM_FILTER_OPTIONS = [
  { value: "", label: "指定なし" },
  { value: "2+", label: "2以上" },
  { value: "2-", label: "2以下" },
  { value: "3", label: "3のみ" },
  { value: "1", label: "1のみ" },
];

function dishMatchesParamFilter(value, filter) {
  if (filter === "2+") return value >= 2;
  if (filter === "2-") return value <= 2;
  if (filter === "3") return value === 3;
  if (filter === "1") return value === 1;
  return true;
}

// 絞り込み条件に合う料理を返す。チェック済みの料理は対象外でも常に含める
// （比較とチェック外しをしやすくするため）
function filterDishesForTable(owned) {
  return owned.filter(function (dish) {
    if (selectedDishIds.includes(dish.id)) return true;
    if (dishTableFilter.main && dish.main !== dishTableFilter.main) {
      return false;
    }
    return DISH_PARAM_KEYS.every(function (key) {
      return dishMatchesParamFilter(dish[key], dishTableFilter.params[key]);
    });
  });
}

// ソート値：数値列はそのまま、食材・濃さ・調理法・スタンスは値一覧の順、
// 名前とタグは文字列で比べる
function getDishTableSortValue(dish, key) {
  if (key === "rarity") return getDishRarity(dish);
  if (key === "profit") return getDishProfit(dish);
  if (DISH_PARAM_KEYS.includes(key)) return dish[key];
  if (validDishValues[key]) {
    const index = validDishValues[key].indexOf(dish[key]);
    return index === -1 ? 99 : index;
  }
  if (key === "tags") {
    return Array.isArray(dish.tags) ? dish.tags.join("、") : "";
  }
  return dish.name;
}

// 表示順の料理一覧（絞り込み→ソート。ソート解除時は既定の並びのまま）
function getDishTableRows(owned) {
  const rows = filterDishesForTable(owned);
  if (!dishTableSort) return rows;

  const direction = dishTableSort.direction === "desc" ? -1 : 1;
  return rows.slice().sort(function (a, b) {
    const valueA = getDishTableSortValue(a, dishTableSort.key);
    const valueB = getDishTableSortValue(b, dishTableSort.key);
    let compared;
    if (typeof valueA === "number" && typeof valueB === "number") {
      compared = valueA - valueB;
    } else {
      compared = String(valueA).localeCompare(String(valueB), "ja");
    }
    if (compared !== 0) return compared * direction;
    return compareDishes(a, b);
  });
}

// チェックの付け外し。上限（メニュー枠数）に達していたら追加はしない。
// 0品（出さない）も可能。
function toggleDishSelection(dishId, checked) {
  const slots = getDishServeSlots();
  if (checked) {
    if (
      !selectedDishIds.includes(dishId) &&
      selectedDishIds.length < slots
    ) {
      selectedDishIds = selectedDishIds.concat([dishId]);
    }
  } else {
    selectedDishIds = selectedDishIds.filter(function (id) {
      return id !== dishId;
    });
  }
  // 設定はその場で保存する（営業中でも変更でき、反映は次回の営業開始から）
  if (typeof saveGame === "function") saveGame();
  renderDishSelect();
  updateMenuPreview();
}

// 絞り込みの操作部分（食材＋パラメータ4種のプルダウン）を作る
function createDishTableFilterBar() {
  const bar = document.createElement("div");
  bar.className = "dish-table-filter";

  const mainLabel = document.createElement("label");
  mainLabel.className = "dish-table-filter-item";
  mainLabel.textContent = "食材";
  const mainSelect = document.createElement("select");
  mainSelect.className = "dish-filter-main";
  const allOption = document.createElement("option");
  allOption.value = "";
  allOption.textContent = "すべて";
  mainSelect.appendChild(allOption);
  validDishValues.main.forEach(function (main) {
    const option = document.createElement("option");
    option.value = main;
    option.textContent = main;
    mainSelect.appendChild(option);
  });
  mainSelect.value = dishTableFilter.main;
  mainSelect.addEventListener("change", function () {
    dishTableFilter.main = mainSelect.value;
    renderDishSelect();
  });
  mainLabel.appendChild(mainSelect);
  bar.appendChild(mainLabel);

  DISH_PARAM_KEYS.forEach(function (key) {
    const label = document.createElement("label");
    label.className = "dish-table-filter-item";
    label.textContent = dishParamLabels[key];
    const select = document.createElement("select");
    select.className = "dish-filter-param";
    select.dataset.paramKey = key;
    DISH_PARAM_FILTER_OPTIONS.forEach(function (def) {
      const option = document.createElement("option");
      option.value = def.value;
      option.textContent = def.label;
      select.appendChild(option);
    });
    select.value = dishTableFilter.params[key];
    select.addEventListener("change", function () {
      dishTableFilter.params[key] = select.value;
      renderDishSelect();
    });
    label.appendChild(select);
    bar.appendChild(label);
  });

  return bar;
}

// 一覧表を開く／閉じる（選択は即時反映されるので、閉じるのは表示だけ）
function openDishTable() {
  dishTableOpen = true;
  renderDishSelect();
}

function closeDishTable() {
  dishTableOpen = false;
  renderDishSelect();
}

// 普段の表示：選択済み料理の一覧（名前と主要パラメータ）と
// 「料理を入れ替える」ボタン
function createSelectedDishSummary(owned, slots) {
  const fragment = document.createElement("div");
  fragment.className = "dish-selected-summary";

  const countLine = document.createElement("p");
  countLine.className = "dish-select-count";
  countLine.textContent =
    "選択中 " + selectedDishIds.length + " / " + slots + "品";
  fragment.appendChild(countLine);

  const selected = owned.filter(function (dish) {
    return selectedDishIds.includes(dish.id);
  });

  if (selected.length === 0) {
    const none = document.createElement("p");
    none.className = "dish-selected-none";
    none.textContent = "料理を出さない（選択なし）";
    fragment.appendChild(none);
  } else {
    const list = document.createElement("ul");
    list.className = "dish-selected-list";
    selected.forEach(function (dish) {
      const item = document.createElement("li");
      const name = document.createElement("span");
      name.className = "dish-selected-name";
      name.textContent = dish.name;
      item.appendChild(name);
      const detail = document.createElement("span");
      detail.className = "dish-selected-detail";
      detail.textContent =
        dish.main +
        "・" +
        dish.richness +
        "・" +
        dish.cooking +
        "・" +
        dish.style +
        "／レア度" +
        getDishRarity(dish) +
        "・利益" +
        getDishProfit(dish) +
        " G／" +
        dishParamsToText(dish) +
        (Array.isArray(dish.tags) && dish.tags.length > 0
          ? "／" + dish.tags.join("、")
          : "");
      item.appendChild(detail);
      list.appendChild(item);
    });
    fragment.appendChild(list);
  }

  const swapButton = document.createElement("button");
  swapButton.type = "button";
  swapButton.className = "dish-swap-button";
  swapButton.textContent = "料理を入れ替える";
  swapButton.addEventListener("click", openDishTable);
  fragment.appendChild(swapButton);

  return fragment;
}

// 手持ちの料理の選択UIを作り直す。
// 普段は選択済み表示＋入替ボタン、「料理を入れ替える」を押すと
// 一覧表（複数チェック）が開く
// チェックできるのはメニュー枠数までで、上限に達したら未チェックの行は
// チェックできない。選び直すたびにメニュー表示を更新する
function renderDishSelect() {
  const owned = getOwnedDishes();
  const slots = getDishServeSlots();

  // 手持ちにない料理の選択は外す
  selectedDishIds = selectedDishIds.filter(function (id) {
    return owned.some(function (d) {
      return d.id === id;
    });
  });
  // 初回だけ、先頭から出せる種類数ぶんの手持ち料理を既定で選んでおく
  // （初期から2品出せる。このあとプレイヤーが全部外したら、
  //   その日は料理を出さない扱いになる。前日の選択はそのまま残る）
  if (!dishSelectionInitialized) {
    dishSelectionInitialized = true;
    if (selectedDishIds.length === 0 && owned.length > 0) {
      selectedDishIds = owned.slice(0, slots).map(function (dish) {
        return dish.id;
      });
    }
  }
  if (selectedDishIds.length > slots) {
    selectedDishIds = selectedDishIds.slice(0, slots);
  }

  const note = document.getElementById("dishSelectNote");
  if (note) {
    note.textContent =
      "メニュー料理は、持っている料理から最大で" +
      slots +
      "種類まで選べます（チェックを全部外すと料理を出しません）。" +
      "冒険者はこの中から好みのものを食べます" +
      "（評判が高いと、量・温度・大衆向け度・価格帯の足切りで" +
      "選ばれない料理が出てきます）。" +
      "大衆向け度が高いほど、一般客に注文されやすくなります。";
  }

  const box = document.getElementById("dishSelectBox");
  if (!box) return;
  box.replaceChildren();

  if (owned.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = "持っている料理がありません。";
    box.appendChild(empty);
    return;
  }

  // 一覧表が閉じているあいだは、選択済み料理と入替ボタンだけを出す
  if (!dishTableOpen) {
    box.appendChild(createSelectedDishSummary(owned, slots));
    return;
  }

  const rows = getDishTableRows(owned);
  const atCap = selectedDishIds.length >= slots;

  // 選択数／枠数の表示（チェック済みは絞り込み対象外でも表示される）
  const countLine = document.createElement("p");
  countLine.className = "dish-select-count";
  countLine.textContent =
    "選択中 " + selectedDishIds.length + " / " + slots + "品";
  box.appendChild(countLine);

  box.appendChild(createDishTableFilterBar());

  const wrap = document.createElement("div");
  wrap.className = "dish-table-wrap";
  const table = document.createElement("table");
  table.className = "dish-select-table";

  const header = document.createElement("tr");
  const checkHeader = document.createElement("th");
  checkHeader.textContent = "出す";
  header.appendChild(checkHeader);
  DISH_TABLE_COLUMNS.forEach(function (column) {
    const th = document.createElement("th");
    th.className = "dish-sortable";
    th.dataset.sortKey = column.key;
    const active = dishTableSort && dishTableSort.key === column.key;
    th.textContent =
      column.label +
      (active ? (dishTableSort.direction === "desc" ? " ▼" : " ▲") : "");
    if (active) {
      th.classList.add("dish-sort-active");
      th.setAttribute(
        "aria-sort",
        dishTableSort.direction === "desc" ? "descending" : "ascending",
      );
    }
    th.addEventListener("click", function () {
      if (!dishTableSort || dishTableSort.key !== column.key) {
        dishTableSort = { key: column.key, direction: "desc" };
      } else if (dishTableSort.direction === "desc") {
        dishTableSort = { key: column.key, direction: "asc" };
      } else {
        dishTableSort = null;
      }
      renderDishSelect();
    });
    header.appendChild(th);
  });
  table.appendChild(header);

  if (rows.length === 0) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = DISH_TABLE_COLUMNS.length + 1;
    cell.textContent = "絞り込み条件に合う料理がありません。";
    row.appendChild(cell);
    table.appendChild(row);
  }

  rows.forEach(function (dish) {
    const checked = selectedDishIds.includes(dish.id);
    const row = document.createElement("tr");
    if (checked) row.className = "dish-selected";

    const checkCell = document.createElement("td");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.className = "dish-check";
    checkbox.dataset.dishId = dish.id;
    checkbox.checked = checked;
    // 上限に達したら、未チェックの行はチェックできない
    checkbox.disabled = !checked && atCap;
    checkbox.setAttribute("aria-label", dish.name + "をメニューに出す");
    checkbox.addEventListener("change", function () {
      toggleDishSelection(dish.id, checkbox.checked);
    });
    checkCell.appendChild(checkbox);
    row.appendChild(checkCell);

    const values = {
      name: dish.name,
      main: dish.main,
      richness: dish.richness,
      cooking: dish.cooking,
      style: dish.style,
      rarity: getDishRarity(dish),
      profit: getDishProfit(dish) + " G",
      quantity: dish.quantity,
      temperature: dish.temperature,
      popularity: dish.popularity,
      priceBand: dish.priceBand,
      tags:
        Array.isArray(dish.tags) && dish.tags.length > 0
          ? dish.tags.join("、")
          : "—",
    };
    DISH_TABLE_COLUMNS.forEach(function (column) {
      const cell = document.createElement("td");
      if (column.key === "name") cell.className = "dish-name";
      cell.textContent = values[column.key];
      row.appendChild(cell);
    });

    table.appendChild(row);
  });

  wrap.appendChild(table);
  box.appendChild(wrap);

  const closeButton = document.createElement("button");
  closeButton.type = "button";
  closeButton.className = "dish-table-close-button";
  closeButton.textContent = "決定して戻る";
  closeButton.addEventListener("click", closeDishTable);
  box.appendChild(closeButton);
}

function dishToText(dish) {
  return (
    dish.name +
    "\n" +
    "食材：" +
    dish.main +
    "\n" +
    "濃さ：" +
    dish.richness +
    "\n" +
    "調理法：" +
    dish.cooking +
    "\n" +
    "スタンス：" +
    dish.style +
    "\n" +
    "レア度：" +
    getDishRarity(dish) +
    "\n" +
    dishParamsToText(dish) +
    (Array.isArray(dish.tags) && dish.tags.length > 0
      ? "\n" + "特殊タグ：" + dish.tags.join("、")
      : "") +
    "\n" +
    "利益：" +
    getDishProfit(dish) +
    " G"
  );
}

// ===== 仕込みの画面 =====

// 仕込みの画面に、赤字でメッセージを出す
function showCookMessage(message) {
  const el = document.getElementById("cookMessage");
  el.textContent = message;
  el.hidden = false;
}

function clearCookMessage() {
  const el = document.getElementById("cookMessage");
  el.textContent = "";
  el.hidden = true;
}

// 仕込みの画面の「手持ちの料理」の一覧を更新する
// 食材の種類（肉・魚・穀物・野菜）ごとに、見出しをつけて並べる
function renderOwnedDishList() {
  const el = document.getElementById("ownedDishList");
  const owned = getOwnedDishes();

  if (owned.length === 0) {
    el.textContent = "（まだ料理がありません）";
    return;
  }

  el.textContent = groupDishesByMain(owned)
    .map(function (group) {
      return (
        "【" +
        group.label +
        "】\n" +
        group.items
          .map(function (d) {
            return (
              "・" +
              d.name +
              "（レア度" +
              getDishRarity(d) +
              "・利益" +
              getDishProfit(d) +
              " G・" +
              dishParamsToText(d) +
              "）"
            );
          })
          .join("\n")
      );
    })
    .join("\n\n");
}

// 「料理を作る」「仕込みを終える」ボタンの、押せる／押せないを切り替える
// 料理を作れるのは1回だけ。同じ名前の料理の選択中は、仕込みも終えられない
// 「メニュー変更」ボタンは、料理を開発した後だけ「仕込みを終える」の横に出す
// （作ったらすぐメニュー変更へ行けるように。開発前は出さない）
function updateCookingControls() {
  document.getElementById("cookButton").disabled =
    cookedThisVisit || pendingDish !== null;

  document.getElementById("finishCookingButton").disabled =
    pendingDish !== null;

  document.getElementById("menuChangeFromCookingButton").hidden =
    !(cookedThisVisit && pendingDish === null);

  document.getElementById("cookNote").textContent = cookedThisVisit
    ? "今日の仕込みは済みました。「仕込みを終える」を押して営業準備に進むか、「メニュー変更」でメニューを変えられます。"
    : "仕込みで料理を作れるのは、1日に1回です。";
}

// 作った料理の結果を表示する
function showCookResult(dish, fixedFields, headline) {
  const lines = [headline];

  Object.keys(dishFieldLabels).forEach(function (field) {
    lines.push(
      dishFieldLabels[field] +
        "：" +
        dish[field] +
        (fixedFields.includes(field) ? "（確定）" : "（ランダム）"),
    );
  });

  lines.push("レア度：" + getDishRarity(dish));
  lines.push(dishParamsToText(dish));
  if (Array.isArray(dish.tags) && dish.tags.length > 0) {
    lines.push("特殊タグ：" + dish.tags.join("、"));
  }
  lines.push("利益：" + getDishProfit(dish) + " G");

  const resultBox = document.getElementById("cookResult");
  resultBox.textContent = lines.join("\n");
  resultBox.hidden = false;
}

// 同じ名前の料理の選択を、閉じる
function hideDishChoice() {
  pendingDish = null;
  document.getElementById("dishChoiceBox").hidden = true;
  updateCookingControls();
}

// 同じ名前で中身が違う料理ができたとき、前の料理と今回の料理を並べて、選んでもらう
function startDishChoice(existing, result) {
  pendingDish = {
    existing: existing,
    newDish: result.dish,
    fixedFields: result.fixedFields,
  };

  document.getElementById("dishChoiceName").textContent =
    "「" +
    result.dish.name +
    "」が、すでにあります。違いを見て、残すほうを選んでください。";

  const table = document.getElementById("dishCompareTable");
  table.replaceChildren();

  const head = document.createElement("tr");
  ["項目", "前に作った料理", "今回できた料理"].forEach(function (text) {
    const th = document.createElement("th");
    th.textContent = text;
    head.appendChild(th);
  });
  table.appendChild(head);

  Object.keys(dishFieldLabels).forEach(function (field) {
    const row = document.createElement("tr");

    if (existing[field] !== result.dish[field]) {
      row.className = "diff";
    }

    const label = document.createElement("th");
    label.textContent = dishFieldLabels[field];
    row.appendChild(label);

    const oldCell = document.createElement("td");
    oldCell.textContent = existing[field];
    row.appendChild(oldCell);

    const newCell = document.createElement("td");
    newCell.textContent = result.dish[field];
    row.appendChild(newCell);

    table.appendChild(row);
  });

  // レア度・利益も比べられるようにする
  [
    {
      label: "レア度",
      oldValue: getDishRarity(existing),
      newValue: getDishRarity(result.dish),
    },
    {
      label: "利益",
      oldValue: getDishProfit(existing) + " G",
      newValue: getDishProfit(result.dish) + " G",
    },
    {
      label: "量・温度・大衆向け度・価格帯",
      oldValue: dishParamsToText(existing),
      newValue: dishParamsToText(result.dish),
    },
    {
      label: "特殊タグ",
      oldValue:
        Array.isArray(existing.tags) && existing.tags.length > 0
          ? existing.tags.join("、")
          : "なし",
      newValue:
        Array.isArray(result.dish.tags) && result.dish.tags.length > 0
          ? result.dish.tags.join("、")
          : "なし",
    },
  ].forEach(function (extra) {
    const row = document.createElement("tr");
    if (extra.oldValue !== extra.newValue) {
      row.className = "diff";
    }
    const label = document.createElement("th");
    label.textContent = extra.label;
    row.appendChild(label);
    const oldCell = document.createElement("td");
    oldCell.textContent = extra.oldValue;
    row.appendChild(oldCell);
    const newCell = document.createElement("td");
    newCell.textContent = extra.newValue;
    row.appendChild(newCell);
    table.appendChild(row);
  });

  document.getElementById("cookResult").hidden = true;
  document.getElementById("dishChoiceBox").hidden = false;
  updateCookingControls();
}

// 「前の料理を残す」「今回の料理に入れ替える」ボタンの処理
// keepNew が true なら、前の料理を手放して、今回の料理に入れ替える
function resolveDishChoice(keepNew) {
  if (!pendingDish) return;

  const existing = pendingDish.existing;
  const newDish = pendingDish.newDish;
  const fixedFields = pendingDish.fixedFields;

  hideDishChoice();

  if (keepNew) {
    dishes = dishes.filter(function (d) {
      return d.id !== existing.id;
    });
    ownedDishIds = ownedDishIds.filter(function (id) {
      return id !== existing.id;
    });

    addGeneratedDish(newDish);

    showCookResult(
      newDish,
      fixedFields,
      "「" + newDish.name + "」を、今回できた料理に入れ替えた。",
    );
    addLog(
      day +
        "日目：同じ名前の料理「" +
        newDish.name +
        "」を、今回できた料理に入れ替えた。",
    );
  } else {
    saveGame();

    showCookResult(
      existing,
      [],
      "前に作った「" +
        existing.name +
        "」を残した。（今回の料理は持たなかった）",
    );
    addLog(
      day +
        "日目：同じ名前の料理「" +
        existing.name +
        "」は、前に作ったほうを残した。",
    );
  }

  renderOwnedDishList();
}

// 仕込みの画面を開いたときの準備
// （持っている食材・調味料の選択欄を作り直し、「今日はまだ料理を作っていない」状態にする）
function updateCookingScreen() {
  cookedThisVisit = false;
  // 進行中の店主への依頼を上部に出す（requests.js）
  renderCookingShopRequests();
  hideDishChoice();
  document.getElementById("cookResult").hidden = true;
  clearCookMessage();
  renderIngredientSelect();
  renderSeasoningSelect();
  updateOwnedMaterialSummary();
  renderOwnedDishList();
  updateCookDetails();
}

// 「この組み合わせで料理を作る」ボタンの処理（仕込みで作れるのは1回だけ）
function cookDish() {
  if (phase !== "cooking") return;

  if (cookedThisVisit) {
    showCookMessage("仕込みで料理を作れるのは、1日に1回です。");
    return;
  }

  if (pendingDish) {
    showCookMessage(
      "先に、前の料理と今回の料理のどちらを残すか選んでください。",
    );
    return;
  }

  const ingredient = getSelectedIngredient();
  const seasoning = getSelectedSeasoning();

  if (!ingredient || !seasoning) {
    showCookMessage("食材と調味料を選んでください。");
    return;
  }

  clearCookMessage();

  const result = generateDish(ingredient, seasoning);
  const dish = result.dish;
  const existing = findOwnedGeneratedDishByName(dish.name);

  // ここで、今日の仕込みの1回を使ったことにする
  cookedThisVisit = true;

  // 料理を生成したら、その日の朝の行動は確定する（朝の行動に戻れなくなる。morning.js）
  markMorningActed();

  // 名前も中身も全く同じ料理：増やさない
  if (existing && dishValuesEqual(existing, dish)) {
    saveGame();

    showCookResult(
      dish,
      result.fixedFields,
      "「" +
        dish.name +
        "」ができたが、すでに持っている料理と全く同じだったので、増えなかった。",
    );
    addLog(
      day +
        "日目：" +
        ingredient.name +
        "と" +
        seasoning.name +
        "で、すでに持っている「" +
        dish.name +
        "」と同じ料理ができた。（増えなかった）",
    );
    // 店主への依頼は生成では達成にならない（出された日に達成）ので、ここでは何もしない
    updateCookingControls();
    return;
  }

  // 名前は同じで、中身が違う料理：どちらを残すか選んでもらう
  if (existing) {
    addLog(
      day +
        "日目：" +
        ingredient.name +
        "と" +
        seasoning.name +
        "で、同じ名前の料理「" +
        dish.name +
        "」ができた。どちらを残すか選んでください。",
    );
    startDishChoice(existing, result);
    return;
  }

  // 新しい名前の料理：そのまま手持ちに加える
  addGeneratedDish(dish);

  showCookResult(dish, result.fixedFields, "「" + dish.name + "」ができた。");

  addLog(
    day +
      "日目：" +
      ingredient.name +
      "と" +
      seasoning.name +
      "で、料理「" +
      dish.name +
      "」を作った。",
  );

  updateCookingControls();
}

// 「メニュー変更」ボタンの処理（料理開発後に表示。店の情報「メニュー」タブへ）
// 料理の一覧表を開いた状態で遷移するので、作った料理（自動で選択済み）が
// そのまま見えて、すぐ入れ替えられる。フェイズは仕込みのままなので、
// 下部ナビの「メイン」で仕込み画面に戻り、「仕込みを終える」で営業準備へ進める
function goToMenuChangeFromCooking() {
  if (phase !== "cooking") return;
  if (!cookedThisVisit || pendingDish) return;

  dishTableOpen = true;
  shopInfoTab = "menu";
  showView("shop");
}

// 「仕込みを終える」ボタンの処理（営業準備へ進む）
function finishCooking() {
  if (phase !== "cooking") return;
  if (pendingDish) return;

  addLog(day + "日目：仕込みを終えた。");

  phase = "preparation";
  processDailyQuests();
  processActiveQuests();
  processDailyShopRequests();
  updateMenuPreview();
  updatePreparationState();
  updateStatus();
}
