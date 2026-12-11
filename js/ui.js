// ===== このファイルについて =====
// 画面の表示まわり（記録、状態、冒険者の情報など）。

function addLog(message) {
  const log = document.getElementById("log");
  log.textContent += "\n" + message;
}

function setSaveStatus(message) {
  document.getElementById("saveStatus").textContent = message;
}

// 営業準備の画面に、赤字でメッセージを出す
function showPrepMessage(message) {
  const el = document.getElementById("prepMessage");
  el.textContent = message;
  el.hidden = false;
}

function clearPrepMessage() {
  const el = document.getElementById("prepMessage");
  el.textContent = "";
  el.hidden = true;
}

function updateHandledCount() {
  document.getElementById("talkCount").textContent =
    "対応済み：" + handledCount + " / " + getTodaysVisitorCount() + "人";
}

// 画面の状態（日数・所持金など）と、今の場面に合った画面の表示を更新し、ゲームを保存する
function updateStatus() {
  document.getElementById("day").textContent = day;
  document.getElementById("money").textContent = money;
  document.getElementById("reputation").textContent = reputation;

  const phaseNames = {
    morning: "朝の行動",
    cooking: "酒場で仕込み",
    market: "市場",
    commerce: "商会",
    plaza: "広場",
    preparation: "営業準備",
    tavern: "酒場の営業"
  };

  document.getElementById("phase").textContent = phaseNames[phase];
  document.getElementById("morningSection").hidden = phase !== "morning";
  document.getElementById("cookingSection").hidden = phase !== "cooking";
  document.getElementById("marketSection").hidden = phase !== "market";
  document.getElementById("commerceSection").hidden = phase !== "commerce";
  document.getElementById("plazaSection").hidden = phase !== "plaza";
  document.getElementById("preparationSection").hidden =
    phase !== "preparation";
  document.getElementById("tavernSection").hidden = phase !== "tavern";

  if (phase === "morning") {
    renderMorningActions();
  }

  // 依頼一覧（「依頼状況」のビューに出す）
  renderQuestStock(document.getElementById("questStockMorning"));

  // 進行中の依頼（「依頼状況」のビューに出す）
  renderActiveQuests(document.getElementById("activeQuestsMorning"));

  // 店主への依頼（「依頼状況」のビューに出す）と、今日の達成イベント
  renderShopRequests(document.getElementById("shopRequestsMorning"));
  renderShopRequestEvents();

  // 冒険中の中間イベントの「その頃」シーン（営業準備の画面に出す）
  renderRoadEventScenes();

  // 地域情報（「世界の情報」のビューの内容を最新の状態に保つ）
  refreshOpenRegionInfos();

  // テロップ：フェイズが変わったら、そのフェイズ分のアナウンスに切り替える。
  // 増築が可能になったら、その旨もアナウンスする
  syncTelopPhase();
  checkExpansionTelop();

  // 朝の行き先の「朝の行動に戻る」ボタンの表示をそろえる（morning.js）
  refreshMorningBackButtons();

  // 宣伝の効果中かどうかと残り期間の表示をそろえる（morning.js）
  renderAdvertiseStatus();

  saveGame();
}

// ===== 冒険者の情報の表示 =====

// 評価点に応じた、表のセルの色分け用のクラス名を返す（未判明は unknown）
function getRatingClass(rating) {
  if (rating === null) return "rating-unknown";
  return rating < 0 ? "rating-m" + (-rating) : "rating-" + rating;
}

// 好みの表を作る（1行が1項目、セルに「値の名前」と「評価点」を出す）
// 例：食材 ｜ 肉 5 ｜ 魚 4 ｜ 穀物 ？ ｜ 野菜 ？
function createPrefTable(adventurer, category) {
  const info = PREF_CATEGORIES[category];
  const keys = Object.keys(info.values);

  const table = document.createElement("table");
  table.className = "pref-table";

  // 一番多い値の数（足りない行は空のセルでそろえる）
  let maxColumns = 0;
  keys.forEach(function(key) {
    maxColumns = Math.max(maxColumns, info.values[key].length);
  });

  keys.forEach(function(key) {
    const row = document.createElement("tr");

    const th = document.createElement("th");
    th.textContent = info.tableLabels[key];
    row.appendChild(th);

    const entry = knowledge[adventurer.id][info.storeKey][key];

    info.values[key].forEach(function(value) {
      const rating = entry[value];

      const td = document.createElement("td");
      td.className = getRatingClass(rating);

      const name = document.createElement("span");
      name.className = "pref-name";
      name.textContent = value;

      const score = document.createElement("span");
      score.className = "pref-score";
      score.textContent = rating === null ? "？" : String(rating);

      td.appendChild(name);
      td.appendChild(score);
      row.appendChild(td);
    });

    for (let i = info.values[key].length; i < maxColumns; i++) {
      const empty = document.createElement("td");
      empty.className = "pref-empty";
      row.appendChild(empty);
    }

    table.appendChild(row);
  });

  return table;
}

// 評価点の見方（凡例）の文を作る
function createRatingLegend() {
  const legend = document.createElement("p");
  legend.className = "pref-legend";

  const parts = VALID_RATINGS.map(function(rating) {
    return rating + "：" + getRatingLabel(rating);
  });
  parts.push("？：未判明");

  legend.textContent = "評価点　" + parts.join("　");
  return legend;
}

function getFieldValue(adventurer, field) {
  if (field.key in adventurer.abilities) {
    return adventurer.abilities[field.key];
  }
  return adventurer.personality[field.key];
}

