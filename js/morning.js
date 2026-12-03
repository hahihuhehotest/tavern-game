// ===== このファイルについて =====
// 朝の行動（仕込み、市場、商会、融資の相談）。

// ===== 朝の行動の選択 =====

// 今日選べる朝の行動の一覧を返す
function getMorningActions() {
  let list = MORNING_ACTIONS.slice();

  if (day % 2 === 0) {
    list = list.concat(EVEN_DAY_MORNING_ACTIONS);
  }

  return list;
}

// 朝の行動のボタンを作り直す
function renderMorningActions() {
  const container = document.getElementById("morningActions");
  container.replaceChildren();

  getMorningActions().forEach(function (action) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = action.label;
    button.addEventListener("click", function () {
      morning(action);
    });
    container.appendChild(button);
  });
}

// 朝の行動を選んだときの処理
// 「酒場で仕込みをする」は仕込みの画面、「市場に行く」は市場の画面、
// 「商会に行く」は商会の画面、それ以外は営業準備へ進む
function morning(action) {
  if (phase !== "morning") return;

  document.getElementById("morningResult").textContent =
    "「" + action.label + "」を選びました。";

  // 今は、どの行動も同じ効果（data/settings.json で変えられる。あとで行動ごとに変えられる）
  money += MORNING_BONUS_MONEY;
  reputation += MORNING_BONUS_REPUTATION;

  addLog(
    day +
      "日目：朝の行動「" +
      action.label +
      "」。所持金 +" +
      MORNING_BONUS_MONEY +
      "G、評判 +" +
      MORNING_BONUS_REPUTATION +
      "。",
  );

  if (action.type === "cook") {
    phase = "cooking";
    updateCookingScreen();
  } else if (action.type === "market") {
    phase = "market";
    resetMarketScreen();
  } else if (action.type === "commerce") {
    phase = "commerce";
    resetCommerceScreen();
  } else {
    phase = "preparation";
    processDailyQuests();
    processActiveQuests();
    processDailyShopRequests();
    updateMenuPreview();
    updatePreparationState();
  }

  updateStatus();
}

// ===== 市場 =====

// 市場の買い物：解禁されていて、まだ持っていない、レア度が SHOPPING_MAX_RARITY 以下の
// 食材・調味料から、ランダムに1つ手に入れる
// 酒も同じタイミングで仕入れる：解禁されている酒からランダムに1本、倉庫に入れる
// （酒は瓶が消耗品なので、すでに持っている種類でも候補になる。倉庫が一杯なら候補にしない）
// 酒は仕入れ値（マスターの cost、1本あたり）を支払う。お金が足りない酒は候補にしない
// 手に入れたものを返す（買えるものがなければ null）
function buyRandomMaterial() {
  const candidates = [];

  ingredients.forEach(function (item) {
    if (
      item.rarity <= SHOPPING_MAX_RARITY &&
      isItemUnlocked("ingredients", item.id) &&
      !isItemOwned("ingredients", item.id)
    ) {
      candidates.push({
        kind: "ingredients",
        kindLabel: "食材",
        item: item,
      });
    }
  });

  seasonings.forEach(function (item) {
    if (
      item.rarity <= SHOPPING_MAX_RARITY &&
      isItemUnlocked("seasonings", item.id) &&
      !isItemOwned("seasonings", item.id)
    ) {
      candidates.push({
        kind: "seasonings",
        kindLabel: "調味料",
        item: item,
      });
    }
  });

  if (!isDrinkWarehouseFull()) {
    drinks.forEach(function (item) {
      const rarity = typeof item.rarity === "number" ? item.rarity : 0;
      const cost = typeof item.cost === "number" ? item.cost : 0;
      if (
        rarity <= SHOPPING_MAX_RARITY &&
        isItemUnlocked("drinks", item.id) &&
        money >= cost
      ) {
        candidates.push({
          kind: "drinks",
          kindLabel: "酒",
          item: item,
        });
      }
    });
  }

  if (candidates.length === 0) {
    return null;
  }

  const picked = pickRandom(candidates);

  // 酒は倉庫に入れる。万一入らなかった（一杯になった）場合は、買えなかったことにする
  if (giveItem(picked.kind, picked.item.id) === false) {
    return null;
  }

  // 酒は仕入れ値を支払う（食材・調味料は今まで通り無料）
  if (picked.kind === "drinks" && typeof picked.item.cost === "number") {
    money -= picked.item.cost;
    updateStatus();
  }

  return picked;
}

