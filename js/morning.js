// ===== このファイルについて =====
// 朝の行動（仕込み、市場、商会）。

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

  // 朝の行動ではお金も評判も増えない（テスト仕様だったボーナスは廃止。2026-12-05）
  addLog(day + "日目：朝の行動「" + action.label + "」。");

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

// ===== 朝の行動の「戻る」 =====
// 行き先（仕込み・市場・商会）の画面からは、何かを実行するまでは
// 朝の行動の選択に戻って選び直せる。何かを実行した時点で、その日の
// 朝の行動は確定し、戻れなくなる（戻るボタンが消える）。
// 「実行した」とみなすのは、成果や消費が発生したとき：
//   仕込み：料理を1品でも生成したとき
//   市場：買い物（入手や噂の情報がある）、世間話で情報が分かったとき
//   商会：レアな食材・酒の購入、情報の購入が成功したとき
// （市場の「店の宣伝をする」のような効果のない選択や、条件未達・
//   所持金不足で買えなかった場合は、実行したことにならない）
// この変数は保存しない（その日の朝だけの話。cookedThisVisit と同じ扱い）
var morningActed = false;

// 朝の行動が確定したことにする（行き先で成果・消費が発生したときに呼ぶ）
function markMorningActed() {
  morningActed = true;
  refreshMorningBackButtons();
}

// 「朝の行動に戻る」ボタンの表示をそろえる
// （行き先の画面にいて、まだ何も実行していないときだけ出す）
function refreshMorningBackButtons() {
  const canBack =
    !morningActed &&
    (phase === "cooking" || phase === "market" || phase === "commerce");

  [
    "backToMorningFromCookingButton",
    "backToMorningFromMarketButton",
    "backToMorningFromCommerceButton",
  ].forEach(function (id) {
    const button = document.getElementById(id);
    if (button) button.hidden = !canBack;
  });
}

// 「朝の行動に戻る」ボタンの処理
// 何かを実行したあとは戻れない。戻った場合、朝の行動は未消費のままなので、
// 別の行き先を選べる（行き先の画面は、入り直したときに作り直される）
function backToMorning() {
  if (morningActed) return;
  if (phase !== "cooking" && phase !== "market" && phase !== "commerce") {
    return;
  }

  phase = "morning";
  addLog(day + "日目：朝の行動を選び直すことにした。");
  updateStatus();
}

// ===== 市場 =====

// 市場の買い物：解禁されていて、まだ持っていない、レア度が SHOPPING_MAX_RARITY 以下の
// 食材・調味料・酒から、ランダムに1つ手に入れる
// 酒は「新しい種類を入手」する扱い（仕入れ・在庫は廃止したので、
// すでに持っている種類は候補にならない）。お金はかからない
// 手に入れたものを返す（買えるものがなければ null）
function buyRandomMaterial() {
  const candidates = [];

  ingredients.forEach(function (item) {
    if (
      item.rarity <= SHOPPING_MAX_RARITY &&
      !item.commerceOnly &&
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

  drinks.forEach(function (item) {
    const rarity = typeof item.rarity === "number" ? item.rarity : 0;
    if (
      rarity <= SHOPPING_MAX_RARITY &&
      !item.commerceOnly &&
      isItemUnlocked("drinks", item.id) &&
      !isItemOwned("drinks", item.id)
    ) {
      candidates.push({
        kind: "drinks",
        kindLabel: "酒",
        item: item,
      });
    }
  });

  if (candidates.length === 0) {
    return null;
  }

  const picked = pickRandom(candidates);

  if (giveItem(picked.kind, picked.item.id) === false) {
    return null;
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
// 「買い物をする」は、食材・調味料・酒（新しい種類）を1つ入手する。
// 「世間話を聞く」は、ランダムな冒険者の情報が1つ分かる。
// 「店の宣伝をする」は、今は選択肢を出すだけで、効果は未実装
function chooseMarketOption(option) {
  if (phase !== "market") return;

  let message = "";

  if (option.id === "shopping") {
    const bought = buyRandomMaterial();

    if (bought && bought.kind === "drinks") {
      message =
        "市場で買い物をして、新しい酒「" +
        bought.item.name +
        "」（レア度" +
        bought.item.rarity +
        "）を手に入れた。出せる酒の種類が増えた。" +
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
        "以下）は、もうすべて持っている。";
    }

    // 買い物のついでに聞いた噂話で、地方の情報が少し集まる（regions.js）
    message += "\n" + applyMarketRumor();

    // 手に入れたものはテロップでも知らせる（詳細は市場画面の結果と記録に残る）
    if (bought) {
      pushTelop(
        bought.kind === "drinks"
          ? "市場で新しい酒「" + bought.item.name + "」を手に入れた"
          : "市場で" +
              bought.kindLabel +
              "「" +
              bought.item.name +
              "」を手に入れた",
      );
    }

    // 買い物は、入手がなくても噂で情報が集まるので、実行したことにする
    // （朝の行動は確定し、戻れなくなる）
    markMorningActed();
  } else if (option.id === "gossip") {
    message = listenToGossip();

    if (!message.includes("聞けなかった")) {
      pushTelop("世間話で、冒険者の情報が1つ分かった");

      // 情報が分かったら実行したことにする（何も分からなければ、まだ戻れる）
      markMorningActed();
    }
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

// 商会の画面を開いたときの準備（選択肢と候補リストを出し、結果の表示は隠す）
// 候補リスト（少しレアな食材・酒）は commerce.js が描く。
// リストで買い物だけして終えることもあるので、「営業準備へ進む」ボタンは
// 最初から出しておく
function resetCommerceScreen() {
  renderCommerceOptions();
  renderCommerceLists();

  document.getElementById("commercePrompt").hidden = false;
  document.getElementById("commerceOptions").hidden = false;
  document.getElementById("commerceResult").hidden = true;
  document.getElementById("finishCommerceButton").hidden = false;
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
// 選択肢は「情報を買う」だけ（少しレアな食材・酒は、画面の候補リストから
// 買う。commerce.js）。
// （旧「食材を仕入れる」は市場の役割と重なるため撤去。酒の仕入れと融資も
// 廃止済み。2026-12-07 の簡素化）
function chooseCommerceOption(option) {
  if (phase !== "commerce") return;

  let message = "";

  if (option.id === "buyInfo") {
    // 地方の情報を買う（お金が足りなければ何も消費しない。regions.js）
    message = buyRegionInfo();

    // 買えたときだけ、要点をテロップでも知らせる
    if (message.startsWith("商会で情報を買った")) {
      pushTelop(message.split("。")[0] + "。");

      // 情報を買えたら実行したことにする
      // （所持金不足で買えなかった場合は、まだ戻れる）
      markMorningActed();
    }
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

  // 情報を買うと地域の情報・調査が進み、候補の解放条件を新たに満たすことが
  // あるので、リストを最新の状態に描き直す（リスト自体は隠さない）
  renderCommerceLists();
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
