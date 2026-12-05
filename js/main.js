// ===== このファイルについて =====
// ゲームの起動（データの読み込み、ボタンの登録、最初の表示）。
// index.html が、すべてのファイルを読み込み終えたあとに、startGame() を呼ぶ。

// ボタンなどの登録
function setupEventListeners() {
  // 営業準備
  document
    .getElementById("openTavernButton")
    .addEventListener("click", openTavern);
  document.getElementById("skipDayButton").addEventListener("click", skipDay);

  // 営業準備での酒の仕入れ
  const buyDrinkButton = document.getElementById("buyDrinkButton");
  if (buyDrinkButton) {
    buyDrinkButton.addEventListener("click", buyDrinkAtPreparation);
  }

  // 酒の在庫の詳細を確認するボタン（朝の行動・営業準備）
  const stockMorningButton = document.getElementById(
    "showDrinkStockMorningButton",
  );
  if (stockMorningButton) {
    stockMorningButton.addEventListener("click", function () {
      toggleDrinkStockDetail("drinkStockDetailMorning");
    });
  }
  const stockPrepButton = document.getElementById("showDrinkStockPrepButton");
  if (stockPrepButton) {
    stockPrepButton.addEventListener("click", function () {
      toggleDrinkStockDetail("drinkStockDetailPrep");
    });
  }

  // 地域情報を見るボタン（朝の行動・営業準備）
  const regionMorningButton = document.getElementById(
    "showRegionInfoMorningButton",
  );
  if (regionMorningButton) {
    regionMorningButton.addEventListener("click", function () {
      toggleRegionInfo("regionInfoMorning");
    });
  }
  const regionPrepButton = document.getElementById("showRegionInfoPrepButton");
  if (regionPrepButton) {
    regionPrepButton.addEventListener("click", function () {
      toggleRegionInfo("regionInfoPrep");
    });
  }

  // 仕込み
  document.getElementById("cookButton").addEventListener("click", cookDish);
  document
    .getElementById("finishCookingButton")
    .addEventListener("click", finishCooking);

  // 同じ名前の料理ができたときの、選択ボタン
  document
    .getElementById("keepOldDishButton")
    .addEventListener("click", function () {
      resolveDishChoice(false);
    });

  document
    .getElementById("keepNewDishButton")
    .addEventListener("click", function () {
      resolveDishChoice(true);
    });

  // 市場・商会から営業準備へ進むボタン
  document
    .getElementById("finishMarketButton")
    .addEventListener("click", finishMarket);
  document
    .getElementById("finishCommerceButton")
    .addEventListener("click", finishCommerce);

  // 食材・調味料を選び直したときに、説明を更新する
  ["ingredientSelect", "seasoningSelect"].forEach(function (id) {
    document.getElementById(id).addEventListener("change", updateCookDetails);
  });

  // 料理を選び直したときに、メニューの表示を更新する
  // （酒は選ぶものではなくなったので、対象は料理だけ）
  ["dishSelect"].forEach(function (id) {
    document.getElementById(id).addEventListener("change", updateMenuPreview);
  });

  // 用意する数量を変えたときも、仕入れ値の表示を更新する
  const dishQuantityInput = document.getElementById("dishQuantity");
  if (dishQuantityInput) {
    dishQuantityInput.addEventListener("input", updateMenuPreview);
    dishQuantityInput.addEventListener("change", updateMenuPreview);
  }
}

async function initGame() {
  try {
    // マスターデータの読み込み
    await loadSettings();
    await loadAdventurers();
    await loadIngredients();
    await loadSeasonings();
    await loadPresetDishes();
    await loadDrinks();
    await loadRegions();
    await loadPersonalities();
    await loadNames();

    // セーブデータの読み込み（なければ新しいゲーム）
    const isNewGame = loadGame();

    // 画面の準備
    renderAdventurers();
    renderDishSelect();
    renderDrinkSelect();
    renderDrinkBuySelect();
    renderIngredientSelect();
    renderSeasoningSelect();
    updateCookDetails();
    updateMenuPreview();
    updateStatus();

    addLog(
      "データを読み込みました。（冒険者" +
        adventurers.length +
        "人、食材" +
        ingredients.length +
        "種、調味料" +
        seasonings.length +
        "種、飲み物" +
        drinks.length +
        "種）",
    );

    addLog(
      (isNewGame
        ? "新しいゲームを始めました。"
        : "前回の続きから始めました。") +
        "（" +
        day +
        "日目、所持金 " +
        money +
        " G、借金 " +
        debt +
        " G）",
    );

    addLog(
      "持っている食材：" +
        ownedIngredientIds.length +
        "種、調味料：" +
        ownedSeasoningIds.length +
        "種、酒：" +
        ownedDrinkIds.length +
        "種、料理：" +
        getOwnedDishes().length +
        "品。",
    );

    dataWarnings.forEach(function (warning) {
      addLog("【データ警告】" + warning);
    });
  } catch (error) {
    document.getElementById("phase").textContent = "データ読み込みエラー";

    document.getElementById("loadError").hidden = false;
    document.getElementById("loadErrorMessage").textContent = error.message;

    [
      "morningSection",
      "cookingSection",
      "marketSection",
      "commerceSection",
      "preparationSection",
      "tavernSection",
    ].forEach(function (id) {
      document.getElementById(id).hidden = true;
    });

    addLog("エラー：" + error.message);
  }
}

function startGame() {
  document.getElementById("versionLabel").textContent =
    "試作品 " + GAME_VERSION;
  document.title = "酒場経営ゲーム 試作品" + GAME_VERSION;

  setupEventListeners();
  initGame();
}
