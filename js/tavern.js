// ===== このファイルについて =====
// 営業準備（料理を選ぶ。酒は指定せず、在庫の表示だけ）と、
// 酒場の営業（冒険者の来店、会話、1日の終わり）。
// 酒は冒険者が倉庫の中から好みのものを自分で頼む。
// ===== このファイルについて =====
// 営業準備（料理を選ぶ。酒は指定せず、在庫の表示だけ）と、
// 酒場の営業（冒険者の来店、会話、1日の終わり）。
// 酒は冒険者が倉庫の中から好みのものを自分で頼む。

// ===== 売上・利益 =====
// 利益のルール：注文されたものだけ、そのまま利益になる（好物かどうかは金額に影響しない）。
// 料理の利益は dishes.js の getDishProfit(dish)（レア度・消費から計算済み）。
// 酒の利益は1人分あたりで、マスターの profit を使う（getDrinkProfit）。
// 仕入れ値は1本あたりで、マスターの cost を仕入れのときに支払う（morning.js）。
// 1人の注文は来店時に1回だけ数える（talkTo では数えない）。
// そのときに倉庫から1人分減らす（consumeDrinkServing）。残りが無ければ酒の注文は無し扱い。
// その日の合計は openTavern() でリセットし、endDay() で精算ログを出す。
var todaysSales = {
  dish: 0,
  drink: 0,
  total: 0,
  dishOrders: 0,
  drinkOrders: 0,
};

function resetTodaysSales() {
  todaysSales = { dish: 0, drink: 0, total: 0, dishOrders: 0, drinkOrders: 0 };
}

// 酒1人分あたりの利益。マスターの profit をそのまま使う（金額はマスターで決める）
// profit が無い酒は 0
function getDrinkProfit(drink) {
  return drink && typeof drink.profit === "number" ? drink.profit : 0;
}

function calculateOrderSales(evaluation, menu) {
  const dishProfit =
    evaluation.dishOrdered && menu.dish ? getDishProfit(menu.dish) : 0;
  const drinkProfit =
    evaluation.drinkOrdered && menu.drink ? getDrinkProfit(menu.drink) : 0;
  return {
    dishProfit: dishProfit,
    drinkProfit: drinkProfit,
    total: dishProfit + drinkProfit,
    dishOrdered: !!evaluation.dishOrdered,
    drinkOrdered: !!evaluation.drinkOrdered,
  };
}

function formatSales(sales) {
  if (!sales || sales.total === 0) return "注文なし（売上 0 G）";
  const parts = [];
  if (sales.dishOrdered) parts.push("料理 +" + sales.dishProfit + " G");
  if (sales.drinkOrdered) parts.push("酒 +" + sales.drinkProfit + " G");
  return parts.join(" / ") + " ＝ 合計 +" + sales.total + " G";
}

// ===== その日の記録（料理の在庫・品目別の売上・一般客） =====

// 用意した料理の残り食数と、その仕入れ値（営業開始時に決まる）
var todaysDishStock = 0;
var todaysDishPrepCost = 0;

// 品目別の売上（営業結果の表に使う）。キー：種類＋品目ID
var todaysItemSales = {};

// その日に来た一般客（冒険者以外）の人数
var todaysGeneralCustomers = 0;

function resetTodaysItemSales() {
  todaysItemSales = {};
  todaysGeneralCustomers = 0;
}

// 売れた品目を1件ぶん記録する
// amount を渡すと、合計には単価ではなくその金額を足す
// （一般客の売上に倍率がかかっているとき用。件数はそのまま1件ぶん数える）
function recordItemSale(kind, item, unitProfit, amount) {
  const key = kind + ":" + item.id;
  if (!todaysItemSales[key]) {
    todaysItemSales[key] = {
      kind: kind,
      name: item.name,
      unit: kind === "dish" ? "食" : "杯",
      count: 0,
      unitProfit: unitProfit,
      total: 0,
    };
  }
  todaysItemSales[key].count++;
  todaysItemSales[key].total +=
    typeof amount === "number" ? amount : unitProfit;
}

// ===== 料理の用意する数量と仕入れ値 =====

// 営業準備で設定した、用意する料理の数量を返す
// 入力欄が無い画面（旧 index.html）では 10 とする
function getDishQuantity() {
  const input = document.getElementById("dishQuantity");
  if (!input) return 10;

  const n = parseInt(input.value, 10);
  return isNaN(n) || n < 0 ? 0 : n;
}

// 料理1食あたりの仕入れ値：必要な食材（消費の合計単位）× 10G
function getDishUnitCost(dish) {
  if (!dish) return 0;
  const consumption =
    typeof getDishConsumption === "function"
      ? getDishConsumption(dish)
      : dish.consumption || {};
  const total = ["meat", "fish", "grain", "vegetable"].reduce(function (
    sum,
    key,
  ) {
    return sum + (Number(consumption[key]) || 0);
  }, 0);
  const unitPrice =
    typeof INGREDIENT_UNIT_PRICE_G === "number" ? INGREDIENT_UNIT_PRICE_G : 10;
  return total * unitPrice;
}

// 用意する数量ぶんの仕入れ値
function getDishPrepCost(dish, quantity) {
  return getDishUnitCost(dish) * quantity;
}

// ===== 酒 =====
// 酒は料理と違い、倉庫（state.drinkWarehouse）で管理する。
// 10スロット、各スロットに酒瓶1本、1本＝10人分。瓶ごとに1スロット使う（B方式）。
// 酒はこちらでは指定しない。冒険者が倉庫の中から好みのものを自分で頼む。
// 営業準備で出すのは在庫の表示だけ。

// 倉庫にある酒だけを出す（残り1人分以上あるもの）
function getWarehouseDrinks() {
  const ids = getWarehouseDrinkIds();
  return drinks.filter(function (d) {
    return ids.includes(d.id);
  });
}

// 酒の原料（マスターの type）の種類を、マスターに出てくる順で返す
// 酒の原料（マスターの type）の表示順は、米・麦・果実・その他の順で固定
const DRINK_TYPE_DISPLAY_ORDER = ["米", "麦", "果実", "その他"];

// 酒の原料の種類を、表示順（米・麦・果実・その他）で返す
// この順に無い原料は、マスターに出てくる順で後ろに付ける
function getDrinkTypes() {
  const types = [];
  drinks.forEach(function (d) {
    if (d.type && !types.includes(d.type)) {
      types.push(d.type);
    }
  });

  return types
    .map(function (type, index) {
      const orderIndex = DRINK_TYPE_DISPLAY_ORDER.indexOf(type);
      return {
        type: type,
        order: orderIndex === -1 ? DRINK_TYPE_DISPLAY_ORDER.length : orderIndex,
        index: index,
      };
    })
    .sort(function (a, b) {
      return a.order - b.order || a.index - b.index;
    })
    .map(function (entry) {
      return entry.type;
    });
}

