// ===== このファイルについて =====
// 朝の行動（仕込み、市場、商会、広場）。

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
// 「商会に行く」は商会の画面、「広場に行く」は広場の画面、それ以外は営業準備へ進む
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
  } else if (action.type === "plaza") {
    phase = "plaza";
    resetPlazaScreen();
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
// 行き先（仕込み・市場・商会・広場）の画面からは、何かを実行するまでは
// 朝の行動の選択に戻って選び直せる。何かを実行した時点で、その日の
// 朝の行動は確定し、戻れなくなる（戻るボタンが消える）。
// 「実行した」とみなすのは、成果や消費が発生したとき：
//   仕込み：料理を1品でも生成したとき
//   市場：買い物（入手や噂の情報がある）
//   商会：レアな食材・酒の購入、情報の購入が成功したとき
//   広場：噂話でヒントが得られたとき、冒険者との会話を実行したとき
// （市場の「店の宣伝をする」のような効果のない選択や、条件未達・
//   所持金不足で買えなかった場合、広場の噂話で何も聞けなかった場合は、
//   実行したことにならない）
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
    (phase === "cooking" ||
      phase === "market" ||
      phase === "commerce" ||
      phase === "plaza");

  [
    "backToMorningFromCookingButton",
    "backToMorningFromMarketButton",
    "backToMorningFromCommerceButton",
    "backToMorningFromPlazaButton",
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
  if (
    phase !== "cooking" &&
    phase !== "market" &&
    phase !== "commerce" &&
    phase !== "plaza"
  ) {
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

// 市場で行動を選んだときの処理
// 「買い物をする」は、食材・調味料・酒（新しい種類）を1つ入手する。
// 「店の宣伝をする」は、今は選択肢を出すだけで、効果は未実装
// （世間話は 2026-12-09 の朝の再編で広場へ移設し、内容も変更した）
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

// ===== 広場 =====
// 2026-12-09 の朝の再編で追加した行き先。できることは2つ：
//   ① 噂話を聞く（市場から移設。内容は冒険者の情報ではなく、
//      商会の少しレアな食材・酒の入手条件のヒントに変更）
//   ② 冒険者に話しかける（その場にいる冒険者3人から1人を選び、
//      営業中と同じ3種のやりとり＝話しかける／情報交換／依頼の斡旋）
// どちらも1回の訪問につき1回まで。実行すると朝の行動は確定する
// （朝の行動に戻れなくなる）。広場の状態は保存しない（その朝だけの話）。

// 広場の訪問状態（保存しない）
var plazaRumorUsed = false; // 噂話を聞いたか
var plazaTalkUsed = false; // 冒険者との会話を実行したか
var plazaCandidateIndexes = []; // その場にいる冒険者（adventurers の添字）
var plazaSelectedIndex = null; // 話しかける相手に選んだ冒険者の添字
var plazaIntroStates = {}; // 広場専用の紹介状態（夜の紹介状態とは別枠）

// 広場の画面を開いたときの準備（状態をリセットし、候補を引き直す）
function resetPlazaScreen() {
  plazaRumorUsed = false;
  plazaTalkUsed = false;
  plazaSelectedIndex = null;
  plazaIntroStates = {};
  plazaCandidateIndexes = drawPlazaCandidateIndexes();

  document.getElementById("plazaPrompt").hidden = false;
  document.getElementById("plazaRumorResult").hidden = true;
  document.getElementById("plazaTalkBox").hidden = true;
  document.getElementById("plazaTalkPanel").hidden = true;

  renderPlazaOptions();
  renderPlazaCandidates();
}

// その場にいる冒険者を引く：依頼に出ていない冒険者からランダムに3人
// （候補が3人未満なら全員）
function drawPlazaCandidateIndexes() {
  const available = [];

  adventurers.forEach(function (adventurer, index) {
    if (!isAdventurerOnQuest(adventurer.id)) {
      available.push(index);
    }
  });

  const shuffled = available.slice();

  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = shuffled[i];
    shuffled[i] = shuffled[j];
    shuffled[j] = tmp;
  }

  return shuffled.slice(0, 3);
}

// 広場で選べる行動のボタンを作る（説明つき。市場の renderMarketOptions と同じ形）
function renderPlazaOptions() {
  const container = document.getElementById("plazaOptions");
  if (!container) return;
  container.replaceChildren();

  const options = [
    {
      id: "rumor",
      label: "噂話を聞く",
      description: "少しレアな食材・酒の入手条件のヒントが聞ける",
      disabled: plazaRumorUsed,
      onClick: listenToPlazaRumor,
    },
    {
      id: "talk",
      label: "冒険者に話しかける",
      description: "広場にいる冒険者の中から1人を選んで話す",
      disabled: plazaTalkUsed || plazaCandidateIndexes.length === 0,
      onClick: showPlazaTalkBox,
    },
  ];

  options.forEach(function (option) {
    const wrapper = document.createElement("div");
    wrapper.className = "market-option";

    const button = document.createElement("button");
    button.type = "button";
    button.textContent = option.label;
    button.disabled = option.disabled;
    button.addEventListener("click", option.onClick);

    const description = document.createElement("p");
    description.textContent = option.description;

    wrapper.appendChild(button);
    wrapper.appendChild(description);
    container.appendChild(wrapper);
  });
}

// ===== 広場：噂話 =====

// 噂話のヒント文を作る。対象は、商会の少しレアな食材・酒（commerceOnly）の
// うち、まだ持っていないもの。解放条件の種類ごとに、config の
// PLAZA_RUMOR_TEXTS のテンプレートへ、品物の名前・地方名・場所名を差し込む
// （条件の数値そのものは言わない）。
// 対象が無ければ null
function buildPlazaRumorText() {
  const unowned = getCommerceEntries().filter(function (entry) {
    return !isItemOwned(commerceStateKind(entry), entry.id);
  });

  if (unowned.length === 0) return null;

  const entry = pickRandom(unowned);
  const master = getCommerceMasterItem(entry);
  const name = master ? master.name : entry.name;
  const condition = entry.condition || {};

  let texts = PLAZA_RUMOR_TEXTS[condition.type];

  if (condition.type === "placeSurvey" && entry.kind === "ingredient") {
    texts = PLAZA_RUMOR_TEXTS.placeSurveyIngredient;
  }

  if (!texts) texts = PLAZA_RUMOR_TEXTS.areaInfo;

  const place =
    condition.type === "placeSurvey"
      ? getRegionPlaceName(condition.area, condition.placeIndex)
      : "";

  const text = pickRandom(texts)
    .split("{name}")
    .join(name)
    .split("{area}")
    .join(condition.area || "")
    .split("{place}")
    .join(place || "");

  return { entry: entry, name: name, text: text };
}

// 「噂話を聞く」ボタンの処理（1回の訪問につき1回まで）
// ヒントが得られたら朝の行動は確定する。未所持のレアが無くて
// 何も聞けなかった場合は、確定しない（朝の行動に戻れる）
function listenToPlazaRumor() {
  if (phase !== "plaza") return null;
  if (plazaRumorUsed) return null;

  plazaRumorUsed = true;

  const rumor = buildPlazaRumorText();

  let message = "";

  if (rumor === null) {
    message =
      "広場で噂話を聞いたが、目新しい噂は聞けなかった。（少しレアな食材・酒は、もうすべて持っている）";
  } else {
    message = "広場で噂話を聞いた。\n「" + rumor.text + "」";

    pushTelop("噂話で「" + rumor.name + "」の手がかりを聞いた");

    // ヒントが得られたら実行したことにする（朝の行動は確定し、戻れなくなる）
    markMorningActed();
  }

  addLog(day + "日目：" + message.replace(/\n/g, " "));

  const resultBox = document.getElementById("plazaRumorResult");
  resultBox.textContent = message;
  resultBox.hidden = false;

  renderPlazaOptions();
  refreshMorningBackButtons();

  return message;
}

// ===== 広場：冒険者に話しかける =====

// 「冒険者に話しかける」ボタンの処理：候補の一覧を出す
function showPlazaTalkBox() {
  if (phase !== "plaza") return;
  if (plazaTalkUsed) return;

  document.getElementById("plazaTalkBox").hidden = false;
  renderPlazaCandidates();
}

// 候補（その場にいる冒険者）のボタンを作る
function renderPlazaCandidates() {
  const container = document.getElementById("plazaCandidates");
  if (!container) return;
  container.replaceChildren();

  if (plazaCandidateIndexes.length === 0) {
    const note = document.createElement("p");
    note.textContent = "広場には、話しかけられる冒険者がいない。";
    container.appendChild(note);
    return;
  }

  plazaCandidateIndexes.forEach(function (index) {
    const adventurer = adventurers[index];
    if (!adventurer) return;

    const button = document.createElement("button");
    button.type = "button";
    button.textContent =
      adventurer.name + "（ランク" + getAdventurerRank(adventurer) + "）";
    button.disabled = plazaTalkUsed;
    if (index === plazaSelectedIndex) {
      button.className = "selected";
    }
    button.addEventListener("click", function () {
      selectPlazaCandidate(index);
    });

    container.appendChild(button);
  });
}

// 話しかける相手を選んだときの処理：やりとりのパネルを出す
function selectPlazaCandidate(index) {
  if (phase !== "plaza") return;
  if (plazaTalkUsed) return;
  if (!plazaCandidateIndexes.includes(index)) return;

  plazaSelectedIndex = index;

  const adventurer = adventurers[index];

  document.getElementById("plazaTalkTargetName").textContent =
    adventurer.name + "と話す";

  const resultBox = document.getElementById("plazaTalkResult");
  resultBox.textContent = "";
  resultBox.hidden = true;

  document.getElementById("plazaTalkPanel").hidden = false;

  renderPlazaQuestSelect();
  refreshPlazaTalkPanel();
  renderPlazaCandidates();
}

// 広場の依頼紹介の選択欄を作る（ストックの依頼を入れる。営業中の紹介と同じ並び）
function renderPlazaQuestSelect() {
  const select = document.getElementById("plazaQuestSelect");
  if (!select) return;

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
        "）";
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
}

// 広場のやりとりパネルのボタンの有効／無効をそろえる
// （会話を実行済みなら、すべて押せなくする）
function refreshPlazaTalkPanel() {
  const used = plazaTalkUsed;
  const noSelection = plazaSelectedIndex === null;

  ["plazaTalkButton", "plazaExchangeButton", "plazaIntroduceButton"].forEach(
    function (id) {
      const button = document.getElementById(id);
      if (button) button.disabled = used || noSelection;
    },
  );

  const select = document.getElementById("plazaQuestSelect");
  if (select) select.disabled = used || noSelection;
}

// 広場の会話の結果を表示し、会話を消費する（1回の訪問につき1人・1回まで）
// 朝の会話は夜の営業中のやりとり（todaysActionsUsed）とは別枠なので、
// そちらは消費しない。夜に来店したら、通常どおりやりとりできる
function finishPlazaTalk(resultText) {
  plazaTalkUsed = true;

  const resultBox = document.getElementById("plazaTalkResult");
  if (resultBox) {
    resultBox.textContent = resultText;
    resultBox.hidden = false;
  }

  // 会話を実行したら、朝の行動は確定する（朝の行動に戻れなくなる）
  markMorningActed();

  renderPlazaOptions();
  renderPlazaCandidates();
  refreshPlazaTalkPanel();
  refreshMorningBackButtons();
}

// 広場で「話しかける」ボタンの処理
// 営業中の会話と同じ中身：友好度が上がり、情報項目が進む。
// 朝は料理・酒を出していないので、機嫌は「普通」として扱い、
// 進む情報は通常の会話1回ぶん（STAGE_ADVANCE_NORMAL × 2項目）にする
// （営業中は、注文した料理・酒1つにつき1項目ぶん進むのと同じ考え方）。
// 店主への依頼を頼んでくることもある（営業中の会話と同じ）
function plazaTalkToAdventurer() {
  if (phase !== "plaza") return;
  if (plazaTalkUsed || plazaSelectedIndex === null) return;

  const adventurer = adventurers[plazaSelectedIndex];
  if (!adventurer) return;

  // 店主との友好度：会話すると上がる（下がることはない）
  addFriendship(adventurer.id, FRIENDSHIP_GAIN_TALK);

  const advances = [STAGE_ADVANCE_NORMAL, STAGE_ADVANCE_NORMAL];
  const messages = discoverByAdvances(adventurer, advances);

  let text =
    adventurer.dialogue + "\n\n【会話から得た情報】\n" + messages.join("\n");

  addLog(
    day +
      "日目：広場で" +
      adventurer.name +
      "と会話。情報収集：「" +
      messages.join(" / ") +
      "」",
  );

  // 店主への依頼：仲良くなった冒険者は、会話のあとに頼んでくることがある
  // （営業中の会話と同じ。requests.js）
  const shopRequest = maybeCreateAdventurerRequest(adventurer);
  if (shopRequest) {
    text +=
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

  finishPlazaTalk(text);
}

// 広場で「情報を交換する」ボタンの処理
// 中身は営業中と同じ performInfoExchange（regions.js）。
// 朝は機嫌が「普通」なので、不機嫌による制限はかからない
function plazaExchangeInfo() {
  if (phase !== "plaza") return;
  if (plazaTalkUsed || plazaSelectedIndex === null) return;

  const adventurer = adventurers[plazaSelectedIndex];
  if (!adventurer) return;

  const message = performInfoExchange(adventurer);

  addLog(day + "日目：広場で" + message.replace(/\n/g, " "));

  finishPlazaTalk("【情報交換】\n" + message);
}

// 広場で「この依頼を紹介する」ボタンの処理
// 中身は営業中と同じ introduceQuest（quests.js）で、広場用に：
//   フェイズは "plaza" を許可、機嫌は "normal"、
//   紹介の状態は広場専用（plazaIntroStates。夜とは別枠）、
//   断られたときの好み開示フォールバックは無し（出した料理・酒が無いため）
// 実際に紹介した（受けた／断られた）ときだけ会話を消費する。
// ランク不足で紹介できなかった場合は消費しない（営業中と同じ）
function plazaIntroduceQuest() {
  if (phase !== "plaza") return null;
  if (plazaTalkUsed || plazaSelectedIndex === null) return null;

  const adventurer = adventurers[plazaSelectedIndex];
  if (!adventurer) return null;

  const select = document.getElementById("plazaQuestSelect");
  const resultBox = document.getElementById("plazaTalkResult");
  if (!select || !resultBox) return null;

  if (!select.value) {
    resultBox.textContent = "紹介できる依頼がありません。";
    resultBox.hidden = false;
    return null;
  }

  if (!plazaIntroStates[adventurer.id]) {
    plazaIntroStates[adventurer.id] = { attempts: 0, accepted: false };
  }

  const outcome = introduceQuest(plazaSelectedIndex, select.value, {
    allowedPhases: ["plaza"],
    mood: "normal",
    introState: plazaIntroStates[adventurer.id],
    servedMenu: null,
  });

  if (outcome && outcome.ok) {
    // 受けた場合は、その冒険者は依頼に出る（夜は来店しない。
    // 来店の判定は isAdventurerAway が見るので、追加の処理はいらない）
    finishPlazaTalk("【依頼の紹介】\n" + outcome.message);
  } else {
    resultBox.textContent = "【依頼の紹介】\n" + outcome.message;
    resultBox.hidden = false;

    // 紹介できなかった場合は消費しない。ストックの表示だけそろえ直す
    renderPlazaQuestSelect();
    refreshPlazaTalkPanel();
  }

  return outcome;
}

// 「営業準備へ進む」ボタンの処理（広場から営業準備へ）
function finishPlaza() {
  if (phase !== "plaza") return;

  phase = "preparation";
  processDailyQuests();
  processActiveQuests();
  processDailyShopRequests();
  updateMenuPreview();
  updatePreparationState();
  updateStatus();
}