// 市場の画面を開いたときの準備（選択肢を出し、結果の表示は隠す）
function resetMarketScreen() {
  renderMarketOptions();

  document.getElementById("marketPrompt").hidden = false;
  document.getElementById("marketOptions").hidden = false;
  document.getElementById("marketResult").hidden = true;
  document.getElementById("finishMarketButton").hidden = true;
}

// 市場で選べる行動のボタンを作る（説明つき）
function renderMarketOptions() {
  const container = document.getElementById("marketOptions");
  container.replaceChildren();

  MARKET_OPTIONS.forEach(function (option) {
    const wrapper = document.createElement("div");
    wrapper.className = "market-option";

    const button = document.createElement("button");
    button.type = "button";
    button.textContent = option.label;
    button.addEventListener("click", function () {
      chooseMarketOption(option);
    });

    const description = document.createElement("p");
    description.textContent = option.description;

    wrapper.appendChild(button);
    wrapper.appendChild(description);
    container.appendChild(wrapper);
  });
}

// 世間話で話題にできる、冒険者の「まだ分かっていない情報」を、種類ごとに集める
//   ability：能力、personality：性格、preference：料理・酒の好み（値ごと）
function listGossipCandidates(adventurer) {
  const candidates = { ability: [], personality: [], preference: [] };

  abilityFields.forEach(function (field) {
    if (knowledge[adventurer.id][field.key] < 3) {
      candidates.ability.push({ type: "ability", field: field });
    }
  });

  personalityFields.forEach(function (field) {
    if (knowledge[adventurer.id][field.key] < 3) {
      candidates.personality.push({ type: "personality", field: field });
    }
  });

  PREF_CATEGORY_NAMES.forEach(function (category) {
    const info = PREF_CATEGORIES[category];

    Object.keys(info.values).forEach(function (key) {
      info.values[key].forEach(function (value) {
        if (knowledge[adventurer.id][info.storeKey][key][value] === null) {
          candidates.preference.push({
            type: "preference",
            category: category,
            key: key,
            value: value,
          });
        }
      });
    });
  });

  return candidates;
}

// 世間話の相手と話題を、ランダムに1つ選ぶ
// まだ分かっていない情報が残っている冒険者の中から選び、
// 情報の種類（能力・性格・好み）を先に選んでから、その中の1つを選ぶ
// どの冒険者にも話題が残っていなければ null
function pickGossip() {
  const shuffled = adventurers.slice().sort(function () {
    return Math.random() - 0.5;
  });

  for (const adventurer of shuffled) {
    const candidates = listGossipCandidates(adventurer);

    const types = Object.keys(candidates).filter(function (type) {
      return candidates[type].length > 0;
    });

    if (types.length === 0) continue;

    const type = pickRandom(types);

    return {
      adventurer: adventurer,
      item: pickRandom(candidates[type]),
    };
  }

  return null;
}

// 好みの値の評価点に合わせた、世間話のセリフを作る
function buildGossipPreferenceText(adventurer, item, rating) {
  const topicMap =
    GOSSIP_TOPIC_TEXTS[item.category] &&
    GOSSIP_TOPIC_TEXTS[item.category][item.key];

  const topic = (topicMap && topicMap[item.value]) || item.value;
  const tier = RATING_TIERS[String(rating)];

  return pickRandom(GOSSIP_PREFERENCE_TEXTS[tier])
    .split("{n}")
    .join(adventurer.name)
    .split("{t}")
    .join(topic);
}

// 能力の値の高さを、high / mid / low に分ける
function getAbilityBand(value) {
  if (value >= 8) return "high";
  if (value <= 3) return "low";
  return "mid";
}