// 原料ごとに、在庫のまとめを返す
// その原料で一番レア度の高い酒（同レアなら残りが多いほう）だけ名前を出し、
// あとは「他○種類」にまとめる。将来倉庫が大きくなっても羅列にならないように
function getDrinkStockSummaryByType() {
  const warehouseDrinks = getWarehouseDrinks();

  return getDrinkTypes().map(function (type) {
    const stocked = warehouseDrinks
      .filter(function (d) {
        return d.type === type;
      })
      .sort(function (a, b) {
        const ra = typeof a.rarity === "number" ? a.rarity : 0;
        const rb = typeof b.rarity === "number" ? b.rarity : 0;
        if (rb !== ra) return rb - ra;
        return getDrinkServingsLeft(b.id) - getDrinkServingsLeft(a.id);
      });

    return {
      type: type,
      topDrink: stocked[0] || null,
      otherKindCount: Math.max(0, stocked.length - 1),
    };
  });
}

// 在庫表示の例：
//   米　　在庫無し
//   麦　　麦のエール
//   果実　森の木苺酒　他3種類
function formatDrinkStockSummary() {
  const lines = getDrinkStockSummaryByType();

  if (lines.length === 0) {
    return "倉庫に酒がありません。朝の行動で仕入れてください。";
  }

  return lines
    .map(function (line) {
      const padding = "　".repeat(Math.max(1, 3 - line.type.length));
      if (!line.topDrink) {
        return line.type + padding + "在庫無し";
      }
      return (
        line.type +
        padding +
        line.topDrink.name +
        (line.otherKindCount > 0 ? "　他" + line.otherKindCount + "種類" : "")
      );
    })
    .join("\n");
}

// 在庫の表示を更新する（選ぶ欄はもう無いので、表示だけ）
// 古い index.html（選択欄がある版）でも壊れないよう、選択欄があれば中身だけ入れて選べなくする
function renderDrinkSelect() {
  const display = document.getElementById("drinkStockDisplay");
  if (display) {
    display.textContent = formatDrinkStockSummary();
  }

  const detail = document.getElementById("drinkDetail");
  if (detail && !display) {
    detail.textContent = formatDrinkStockSummary();
  }

  const select = document.getElementById("drinkSelect");
  if (select && select.tagName === "SELECT") {
    select.replaceChildren();
    getWarehouseDrinks().forEach(function (d) {
      const option = document.createElement("option");
      option.value = d.id;
      option.textContent = d.name;
      select.appendChild(option);
    });
    select.disabled = true;
  }
}

// ===== 営業準備での酒の仕入れ =====
// 料理の数量を決めるのと同じタイミング（営業準備）でも、酒を仕入れられる
// 仕入れ値（マスターの cost、1本あたり）× 本数を支払って、倉庫に入れる

// 仕入れられる酒の一覧を、選択欄に反映する
function renderDrinkBuySelect() {
  const select = document.getElementById("drinkBuySelect");
  if (!select || select.tagName !== "SELECT") return;

  const current = select.value;
  select.replaceChildren();

  drinks.forEach(function (d) {
    const option = document.createElement("option");
    option.value = d.id;
    option.textContent =
      d.name +
      "（仕入れ値 " +
      (typeof d.cost === "number" ? d.cost : 0) +
      " G／本、利益 " +
      getDrinkProfit(d) +
      " G／人分）";
    select.appendChild(option);
  });

  if (current) {
    select.value = current;
  }
}

// 倉庫の空きスロット数
function getDrinkWarehouseFreeSlots() {
  const totalBottles = drinks.reduce(function (sum, d) {
    return sum + countDrinkBottles(d.id);
  }, 0);
  const slots =
    typeof DRINK_WAREHOUSE_SLOTS === "number" ? DRINK_WAREHOUSE_SLOTS : 10;
  return slots - totalBottles;
}

// 営業準備で酒を仕入れるボタンの処理
function buyDrinkAtPreparation() {
  if (phase !== "preparation") return;

  const messageBox = document.getElementById("drinkBuyMessage");
  const showMessage = function (text) {
    if (messageBox) messageBox.textContent = text;
  };

  const select = document.getElementById("drinkBuySelect");
  if (!select) return;

  const drink = drinks.find(function (d) {
    return d.id === select.value;
  });
  if (!drink) {
    showMessage("仕入れる酒が選ばれていません。");
    return;
  }

  const quantityInput = document.getElementById("drinkBuyQuantity");
  const quantity = quantityInput ? parseInt(quantityInput.value, 10) : 1;
  if (isNaN(quantity) || quantity < 1) {
    showMessage("本数は1以上にしてください。");
    return;
  }

  const freeSlots = getDrinkWarehouseFreeSlots();
  if (quantity > freeSlots) {
    showMessage("倉庫の空きが足りません。（空き " + freeSlots + " 本）");
    return;
  }

  const cost = typeof drink.cost === "number" ? drink.cost : 0;
  const totalCost = cost * quantity;
  if (money < totalCost) {
    showMessage(
      "仕入れ値 " +
        totalCost +
        " G が必要ですが、所持金が " +
        money +
        " G しかありません。",
    );
    return;
  }

  money -= totalCost;
  for (let i = 0; i < quantity; i++) {
    addDrinkBottle(drink.id);
  }

  const message =
    "酒「" +
    drink.name +
    "」を" +
    quantity +
    "本仕入れた。仕入れ値 " +
    totalCost +
    " Gを支払った。（その酒の残りは合計" +
    getDrinkServingsLeft(drink.id) +
    "人分・" +
    countDrinkBottles(drink.id) +
    "本）";
  showMessage(message);
  addLog(day + "日目：営業準備で" + message);

  updateStatus();
  if (typeof saveGame === "function") saveGame();
  updateMenuPreview();
}

// ===== 酒の在庫の詳細 =====
// 朝の行動と営業準備で押せる「在庫を確認する」ボタン用。
// 原料の表示順（米・麦・果実・その他）→ レア度の高い順に並べる

