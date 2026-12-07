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
      seasoning.dishValue
    : "調味料を選んでください。";

  if (ingredient && seasoning) {
    const predictedRarity = calculateDishRarity(ingredient, seasoning);
    const predictedConsumption = buildDishConsumption(
      ingredient.main,
      predictedRarity,
    );
    seasoningText +=
      "\n予想レア度：" +
      predictedRarity +
      "・予想消費：" +
      formatConsumption(predictedConsumption) +
      "・予想利益：" +
      calculateDishProfit(predictedConsumption, predictedRarity) +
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

// ===== レア度・消費食材・利益 =====
// ルール（マスターの4品と整合するようにした）：
//   ・レア度は1〜5。料理のレア度 ＝ 食材と調味料のレア度のうち高いほう
//   ・消費の合計 ＝ レア度×2＋1 単位。ほとんどがメイン食材で、残り1単位は付け合わせ
//     （メインが野菜のときは穀物、それ以外は野菜）
//   ・食材1単位＝10G相当。利益 ＝ 消費合計×10G×倍率
//     倍率はレア度1:1.5、2:2.0、3:2.5、4:2.75、5:3.0
//     例：レア度1→45G、2→100G、3→175G、5→330G（マスターの竜のテールスープ300Gは手設定の例外）

const MAIN_TO_CONSUMPTION_KEY = {
  肉: "meat",
  魚: "fish",
  穀物: "grain",
  野菜: "vegetable",
};

const CONSUMPTION_KEY_TO_MAIN = {
  meat: "肉",
  fish: "魚",
  grain: "穀物",
  vegetable: "野菜",
};

const PROFIT_MULTIPLIER_BY_RARITY = [1.5, 2.0, 2.5, 2.75, 3.0];
const INGREDIENT_UNIT_PRICE_G = 10;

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

function buildDishConsumption(main, rarity) {
  const total = clampRarity(rarity) * 2 + 1;
  const consumption = { meat: 0, fish: 0, grain: 0, vegetable: 0 };
  const mainKey = MAIN_TO_CONSUMPTION_KEY[main];
  if (mainKey) {
    consumption[mainKey] = total - 1;
  }
  // 付け合わせ1単位
  const sideKey = main === "野菜" ? "grain" : "vegetable";
  consumption[sideKey] += 1;
  return consumption;
}

function getConsumptionTotal(consumption) {
  if (!consumption) return 0;
  return ["meat", "fish", "grain", "vegetable"].reduce(function (sum, key) {
    return sum + (Number(consumption[key]) || 0);
  }, 0);
}

function getProfitMultiplier(rarity) {
  return PROFIT_MULTIPLIER_BY_RARITY[clampRarity(rarity) - 1];
}

function calculateDishProfit(consumption, rarity) {
  const total = getConsumptionTotal(consumption);
  return Math.round(
    total * INGREDIENT_UNIT_PRICE_G * getProfitMultiplier(rarity),
  );
}

function formatConsumption(consumption) {
  if (!consumption) return "—";
  return (
    ["meat", "fish", "grain", "vegetable"]
      .filter(function (key) {
        return (Number(consumption[key]) || 0) > 0;
      })
      .map(function (key) {
        return CONSUMPTION_KEY_TO_MAIN[key] + consumption[key];
      })
      .join("・") || "—"
  );
}

// 古いセーブデータ（レア度・消費・利益がない料理）の救済。
// なければ素材から計算し直し、それも無理ならレア度1として補う。マスターの手設定値は上書きしない
function normalizeDish(dish) {
  if (!dish) return dish;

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

  if (!dish.consumption) {
    dish.consumption = buildDishConsumption(dish.main, dish.rarity);
  }
  if (typeof dish.profit !== "number") {
    dish.profit = calculateDishProfit(dish.consumption, dish.rarity);
  }
  // 特殊タグ（無い料理は空の一覧にする）
  if (!Array.isArray(dish.tags)) {
    dish.tags = [];
  }
  return dish;
}

function getDishRarity(dish) {
  return normalizeDish(dish).rarity;
}

function getDishConsumption(dish) {
  return normalizeDish(dish).consumption;
}

function getDishProfit(dish) {
  return normalizeDish(dish).profit;
}

function consumptionEqual(a, b) {
  if (!a || !b) return a === b;
  return ["meat", "fish", "grain", "vegetable"].every(function (key) {
    return (Number(a[key]) || 0) === (Number(b[key]) || 0);
  });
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

// 料理につく特殊タグを抽選する
// 発生率は「食材のレア度 × 調味料のレア度」（％）。
// 例：1×1＝1％、4×5＝20％、5×5＝25％。
// 当たればタグは1つだけ。食材に fixedTag（必ず付くタグ）があればそれ、
// なければ SPECIAL_TAGS からランダムに1つ。
function rollDishTags(ingredient, seasoning) {
  const chancePercent =
    clampRarity(ingredient ? ingredient.rarity : 1) *
    clampRarity(seasoning ? seasoning.rarity : 1);

  if (Math.random() * 100 >= chancePercent) {
    return [];
  }

  if (ingredient && typeof ingredient.fixedTag === "string" && ingredient.fixedTag) {
    return [ingredient.fixedTag];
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
  dish.consumption = buildDishConsumption(dish.main, dish.rarity);
  dish.profit = calculateDishProfit(dish.consumption, dish.rarity);
  dish.tags = rollDishTags(ingredient, seasoning);

  return {
    dish: dish,
    fixedFields: fixedFields,
  };
}

// 作った料理を、手持ちに加えて保存する。営業準備の選択にも追加し、選んだ状態にする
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

  renderDishSelect();
  updateMenuPreview();
  renderOwnedDishList();

  // 店主への依頼は、料理を作っただけでは達成にならない。
  // その料理を「今日出す料理」として選んで営業を始めた日に達成になる
  // （tavern.js の openTavern で判定する）。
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

// 2つの料理の、4つの項目＋レア度・消費・利益がすべて同じか
function dishValuesEqual(a, b) {
  const fieldsEqual = Object.keys(dishFieldLabels).every(function (field) {
    return a[field] === b[field];
  });
  return (
    fieldsEqual &&
    getDishRarity(a) === getDishRarity(b) &&
    consumptionEqual(getDishConsumption(a), getDishConsumption(b)) &&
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

// ===== 料理の選択（営業準備） =====
// 酒の選択と同じ方式：チェックボックスで選ぶ。
// 選択中の料理のID（営業準備の選択UIと連動する。保存はしない）
// dishSelectionInitialized が false のあいだは「まだ何も選んでいない」扱いで、
// 先頭の手持ち料理を既定として出す。プレイヤーが明示的に全部外したら、
// その日は料理を出さない（料理が無いと営業できない）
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

// 手持ちの料理の選択UI（チェックボックス）を、食材の種類ごとに作り直す
// 選択は最大で、今の増築段階で出せる種類数まで。選び直すたびにメニュー表示を更新する
function renderDishSelect() {
  const owned = getOwnedDishes();
  const slots = getDishServeSlots();

  // 手持ちにない料理の選択は外す
  selectedDishIds = selectedDishIds.filter(function (id) {
    return owned.some(function (d) {
      return d.id === id;
    });
  });
  // 初回だけ、先頭の手持ち料理を既定で選んでおく
  // （このあとプレイヤーが全部外したら、その日は料理を出さない扱いになる）
  if (!dishSelectionInitialized) {
    dishSelectionInitialized = true;
    if (selectedDishIds.length === 0 && owned.length > 0) {
      selectedDishIds = [owned[0].id];
    }
  }
  if (selectedDishIds.length > slots) {
    selectedDishIds = selectedDishIds.slice(0, slots);
  }

  const note = document.getElementById("dishSelectNote");
  if (note) {
    note.textContent =
      "出す料理は、持っている料理から最大で" + slots + "種類まで選べます。";
  }

  const box = document.getElementById("dishSelectBox");
  if (!box) return;
  box.replaceChildren();

  if (owned.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = "持っている料理がありません。";
    box.appendChild(empty);
  }

  groupDishesByMain(owned).forEach(function (groupInfo) {
    const heading = document.createElement("h4");
    heading.textContent = groupInfo.label;
    box.appendChild(heading);

    groupInfo.items.forEach(function (dish) {
      const label = document.createElement("label");
      label.className = "dish-option";

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = selectedDishIds.includes(dish.id);
      checkbox.addEventListener("change", function () {
        if (checkbox.checked) {
          const slots = getDishServeSlots();
          // 上限に達していたら、最も古くに選んだ料理を外して新しい料理に置き換える
          // （切り替えのために、先に今のチェックを外す必要はない）
          while (
            selectedDishIds.length >= slots &&
            selectedDishIds.length > 0
          ) {
            selectedDishIds.shift();
          }
          if (slots > 0) {
            selectedDishIds.push(dish.id);
          }
        } else {
          selectedDishIds = selectedDishIds.filter(function (id) {
            return id !== dish.id;
          });
        }
        // 外れた料理のチェック表示も直すため、選択UIを作り直してから表示を更新する
        renderDishSelect();
        updateMenuPreview();
      });

      const text = document.createElement("span");
      text.textContent =
        " " +
        dish.name +
        "（レア度" +
        getDishRarity(dish) +
        "・利益" +
        getDishProfit(dish) +
        " G）";

      label.appendChild(checkbox);
      label.appendChild(text);
      box.appendChild(label);
    });
  });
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
    (Array.isArray(dish.tags) && dish.tags.length > 0
      ? "\n" + "特殊タグ：" + dish.tags.join("、")
      : "") +
    "\n" +
    "消費食材：" +
    formatConsumption(getDishConsumption(dish)) +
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
              " G）"
            );
          })
          .join("\n")
      );
    })
    .join("\n\n");
}