// 能力値が属する段階（低／中／高）を返す。境界は config.js の ABILITY_TIERS。
function getAbilityTier(value) {
  for (let i = 0; i < ABILITY_TIERS.length; i++) {
    if (value <= ABILITY_TIERS[i].max) {
      return ABILITY_TIERS[i];
    }
  }
  return ABILITY_TIERS[ABILITY_TIERS.length - 1];
}

// 能力が判明したときの文に使う表記。
// 段階1は「中（4〜6）」の形（段階名＋その段階の数値範囲）、
// 段階2は正確な値そのまま。
function getAbilityRevealDisplay(value, stage) {
  if (stage >= ABILITY_KNOWLEDGE_MAX_STAGE) {
    return String(value);
  }

  const tier = getAbilityTier(value);
  return tier.label + "（" + tier.min + "〜" + tier.max + "）";
}

function getPersonalityHint(value, field, stage) {
  const isBravery = field.key === "bravery";

  if (stage >= 3) {
    return field.values[value];
  }

  if (isBravery) {
    if (value === "brave") {
      return stage === 1 ? "勇敢〜普通の傾向" : "勇敢寄り";
    }
    if (value === "cautious") {
      return stage === 1 ? "普通〜慎重の傾向" : "慎重寄り";
    }
    return stage === 1 ? "勇敢さは中間的な傾向" : "普通寄り";
  }

  if (value === "intuition") {
    return stage === 1 ? "直感〜普通の傾向" : "直感寄り";
  }
  if (value === "deliberation") {
    return stage === 1 ? "普通〜熟考の傾向" : "熟考寄り";
  }
  return stage === 1 ? "判断傾向は中間的" : "普通寄り";
}

function getFieldDisplay(adventurer, field) {
  const stage = knowledge[adventurer.id][field.key];

  if (stage === 0) {
    return "？";
  }

  const value = getFieldValue(adventurer, field);

  if (field.key in adventurer.abilities) {
    // 段階1は数値範囲ではなく段階名（低／中／高）で見せ、
    // 段階2で正確な数値を出す。
    if (stage >= ABILITY_KNOWLEDGE_MAX_STAGE) {
      return String(value);
    }
    return getAbilityTier(value).label;
  }

  return getPersonalityHint(value, field, stage);
}

function renderAdventurerInfo(adventurer, container) {
  container.replaceChildren();

  const rank = document.createElement("p");
  rank.textContent = "ランク：" + adventurer.rank;
  container.appendChild(rank);

  // 店主との関係（友好度と、好みの判明率の2軸）
  const friendshipLine = document.createElement("p");
  friendshipLine.textContent =
    "友好度：" + getFriendship(adventurer.id) + " / " + FRIENDSHIP_MAX;
  container.appendChild(friendshipLine);

  const knowledgeInfo = getPreferenceKnowledge(adventurer);
  const knowledgeLine = document.createElement("p");
  knowledgeLine.textContent =
    "好みの判明率：" +
    knowledgeInfo.ratio +
    "％（" +
    knowledgeInfo.revealed +
    " / " +
    knowledgeInfo.total +
    "）";
  container.appendChild(knowledgeLine);

  // 性格の種類と一人称
  const personalityType = getPersonalityType(adventurer);
  const personalityLine = document.createElement("p");
  personalityLine.textContent =
    "性格：" +
    (personalityType !== null ? personalityType : "？") +
    "（一人称：" +
    getFirstPerson(adventurer) +
    "）";
  container.appendChild(personalityLine);

  const abilityHeading = document.createElement("p");
  abilityHeading.textContent = "能力";
  abilityHeading.style.fontWeight = "bold";
  container.appendChild(abilityHeading);

  abilityFields.forEach(function(field) {
    const line = document.createElement("p");
    line.textContent =
      field.label + "：" + getFieldDisplay(adventurer, field);
    container.appendChild(line);
  });

  const personalityHeading = document.createElement("p");
  personalityHeading.textContent = "性格";
  personalityHeading.style.fontWeight = "bold";
  container.appendChild(personalityHeading);

  personalityFields.forEach(function(field) {
    const line = document.createElement("p");
    line.textContent =
      field.label + "：" + getFieldDisplay(adventurer, field);
    container.appendChild(line);
  });

  // 料理の好み・酒の好み（表で表示）
  PREF_CATEGORY_NAMES.forEach(function(category) {
    const info = PREF_CATEGORIES[category];

    const heading = document.createElement("p");
    heading.textContent = info.heading;
    heading.style.fontWeight = "bold";
    container.appendChild(heading);

    container.appendChild(createPrefTable(adventurer, category));
  });

  // 特殊な好み（特殊タグ）：判明したものだけを出す
  const specialHeading = document.createElement("p");
  specialHeading.textContent = "特殊な好み";
  specialHeading.style.fontWeight = "bold";
  container.appendChild(specialHeading);

  const specialStore = knowledge[adventurer.id]
    ? knowledge[adventurer.id].specialPref
    : null;
  const specialLines = [];

  if (specialStore) {
    SPECIAL_TAGS.forEach(function (tag) {
      if (specialStore.love && specialStore.love[tag] === true) {
        specialLines.push("「" + tag + "」は大好き");
      }
      if (specialStore.hate && specialStore.hate[tag] === true) {
        specialLines.push("「" + tag + "」は苦手");
      }
    });
  }

  const specialLine = document.createElement("p");
  specialLine.textContent =
    specialLines.length > 0 ? specialLines.join("、") : "まだ分かっていない";
  container.appendChild(specialLine);

  container.appendChild(createRatingLegend());
}