// 世間話を1つ聞いて、情報を判明させる。話の内容を返す
function listenToGossip() {
  const picked = pickGossip();

  if (picked === null) {
    return "市場で世間話を聞いたが、新しい話は聞けなかった。（どの冒険者の情報も、すべて分かっている）";
  }

  const adventurer = picked.adventurer;
  const item = picked.item;

  let talk = "";
  let result = "";

  if (item.type === "preference") {
    const info = PREF_CATEGORIES[item.category];
    const rating = adventurer.preferences[item.category][item.key][item.value];

    knowledge[adventurer.id][info.storeKey][item.key][item.value] = rating;
    saveGame();

    talk = buildGossipPreferenceText(adventurer, item, rating);
    result =
      info.prefix +
      info.labels[item.key] +
      "「" +
      item.value +
      "」は" +
      getRatingLabel(rating) +
      "（" +
      rating +
      "）だと分かった。";
  } else if (item.type === "ability") {
    const value = adventurer.abilities[item.field.key];
    const band = getAbilityBand(value);

    talk = GOSSIP_ABILITY_TEXTS[item.field.key][band]
      .split("{n}")
      .join(adventurer.name);

    // 酒場で話を聞くのと同じ効果（1段階進む）
    result = advanceField(adventurer, item.field, STAGE_ADVANCE_NORMAL);
  } else {
    const value = adventurer.personality[item.field.key];

    talk = GOSSIP_PERSONALITY_TEXTS[item.field.key][value]
      .split("{n}")
      .join(adventurer.name);

    // 酒場で話を聞くのと同じ効果（性格は1回で確定する）
    result = advanceField(adventurer, item.field, STAGE_ADVANCE_NORMAL);
  }

  return "市場で世間話を聞いた。\n「" + talk + "」\n→ " + result;
}

// 市場で行動を選んだときの処理
// 「買い物をする」は、食材・調味料を1つ入手するか、酒を1本仕入れる。
// 「世間話を聞く」は、ランダムな冒険者の情報が1つ分かる。
// 「店の宣伝をする」は、今は選択肢を出すだけで、効果は未実装
function chooseMarketOption(option) {
  if (phase !== "market") return;

  let message = "";

  if (option.id === "shopping") {
    const bought = buyRandomMaterial();

    if (bought && bought.kind === "drinks") {
      message =
        "市場で買い物をして、酒「" +
        bought.item.name +
        "」（レア度" +
        bought.item.rarity +
        "）を1本手に入れた。" +
        (typeof bought.item.cost === "number"
          ? "仕入れ値" + bought.item.cost + " Gを支払った。"
          : "") +
        "倉庫に入れた（その酒の残りは合計" +
        getDrinkServingsLeft(bought.item.id) +
        "人分・" +
        countDrinkBottles(bought.item.id) +
        "本）。" +
        (bought.item.description ? "\n" + bought.item.description : "");
    } else if (bought) {
      message =
        "市場で買い物をして、" +
        bought.kindLabel +
        "「" +
        bought.item.name +
        "」（レア度" +
        bought.item.rarity +
        "）を手に入れた。\n" +
        bought.item.description;
    } else {
      message =
        "市場で買い物をしたが、買えるもの（レア度" +
        SHOPPING_MAX_RARITY +
        "以下）は、もうすべて持っている。" +
        (isDrinkWarehouseFull() ? "（酒の倉庫も一杯です）" : "");
    }

    // 買い物のついでに聞いた噂話で、地方の情報が少し集まる（regions.js）
    message += "\n" + applyMarketRumor();
  } else if (option.id === "gossip") {
    message = listenToGossip();
  } else {
    message = "「" + option.label + "」を選んだ。（効果は未実装）";
  }

  addLog(day + "日目：" + message.replace(/\n/g, " "));

  document.getElementById("marketPrompt").hidden = true;
  document.getElementById("marketOptions").hidden = true;

  const resultBox = document.getElementById("marketResult");
  resultBox.textContent = message;
  resultBox.hidden = false;

  document.getElementById("finishMarketButton").hidden = false;
}

// 「営業準備へ進む」ボタンの処理（市場から営業準備へ）
function finishMarket() {
  if (phase !== "market") return;

  phase = "preparation";
  processDailyQuests();
  processActiveQuests();
  processDailyShopRequests();
  updateMenuPreview();
  updatePreparationState();
  updateStatus();
}

// ===== 商会 =====

// 商会の「食材を仕入れる」：解禁されていて、まだ持っていない、レア度が
// PURCHASE_MIN_RARITY 以上 PURCHASE_MAX_RARITY 以下の食材から、ランダムに1つ手に入れる
// 手に入れた食材を返す（仕入れられるものがなければ null）
function buyRareIngredient() {
  const candidates = ingredients.filter(function (item) {
    return (
      item.rarity >= PURCHASE_MIN_RARITY &&
      item.rarity <= PURCHASE_MAX_RARITY &&
      isItemUnlocked("ingredients", item.id) &&
      !isItemOwned("ingredients", item.id)
    );
  });

  if (candidates.length === 0) {
    return null;
  }

  const picked = pickRandom(candidates);

  giveItem("ingredients", picked.id);

  return picked;
}