// 在庫の詳細データ（酒ごと：本数、残り人分、瓶ごとの残り）
function getDrinkStockDetails() {
  return getWarehouseDrinks()
    .map(function (drink) {
      const servingsPerBottle = getDrinkWarehouse()
        .filter(function (slot) {
          return slot && slot.drinkId === drink.id;
        })
        .map(function (slot) {
          return slot.servingsLeft;
        });
      return {
        drink: drink,
        bottles: servingsPerBottle.length,
        servings: servingsPerBottle.reduce(function (sum, n) {
          return sum + n;
        }, 0),
        servingsPerBottle: servingsPerBottle,
      };
    })
    .sort(function (a, b) {
      const typeOrderA = DRINK_TYPE_DISPLAY_ORDER.indexOf(a.drink.type);
      const typeOrderB = DRINK_TYPE_DISPLAY_ORDER.indexOf(b.drink.type);
      const orderA =
        typeOrderA === -1 ? DRINK_TYPE_DISPLAY_ORDER.length : typeOrderA;
      const orderB =
        typeOrderB === -1 ? DRINK_TYPE_DISPLAY_ORDER.length : typeOrderB;
      if (orderA !== orderB) return orderA - orderB;
      const rarityA = typeof a.drink.rarity === "number" ? a.drink.rarity : 0;
      const rarityB = typeof b.drink.rarity === "number" ? b.drink.rarity : 0;
      return rarityB - rarityA;
    });
}

// 在庫の詳細を、表として表示する
function renderDrinkStockDetail(container) {
  if (!container) return;

  container.replaceChildren();

  const details = getDrinkStockDetails();

  if (details.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = "倉庫に酒はありません。";
    container.appendChild(empty);
    return;
  }

  const totalBottles = details.reduce(function (sum, d) {
    return sum + d.bottles;
  }, 0);
  const totalServings = details.reduce(function (sum, d) {
    return sum + d.servings;
  }, 0);
  const slots =
    typeof DRINK_WAREHOUSE_SLOTS === "number" ? DRINK_WAREHOUSE_SLOTS : 10;

  const summary = document.createElement("p");
  summary.textContent =
    "合計 " +
    details.length +
    "種類・" +
    totalBottles +
    "本・" +
    totalServings +
    "人分（倉庫 " +
    totalBottles +
    "/" +
    slots +
    "）";
  container.appendChild(summary);

  const table = document.createElement("table");
  table.className = "summary-table";

  const addRow = function (cells, isHeader) {
    const tr = document.createElement("tr");
    cells.forEach(function (cell) {
      const el = document.createElement(isHeader ? "th" : "td");
      el.textContent = cell.text;
      if (cell.num) el.className = "num";
      tr.appendChild(el);
    });
    table.appendChild(tr);
  };

  addRow(
    [
      { text: "酒" },
      { text: "原料" },
      { text: "レア度", num: true },
      { text: "本数", num: true },
      { text: "残り（人分）", num: true },
      { text: "仕入れ値／本", num: true },
      { text: "利益／人分", num: true },
    ],
    true,
  );

  details.forEach(function (detail) {
    const drink = detail.drink;
    // 瓶ごとに残りが違うときは内訳も出す（例：17（10・7））
    const servingsText =
      detail.bottles > 1
        ? detail.servings + "（" + detail.servingsPerBottle.join("・") + "）"
        : String(detail.servings);
    addRow(
      [
        { text: drink.name },
        { text: drink.type },
        {
          text: String(typeof drink.rarity === "number" ? drink.rarity : "-"),
          num: true,
        },
        { text: detail.bottles + "本", num: true },
        { text: servingsText, num: true },
        {
          text: (typeof drink.cost === "number" ? drink.cost : 0) + "G",
          num: true,
        },
        { text: getDrinkProfit(drink) + "G", num: true },
      ],
      false,
    );
  });

  container.appendChild(table);
}

// 在庫の詳細の表示／非表示を切り替える（開くたびに最新の在庫で作り直す）
function toggleDrinkStockDetail(targetId) {
  const container = document.getElementById(targetId);
  if (!container) return;

  if (container.hidden) {
    renderDrinkStockDetail(container);
    container.hidden = false;
  } else {
    container.hidden = true;
  }
}

// 開いたままの在庫詳細があれば、最新の在庫で描き直す
// （開いたまま日をまたいだり、仕入れたりすると、表示が古いままになるため）
function refreshOpenDrinkStockDetails() {
  ["drinkStockDetailMorning", "drinkStockDetailPrep"].forEach(function (id) {
    const el = document.getElementById(id);
    if (el && !el.hidden) renderDrinkStockDetail(el);
  });
}

// 酒はプレイヤーが選ばないので、選択中の酒というものは無い（互換のために残してある）
function getSelectedDrink() {
  return null;
}

function drinkToText(drink) {
  return (
    drink.name +
    "\n" +
    "種類：" +
    drink.type +
    "系\n" +
    "アルコール度数：" +
    drink.alcohol +
    "\n" +
    "香り：" +
    drink.smell +
    "\n" +
    "口当たり：" +
    drink.mouthfeel +
    "\n" +
    "残り：" +
    getDrinkServingsLeft(drink.id) +
    "人分（" +
    countDrinkBottles(drink.id) +
    "本）\n" +
    "利益：" +
    getDrinkProfit(drink) +
    " G（1人分あたり）"
  );
}

// ===== 営業準備 =====

// その日に各冒険者が頼んだ酒と、そのときの評価（来店時に決める。talkTo では決め直さない）
var todaysDrinkOrders = {};

// その日に来店する冒険者の番号（adventurers の添字）の一覧
// 依頼で冒険中・帰還直後の冒険者は入らない。営業開始（openTavern）で決める。
// 営業が始まるまでは null で、その場合は全員が来店するものとして扱う
var todaysVisitorIndexes = null;

// その日に来店する冒険者の人数を返す
function getTodaysVisitorCount() {
  return Array.isArray(todaysVisitorIndexes)
    ? todaysVisitorIndexes.length
    : adventurers.length;
}

// その日に来店した冒険者の名前の一覧を返す（営業結果の表示用）
function getTodaysVisitorNames() {
  const indexes = Array.isArray(todaysVisitorIndexes)
    ? todaysVisitorIndexes
    : adventurers.map(function (a, i) {
        return i;
      });

  return indexes.map(function (i) {
    return adventurers[i].name;
  });
}

// 冒険者が自分で頼む酒を決める
// 倉庫にある酒を1つずつ評価してみて（evaluateMenu をその酒で呼ぶ）、
// 酒の平均がいちばん高いものを、その人の「一番の好み」とする
// 倉庫に酒が無ければ null。評価でエラーになる酒は飛ばす
function pickDrinkForAdventurer(adventurer) {
  let best = null;

  getWarehouseDrinks().forEach(function (drink) {
    let evaluation = null;
    try {
      evaluation = evaluateMenu(adventurer, {
        dish: todaysMenu.dish,
        drink: drink,
      });
    } catch (error) {
      return;
    }
    if (!evaluation) return;

    if (!best || evaluation.drinkAverage > best.evaluation.drinkAverage) {
      best = { drink: drink, evaluation: evaluation };
    }
  });

  return best;
}