// 営業終了文言の人数を、その日の実際の来客数で書き直す。
// 来客は営業開始（openTavern）で決まるため、初期描画の時点では
// ロスター全員の人数になってしまう。openTavern の抽選後にも呼ぶこと。
function updateAllTalkedMessage() {
  document.getElementById("allTalkedMessage").textContent =
    "今日の冒険者" + getTodaysVisitorCount() +
    "人への対応が終わりました。営業を終了できます。";
}

function renderAdventurers() {
  const list = document.getElementById("adventurerList");
  list.replaceChildren();

  adventurers.forEach(function(adventurer, index) {
    const card = document.createElement("div");
    card.className = "adventurer";
    card.id = "adventurerCard" + index;
    card.hidden = true;

    const progress = document.createElement("p");
    progress.className = "progress";
    progress.textContent =
      "冒険者 " + (index + 1) + " / " + adventurers.length;

    const heading = document.createElement("h3");
    heading.textContent = adventurer.name;

    const race = document.createElement("p");
    race.textContent = "種族：" + adventurer.race;

    // 冒険者の情報パネルは大きいので、アコーディオン（details）にして
    // 普段は閉じておく。営業中のカードが1画面に収まるようにするため。
    // 中身の div（id="info{index}"）は従来どおり renderAdventurerInfo で描く
    const infoDetails = document.createElement("details");
    infoDetails.className = "adventurer-info-details";

    const infoSummary = document.createElement("summary");
    infoSummary.textContent = "冒険者の情報";
    infoDetails.appendChild(infoSummary);

    const info = document.createElement("div");
    info.className = "info-box";
    info.id = "info" + index;
    renderAdventurerInfo(adventurer, info);
    infoDetails.appendChild(info);

    // 料理と酒への反応（来店時に表示）
    const reaction = document.createElement("div");
    reaction.id = "reaction" + index;
    reaction.className = "dialogue";
    reaction.hidden = true;

    // 今日のやりとりの案内（1人につき1日1アクションだけ。
    // 文言の切り替えは tavern.js の refreshAdventurerActionButtons が行う）
    const actionNote = document.createElement("p");
    actionNote.id = "actionNote" + index;
    actionNote.className = "action-note";
    actionNote.textContent =
      "今日のやりとりは、話しかける・情報交換・依頼の紹介のうち1つだけです。";

    const button = document.createElement("button");
    button.id = "talkButton" + index;
    button.textContent = "話しかける";
    button.hidden = true;
    button.addEventListener("click", function() {
      talkTo(index);
    });

    const dialogue = document.createElement("div");
    dialogue.id = "dialogue" + index;
    dialogue.className = "dialogue";
    dialogue.hidden = true;

    // 依頼の紹介（営業中、その冒険者に対応している間に使う）
    const questIntro = document.createElement("div");
    questIntro.id = "questIntro" + index;
    questIntro.hidden = true;

    const questIntroHeading = document.createElement("h4");
    questIntroHeading.textContent = "依頼を紹介する";

    const questSelect = document.createElement("select");
    questSelect.id = "questIntroSelect" + index;

    const introduceButton = document.createElement("button");
    introduceButton.id = "introduceQuestButton" + index;
    introduceButton.textContent = "この依頼を紹介する";
    introduceButton.addEventListener("click", function() {
      introduceQuestToAdventurer(index);
    });

    const questResult = document.createElement("div");
    questResult.id = "questIntroResult" + index;
    questResult.className = "dialogue";
    questResult.hidden = true;

    // 依頼を切り替えたら、前の依頼の結果文は消す
    // （切り替え後の依頼の結果と取り違えないため）
    questSelect.addEventListener("change", function() {
      questResult.textContent = "";
      questResult.hidden = true;
    });

    questIntro.appendChild(questIntroHeading);
    questIntro.appendChild(questSelect);
    questIntro.appendChild(introduceButton);
    questIntro.appendChild(questResult);

    // 情報交換（営業中、その冒険者に対応している間に使う。冒険者ごと1日1回）
    const infoExchange = document.createElement("div");
    infoExchange.id = "infoExchange" + index;
    infoExchange.hidden = true;

    const infoExchangeHeading = document.createElement("h4");
    infoExchangeHeading.textContent = "情報交換";

    const infoExchangeButton = document.createElement("button");
    infoExchangeButton.id = "infoExchangeButton" + index;
    infoExchangeButton.textContent = "情報を交換する";
    infoExchangeButton.addEventListener("click", function() {
      exchangeInfoWithAdventurer(index);
    });

    const infoExchangeResult = document.createElement("div");
    infoExchangeResult.id = "infoExchangeResult" + index;
    infoExchangeResult.className = "dialogue";
    infoExchangeResult.hidden = true;

    infoExchange.appendChild(infoExchangeHeading);
    infoExchange.appendChild(infoExchangeButton);
    infoExchange.appendChild(infoExchangeResult);

    const nextButton = document.createElement("button");
    nextButton.id = "nextButton" + index;
    nextButton.textContent = "次の冒険者へ";
    nextButton.hidden = true;
    nextButton.addEventListener("click", function() {
      nextAdventurer(index);
    });

    card.appendChild(progress);
    card.appendChild(heading);
    card.appendChild(race);
    card.appendChild(infoDetails);
    card.appendChild(reaction);
    card.appendChild(actionNote);
    card.appendChild(button);
    card.appendChild(dialogue);
    card.appendChild(questIntro);
    card.appendChild(infoExchange);
    card.appendChild(nextButton);
    list.appendChild(card);
  });

  updateHandledCount();

  updateAllTalkedMessage();
}

