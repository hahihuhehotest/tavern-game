// ===== このファイルについて =====
// 営業準備（料理と酒を選ぶ）と、酒場の営業（冒険者の来店、会話、1日の終わり）。

// ===== 売上・利益 =====
// 利益のルール：注文されたものだけ、そのまま利益になる（好物かどうかは金額に影響しない）。
// 料理の利益は dishes.js の getDishProfit(dish)（レア度・消費から計算済み）。
// 酒の利益は drinks の profit。1人の注文は来店時に1回だけ数える（talkTo では数えない）。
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

function getDrinkProfit(drink) {
  // 酒マスターに profit がまだ無い場合は 0。後で酒にも利益を付けたらここが拾う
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

// ===== 酒 =====
// 酒は料理と違い、倉庫（state.drinkWarehouse）で管理する。
// 10スロット、各スロットに酒瓶1本、1本＝10人分。瓶ごとに1スロット使う（B方式）。
// 営業準備では倉庫にある酒から選び、注文が入るたびに1人分ずつ減らす。

// 倉庫にある酒だけを出す（残り1人分以上あるもの）
function getWarehouseDrinks() {
  const ids = getWarehouseDrinkIds();
  return drinks.filter(function (d) {
    return ids.includes(d.id);
  });
}

// 倉庫にある飲み物を選択欄に反映する
function renderDrinkSelect() {
  const select = document.getElementById("drinkSelect");
  select.replaceChildren();

  getWarehouseDrinks().forEach(function (d) {
    const option = document.createElement("option");
    option.value = d.id;
    option.textContent =
      d.name +
      "（残り" +
      getDrinkServingsLeft(d.id) +
      "人分・" +
      countDrinkBottles(d.id) +
      "本）" +
      (typeof d.profit === "number" ? "（利益" + d.profit + " G）" : "");
    select.appendChild(option);
  });

  // 先頭の飲み物を選んだ状態にしておく
  if (select.options.length > 0) {
    select.selectedIndex = 0;
  }
}

// 選択中の飲み物を返す。選ばれていなければ先頭の倉庫の飲み物を返す
function getSelectedDrink() {
  const warehouseDrinks = getWarehouseDrinks();
  const id = document.getElementById("drinkSelect").value;

  const found = warehouseDrinks.find(function (d) {
    return d.id === id;
  });

  return found || warehouseDrinks[0];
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
    (typeof drink.profit === "number"
      ? drink.profit + " G"
      : "未設定（酒マスターに profit が無いため 0 Gとして扱う）")
  );
}

// ===== 営業準備 =====

function getMenu() {
  return {
    dish: getSelectedDish(),
    drink: getSelectedDrink(),
  };
}

function menuToText(menu) {
  const dishText = menu.dish ? dishToText(menu.dish) : "（料理が未選択）";
  const drinkText = menu.drink ? drinkToText(menu.drink) : "（飲み物が未選択）";

  const perOrderProfit =
    (menu.dish ? getDishProfit(menu.dish) : 0) +
    (menu.drink ? getDrinkProfit(menu.drink) : 0);

  return (
    "料理\n" +
    dishText +
    "\n\n" +
    "飲み物\n" +
    drinkText +
    "\n\n" +
    "1人あたりの利益（料理と酒の両方を注文した場合）：" +
    perOrderProfit +
    " G"
  );
}