// 倉庫の酒が飲めなかったときの、代わりの飲み物
// 利益は0で、倉庫の在庫は使わない（いつでも出せる）
// アルコールで一番好みなのが「なし」（ノンアルコール）の冒険者は、ただの水にする
function getFallbackDrinkName(adventurer) {
  const alcoholPrefs =
    adventurer.preferences &&
    adventurer.preferences.drink &&
    adventurer.preferences.drink.alcohol;

  if (alcoholPrefs && typeof alcoholPrefs["なし"] === "number") {
    // 「なし」が他の度数より明確に好みなときだけ水にする（同点ならビール）
    const others = Object.keys(alcoholPrefs).filter(function (value) {
      return value !== "なし";
    });
    const isNonAlcoholFavorite = others.every(function (value) {
      return alcoholPrefs["なし"] > alcoholPrefs[value];
    });
    if (isNonAlcoholFavorite) {
      return "ただの水";
    }
  }

  return "ただのビール";
}

// 倉庫に酒が無い日のための、料理だけの評価
// 酒なしで評価できない場合は、適当な酒で評価してから酒の注文だけ無しにする
function evaluateWithoutDrink(adventurer) {
  try {
    return evaluateMenu(adventurer, { dish: todaysMenu.dish, drink: null });
  } catch (error) {
    const fallback = evaluateMenu(adventurer, {
      dish: todaysMenu.dish,
      drink: drinks[0],
    });
    fallback.drinkOrdered = false;
    fallback.canTalk = !!fallback.dishOrdered;
    return fallback;
  }
}

function getMenu() {
  return {
    dish: getSelectedDish(),
    drink: null,
  };
}

function menuToText(menu) {
  const dishText = menu.dish ? dishToText(menu.dish) : "（料理が未選択）";

  const quantity = getDishQuantity();
  const prepCost = menu.dish ? getDishPrepCost(menu.dish, quantity) : 0;

  return (
    "料理\n" +
    dishText +
    (menu.dish
      ? "\n用意する数量：" +
        quantity +
        "食（1食の仕入れ値 " +
        getDishUnitCost(menu.dish) +
        " G × " +
        quantity +
        " = " +
        prepCost +
        " G）"
      : "") +
    "\n\n" +
    "酒の在庫（冒険者が好みのものを自分で頼みます）\n" +
    formatDrinkStockSummary()
  );
}

function updateMenuPreview() {
  const dish = getSelectedDish();

  document.getElementById("dishDetail").textContent = dish
    ? dishToText(dish)
    : "手持ちの料理がありません。";

  const drinkDetail = document.getElementById("drinkDetail");
  if (drinkDetail) {
    drinkDetail.textContent = formatDrinkStockSummary();
  }
  renderDrinkSelect();
  renderDrinkBuySelect();

  document.getElementById("menuPreview").textContent = menuToText(getMenu());

  refreshOpenDrinkStockDetails();
}

// 営業準備の画面を開いたときの準備
// 手持ちの料理が1つもないときは、営業できないので、その旨を出して、営業せずに終えるボタンを出す
function updatePreparationState() {
  const hasDish = getOwnedDishes().length > 0;

  document.getElementById("openTavernButton").disabled = !hasDish;
  document.getElementById("skipDayButton").hidden = hasDish;

  if (hasDish) {
    clearPrepMessage();
  } else {
    showPrepMessage(
      "手持ちの料理がないので、営業できません。" +
        "（朝の行動で「酒場で仕込みをする」を選ぶと、料理を作れます）",
    );
  }
}

// 手持ちの料理がない日に、営業せずに1日を終える
function skipDay() {
  if (phase !== "preparation") return;
  if (getOwnedDishes().length > 0) return;

  addLog(day + "日目：料理がなかったので、営業せずに1日を終えた。");

  day++;
  phase = "morning";
  handledCount = 0;
  currentAdventurerIndex = 0;

  document.getElementById("morningResult").textContent =
    "今日の行動を選んでください。";

  clearPrepMessage();

  addLog(day + "日目：新しい朝を迎えました。");
  updateStatus();
}

// ===== 酒場の営業 =====

// 来店候補（冒険中でない冒険者）から、その日に来店する冒険者を抽選する
// 上限は VISITORS_PER_DAY 人。候補が上限以下なら全員が来る。
// 戻り値は adventurers の添字の一覧（マスターの並び順にそろえてある）
function drawVisitorIndexes(availableIndexes) {
  const shuffled = availableIndexes.slice();

  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = shuffled[i];
    shuffled[i] = shuffled[j];
    shuffled[j] = tmp;
  }

  return shuffled
    .slice(0, Math.min(VISITORS_PER_DAY, shuffled.length))
    .sort(function (a, b) {
      return a - b;
    });
}