// 商会の「酒を仕入れる」：解禁されていて、レア度が PURCHASE_MIN_RARITY 以上
// PURCHASE_MAX_RARITY 以下の酒から、ランダムに1本、倉庫に仕入れる
// 酒は消耗品なので、すでに持っている種類でも仕入れられる（食材と違うところ）
// 仕入れ値（マスターの cost、1本あたり）を支払う。お金が足りない酒は候補にしない
// 仕入れた酒を返す（仕入れられるものがない・買えない・倉庫が一杯なら null）
function buyDrinkBottle() {
  if (isDrinkWarehouseFull()) {
    return null;
  }

  const candidates = drinks.filter(function (item) {
    const rarity = typeof item.rarity === "number" ? item.rarity : 0;
    const cost = typeof item.cost === "number" ? item.cost : 0;
    return (
      rarity >= PURCHASE_MIN_RARITY &&
      rarity <= PURCHASE_MAX_RARITY &&
      isItemUnlocked("drinks", item.id) &&
      money >= cost
    );
  });

  if (candidates.length === 0) {
    return null;
  }

  const picked = pickRandom(candidates);

  if (giveItem("drinks", picked.id) === false) {
    return null;
  }

  if (typeof picked.cost === "number") {
    money -= picked.cost;
    updateStatus();
  }

  return picked;
}

// 商会で仕入れられる範囲の酒が1つでもあるか（お金は見ない）
// 「買える酒が無い」のか「お金が足りない」のかを、メッセージで言い分けるために使う
function hasPurchasableDrinkInRange() {
  return drinks.some(function (item) {
    const rarity = typeof item.rarity === "number" ? item.rarity : 0;
    return (
      rarity >= PURCHASE_MIN_RARITY &&
      rarity <= PURCHASE_MAX_RARITY &&
      isItemUnlocked("drinks", item.id)
    );
  });
}

// 商会の画面を開いたときの準備（選択肢を出し、結果と融資の画面は隠す）
function resetCommerceScreen() {
  renderCommerceOptions();

  document.getElementById("commercePrompt").hidden = false;
  document.getElementById("commerceOptions").hidden = false;
  document.getElementById("loanPanel").hidden = true;
  document.getElementById("commerceResult").hidden = true;
  document.getElementById("finishCommerceButton").hidden = true;
}

// 商会で選べる行動のボタンを作る（説明つき）
function renderCommerceOptions() {
  const container = document.getElementById("commerceOptions");
  container.replaceChildren();

  getCommerceOptions().forEach(function (option) {
    const wrapper = document.createElement("div");
    wrapper.className = "market-option";

    const button = document.createElement("button");
    button.type = "button";
    button.textContent = option.label;
    button.addEventListener("click", function () {
      chooseCommerceOption(option);
    });

    const description = document.createElement("p");
    description.textContent = option.description;

    wrapper.appendChild(button);
    wrapper.appendChild(description);
    container.appendChild(wrapper);
  });
}

// 商会で行動を選んだときの処理
// 「食材を仕入れる」「酒を仕入れる」「情報を買う」と「融資の相談」は効果あり。
function chooseCommerceOption(option) {
  if (phase !== "commerce") return;

  // 融資の相談は、専用の画面を開く
  if (option.id === "loan") {
    openLoanPanel();
    return;
  }

  let message = "";

  if (option.id === "buyIngredient") {
    const bought = buyRareIngredient();

    if (bought) {
      message =
        "商会で食材「" +
        bought.name +
        "」（レア度" +
        bought.rarity +
        "）を仕入れた。\n" +
        bought.description;
    } else {
      message =
        "商会に行ったが、仕入れられる食材（レア度" +
        PURCHASE_MIN_RARITY +
        "〜" +
        PURCHASE_MAX_RARITY +
        "）は、もうすべて持っている。";
    }
  } else if (option.id === "buyDrink") {
    const bought = buyDrinkBottle();

    if (bought) {
      message =
        "商会で酒「" +
        bought.name +
        "」（レア度" +
        bought.rarity +
        "）を1本仕入れた。" +
        (typeof bought.cost === "number"
          ? "仕入れ値" + bought.cost + " Gを支払った。"
          : "") +
        "倉庫に入れた（その酒の残りは合計" +
        getDrinkServingsLeft(bought.id) +
        "人分・" +
        countDrinkBottles(bought.id) +
        "本）。" +
        (bought.description ? "\n" + bought.description : "");
    } else if (isDrinkWarehouseFull()) {
      message = "酒の倉庫が一杯です。（10本まで）";
    } else if (hasPurchasableDrinkInRange()) {
      message = "仕入れられる酒はあるが、お金が足りない。";
    } else {
      message =
        "商会に行ったが、仕入れられる酒（レア度" +
        PURCHASE_MIN_RARITY +
        "〜" +
        PURCHASE_MAX_RARITY +
        "）は、解禁されているものがなかった。";
    }
  } else if (option.id === "buyInfo") {
    // 地方の情報を買う（お金が足りなければ何も消費しない。regions.js）
    message = buyRegionInfo();
  } else {
    message = "「" + option.label + "」を選んだ。（効果は未実装）";
  }

  addLog(day + "日目：" + message.replace(/\n/g, " "));

  document.getElementById("commercePrompt").hidden = true;
  document.getElementById("commerceOptions").hidden = true;

  const resultBox = document.getElementById("commerceResult");
  resultBox.textContent = message;
  resultBox.hidden = false;

  document.getElementById("finishCommerceButton").hidden = false;
}

