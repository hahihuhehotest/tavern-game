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
    preparation: "営業準備",
    tavern: "酒場の営業"
  };

  document.getElementById("phase").textContent = phaseNames[phase];
  document.getElementById("morningSection").hidden = phase !== "morning";
  document.getElementById("cookingSection").hidden = phase !== "cooking";
  document.getElementById("marketSection").hidden = phase !== "market";
  document.getElementById("commerceSection").hidden = phase !== "commerce";
  document.getElementById("preparationSection").hidden =
    phase !== "preparation";
  document.getElementById("tavernSection").hidden = phase !== "tavern";

  if (phase === "morning") {
    renderMorningActions();
  }

  // 依頼一覧（朝の行動と営業準備の画面に出す）
  renderQuestStock(document.getElementById("questStockMorning"));
  renderQuestStock(document.getElementById("questStockPrep"));

  // 進行中の依頼（朝の行動と営業準備の画面に出す）
  renderActiveQuests(document.getElementById("activeQuestsMorning"));
  renderActiveQuests(document.getElementById("activeQuestsPrep"));

  // 店主への依頼（朝の行動と営業準備の画面に出す）と、今日の達成イベント
  renderShopRequests(document.getElementById("shopRequestsMorning"));
  renderShopRequests(document.getElementById("shopRequestsPrep"));
  renderShopRequestEvents();

  // 冒険中の中間イベントの「その頃」シーン（営業準備の画面に出す）
  renderRoadEventScenes();

  // 地域情報（開いたままのものがあれば、最新の内容で描き直す）
  refreshOpenRegionInfos();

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

// 段階1・2のときの能力値の範囲表示。
// 範囲の開始位置は「冒険者ID＋能力キー＋段階＋真値」から決定的に決める。
// 以前は描き直しのたびに乱数で決め直していたため、同じ段階でも
// 表示範囲が変わってしまうことがあった（例：「5〜7」→「4〜6」）。
// 幅は段階仕様どおり（段階1＝4、段階2＝3）で、真値を含み、1〜10に収まる。
function getAbilityRange(adventurer, field, value, stage) {
  if (stage >= 3) {
    return String(value);
  }

  const width = stage === 1 ? 4 : 3;
  const minStart = Math.max(1, value - width + 1);
  const maxStart = Math.min(value, 11 - width);

  const seedText =
    adventurer.id + "|" + field.key + "|" + stage + "|" + value;
  let hash = 0;
  for (let i = 0; i < seedText.length; i++) {
    hash = (hash * 31 + seedText.charCodeAt(i)) >>> 0;
  }

  const lower = minStart + (hash % (maxStart - minStart + 1));

  return lower + "〜" + (lower + width - 1);
}

function getPersonalityHint(value, field, stage) {
  const isBravery = field.key === "bravery";

  if (stage >= 3) {
    return field.values[value] + "（確定）";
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
    return "不明";
  }

  const value = getFieldValue(adventurer, field);

  if (field.key in adventurer.abilities) {
    return getAbilityRange(adventurer, field, value, stage);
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
    (personalityType !== null ? personalityType : "不明") +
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

    const infoHeading = document.createElement("h4");
    infoHeading.textContent = "冒険者の情報";

    const info = document.createElement("div");
    info.className = "info-box";
    info.id = "info" + index;
    renderAdventurerInfo(adventurer, info);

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
    card.appendChild(infoHeading);
    card.appendChild(info);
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

  document.getElementById("allTalkedMessage").textContent =
    "今日の冒険者" + adventurers.length +
    "人への対応が終わりました。営業を終了できます。";
}