// 冒険者が来店したときの処理
// 1. 料理と酒を別々に評価し、それぞれ注文するか・好物かを決める
// 2. 料理か酒のどちらかについて、まだ分からない評価を1項目話してくれる
// 3. どちらかを注文した場合は「話しかける」ボタン、どちらも注文しなかった場合は会話なしで次へ
function showAdventurer(index) {
  const adventurer = adventurers[index];

  // 酒は冒険者が自分で選ぶ。倉庫の酒の中で一番好みのものを評価の対象にする
  const pick = pickDrinkForAdventurer(adventurer);
  const chosenDrink = pick ? pick.drink : null;
  const evaluation = pick ? pick.evaluation : evaluateWithoutDrink(adventurer);
  const adventurerMenu = { dish: todaysMenu.dish, drink: chosenDrink };

  // 酒の注文は来店時に1回だけ、倉庫から1人分出す。
  // 残りが無ければ（営業中に飲み切った場合）酒の注文は無し扱いにする
  let drinkServed = false;
  if (evaluation.drinkOrdered && chosenDrink) {
    drinkServed = consumeDrinkServing(chosenDrink.id);
  }

  // この冒険者の評価を今日初めて決めるか（評価は来店時に1回だけ決めるので、
  // 友好度の上昇もこのときだけにする）
  const isFirstEvaluationToday = !todaysDrinkOrders[index];

  // 料理の注文も来店時に1回だけ、用意した数量から1食出す。
  // 売り切れていたら料理の注文は無し扱いにする（会話は今まで通りできる）
  let dishServed = false;
  if (evaluation.dishOrdered && todaysDishStock > 0) {
    dishServed = true;
    todaysDishStock--;
  }

  todaysDrinkOrders[index] = {
    drink: chosenDrink,
    evaluation: evaluation,
    drinkServed: drinkServed,
  };

  // 倉庫の酒が出なかったときは、代わりにただのビール（または水）を飲む
  // 利益は0、会話や情報の進み具合には影響しない
  const fallbackDrinkName = drinkServed
    ? null
    : getFallbackDrinkName(adventurer);
  todaysDrinkOrders[index].fallbackDrinkName = fallbackDrinkName;

  // 店主との友好度：好物の料理・酒を出せたら上がる（来店時に1回だけ。下がることはない）
  if (isFirstEvaluationToday) {
    if (evaluation.dishFavorite) {
      addFriendship(adventurer.id, FRIENDSHIP_GAIN_DISH_FAVORITE);
    }
    if (evaluation.drinkFavorite) {
      addFriendship(adventurer.id, FRIENDSHIP_GAIN_DRINK_FAVORITE);
    }
  }

  // 売上は来店時に1回だけ数える。注文したものだけ利益になる
  const sales = calculateOrderSales(
    {
      dishOrdered: dishServed,
      drinkOrdered: drinkServed,
    },
    adventurerMenu,
  );
  if (sales.total > 0) {
    money += sales.total;
    todaysSales.dish += sales.dishProfit;
    todaysSales.drink += sales.drinkProfit;
    todaysSales.total += sales.total;
    if (sales.dishOrdered) todaysSales.dishOrders++;
    if (sales.drinkOrdered) todaysSales.drinkOrders++;
    updateStatus();
    if (typeof saveGame === "function") saveGame();
  }
  if (dishServed) {
    recordItemSale("dish", todaysMenu.dish, sales.dishProfit);
  }
  if (drinkServed && chosenDrink) {
    recordItemSale("drink", chosenDrink, sales.drinkProfit);
  }

  document.getElementById("adventurerCard" + index).hidden = false;

  // 好みの調査
  const hints = [];
  for (let i = 0; i < HINT_COUNT; i++) {
    const hint = discoverPreference(adventurer, adventurerMenu, evaluation);

    if (hint === null) break;
    hints.push(hint);
  }

  let reactionText =
    "【料理と酒の反応】\n" +
    adventurer.name +
    buildReactionLine(evaluation, adventurer) +
    (drinkServed && chosenDrink
      ? "\n酒は「" + chosenDrink.name + "」を頼んだ。"
      : fallbackDrinkName
        ? "\n" + fallbackDrinkName + "を渋々飲んでいる。"
        : "") +
    "\n\n【売上】" +
    formatSales(sales) +
    "（本日の合計 +" +
    todaysSales.total +
    " G）";

  if (evaluation.dishOrdered && !dishServed) {
    reactionText += "\n（料理は売り切れのため、出せなかった）";
  }

  if (hints.length > 0) {
    reactionText +=
      "\n\n" +
      hints
        .map(function (hint) {
          return adventurer.name + "「" + hint.text + "」\n→ " + hint.summary;
        })
        .join("\n\n");
  }

  const reaction = document.getElementById("reaction" + index);
  reaction.textContent = reactionText;
  reaction.hidden = false;

  // 判明した好みを、冒険者の情報に反映する
  renderAdventurerInfo(adventurer, document.getElementById("info" + index));

  const talkButton = document.getElementById("talkButton" + index);
  const nextButton = document.getElementById("nextButton" + index);

  if (evaluation.canTalk) {
    // 注文した：話しかけるボタンを出す
    talkButton.hidden = false;
    talkButton.disabled = false;
    talkButton.textContent = "話しかける";
    nextButton.hidden = true;
  } else {
    // 注文しなかった：この冒険者の対応はここで終わり
    talkButton.hidden = true;
    handledCount++;
    updateHandledCount();

    nextButton.textContent =
      handledCount === getTodaysVisitorCount()
        ? "全員の対応を終える"
        : "次の冒険者へ";
    nextButton.hidden = false;
  }

  // 依頼の紹介エリア（ストックと、その冒険者の紹介状況を反映する）
  renderQuestIntro(index);

  // 情報交換エリア（今日すでに交換したかどうかを反映する）
  renderInfoExchange(index);

  addLog(
    day +
      "日目：" +
      adventurer.name +
      "が来店。（テスト表示）料理の平均：" +
      evaluation.dishAverage.toFixed(2) +
      "（" +
      getItemStateLabel(evaluation.dishOrdered, evaluation.dishFavorite) +
      "）、酒の平均：" +
      evaluation.drinkAverage.toFixed(2) +
      "（" +
      getItemStateLabel(evaluation.drinkOrdered, evaluation.drinkFavorite) +
      "）。" +
      (evaluation.canTalk
        ? "会話できる。情報収集：" +
          evaluation.advances
            .map(function (n) {
              return n + "段階";
            })
            .join("・")
        : "会話なし。") +
      (drinkServed && chosenDrink
        ? " 酒は「" + chosenDrink.name + "」を注文。"
        : fallbackDrinkName
          ? " " + fallbackDrinkName + "を渋々飲んだ。"
          : "") +
      (evaluation.dishRarityBlocked
        ? " 料理はレア度が足りず、注文されなかった。"
        : "") +
      (evaluation.dishTagLove
        ? " 料理の特殊タグ「" + evaluation.dishTagLove + "」が大好きだった。"
        : "") +
      (evaluation.dishTagHate
        ? " 料理の特殊タグ「" + evaluation.dishTagHate + "」が苦手だった。"
        : "") +
      " 売上：" +
      formatSales(sales) +
      "。",
  );

  hints.forEach(function (hint) {
    addLog(day + "日目：" + adventurer.name + "の好みの調査：" + hint.summary);
  });

  // 冒険者同士の出来事（今日のペアの2人とも姿を見せたら、1日1回だけ発生する）
  tryFirePairEvent(index);
}