function updateMenuPreview() {
  const dish = getSelectedDish();
  const drink = getSelectedDrink();

  document.getElementById("dishDetail").textContent = dish
    ? dishToText(dish)
    : "手持ちの料理がありません。";

  document.getElementById("drinkDetail").textContent = drink
    ? drinkToText(drink)
    : "倉庫に酒がありません。朝の行動で仕入れてください。";

  document.getElementById("menuPreview").textContent = menuToText(getMenu());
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

// 冒険者が来店したときの処理
// 1. 料理と酒を別々に評価し、それぞれ注文するか・好物かを決める
// 2. 料理か酒のどちらかについて、まだ分からない評価を1項目話してくれる
// 3. どちらかを注文した場合は「話しかける」ボタン、どちらも注文しなかった場合は会話なしで次へ
function showAdventurer(index) {
  const adventurer = adventurers[index];
  const evaluation = evaluateMenu(adventurer, todaysMenu);

  // 酒の注文は来店時に1回だけ、倉庫から1人分出す。
  // 残りが無ければ（営業中に飲み切った場合）酒の注文は無し扱いにする
  let drinkServed = false;
  if (evaluation.drinkOrdered && todaysMenu.drink) {
    drinkServed = consumeDrinkServing(todaysMenu.drink.id);
  }

  // 売上は来店時に1回だけ数える。注文したものだけ利益になる
  const sales = calculateOrderSales(
    {
      dishOrdered: evaluation.dishOrdered,
      drinkOrdered: drinkServed,
    },
    todaysMenu,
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

  document.getElementById("adventurerCard" + index).hidden = false;

  // 好みの調査
  const hints = [];
  for (let i = 0; i < HINT_COUNT; i++) {
    const hint = discoverPreference(adventurer, todaysMenu, evaluation);

    if (hint === null) break;
    hints.push(hint);
  }

  let reactionText =
    "【料理と酒の反応】\n" +
    adventurer.name +
    buildReactionLine(evaluation) +
    "\n\n【売上】" +
    formatSales(sales) +
    "（本日の合計 +" +
    todaysSales.total +
    " G）";

  if (evaluation.drinkOrdered && !drinkServed) {
    reactionText += "\n（酒は在庫切れのため、出せなかった）";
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
      handledCount === adventurers.length
        ? "全員の対応を終える"
        : "次の冒険者へ";
    nextButton.hidden = false;
  }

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
      " 売上：" +
      formatSales(sales) +
      "。",
  );

  hints.forEach(function (hint) {
    addLog(day + "日目：" + adventurer.name + "の好みの調査：" + hint.summary);
  });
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

    if (!menu.drink) {
      showPrepMessage(
        "飲み物が選べません。倉庫にある飲み物数：" +
          getWarehouseDrinks().length +
          "、飲み物データ数：" +
          drinks.length,
      );
      return;
    }

    todaysMenu = menu;
    phase = "tavern";
    handledCount = 0;
    currentAdventurerIndex = 0;
    resetTodaysSales();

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
        "」、飲み物「" +
        todaysMenu.drink.name +
        "」。",
    );

    // 画面を営業中に切り替えてから、最初の冒険者を迎える
    updateStatus();
    showAdventurer(0);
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

  // 念のため、注文したかを再確認する
  const evaluation = evaluateMenu(adventurer, todaysMenu);
  if (!evaluation.canTalk) return;

  button.disabled = true;
  button.textContent = "会話済み";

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
    handledCount === adventurers.length ? "全員の対応を終える" : "次の冒険者へ";
  nextButton.hidden = false;

  addLog(
    day +
      "日目：" +
      adventurer.name +
      "と会話。情報収集：「" +
      messages.join(" / ") +
      "」",
  );
}

function nextAdventurer(index) {
  if (phase !== "tavern") return;
  if (index !== currentAdventurerIndex) return;
  if (handledCount <= index) return;

  document.getElementById("adventurerCard" + index).hidden = true;

  if (handledCount >= adventurers.length) {
    document.getElementById("allTalkedMessage").hidden = false;
    document.getElementById("endDayButton").disabled = false;
    document.getElementById("endDayButton").textContent = "1日を終える";

    addLog(day + "日目：全員への対応が終了。");
    return;
  }

  currentAdventurerIndex++;
  showAdventurer(currentAdventurerIndex);
}

function endDay() {
  if (phase !== "tavern") return;
  if (handledCount < adventurers.length) return;
  if (document.getElementById("endDayButton").disabled) return;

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

  day++;
  phase = "morning";
  handledCount = 0;
  currentAdventurerIndex = 0;

  document.getElementById("morningResult").textContent =
    "今日の行動を選んでください。";

  addLog(day + "日目：新しい朝を迎えました。");
  updateStatus();
}