// 「料理を作る」「仕込みを終える」ボタンの、押せる／押せないを切り替える
// 料理を作れるのは1回だけ。同じ名前の料理の選択中は、仕込みも終えられない
function updateCookingControls() {
  document.getElementById("cookButton").disabled =
    cookedThisVisit || pendingDish !== null;

  document.getElementById("finishCookingButton").disabled =
    pendingDish !== null;

  document.getElementById("cookNote").textContent = cookedThisVisit
    ? "今日の仕込みは済みました。「仕込みを終える」を押して、営業準備に進んでください。"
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
  if (Array.isArray(dish.tags) && dish.tags.length > 0) {
    lines.push("特殊タグ：" + dish.tags.join("、"));
  }
  lines.push("消費食材：" + formatConsumption(getDishConsumption(dish)));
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

  // レア度・消費食材・利益も比べられるようにする
  [
    {
      label: "レア度",
      oldValue: getDishRarity(existing),
      newValue: getDishRarity(result.dish),
    },
    {
      label: "消費食材",
      oldValue: formatConsumption(getDishConsumption(existing)),
      newValue: formatConsumption(getDishConsumption(result.dish)),
    },
    {
      label: "利益",
      oldValue: getDishProfit(existing) + " G",
      newValue: getDishProfit(result.dish) + " G",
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
    // 店主への依頼は生成では達成にならない（出した日に達成）ので、ここでは何もしない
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