// ===== テロップ（メイン画面先頭の簡易アナウンス） =====
// 出来事は pushTelop(text) で登録する。アナウンスはフェイズごとに貯まり、
// フェイズが変わるとそのフェイズ分に切り替わる（updateStatus が連動）。
// 複数件あるときは TELOP_ROTATE_MS ごとに順に切り替えて表示し、
// 1件だけなら静止する。何も無いときは、その場面の案内文を出す。
// 詳しい内容は記録（ログ）に残る前提で、テロップは要点だけにする。

const TELOP_ROTATE_MS = 4000;

var telopBuckets = {};
var telopPhase = null;
var telopIndex = 0;
var telopTimer = null;
// 増築可能のアナウンスを出した増築段階（状態が変わるたびに出し直さないため）
var telopExpansionStage = -1;

const TELOP_GUIDES = {
  morning: "朝の行動を選んでください",
  cooking: "仕込みをしましょう",
  market: "市場に来ています",
  commerce: "商会に来ています",
  plaza: "広場に来ています",
  preparation: "営業の準備をしましょう",
  tavern: "営業中です"
};

function getTelopBucket(phaseName) {
  if (!telopBuckets[phaseName]) {
    telopBuckets[phaseName] = [];
  }
  return telopBuckets[phaseName];
}

// アナウンスを1件登録する（今のフェイズ分に貯まる。同文は重ねない）
function pushTelop(text) {
  if (!text) return;

  const bucket = getTelopBucket(phase);
  if (bucket.includes(text)) return;
  bucket.push(text);

  if (telopPhase === phase) {
    renderTelop();
  }
}

// 表示中のフェイズのアナウンス一覧を返す
function getCurrentTelopItems() {
  return getTelopBucket(telopPhase || phase);
}

function renderTelop() {
  const textEl = document.getElementById("telopText");
  if (!textEl) return;

  const items = getCurrentTelopItems();

  if (items.length === 0) {
    textEl.textContent = TELOP_GUIDES[telopPhase || phase] || "";
  } else {
    if (telopIndex >= items.length) {
      telopIndex = 0;
    }
    textEl.textContent = items[telopIndex];
  }

  restartTelopTimer(items.length);
}

function restartTelopTimer(itemCount) {
  if (telopTimer !== null) {
    clearInterval(telopTimer);
    telopTimer = null;
  }

  if (itemCount > 1) {
    telopTimer = setInterval(advanceTelop, TELOP_ROTATE_MS);
  }
}

// テロップを次のアナウンスに進める（タイマーから呼ばれる）
function advanceTelop() {
  const items = getCurrentTelopItems();
  if (items.length <= 1) return;

  telopIndex = (telopIndex + 1) % items.length;

  const textEl = document.getElementById("telopText");
  if (textEl) {
    textEl.textContent = items[telopIndex];
  }
}

// フェイズが変わっていたら、表示をそのフェイズ分に切り替える
function syncTelopPhase() {
  if (telopPhase !== phase) {
    telopPhase = phase;
    telopIndex = 0;
  }
  renderTelop();
}

// 日が変わったら、アナウンスは貯め直す（endDay / skipDay から呼ばれる）
function resetTelopForNewDay() {
  telopBuckets = {};
  telopIndex = 0;
  telopExpansionStage = -1;
}

// 増築が可能になったら、1回だけアナウンスする（updateStatus から呼ばれる）
function checkExpansionTelop() {
  if (
    typeof canExpand !== "function" ||
    typeof getExpansionStage !== "function"
  ) {
    return;
  }

  const stage = getExpansionStage();

  if (canExpand()) {
    if (telopExpansionStage !== stage) {
      telopExpansionStage = stage;
      pushTelop("増築が可能になりました（店の情報の画面で増築できます）");
    }
  } else if (telopExpansionStage === stage) {
    // いったん不可能に戻ったら、次に可能になったときにまた知らせる
    telopExpansionStage = -1;
  }
}

// ===== ビュー切り替え（下部固定ナビ） =====
// 画面は「メイン（フェイズごとの進行画面）」と4つの情報ビューを
// 排他表示にする。情報ビューを開いても、ゲームの状態やフェイズ進行には
// 影響しない（メインに戻れば、進行画面がそのまま出る）。

var currentView = "main";

const VIEW_CONTAINER_IDS = {
  main: "viewMain",
  quests: "viewQuests",
  shop: "viewShop",
  adventurers: "viewAdventurers",
  world: "viewWorld"
};

function showView(viewName) {
  if (!VIEW_CONTAINER_IDS[viewName]) {
    viewName = "main";
  }
  currentView = viewName;

  Object.keys(VIEW_CONTAINER_IDS).forEach(function(name) {
    const el = document.getElementById(VIEW_CONTAINER_IDS[name]);
    if (el) {
      el.hidden = name !== viewName;
    }
  });

  // ナビのアクティブ表示を連動させる
  document
    .querySelectorAll("#bottomNav [data-view]")
    .forEach(function(button) {
      button.classList.toggle(
        "active",
        button.getAttribute("data-view") === viewName
      );
    });

  // 情報ビューは、開くたびに最新の内容で描き直す
  if (viewName === "shop") {
    renderShopInfo();
  } else if (viewName === "adventurers") {
    renderAdventurerRoster();
  } else if (viewName === "world") {
    renderRegionInfo(document.getElementById("regionInfoView"));
  }

  window.scrollTo(0, 0);
}