function openTavern() {
  clearPrepMessage();

  try {
    if (phase !== "preparation") {
      showPrepMessage(
        "営業準備の段階ではないため、営業を始められません。現在の段階：" +
          phase,
      );
      return;
    }

    if (adventurers.length === 0) {
      showPrepMessage("冒険者データが読み込まれていません。");
      return;
    }

    const menu = getMenu();

    if (!menu.dish) {
      showPrepMessage(
        "手持ちの料理がありません。朝の行動で「酒場で仕込みをする」を選ぶと、料理を作れます。",
      );
      return;
    }

    // 用意する数量と仕入れ値（必要な食材 × 数量）の確認
    const dishQuantity = getDishQuantity();
    const dishPrepCost = getDishPrepCost(menu.dish, dishQuantity);

    if (dishQuantity < 1) {
      showPrepMessage("用意する料理の数量が0です。1以上にしてください。");
      return;
    }

    if (money < dishPrepCost) {
      showPrepMessage(
        "料理の仕入れ値 " +
          dishPrepCost +
          " G が必要ですが、所持金が " +
          money +
          " G しかありません。数量を減らしてください。",
      );
      return;
    }

    money -= dishPrepCost;
    todaysDishStock = dishQuantity;
    todaysDishPrepCost = dishPrepCost;

    todaysMenu = menu;
    phase = "tavern";
    handledCount = 0;
    currentAdventurerIndex = 0;
    resetTodaysSales();
    resetTodaysItemSales();
    todaysDrinkOrders = {};
    resetTodaysIntroductions();
    resetTodaysInfoExchanges();

    // 今日来店する冒険者を決める（依頼で冒険中・帰還直後の人は来ない）
    // 来られる冒険者の中から、1日 VISITORS_PER_DAY 人までを抽選する
    const availableIndexes = [];
    adventurers.forEach(function (adventurer, index) {
      if (isAdventurerAway(adventurer.id)) {
        addLog(
          day +
            "日目：" +
            adventurer.name +
            "は" +
            (isAdventurerOnQuest(adventurer.id)
              ? "依頼を受けて冒険中"
              : "依頼から戻ったばかり") +
            "のため、本日は来店しない。",
        );
      } else {
        availableIndexes.push(index);
      }
    });

    todaysVisitorIndexes = drawVisitorIndexes(availableIndexes);

    if (todaysVisitorIndexes.length < availableIndexes.length) {
      const notDrawn = availableIndexes.filter(function (index) {
        return !todaysVisitorIndexes.includes(index);
      });
      addLog(
        day +
          "日目：本日の来店は" +
          todaysVisitorIndexes.length +
          "人（抽選）。" +
          notDrawn
            .map(function (index) {
              return adventurers[index].name;
            })
            .join("、") +
          "は本日は来店しなかった。",
      );
    }

    // 冒険者同士の出来事の準備（来店者から2人を抽選し、一般客の売上倍率を戻す）
    setupTodaysPair();

    // 全員のカードを初期状態に戻す
    adventurers.forEach(function (adventurer, index) {
      document.getElementById("adventurerCard" + index).hidden = true;

      const reaction = document.getElementById("reaction" + index);
      reaction.hidden = true;
      reaction.textContent = "";

      const button = document.getElementById("talkButton" + index);
      button.hidden = true;
      button.disabled = false;
      button.textContent = "話しかける";

      const dialogue = document.getElementById("dialogue" + index);
      dialogue.hidden = true;
      dialogue.textContent = "";

      const questIntro = document.getElementById("questIntro" + index);
      if (questIntro) questIntro.hidden = true;

      const questResult = document.getElementById("questIntroResult" + index);
      if (questResult) {
        questResult.hidden = true;
        questResult.textContent = "";
      }

      const infoExchange = document.getElementById("infoExchange" + index);
      if (infoExchange) infoExchange.hidden = true;

      const infoResult = document.getElementById(
        "infoExchangeResult" + index,
      );
      if (infoResult) {
        infoResult.hidden = true;
        infoResult.textContent = "";
      }

      document.getElementById("nextButton" + index).hidden = true;
    });

    document.getElementById("tavernResult").textContent =
      day + "日目の酒場を営業しています。";

    document.getElementById("activeMenu").textContent = menuToText(todaysMenu);

    updateHandledCount();

    document.getElementById("allTalkedMessage").hidden = true;
    document.getElementById("endDayButton").disabled = true;
    document.getElementById("endDayButton").textContent =
      "1日を終える（全員の対応後）";

    addLog(
      day +
        "日目：酒場の営業を開始。料理「" +
        todaysMenu.dish.name +
        "」を" +
        dishQuantity +
        "食用意した（仕入れ値 " +
        dishPrepCost +
        " Gを支払った）。酒は在庫から冒険者が自分で頼む（在庫：" +
        getWarehouseDrinks().length +
        "種類・合計" +
        getWarehouseDrinks().reduce(function (sum, d) {
          return sum + getDrinkServingsLeft(d.id);
        }, 0) +
        "人分）。",
    );

    // 画面を営業中に切り替えてから、最初の冒険者を迎える
    updateStatus();

    if (todaysVisitorIndexes.length > 0) {
      currentAdventurerIndex = todaysVisitorIndexes[0];
      showAdventurer(currentAdventurerIndex);
    } else {
      // 全員が冒険中で、今日は冒険者が来ない日。一般客だけで営業する
      document.getElementById("allTalkedMessage").hidden = false;
      document.getElementById("endDayButton").disabled = false;
      document.getElementById("endDayButton").textContent = "1日を終える";
      addLog(
        day + "日目：本日は冒険者の来店がなかった。一般客のみの営業になる。",
      );
    }
  } catch (error) {
    console.error(error);
    showPrepMessage("営業開始でエラーが起きました：" + error.message);
  }
}

function talkTo(index) {
  if (phase !== "tavern") return;
  if (index !== currentAdventurerIndex) return;

  const adventurer = adventurers[index];
  if (!adventurer) return;

  const button = document.getElementById("talkButton" + index);
  if (button.disabled || button.hidden) return;

  // 来店時に決めた評価を使う（酒を選び直したり、出したりはしない）
  const storedOrder = todaysDrinkOrders[index];
  const evaluation = storedOrder
    ? storedOrder.evaluation
    : evaluateMenu(adventurer, todaysMenu);
  if (!evaluation.canTalk) return;

  button.disabled = true;
  button.textContent = "会話済み";

  // 店主との友好度：会話すると上がる（下がることはない）
  addFriendship(adventurer.id, FRIENDSHIP_GAIN_TALK);

  const messages = discoverByAdvances(adventurer, evaluation.advances);

  const dialogue = document.getElementById("dialogue" + index);
  dialogue.textContent =
    adventurer.dialogue + "\n\n【会話から得た情報】\n" + messages.join("\n");
  dialogue.hidden = false;

  renderAdventurerInfo(adventurer, document.getElementById("info" + index));

  handledCount++;
  updateHandledCount();

  const nextButton = document.getElementById("nextButton" + index);
  nextButton.textContent =
    handledCount === getTodaysVisitorCount()
      ? "全員の対応を終える"
      : "次の冒険者へ";
  nextButton.hidden = false;

  addLog(
    day +
      "日目：" +
      adventurer.name +
      "と会話。情報収集：「" +
      messages.join(" / ") +
      "」",
  );

  // 店主への依頼：仲良くなった冒険者は、会話のあとに
  // 「〇〇という料理を作ってほしい」と頼んでくることがある
  const shopRequest = maybeCreateAdventurerRequest(adventurer);
  if (shopRequest) {
    dialogue.textContent +=
      "\n\n【店主への依頼】\n" +
      adventurer.name +
      "「実は、" +
      buildRequestSpecText(shopRequest.spec) +
      "を作ってほしいんだ。作ってくれたら、" +
      shopRequest.reward +
      "G以上は払うよ。（期限：あと" +
      shopRequest.deadlineTurns +
      "日）」";
  }
}