// 融資の相談の画面を開く
function openLoanPanel() {
  addLog(day + "日目：商会で「融資の相談」をした。");

  document.getElementById("commercePrompt").hidden = true;
  document.getElementById("commerceOptions").hidden = true;
  document.getElementById("loanMessage").textContent = "";
  document.getElementById("loanPanel").hidden = false;
  document.getElementById("finishCommerceButton").hidden = false;

  renderLoanPanel();
}

// 融資の画面の、今の所持金・借金と、押せるボタンを作り直す
function renderLoanPanel() {
  document.getElementById("loanStatus").textContent =
    "所持金：" +
    money +
    " G\n借金：" +
    debt +
    " G\n（借金の上限：" +
    LOAN_MAX_DEBT +
    " G）";

  const container = document.getElementById("loanButtons");
  container.replaceChildren();

  // 追加で借りる
  const borrowLabel = document.createElement("p");
  borrowLabel.className = "loan-group-label";
  borrowLabel.textContent = "追加で借りる";
  container.appendChild(borrowLabel);

  LOAN_AMOUNTS.forEach(function (amount) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = amount + " G借りる";
    button.disabled = debt + amount > LOAN_MAX_DEBT;
    button.addEventListener("click", function () {
      borrowMoney(amount);
    });
    container.appendChild(button);
  });

  // 返済する
  const repayLabel = document.createElement("p");
  repayLabel.className = "loan-group-label";
  repayLabel.textContent = "返済する";
  container.appendChild(repayLabel);

  LOAN_AMOUNTS.forEach(function (amount) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = amount + " G返済する";
    button.disabled = money < amount || debt < amount;
    button.addEventListener("click", function () {
      repayMoney(amount);
    });
    container.appendChild(button);
  });

  const allButton = document.createElement("button");
  allButton.type = "button";
  allButton.textContent = "全額返済する（" + debt + " G）";
  allButton.disabled = debt === 0 || money < debt;
  allButton.addEventListener("click", function () {
    repayMoney(debt);
  });
  container.appendChild(allButton);
}

// 追加で借りる
function borrowMoney(amount) {
  if (phase !== "commerce") return;

  if (debt + amount > LOAN_MAX_DEBT) {
    document.getElementById("loanMessage").textContent =
      "借金の上限（" + LOAN_MAX_DEBT + " G）を超えるので、借りられません。";
    return;
  }

  money += amount;
  debt += amount;

  const message = amount + " G借りた。";
  document.getElementById("loanMessage").textContent = message;
  addLog(
    day +
      "日目：" +
      message +
      "（所持金 " +
      money +
      " G、借金 " +
      debt +
      " G）",
  );

  updateStatus();
  renderLoanPanel();
}

// 借金を返済する
function repayMoney(amount) {
  if (phase !== "commerce") return;

  if (amount <= 0 || amount > debt || amount > money) {
    document.getElementById("loanMessage").textContent =
      "その金額は、返済できません。";
    return;
  }

  money -= amount;
  debt -= amount;

  const message = amount + " G返済した。";
  document.getElementById("loanMessage").textContent = message;
  addLog(
    day +
      "日目：" +
      message +
      "（所持金 " +
      money +
      " G、借金 " +
      debt +
      " G）",
  );

  updateStatus();
  renderLoanPanel();
}

// 「営業準備へ進む」ボタンの処理（商会から営業準備へ）
function finishCommerce() {
  if (phase !== "commerce") return;

  phase = "preparation";
  processDailyQuests();
  processActiveQuests();
  processDailyShopRequests();
  updateMenuPreview();
  updatePreparationState();
  updateStatus();
}