// ===== 依頼状況ビューのタブ切り替え =====
// 所持依頼／進行中の依頼／店主への依頼を同時に出すと縦に長くなるので、
// タブで1つだけ出す（表示の切り替えだけ。内容の描画は updateStatus が
// 各コンテナに対して常時行っている）。

var questTab = "stock";

const QUEST_TAB_PANELS = {
  stock: "questPanelStock",
  active: "questPanelActive",
  shop: "questPanelShop"
};

function showQuestTab(tabName) {
  if (!QUEST_TAB_PANELS[tabName]) {
    tabName = "stock";
  }
  questTab = tabName;

  Object.keys(QUEST_TAB_PANELS).forEach(function(name) {
    const el = document.getElementById(QUEST_TAB_PANELS[name]);
    if (el) {
      el.hidden = name !== tabName;
    }
  });

  document
    .querySelectorAll("#questTabBar [data-quest-tab]")
    .forEach(function(button) {
      button.classList.toggle(
        "active",
        button.getAttribute("data-quest-tab") === tabName
      );
    });
}

// ===== 店の情報のビュー =====
// 店の規模（増築段階）と、所持している食材・調味料・酒・料理の一覧。
// 全部を同時に出すと縦に長くなるので、タブで1項目だけ出す。

// 店の情報のタブ（"scale"：規模・増築／"ingredients"：食材／
// "seasonings"：調味料／"drinks"：酒／"dishes"：料理／"decorations"：装飾品）
var shopInfoTab = "scale";

const SHOP_INFO_TABS = [
  { key: "scale", label: "規模・増築" },
  { key: "ingredients", label: "食材" },
  { key: "seasonings", label: "調味料" },
  { key: "drinks", label: "酒" },
  { key: "dishes", label: "料理" },
  { key: "decorations", label: "装飾品" }
];

function createShopInfoBox(lines) {
  const box = document.createElement("div");
  box.className = "info-box";
  box.textContent = lines.join("\n");
  return box;
}

function renderShopInfo() {
  const container = document.getElementById("shopInfoContent");
  if (!container) return;
  container.replaceChildren();

  // タブのボタン（選んでいるタブだけ中身を出す）
  const tabBar = document.createElement("div");
  tabBar.className = "tab-bar";

  SHOP_INFO_TABS.forEach(function(def) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = def.label;
    if (shopInfoTab === def.key) {
      button.classList.add("active");
    }
    button.addEventListener("click", function() {
      shopInfoTab = def.key;
      renderShopInfo();
    });
    tabBar.appendChild(button);
  });

  container.appendChild(tabBar);

  if (shopInfoTab === "ingredients") {
    buildShopIngredientsPanel(container);
  } else if (shopInfoTab === "seasonings") {
    buildShopSeasoningsPanel(container);
  } else if (shopInfoTab === "drinks") {
    buildShopDrinksPanel(container);
  } else if (shopInfoTab === "dishes") {
    buildShopDishesPanel(container);
  } else if (shopInfoTab === "decorations") {
    buildShopDecorationsPanel(container);
  } else {
    buildShopScalePanel(container);
  }
}

// 「規模・増築」タブ：今の増築段階と次の条件を出し、
// 条件を満たしていればその場で増築できる（操作は tavern.js の
// renderExpansion / doExpansion をそのまま使う。2026-12-08 に
// 営業準備の画面からこのタブへ移設した）
function buildShopScalePanel(container) {
  const scaleHeading = document.createElement("h3");
  scaleHeading.textContent = "店の規模・増築";
  container.appendChild(scaleHeading);

  const box = document.createElement("div");
  box.id = "expansionBox";
  box.className = "info-box";
  container.appendChild(box);

  renderExpansion();
}

// 「食材」タブ：所持している食材（種類ごとに、レア度付き）
function buildShopIngredientsPanel(container) {
  const ingredientHeading = document.createElement("h3");
  ingredientHeading.textContent =
    "食材（" + ownedIngredientIds.length + " / " + ingredients.length + "種）";
  container.appendChild(ingredientHeading);

  const ingredientLines = [];

  INGREDIENT_FILES.forEach(function(def) {
    const items = ingredients.filter(function(item) {
      return item.main === def.main && ownedIngredientIds.includes(item.id);
    });

    if (items.length > 0) {
      ingredientLines.push(
        "【" +
          def.main +
          "】" +
          items
            .map(function(item) {
              return item.name + "（レア度" + item.rarity + "）";
            })
            .join("、")
      );
    }
  });

  container.appendChild(
    createShopInfoBox(
      ingredientLines.length > 0
        ? ingredientLines
        : ["（まだ食材がありません）"]
    )
  );
}

// 「調味料」タブ：所持している調味料（確定させる項目ごとに、レア度付き）
function buildShopSeasoningsPanel(container) {
  const seasoningHeading = document.createElement("h3");
  seasoningHeading.textContent =
    "調味料（" + ownedSeasoningIds.length + " / " + seasonings.length + "種）";
  container.appendChild(seasoningHeading);

  const seasoningLines = [];

  SEASONING_FILES.forEach(function(def) {
    const items = seasonings.filter(function(item) {
      return item.field === def.field && ownedSeasoningIds.includes(item.id);
    });

    if (items.length > 0) {
      seasoningLines.push(
        "【" +
          def.label +
          "】" +
          items
            .map(function(item) {
              return item.name + "（レア度" + item.rarity + "）";
            })
            .join("、")
      );
    }
  });

  container.appendChild(
    createShopInfoBox(
      seasoningLines.length > 0
        ? seasoningLines
        : ["（まだ調味料がありません）"]
    )
  );
}