function nextAdventurer(index) {
  if (phase !== "tavern") return;
  if (index !== currentAdventurerIndex) return;

  // 今日の来店者の中での位置（冒険中で来ていない人は飛ばす）
  const visitors = Array.isArray(todaysVisitorIndexes)
    ? todaysVisitorIndexes
    : adventurers.map(function (a, i) {
        return i;
      });
  const position = visitors.indexOf(index);
  if (position === -1) return;
  if (handledCount <= position) return;

  document.getElementById("adventurerCard" + index).hidden = true;

  if (handledCount >= visitors.length) {
    document.getElementById("allTalkedMessage").hidden = false;
    document.getElementById("endDayButton").disabled = false;
    document.getElementById("endDayButton").textContent = "1日を終える";

    addLog(day + "日目：全員への対応が終了。");
    return;
  }

  currentAdventurerIndex = visitors[position + 1];
  showAdventurer(currentAdventurerIndex);
}

// 依頼の紹介エリアを表示する
// 選択欄にはストックの依頼（名前・分類・ランク・報酬）を入れ、
// 紹介できない状態（受け済み・冒険中・2回断られた・ストックなし）ではボタンを押せなくする
function renderQuestIntro(index) {
  const container = document.getElementById("questIntro" + index);
  if (!container) return;

  const adventurer = adventurers[index];
  if (!adventurer) return;

  container.hidden = false;

  const select = document.getElementById("questIntroSelect" + index);
  const button = document.getElementById("introduceQuestButton" + index);
  if (!select || !button) return;

  const currentValue = select.value;
  select.replaceChildren();

  const stock = getQuestStock();

  if (stock.length === 0) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "紹介できる依頼がありません";
    select.appendChild(option);
  } else {
    stock.forEach(function (quest) {
      const option = document.createElement("option");
      option.value = quest.id;
      option.textContent =
        quest.name +
        "（" +
        quest.category +
        "／ランク" +
        quest.rank +
        "／報酬" +
        quest.reward +
        "G）";
      select.appendChild(option);
    });
    if (
      currentValue &&
      stock.some(function (quest) {
        return quest.id === currentValue;
      })
    ) {
      select.value = currentValue;
    }
  }

  const introState = getIntroductionState(adventurer.id);
  button.disabled =
    stock.length === 0 ||
    introState.accepted ||
    introState.attempts >= QUEST_INTRO_MAX_ATTEMPTS ||
    isAdventurerOnQuest(adventurer.id);
}

// 「この依頼を紹介する」ボタンの処理
// 結果（受けた／断った／紹介できない＋判定の内訳）は、結果欄と反応欄と記録に出す
function introduceQuestToAdventurer(index) {
  if (phase !== "tavern") return;
  if (index !== currentAdventurerIndex) return;

  const select = document.getElementById("questIntroSelect" + index);
  const resultBox = document.getElementById("questIntroResult" + index);
  if (!select || !resultBox) return;

  const showResult = function (text) {
    resultBox.textContent = text;
    resultBox.hidden = false;

    const reaction = document.getElementById("reaction" + index);
    if (reaction) {
      reaction.textContent += "\n\n【依頼の紹介】\n" + text;
    }
  };

  if (!select.value) {
    showResult("紹介できる依頼がありません。");
    return;
  }

  const outcome = introduceQuest(index, select.value);

  showResult(outcome.message);
  renderQuestIntro(index);
}

// ===== 一般客（冒険者以外の来客） =====
// 評判に応じて来る。会話やイベントはなく、残っている料理と酒を消費して売上になるだけ。

// 今の店のキャパ（増築の段階が入るまでは、初期値だけを返す）
function getGeneralCustomerCapacity() {
  return GENERAL_CUSTOMER_CAPACITY_LEVELS[0];
}

// 一般客の人数：評判の10%〜15%の範囲でランダム。ただし店のキャパ（収容上限）を超えない
// キャパは増築で上がる（今は増築が未実装なので、初期値の30が上限）
// 係数の目安：評判が平均+4/ターンで伸びると、60ターン目（評判約240）に平均30人＝キャパに届く
// 最低人数：評判が低くても、0〜GENERAL_CUSTOMER_MIN_FLOOR 人の範囲でランダムな下限が毎日ある
function rollGeneralCustomerCount() {
  const base = Math.max(0, reputation);
  const rolled = Math.round(base * (0.1 + Math.random() * 0.05));
  const floor = Math.floor(Math.random() * (GENERAL_CUSTOMER_MIN_FLOOR + 1));
  return Math.min(Math.max(rolled, floor), getGeneralCustomerCapacity());
}

// 一般客の対応：1人につき、料理が残っていれば1食、酒が残っていればランダムな酒を1杯
// 売上は冒険者と同じく、その場で所持金とその日の合計に足す。
// ただし金額には、冒険者同士の出来事で決まった売上倍率（todaysGeneralSalesRate）がかかる：
// 1件ごとに「利益 × 倍率」を四捨五入した金額を足す（件数・単価の表示はそのまま）。
// 倍率が1でない日は、営業結果のまとめにもその旨が出る（buildDaySummary / renderDaySummary）。
function processGeneralCustomers() {
  todaysGeneralCustomers = rollGeneralCustomerCount();

  const rate =
    typeof todaysGeneralSalesRate === "number" ? todaysGeneralSalesRate : 1;

  for (let i = 0; i < todaysGeneralCustomers; i++) {
    if (todaysDishStock > 0 && todaysMenu.dish) {
      todaysDishStock--;
      const profit = getDishProfit(todaysMenu.dish);
      const amount = Math.round(profit * rate);
      money += amount;
      todaysSales.dish += amount;
      todaysSales.total += amount;
      todaysSales.dishOrders++;
      recordItemSale("dish", todaysMenu.dish, profit, amount);
    }

    const stockedDrinks = getWarehouseDrinks();
    if (stockedDrinks.length > 0) {
      const drink = pickRandom(stockedDrinks);
      if (consumeDrinkServing(drink.id)) {
        const profit = getDrinkProfit(drink);
        const amount = Math.round(profit * rate);
        money += amount;
        todaysSales.drink += amount;
        todaysSales.total += amount;
        todaysSales.drinkOrders++;
        recordItemSale("drink", drink, profit, amount);
      }
    }
  }

  if (todaysGeneralCustomers > 0) {
    updateStatus();
    if (typeof saveGame === "function") saveGame();
  }
}