// 「酒」タブ：所持している酒（種類ごとに、レア度と利益）
function buildShopDrinksPanel(container) {
  const ownedDrinks = getOwnedDrinks();

  const drinkHeading = document.createElement("h3");
  drinkHeading.textContent = "酒（" + ownedDrinks.length + "種）";
  container.appendChild(drinkHeading);

  container.appendChild(
    createShopInfoBox(
      ownedDrinks.length > 0
        ? ownedDrinks.map(function(drink) {
            return (
              "・" +
              drink.name +
              "（レア度" +
              drink.rarity +
              "・利益" +
              drink.profit +
              " G）"
            );
          })
        : ["（まだ酒がありません）"]
    )
  );
}

// 「料理」タブ：所持している料理（食材の種類ごとに、レア度・利益・タグ）
function buildShopDishesPanel(container) {
  const ownedDishes = getOwnedDishes();

  const dishHeading = document.createElement("h3");
  dishHeading.textContent = "料理（" + ownedDishes.length + "品）";
  container.appendChild(dishHeading);

  if (ownedDishes.length === 0) {
    container.appendChild(createShopInfoBox(["（まだ料理がありません）"]));
  } else {
    const dishLines = [];

    groupDishesByMain(ownedDishes).forEach(function(group) {
      dishLines.push("【" + group.label + "】");
      group.items.forEach(function(dish) {
        let line =
          "・" +
          dish.name +
          "（レア度" +
          getDishRarity(dish) +
          "・利益" +
          getDishProfit(dish) +
          " G）";
        if (Array.isArray(dish.tags) && dish.tags.length > 0) {
          line += "　タグ：" + dish.tags.join("、");
        }
        dishLines.push(line);
      });
    });

    container.appendChild(createShopInfoBox(dishLines));
  }
}

// ===== 冒険者の情報のビュー =====
// ロスターを表で一覧する（営業中の来客カードとは別の一覧）。
// 全員分は縦に長いので、ROSTER_PAGE_SIZE 人ずつのページネーションにする。
// 表の上に「能力」「好み」の切替ボタンを置き、どちらか一方の表だけを出す。
// 判明率・性格の種類・一人称は、この表には出さない
// （来客カード側の情報パネル renderAdventurerInfo には従来どおり出す）。

// 冒険者表の表示モード（"ability"：能力の表／"pref"：好みの表）
var rosterTableMode = "ability";

// 冒険者表のページ（0始まり）。全員分を同時に出すと縦に長くなるので、
// ROSTER_PAGE_SIZE 人ずつに分けて出す
var rosterPage = 0;
const ROSTER_PAGE_SIZE = 10;

// 名前プルダウンで選んだ冒険者のid（未選択は null）。
// 選ぶとその人が載っているページへ跳び、行をハイライトする。
// 選択はページ送り・能力／好みの切替でも保持し、
// その人が載っていないページではハイライトだけが出ない。
var rosterSelectedAdventurerId = null;

// 冒険者が載っているページ（ロスター順の位置から求める）。いなければ -1
function getRosterPageOf(adventurerId) {
  const index = adventurers.findIndex(function(adventurer) {
    return adventurer.id === adventurerId;
  });
  return index < 0 ? -1 : Math.floor(index / ROSTER_PAGE_SIZE);
}

// 名前プルダウン（五十音順）。選ぶと該当ページへ跳ぶジャンプ専用で、
// 表の並び順（ロスター順）自体は変えない。依頼中の冒険者も含める。
function createRosterNameSelect() {
  const select = document.createElement("select");
  select.className = "roster-name-select";
  select.setAttribute("aria-label", "冒険者を選ぶ");

  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "冒険者を選ぶ";
  select.appendChild(placeholder);

  // 同名がいる場合はランクと種族を併記して区別する
  const nameCounts = {};
  adventurers.forEach(function(adventurer) {
    nameCounts[adventurer.name] = (nameCounts[adventurer.name] || 0) + 1;
  });
  const labelCounts = {};
  const sorted = adventurers
    .map(function(adventurer, index) {
      return { adventurer: adventurer, index: index };
    })
    .sort(function(a, b) {
      const byName = a.adventurer.name.localeCompare(b.adventurer.name, "ja");
      return byName !== 0 ? byName : a.index - b.index;
    });

  sorted.forEach(function(entry) {
    const adventurer = entry.adventurer;
    let label = adventurer.name;
    if (nameCounts[adventurer.name] > 1) {
      label += "（" + adventurer.rank + "・" + adventurer.race + "）";
    }
    // ランク・種族まで同じ同名がいたら通し番号を付ける
    labelCounts[label] = (labelCounts[label] || 0) + 1;
    if (labelCounts[label] > 1) {
      label += " " + labelCounts[label];
    }
    const option = document.createElement("option");
    option.value = adventurer.id;
    option.textContent = label;
    select.appendChild(option);
  });

  select.value = rosterSelectedAdventurerId || "";
  select.addEventListener("change", function() {
    rosterSelectedAdventurerId = select.value || null;
    if (rosterSelectedAdventurerId) {
      const page = getRosterPageOf(rosterSelectedAdventurerId);
      if (page >= 0) rosterPage = page;
    }
    renderAdventurerRoster();
  });
  return select;
}

function renderAdventurerRoster() {
  const container = document.getElementById("adventurerRosterList");
  if (!container) return;
  container.replaceChildren();

  // 選択中の冒険者が今のロスターにいなければ（新規ゲーム等）選択を外す
  if (
    rosterSelectedAdventurerId &&
    getRosterPageOf(rosterSelectedAdventurerId) < 0
  ) {
    rosterSelectedAdventurerId = null;
  }

  // 切替ボタン（能力／好み）と名前プルダウン。
  // 切り替えたら先頭ページに戻すが、名前選択中はその人のページに留まる
  // （能力と好みを見比べられるように）
  const toggleBar = document.createElement("div");
  toggleBar.className = "roster-toggle-bar";

  [
    { mode: "ability", label: "能力" },
    { mode: "pref", label: "好み" }
  ].forEach(function(def) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = def.label;
    if (rosterTableMode === def.mode) {
      button.classList.add("active");
    }
    button.addEventListener("click", function() {
      rosterTableMode = def.mode;
      const selectedPage = rosterSelectedAdventurerId
        ? getRosterPageOf(rosterSelectedAdventurerId)
        : -1;
      rosterPage = selectedPage >= 0 ? selectedPage : 0;
      renderAdventurerRoster();
    });
    toggleBar.appendChild(button);
  });

  toggleBar.appendChild(createRosterNameSelect());
  container.appendChild(toggleBar);

  // 今のページのぶんだけ表にする
  const pageCount = Math.max(
    1,
    Math.ceil(adventurers.length / ROSTER_PAGE_SIZE)
  );
  if (rosterPage >= pageCount) rosterPage = pageCount - 1;
  if (rosterPage < 0) rosterPage = 0;

  const pageItems = adventurers.slice(
    rosterPage * ROSTER_PAGE_SIZE,
    rosterPage * ROSTER_PAGE_SIZE + ROSTER_PAGE_SIZE
  );

  container.appendChild(
    rosterTableMode === "pref"
      ? createRosterPrefTable(pageItems)
      : createRosterAbilityTable(pageItems)
  );

  // ページ送り（前へ／次へとページ番号）
  const pageBar = document.createElement("div");
  pageBar.className = "roster-page-bar";

  const prevButton = document.createElement("button");
  prevButton.type = "button";
  prevButton.textContent = "前へ";
  prevButton.disabled = rosterPage <= 0;
  prevButton.addEventListener("click", function() {
    rosterPage--;
    renderAdventurerRoster();
  });
  pageBar.appendChild(prevButton);

  const pageLabel = document.createElement("span");
  pageLabel.className = "roster-page-label";
  pageLabel.textContent =
    rosterPage + 1 + " / " + pageCount + " ページ（全" + adventurers.length + "人）";
  pageBar.appendChild(pageLabel);

  const nextButton = document.createElement("button");
  nextButton.type = "button";
  nextButton.textContent = "次へ";
  nextButton.disabled = rosterPage >= pageCount - 1;
  nextButton.addEventListener("click", function() {
    rosterPage++;
    renderAdventurerRoster();
  });
  pageBar.appendChild(nextButton);

  container.appendChild(pageBar);
}

// 表の行（名前プルダウンで選んだ冒険者の行はハイライトする）
function createRosterRow(adventurer) {
  const row = document.createElement("tr");
  if (adventurer.id === rosterSelectedAdventurerId) {
    row.className = "roster-selected";
  }
  return row;
}

// 表の名前セル（依頼中の冒険者は、名前の横に印を付ける）
function createRosterNameCell(adventurer) {
  const cell = document.createElement("td");
  cell.className = "roster-name";
  cell.textContent =
    adventurer.name +
    (isAdventurerOnQuest(adventurer.id) ? "（依頼中）" : "");
  return cell;
}

// 能力の表：名前／ランク／能力4種／行動志向／判断志向／友好度
// 能力と志向の表示は、判明段階に応じた既存の表示（getFieldDisplay）を使う
// list は表示する冒険者の配列（ページネーションで絞った分）
function createRosterAbilityTable(list) {
  const table = document.createElement("table");
  table.className = "roster-table roster-ability-table";

  const header = document.createElement("tr");
  ["名前", "ランク"]
    .concat(
      abilityFields.map(function(field) {
        return field.label;
      })
    )
    .concat(["行動志向", "判断志向", "友好度"])
    .forEach(function(label) {
      const th = document.createElement("th");
      th.textContent = label;
      header.appendChild(th);
    });
  table.appendChild(header);

  list.forEach(function(adventurer) {
    const row = createRosterRow(adventurer);
    row.appendChild(createRosterNameCell(adventurer));

    const rankCell = document.createElement("td");
    rankCell.textContent = adventurer.rank;
    row.appendChild(rankCell);

    abilityFields.forEach(function(field) {
      const cell = document.createElement("td");
      cell.textContent = getFieldDisplay(adventurer, field);
      row.appendChild(cell);
    });

    personalityFields.forEach(function(field) {
      const cell = document.createElement("td");
      cell.textContent = getFieldDisplay(adventurer, field);
      row.appendChild(cell);
    });

    const friendshipCell = document.createElement("td");
    friendshipCell.textContent = getFriendship(adventurer.id);
    row.appendChild(friendshipCell);

    table.appendChild(row);
  });

  return table;
}