// ===== 本日の営業結果 =====

// 営業結果のまとめ文を作る（冒険者・一般客・品目別の売上表・合計）
function buildDaySummary() {
  const lines = [];

  lines.push("【本日の営業結果】");
  const visitorNames = getTodaysVisitorNames();
  lines.push(
    "訪れた冒険者　" +
      (visitorNames.length > 0 ? visitorNames.join("、") : "（来店なし）"),
  );
  lines.push("その他の来客　" + todaysGeneralCustomers + "人");
  lines.push("");
  lines.push("飲食の売上");

  const items = Object.keys(todaysItemSales).map(function (key) {
    return todaysItemSales[key];
  });

  if (items.length === 0) {
    lines.push("（売上なし）");
  } else {
    const nameWidth = Math.max.apply(
      null,
      items.map(function (item) {
        return item.name.length;
      }),
    );
    items.forEach(function (item) {
      lines.push(
        item.name +
          "　".repeat(Math.max(0, nameWidth - item.name.length)) +
          "　" +
          item.count +
          item.unit +
          " × " +
          item.unitProfit +
          "G = " +
          item.total +
          "G",
      );
    });
  }

  lines.push("合計売上　" + todaysSales.total + "G");
  if (
    typeof todaysGeneralSalesRate === "number" &&
    todaysGeneralSalesRate !== 1
  ) {
    lines.push(
      "一般客の売上倍率　×" +
        todaysGeneralSalesRate +
        "（冒険者同士の出来事の影響）",
    );
  }
  if (todaysDishPrepCost > 0) {
    lines.push("料理の仕入れ値　-" + todaysDishPrepCost + "G");
    lines.push("差し引き　" + (todaysSales.total - todaysDishPrepCost) + "G");
  }

  return lines.join("\n");
}

// 営業結果を、本物の表（HTMLテーブル）として表示する
// 文字の表はフォント次第で桁がずれるので、画面表示はこちらを使う（記録用は buildDaySummary）
function renderDaySummary(container) {
  if (!container) return;

  container.replaceChildren();
  container.hidden = false;

  const visitors = document.createElement("p");
  const visitorNames = getTodaysVisitorNames();
  visitors.textContent =
    "訪れた冒険者　" +
    (visitorNames.length > 0 ? visitorNames.join("、") : "（来店なし）") +
    "\nその他の来客　" +
    todaysGeneralCustomers +
    "人";
  container.appendChild(visitors);

  if (
    typeof todaysGeneralSalesRate === "number" &&
    todaysGeneralSalesRate !== 1
  ) {
    const rateNote = document.createElement("p");
    rateNote.textContent =
      "一般客の売上倍率　×" +
      todaysGeneralSalesRate +
      "（冒険者同士の出来事の影響）";
    container.appendChild(rateNote);
  }

  const table = document.createElement("table");
  table.className = "summary-table";

  const addRow = function (cells, isHeader) {
    const tr = document.createElement("tr");
    cells.forEach(function (cell) {
      const el = document.createElement(isHeader ? "th" : "td");
      el.textContent = cell.text;
      if (cell.num) el.className = "num";
      if (cell.span) el.colSpan = cell.span;
      tr.appendChild(el);
    });
    table.appendChild(tr);
    return tr;
  };

  addRow(
    [
      { text: "品目" },
      { text: "数", num: true },
      { text: "単価", num: true },
      { text: "売上", num: true },
    ],
    true,
  );

  const items = Object.keys(todaysItemSales).map(function (key) {
    return todaysItemSales[key];
  });

  if (items.length === 0) {
    addRow([{ text: "（売上なし）", span: 4 }], false);
  } else {
    items.forEach(function (item) {
      addRow(
        [
          { text: item.name },
          { text: item.count + item.unit, num: true },
          { text: item.unitProfit + "G", num: true },
          { text: item.total + "G", num: true },
        ],
        false,
      );
    });
  }

  addRow(
    [
      { text: "合計売上", span: 3 },
      { text: todaysSales.total + "G", num: true },
    ],
    false,
  );

  if (todaysDishPrepCost > 0) {
    addRow(
      [
        { text: "料理の仕入れ値", span: 3 },
        { text: "-" + todaysDishPrepCost + "G", num: true },
      ],
      false,
    );
    addRow(
      [
        { text: "差し引き", span: 3 },
        { text: todaysSales.total - todaysDishPrepCost + "G", num: true },
      ],
      false,
    );
  }

  container.appendChild(table);
}

function endDay() {
  if (phase !== "tavern") return;
  if (handledCount < getTodaysVisitorCount()) return;
  if (document.getElementById("endDayButton").disabled) return;

  // 冒険者の対応が終わったら、一般客のぶんを精算する
  processGeneralCustomers();

  const summary = buildDaySummary();

  addLog(
    day +
      "日目：営業を終了。本日の売上は、料理 +" +
      todaysSales.dish +
      " G（" +
      todaysSales.dishOrders +
      "件）、酒 +" +
      todaysSales.drink +
      " G（" +
      todaysSales.drinkOrders +
      "件）、合計 +" +
      todaysSales.total +
      " G。",
  );
  summary.split("\n").forEach(function (line) {
    if (line) addLog(day + "日目：" + line);
  });

  document.getElementById("tavernResult").textContent = summary;
  renderDaySummary(document.getElementById("daySummary"));

  const finishedDay = day;

  day++;
  phase = "morning";
  handledCount = 0;
  currentAdventurerIndex = 0;

  // 次の朝の画面にも、表で結果を残す
  document.getElementById("morningResult").textContent =
    "【" + finishedDay + "日目の営業結果】\n今日の行動を選んでください。";
  renderDaySummary(document.getElementById("morningSummary"));
  refreshOpenDrinkStockDetails();

  addLog(day + "日目：新しい朝を迎えました。");
  updateStatus();
}