// 好みの表：名前／食材／濃さ／調理法／ｽﾀﾝｽ／種類／度数／香り／口当 の9列
// 見出しは2段で、食材〜ｽﾀﾝｽの上に「料理の好み」、種類〜口当の上に「酒の好み」を結合表示する。
// 軸名はスマホ幅に収まる短縮表記（ｽﾀﾝｽ・口当）。特殊な好みは来店カードの情報パネルでのみ表示する。
// list は表示する冒険者の配列（ページネーションで絞った分）
const ROSTER_PREF_AXIS_LABELS = {
  dish: { main: "食材", richness: "濃さ", cooking: "調理法", style: "ｽﾀﾝｽ" },
  drink: { type: "種類", alcohol: "度数", smell: "香り", mouthfeel: "口当" }
};

// 好みの表のセルで使う、値の1文字略称（この表専用。他の表示は正式名のまま）
const ROSTER_PREF_VALUE_ABBR = {
  dish: {
    main: { 肉: "肉", 魚: "魚", 穀物: "穀", 野菜: "野" },
    richness: { こってり: "こ", 濃いめ: "濃", 普通: "普", あっさり: "あ" },
    cooking: { 焼き物: "焼", 汁物: "汁", 煮込み: "煮", 生: "生" },
    style: { 豪快: "豪", 精緻: "精", 素朴: "素", 前衛的: "前" }
  },
  drink: {
    type: { 麦: "麦", 米: "米", 果実: "果", その他: "他" },
    alcohol: { 高: "高", 普通: "普", 低: "低", なし: "無" },
    smell: { 芳醇: "芳", 穏やか: "穏", 軽快: "軽", 繊細: "繊" },
    mouthfeel: { キレ: "キ", コク: "コ", ツヤ: "ツ", ピュア: "ピ" }
  }
};

function createRosterPrefTable(list) {
  const table = document.createElement("table");
  table.className = "roster-table roster-pref-table";

  // 列幅を固定し、スマホ幅でも横スクロールにならないようにする
  // （各軸セルに値2つを並べるため名前列を狭め、名前10%＋軸8列で残りを等分）
  const colgroup = document.createElement("colgroup");
  const nameCol = document.createElement("col");
  nameCol.style.width = "10%";
  colgroup.appendChild(nameCol);
  for (let i = 0; i < 8; i++) {
    const col = document.createElement("col");
    col.style.width = "11.25%";
    colgroup.appendChild(col);
  }
  table.appendChild(colgroup);

  const thead = document.createElement("thead");

  // 見出し1段目：名前（2行分）＋料理の好み（4列結合）＋酒の好み（4列結合）
  const groupHeader = document.createElement("tr");
  const nameHeader = document.createElement("th");
  nameHeader.rowSpan = 2;
  nameHeader.textContent = "名前";
  groupHeader.appendChild(nameHeader);
  PREF_CATEGORY_NAMES.forEach(function(category) {
    const th = document.createElement("th");
    th.colSpan = Object.keys(PREF_CATEGORIES[category].values).length;
    th.textContent = PREF_CATEGORIES[category].heading;
    groupHeader.appendChild(th);
  });
  thead.appendChild(groupHeader);

  // 見出し2段目：各軸名
  const axisHeader = document.createElement("tr");
  PREF_CATEGORY_NAMES.forEach(function(category) {
    Object.keys(PREF_CATEGORIES[category].values).forEach(function(key) {
      const th = document.createElement("th");
      th.textContent = ROSTER_PREF_AXIS_LABELS[category][key];
      axisHeader.appendChild(th);
    });
  });
  thead.appendChild(axisHeader);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  list.forEach(function(adventurer) {
    const row = createRosterRow(adventurer);
    row.appendChild(createRosterNameCell(adventurer));

    PREF_CATEGORY_NAMES.forEach(function(category) {
      Object.keys(PREF_CATEGORIES[category].values).forEach(function(key) {
        row.appendChild(createRosterPrefCell(adventurer, category, key));
      });
    });

    tbody.appendChild(row);
  });
  table.appendChild(tbody);

  return table;
}

// 好みの表の、軸1つ分のセルを作る
// 軸の全ての値をマスター順に2行（2×2）で出す。例（食材）：
//   肉5 魚3
//   穀-2 野1
// 値は1文字略称＋評価で、未判明の値は「肉？」のように略称＋「？」。
// 評価色クラスは値ごとに付ける（未判明は rating-unknown）。
function createRosterPrefCell(adventurer, category, key) {
  const info = PREF_CATEGORIES[category];
  const cell = document.createElement("td");
  const store = knowledge[adventurer.id]
    ? knowledge[adventurer.id][info.storeKey]
    : null;
  const entry = store ? store[key] : null;
  const abbr = ROSTER_PREF_VALUE_ABBR[category][key];

  // マスター順のまま、2値ずつ1行にする
  for (let i = 0; i < info.values[key].length; i += 2) {
    const line = document.createElement("div");
    line.className = "roster-pref-values";
    info.values[key].slice(i, i + 2).forEach(function(value) {
      const rating = entry ? entry[value] : null;
      const known = typeof rating === "number";
      const span = document.createElement("span");
      span.className =
        "roster-pref-value " + getRatingClass(known ? rating : null);
      span.textContent = (abbr[value] || value) + (known ? rating : "？");
      line.appendChild(span);
    });
    cell.appendChild(line);
  }

  return cell;
}
