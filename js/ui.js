// ===== このファイルについて =====
// 画面の表示まわり（記録、状態、冒険者の情報など）。

// 画面の内容が切り替わる遷移（フェーズ遷移・締めのステップ遷移など）で、
// 先頭に戻す。情報ビュー内のタブ切り替えやページ送りでは呼ばない
function scrollToTop() {
  if (typeof window !== "undefined" && window.scrollTo) {
    window.scrollTo(0, 0);
  }
}

// updateStatus でフェーズの変化を検知して先頭に戻すための、前回のフェーズ
var lastPhaseForScroll = null;

const LOG_MAX_LINES = 300; // 記録の保持行数の上限【仮置き】

function addLog(message) {
  const log = document.getElementById("log");
  if (!log) return;
  const lines = (log.textContent + "\n" + message).split("\n");
  log.textContent = lines.slice(-LOG_MAX_LINES).join("\n");
  // 最新行が見えるよう、記録欄の最下部へスクロールする
  log.scrollTop = log.scrollHeight;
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
    dispatchReport: "派遣の報告",
    morning: "朝の行動",
    cooking: "酒場で仕込み",
    market: "市場",
    commerce: "商会",
    plaza: "広場",
    backAlley: "裏路地",
    preparation: "営業準備",
    tavern: "酒場の営業"
  };

  document.getElementById("phase").textContent = phaseNames[phase];
  document.getElementById("dispatchReportSection").hidden =
    phase !== "dispatchReport";
  document.getElementById("morningSection").hidden = phase !== "morning";
  document.getElementById("cookingSection").hidden = phase !== "cooking";
  document.getElementById("marketSection").hidden = phase !== "market";
  document.getElementById("commerceSection").hidden = phase !== "commerce";
  document.getElementById("plazaSection").hidden = phase !== "plaza";
  document.getElementById("backAlleySection").hidden = phase !== "backAlley";
  document.getElementById("preparationSection").hidden =
    phase !== "preparation";
  document.getElementById("tavernSection").hidden = phase !== "tavern";

  // フェーズが変わったら（朝の行動→行き先→営業準備→営業→翌朝など）、
  // 画面の先頭に戻す。同じフェーズ内の更新では位置を保つ
  if (phase !== lastPhaseForScroll) {
    lastPhaseForScroll = phase;
    scrollToTop();
  }

  if (phase === "morning") {
    renderMorningActions();
  }

  // 調査進捗と派遣の記録（「調査状況」のビューに出す）
  renderDispatchStatus(document.getElementById("dispatchStatus"));
  renderDispatchHistory(document.getElementById("dispatchHistory"));

  // 店主への依頼（「調査状況」のビューに出す）と、今日の達成イベント
  renderShopRequests(document.getElementById("shopRequestsMorning"));
  renderShopRequestEvents();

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

  // 列幅を明示する（見出し列20％＋値の列で残りを等分）。
  // 度数のように値が5つある行でも、表の右枠からはみ出さないようにする
  const colgroup = document.createElement("colgroup");
  const labelCol = document.createElement("col");
  labelCol.style.width = "20%";
  colgroup.appendChild(labelCol);
  for (let i = 0; i < maxColumns; i++) {
    const col = document.createElement("col");
    col.style.width = 80 / maxColumns + "%";
    colgroup.appendChild(col);
  }
  table.appendChild(colgroup);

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
  if (field.key === expeditionStaminaField.key) {
    return ensureExpeditionStamina(adventurer);
  }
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

  if (field.key === expeditionStaminaField.key) {
    // スタミナは段階1で上限の帯名（低／中／高）、
    // 段階2で現在値／上限の正確な数字
    if (stage >= ABILITY_KNOWLEDGE_MAX_STAGE) {
      return getCurrentExpeditionStamina(adventurer) + "／" + value;
    }
    return getExpeditionStaminaTier(value).label;
  }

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
  rank.textContent = "ランク：" + (typeof getAdventurerRank === "function" ? getAdventurerRank(adventurer) : adventurer.rank);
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

  // スタミナ（派遣用パラメータ）と調査の実績
  const staminaLine = document.createElement("p");
  staminaLine.textContent =
    expeditionStaminaField.label +
    "：" +
    getFieldDisplay(adventurer, expeditionStaminaField);
  container.appendChild(staminaLine);

  const progress =
    state && isPlainObject(state.adventurerProgress)
      ? state.adventurerProgress[adventurer.id]
      : null;
  const totalSurvey = progress ? progress.totalSurvey || 0 : 0;
  const needed =
    typeof getRankUpSurveyNeeded === "function"
      ? getRankUpSurveyNeeded(adventurer)
      : null;
  const surveyLine = document.createElement("p");
  surveyLine.textContent =
    "累計調査度：" +
    totalSurvey +
    (needed !== null
      ? "（次のランクまであと" +
        Math.max(
          0,
          needed - (progress ? progress.surveySinceRankUp || 0 : 0)
        ) +
        "）"
      : "（最高ランク）");
  container.appendChild(surveyLine);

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

  // 料理の好み・飲み物の好み（表で表示）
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
  const visitorCount = getTodaysVisitorCount();
  document.getElementById("allTalkedMessage").textContent =
    visitorCount > 0
      ? "今日の冒険者" + visitorCount +
        "人への対応が終わりました。営業を終了できます。"
      : "今日は冒険者の来店がありませんでした。営業を終了できます。";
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
    progress.id = "visitorProgress" + index;
    progress.textContent = "冒険者";

    const heading = document.createElement("h3");
    heading.textContent = adventurer.name;

    // 種族は見出しの横に小さく添える（別行にするとカードが縦に伸び、
    // 会話ボタンが画面下に隠れるため。詳しい情報は下の折りたたみにある）
    const race = document.createElement("span");
    race.className = "race-inline";
    race.textContent = "（" + adventurer.race + "）";
    heading.appendChild(race);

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

    // 料理と飲み物への反応（来店時に tavern.js の showAdventurer が描く）
    const reaction = document.createElement("div");
    reaction.id = "reaction" + index;
    reaction.className = "dialogue";
    reaction.hidden = true;

    // 今日の対応の案内（1人につき1日1つだけ。調査派遣は全員の対応の後に
    // まとめて行う。文言の切り替えは tavern.js の
    // refreshAdventurerActionButtons が行う）
    const actionNote = document.createElement("p");
    actionNote.id = "actionNote" + index;
    actionNote.className = "action-note";
    actionNote.textContent =
      "今日の対応は、好みの会話・能力の会話・情報交換・雑談のうち1つだけです。";

    // 対応の4ボタン（好みの会話／能力の会話／情報交換／雑談）
    const actionButtons = document.createElement("div");
    actionButtons.className = "action-buttons";

    const makeActionButton = function(id, label, handler) {
      const actionButton = document.createElement("button");
      actionButton.id = id + index;
      actionButton.textContent = label;
      actionButton.hidden = true;
      actionButton.addEventListener("click", function() {
        handler(index);
      });
      actionButtons.appendChild(actionButton);
      return actionButton;
    };

    makeActionButton("prefTalkButton", "好みの会話", function(i) {
      talkTo(i, "pref");
    });
    makeActionButton("abilityTalkButton", "能力の会話", function(i) {
      talkTo(i, "ability");
    });
    makeActionButton("infoExchangeButton", "情報交換", function(i) {
      exchangeInfoWithAdventurer(i);
    });
    makeActionButton("chatButton", "雑談", function(i) {
      talkTo(i, "chat");
    });

    const dialogue = document.createElement("div");
    dialogue.id = "dialogue" + index;
    dialogue.className = "dialogue";
    dialogue.hidden = true;

    const nextButton = document.createElement("button");
    nextButton.id = "nextButton" + index;
    nextButton.className = "next-button";
    nextButton.textContent = "次の冒険者へ";
    nextButton.hidden = true;
    nextButton.addEventListener("click", function() {
      nextAdventurer(index);
    });
    // 「次の冒険者へ」も対応ボタンと同じ行（画面下に貼り付く帯）に入れる。
    // 会話文の下に置くと、スクロールしないと押せなくなるため
    actionButtons.appendChild(nextButton);

    card.appendChild(progress);
    card.appendChild(heading);
    card.appendChild(infoDetails);
    card.appendChild(reaction);
    card.appendChild(actionNote);
    card.appendChild(actionButtons);
    card.appendChild(dialogue);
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
  backAlley: "裏路地に来ています",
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

// 日が変わったら、アナウンスは貯め直す（goToNextDay / skipDay から呼ばれる）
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
    renderWorldInfo();
  }

  scrollToTop();
}

// ===== 調査状況ビューのタブ切り替え =====
// 調査進捗／派遣の記録／店主への依頼を同時に出すと縦に長くなるので、
// タブで1つだけ出す（表示の切り替えだけ。内容の描画は updateStatus が
// 各コンテナに対して常時行っている）。

var dispatchTab = "progress";

const DISPATCH_TAB_PANELS = {
  progress: "dispatchPanelProgress",
  history: "dispatchPanelHistory",
  shop: "dispatchPanelShop"
};

function showDispatchTab(tabName) {
  if (!DISPATCH_TAB_PANELS[tabName]) {
    tabName = "progress";
  }
  dispatchTab = tabName;

  Object.keys(DISPATCH_TAB_PANELS).forEach(function(name) {
    const el = document.getElementById(DISPATCH_TAB_PANELS[name]);
    if (el) {
      el.hidden = name !== tabName;
    }
  });

  document
    .querySelectorAll("#dispatchTabBar [data-dispatch-tab]")
    .forEach(function(button) {
      button.classList.toggle(
        "active",
        button.getAttribute("data-dispatch-tab") === tabName
      );
    });
}

// ===== 店の情報のビュー =====
// 店の規模（増築段階）と、所持している食材・調味料・飲み物・料理の一覧。
// 全部を同時に出すと縦に長くなるので、タブで1項目だけ出す。

// 店の情報のタブ（"scale"：規模・増築／"menu"：メニュー設定／
// "ingredients"：食材／"seasonings"：調味料／"drinks"：飲み物／
// "dishes"：料理／"decorations"：装飾品）
var shopInfoTab = "scale";

const SHOP_INFO_TABS = [
  { key: "scale", label: "規模・増築" },
  { key: "menu", label: "メニュー" },
  { key: "ingredients", label: "食材" },
  { key: "seasonings", label: "調味料" },
  { key: "drinks", label: "飲み物" },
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

  if (shopInfoTab === "menu") {
    buildShopMenuPanel(container);
  } else if (shopInfoTab === "ingredients") {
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

// メニュー設定の判断材料：判明している好みの傾向と、現在の足切り段階。
// 集計に使うのは knowledge に判明として入っている分だけ
// （未判明の好みは一切使わない・漏らさない）
function buildMenuJudgmentText() {
  const lines = ["判明している好みの傾向（判明分のみ）"];

  PREF_CATEGORY_NAMES.forEach(function(category) {
    const info = PREF_CATEGORIES[category];

    Object.keys(info.values).forEach(function(key) {
      const label =
        (category === "dish" ? "料理・" : "飲み物・") + info.labels[key];
      const isNumeric =
        category === "drink" && DRINK_NUMERIC_PREF_KEYS.includes(key);

      // 値ごとに、判明した人数・好評（評価4以上）・苦手（評価が負）を数える。
      // 数値項目は「理想値がその値だと判明した人数」を数える
      // （理想が判明すると全値の評価が入るため、評価5の値＝理想）
      const stats = info.values[key].map(function(value) {
        return { value: value, known: 0, likes: 0, dislikes: 0, ideals: 0 };
      });

      adventurers.forEach(function(adventurer) {
        const store =
          typeof knowledge !== "undefined" && knowledge[adventurer.id]
            ? knowledge[adventurer.id][info.storeKey]
            : null;
        const entry = store ? store[key] : null;
        if (!isPlainObject(entry)) return;

        stats.forEach(function(stat) {
          const rating = entry[stat.value];
          if (typeof rating !== "number") return;
          stat.known++;
          if (rating >= 4) stat.likes++;
          if (rating < 0) stat.dislikes++;
          if (rating === 5) stat.ideals++;
        });
      });

      const knownTotal = stats.reduce(function(sum, stat) {
        return sum + stat.known;
      }, 0);
      if (knownTotal === 0) {
        lines.push(label + "：まだ判明なし");
        return;
      }

      if (isNumeric) {
        const top = stats
          .filter(function(stat) {
            return stat.ideals > 0;
          })
          .sort(function(a, b) {
            return b.ideals - a.ideals;
          })[0];
        lines.push(
          label +
            "：" +
            (top
              ? "理想" + top.value + "が多い（" + top.ideals + "人判明）"
              : "判明分あり"),
        );
        return;
      }

      const parts = [];
      const liked = stats
        .filter(function(stat) {
          return stat.likes > 0;
        })
        .sort(function(a, b) {
          return b.likes - b.dislikes - (a.likes - a.dislikes);
        })[0];
      if (liked) {
        parts.push(
          "好評「" + liked.value + "」（好評" + liked.likes + "人）",
        );
      }
      const disliked = stats
        .filter(function(stat) {
          return stat.dislikes > 0;
        })
        .sort(function(a, b) {
          return b.dislikes - a.dislikes;
        })[0];
      if (disliked) {
        parts.push(
          "避けたい「" +
            disliked.value +
            "」（苦手" +
            disliked.dislikes +
            "人）",
        );
      }
      lines.push(
        label + "：" + (parts.length > 0 ? parts.join("、") : "判明分あり"),
      );
    });
  });

  // 特殊タグ（判明した大好き・苦手だけ）
  const tagStats = {};
  adventurers.forEach(function(adventurer) {
    const store =
      typeof knowledge !== "undefined" && knowledge[adventurer.id]
        ? knowledge[adventurer.id].specialPref
        : null;
    if (!store) return;
    ["love", "hate"].forEach(function(kind) {
      if (!isPlainObject(store[kind])) return;
      Object.keys(store[kind]).forEach(function(tag) {
        if (store[kind][tag] !== true) return;
        if (!tagStats[tag]) tagStats[tag] = { love: 0, hate: 0 };
        tagStats[tag][kind]++;
      });
    });
  });
  const tagParts = Object.keys(tagStats).map(function(tag) {
    const stat = tagStats[tag];
    const bits = [];
    if (stat.love > 0) bits.push("大好き" + stat.love + "人");
    if (stat.hate > 0) bits.push("苦手" + stat.hate + "人");
    return "「" + tag + "」" + bits.join("・");
  });
  if (tagParts.length > 0) {
    lines.push("特殊タグ：" + tagParts.join("、"));
  }

  // 現在の足切り段階と、次段階の評判（config の表から作る）
  function cutoffLine(label, table, currentCount) {
    const next = table
      .filter(function(entry) {
        return entry.minReputation > reputation;
      })
      .sort(function(a, b) {
        return a.minReputation - b.minReputation;
      })[0];
    return (
      label +
      "の足切り：現在" +
      currentCount +
      "項目" +
      (next
        ? "（評判" + next.minReputation + "で" + next.count + "項目）"
        : "（最大段階）")
    );
  }
  lines.push(
    cutoffLine(
      "料理",
      DISH_CUTOFF_COUNT_BY_REPUTATION,
      getDishCutoffCount(reputation),
    ) +
      "／" +
      cutoffLine(
        "飲み物",
        DRINK_CUTOFF_COUNT_BY_REPUTATION,
        getDrinkCutoffCount(reputation),
      ),
  );

  return lines.join("\n");
}

// 「メニュー」タブ：メニュー料理と、出す飲み物の設定
// （2026-12-20 に営業準備画面から移設。いつでも変更でき、
//   営業準備で「このメニューで営業を開始する」を押した時点の
//   設定がその日のメニューとして確定する。営業中に変更しても
//   その日の営業には影響せず、次回の営業開始から反映される）
// 選択UIそのものは dishes.js の renderDishSelect と
// tavern.js の renderDrinkSelect が、ここに作る欄へ描く
function buildShopMenuPanel(container) {
  const menuHeading = document.createElement("h3");
  menuHeading.textContent = "メニュー設定";
  container.appendChild(menuHeading);

  const note = document.createElement("p");
  note.textContent =
    "メニュー料理と、出す飲み物はここでいつでも変更できます。" +
    "営業準備で「このメニューで営業を開始する」を押した時点の設定で" +
    "その日は営業し、営業中の変更は次回の営業開始から反映されます。";
  container.appendChild(note);

  // 判断材料（判明している好みの傾向と足切り段階）を上部に出す
  const judgmentBox = document.createElement("div");
  judgmentBox.id = "menuJudgmentBox";
  judgmentBox.className = "info-box";
  judgmentBox.textContent = buildMenuJudgmentText();
  container.appendChild(judgmentBox);

  const dishHeading = document.createElement("h4");
  dishHeading.textContent = "メニュー料理";
  container.appendChild(dishHeading);

  const dishNote = document.createElement("p");
  dishNote.id = "dishSelectNote";
  container.appendChild(dishNote);

  const dishBox = document.createElement("div");
  dishBox.id = "dishSelectBox";
  container.appendChild(dishBox);

  const dishDetail = document.createElement("div");
  dishDetail.id = "dishDetail";
  dishDetail.className = "info-box";
  container.appendChild(dishDetail);

  const drinkHeading = document.createElement("h4");
  drinkHeading.textContent = "出す飲み物";
  container.appendChild(drinkHeading);

  const drinkNote = document.createElement("p");
  drinkNote.id = "drinkSelectNote";
  container.appendChild(drinkNote);

  const drinkBox = document.createElement("div");
  drinkBox.id = "drinkSelectBox";
  container.appendChild(drinkBox);

  const ownedDrinkHeading = document.createElement("h4");
  ownedDrinkHeading.textContent = "持っている飲み物";
  container.appendChild(ownedDrinkHeading);

  const drinkDetail = document.createElement("div");
  drinkDetail.id = "drinkDetail";
  drinkDetail.className = "info-box";
  container.appendChild(drinkDetail);

  renderDishSelect();
  updateMenuPreview();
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

// 「飲み物」タブの原料フィルタ（"" は全部。レア度の高い順が既定）
var shopDrinkTypeFilter = "";

// 「飲み物」タブ：所持している飲み物（レア度順、原料で絞り込み可）
function buildShopDrinksPanel(container) {
  const ownedDrinks = getOwnedDrinks();

  const drinkHeading = document.createElement("h3");
  drinkHeading.textContent =
    "飲み物（" + ownedDrinks.length + " / " + drinks.length + "種）";
  container.appendChild(drinkHeading);

  const filterLabel = document.createElement("label");
  filterLabel.textContent = "原料で絞り込み：";
  const filter = document.createElement("select");
  [{ value: "", label: "全部" }].concat(
    getDrinkTypes().map(function (type) {
      return { value: type, label: type };
    })
  ).forEach(function (option) {
    const el = document.createElement("option");
    el.value = option.value;
    el.textContent = option.label;
    filter.appendChild(el);
  });
  filter.value = shopDrinkTypeFilter;
  filter.addEventListener("change", function () {
    shopDrinkTypeFilter = filter.value;
    renderShopInfo();
  });
  filterLabel.appendChild(filter);
  container.appendChild(filterLabel);

  const shown = ownedDrinks
    .filter(function (drink) {
      return !shopDrinkTypeFilter || drink.type === shopDrinkTypeFilter;
    })
    .sort(function (a, b) {
      return b.rarity - a.rarity || a.name.localeCompare(b.name, "ja");
    });

  container.appendChild(
    createShopInfoBox(
      shown.length > 0
        ? shown.map(function(drink) {
            return (
              "・" +
              drink.name +
              "（" + drink.type +
              "／レア度" + drink.rarity +
              "・利益" + drink.profit + " G／" +
              drinkParamsToText(drink) +
              "／提供" + (drink.servedCount || 0) + "杯）"
            );
          })
        : ["（該当する飲み物がありません）"]
    )
  );
}

// 「料理」タブの主材フィルタ（"" は全部。レア度の高い順が既定）
var shopDishMainFilter = "";

// 「料理」タブ：所持している料理（レア度順、主材で絞り込み可）
function buildShopDishesPanel(container) {
  const ownedDishes = getOwnedDishes();

  const dishHeading = document.createElement("h3");
  dishHeading.textContent = "料理（" + ownedDishes.length + "品）";
  container.appendChild(dishHeading);

  const filterLabel = document.createElement("label");
  filterLabel.textContent = "主材で絞り込み：";
  const filter = document.createElement("select");
  [{ value: "", label: "全部" }].concat(
    validDishValues.main.map(function (main) {
      return { value: main, label: main };
    })
  ).forEach(function (option) {
    const el = document.createElement("option");
    el.value = option.value;
    el.textContent = option.label;
    filter.appendChild(el);
  });
  filter.value = shopDishMainFilter;
  filter.addEventListener("change", function () {
    shopDishMainFilter = filter.value;
    renderShopInfo();
  });
  filterLabel.appendChild(filter);
  container.appendChild(filterLabel);

  const shown = ownedDishes
    .filter(function (dish) {
      return !shopDishMainFilter || dish.main === shopDishMainFilter;
    })
    .sort(function (a, b) {
      return (
        getDishRarity(b) - getDishRarity(a) ||
        a.name.localeCompare(b.name, "ja")
      );
    });

  container.appendChild(
    createShopInfoBox(
      shown.length > 0
        ? shown.map(function (dish) {
            let line =
              "・" + dish.name +
              "（主材：" + dish.main +
              "／レア度" + getDishRarity(dish) +
              "・利益" + getDishProfit(dish) + " G・" +
              dishParamsToText(dish) + "）";
            if (Array.isArray(dish.tags) && dish.tags.length > 0) {
              line += "　タグ：" + dish.tags.join("、");
            }
            return line;
          })
        : ["（該当する料理がありません）"]
    )
  );
}

// ===== 冒険者の情報のビュー =====
// ロスターを表で一覧する（営業中の来客カードとは別の一覧）。
// 全員分は縦に長いので、ROSTER_PAGE_SIZE 人ずつのページネーションにする。
// 表の上に「能力」「料理の好み」「飲み物の好み」の切替ボタンを置き、
// どれか1つの表だけを出す（好みを料理／飲み物に分けて字を大きくするため）。
// 判明率・性格の種類・一人称は、この表には出さない
// （来客カード側の情報パネル renderAdventurerInfo には従来どおり出す）。

// 冒険者表の表示モード
// （"ability"：能力／"dish"：料理の好み／"drink"：飲み物の好み）
var rosterTableMode = "ability";

// 冒険者表のページ（0始まり）。全員分を同時に出すと縦に長くなるので、
// ROSTER_PAGE_SIZE 人ずつに分けて出す
var rosterPage = 0;
const ROSTER_PAGE_SIZE = 10;

// 名前プルダウンで選んだ冒険者のid（未選択は null）。
// 選ぶとその人が載っているページへ跳び、行をハイライトする。
// 選択はページ送り・表示の切替でも保持し、
// その人が載っていないページではハイライトだけが出ない。
var rosterSelectedAdventurerId = null;

// 能力表のソート状態（未ソートは null）。
// { key: 列のキー, direction: "desc"（降順）か "asc"（昇順） }
// 列見出しをタップするたびに 降順 → 昇順 → 解除 と切り替わる。
// 好みの表にはソートを付けず、好み表へ切り替えて戻っても状態は保持する。
var rosterAbilitySort = null;

// 能力表の列の定義（キーと見出し）。
// キーはソートの対象を表す（能力・志向はフィールドのキーそのまま）
function getRosterAbilityColumns() {
  return [{ key: "name", label: "名前" }, { key: "rank", label: "ランク" }]
    .concat(
      abilityFields.map(function(field) {
        return { key: field.key, label: field.label };
      })
    )
    .concat([
      { key: expeditionStaminaField.key, label: expeditionStaminaField.label },
      { key: "bravery", label: "行動志向" },
      { key: "judgment", label: "判断志向" },
      { key: "friendship", label: "友好度" }
    ]);
}

// ソートに使う値。判明している情報だけで決め、真の値を漏らさない。
// 未判明（表示が「？」）は null を返し、ソート対象外として末尾に置く。
function getRosterSortValue(adventurer, key) {
  if (key === "name") {
    return adventurer.name;
  }
  if (key === "rank") {
    // 表に出ているランクで並べる（S が一番上）
    const index = validRanks.indexOf(typeof getAdventurerRank === "function" ? getAdventurerRank(adventurer) : adventurer.rank);
    return index < 0 ? null : validRanks.length - index;
  }
  if (key === "friendship") {
    return getFriendship(adventurer.id);
  }

  const entry = knowledge[adventurer.id];
  const stage = entry ? entry[key] || 0 : 0;
  if (stage === 0) {
    return null;
  }

  const field = abilityFields
    .concat([expeditionStaminaField], personalityFields)
    .find(function(f) {
      return f.key === key;
    });
  const value = getFieldValue(adventurer, field);

  if (key === expeditionStaminaField.key) {
    // 正確値まで判明していればその数値。帯だけ判明しているときは
    // その帯の中央値で代表させる（低=75、中=100、高=125）
    if (stage >= ABILITY_KNOWLEDGE_MAX_STAGE) {
      return value;
    }
    const tierIndex = DISPATCH_STAMINA_TIERS.indexOf(
      getExpeditionStaminaTier(value)
    );
    return [75, 100, 125][tierIndex];
  }

  if (key in adventurer.abilities) {
    // 正確値まで判明していればその数値。
    // 段階名（低／中／高）だけ判明しているときは、その段階の中央値で代表させる
    // （低=2、中=5、高=8.5。段階の順序は保たれ、正確値判明者とも自然に混ざる）
    if (stage >= ABILITY_KNOWLEDGE_MAX_STAGE) {
      return value;
    }
    const tierIndex = ABILITY_TIERS.indexOf(getAbilityTier(value));
    return [2, 5, 8.5][tierIndex];
  }

  // 志向は勇敢／直感を上、慎重／熟考を下とする。
  // 実際は1回で確定する（段階3）ので通常は正確な値の順序になるが、
  // 部分判明の段階が残っていた場合は、表示される傾向の範囲の中央で代表させる
  // （例：段階1の「勇敢〜普通の傾向」は勇敢と普通の間）。
  const order =
    key === "bravery"
      ? { brave: 2, normal: 1, cautious: 0 }
      : { intuition: 2, normal: 1, deliberation: 0 };
  const score = order[value];
  if (stage === 1 && score !== 1) {
    return score > 1 ? 1.5 : 0.5;
  }
  return score;
}

// 今の表示モードでの冒険者の並び順。
// 能力表でソート中は判明者だけを並べ替え、未判明者は末尾にロスター順で置く
// （昇順・降順どちらでも未判明は末尾）。同点もロスター順を保つ。
// 好みの表は常にロスター順。
function getRosterDisplayOrder() {
  if (rosterTableMode !== "ability" || !rosterAbilitySort) {
    return adventurers.slice();
  }

  const key = rosterAbilitySort.key;
  const sign = rosterAbilitySort.direction === "desc" ? -1 : 1;
  const known = [];
  const unknown = [];

  adventurers.forEach(function(adventurer, index) {
    const value = getRosterSortValue(adventurer, key);
    const entry = { adventurer: adventurer, index: index, value: value };
    if (value === null) {
      unknown.push(entry);
    } else {
      known.push(entry);
    }
  });

  known.sort(function(a, b) {
    const diff =
      typeof a.value === "string"
        ? a.value.localeCompare(b.value, "ja")
        : a.value - b.value;
    return diff !== 0 ? sign * diff : a.index - b.index;
  });

  return known.concat(unknown).map(function(entry) {
    return entry.adventurer;
  });
}

// 冒険者が載っているページ（今の表示の並び順の位置から求める）。いなければ -1
function getRosterPageOf(adventurerId) {
  const index = getRosterDisplayOrder().findIndex(function(adventurer) {
    return adventurer.id === adventurerId;
  });
  return index < 0 ? -1 : Math.floor(index / ROSTER_PAGE_SIZE);
}

// 名前プルダウン（五十音順）。選ぶと該当ページへ跳ぶジャンプ専用で、
// 表の並び順自体は変えない（能力表のソート中はソート後の並びでページを求める）。
// 派遣で不在の冒険者も含める。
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
      label += "（" + (typeof getAdventurerRank === "function" ? getAdventurerRank(adventurer) : adventurer.rank) + "・" + adventurer.race + "）";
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

  // 切替ボタン（能力／料理の好み／飲み物の好み）と名前プルダウン。
  // 切り替えたら先頭ページに戻すが、名前選択中はその人のページに留まる
  // （能力と好みを見比べられるように）
  const toggleBar = document.createElement("div");
  toggleBar.className = "roster-toggle-bar";

  [
    { mode: "ability", label: "能力" },
    { mode: "dish", label: "料理の好み" },
    { mode: "drink", label: "飲み物の好み" }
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

  // ソートは全冒険者に対して行ってから、ページで切る
  const pageItems = getRosterDisplayOrder().slice(
    rosterPage * ROSTER_PAGE_SIZE,
    rosterPage * ROSTER_PAGE_SIZE + ROSTER_PAGE_SIZE
  );

  container.appendChild(
    rosterTableMode === "ability"
      ? createRosterAbilityTable(pageItems)
      : createRosterPrefTable(pageItems, rosterTableMode)
  );

  if (rosterTableMode !== "ability") {
    container.appendChild(createRosterPrefLegend(rosterTableMode));
  }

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

// 表の名前セル（派遣で不在の冒険者は、名前の横に印を付ける）
function createRosterNameCell(adventurer) {
  const cell = document.createElement("td");
  cell.className = "roster-name";
  let suffix = "";
  if (
    state &&
    isPlainObject(state.adventurerProgress) &&
    state.adventurerProgress[adventurer.id] &&
    state.adventurerProgress[adventurer.id].awayUntilDay >= day
  ) {
    const returnIn =
      state.adventurerProgress[adventurer.id].awayUntilDay - day + 1;
    suffix = "（派遣中・あと" + returnIn + "日で来店）";
  }
  cell.textContent = adventurer.name + suffix;
  return cell;
}

// 能力の表：名前／ランク／能力4種／スタミナ／行動志向／判断志向／友好度
// 能力と志向の表示は、判明段階に応じた既存の表示（getFieldDisplay）を使う。
// 列見出しをタップするとその項目でソートし、
// 降順（▼）→ 昇順（▲）→ 解除（ロスター順）と切り替わる。
// 別の列をタップしたら、その列の降順から始める。
// list は表示する冒険者の配列（ソート後にページネーションで絞った分）
function createRosterAbilityTable(list) {
  const table = document.createElement("table");
  table.className = "roster-table roster-ability-table";

  const header = document.createElement("tr");
  getRosterAbilityColumns().forEach(function(column) {
    const th = document.createElement("th");
    th.className = "roster-sortable";
    th.dataset.sortKey = column.key;
    const active =
      rosterAbilitySort && rosterAbilitySort.key === column.key;
    th.textContent =
      column.label +
      (active
        ? rosterAbilitySort.direction === "desc"
          ? " ▼"
          : " ▲"
        : "");
    if (active) {
      th.classList.add("roster-sort-active");
      th.setAttribute(
        "aria-sort",
        rosterAbilitySort.direction === "desc" ? "descending" : "ascending"
      );
    }
    th.addEventListener("click", function() {
      if (!rosterAbilitySort || rosterAbilitySort.key !== column.key) {
        rosterAbilitySort = { key: column.key, direction: "desc" };
      } else if (rosterAbilitySort.direction === "desc") {
        rosterAbilitySort = { key: column.key, direction: "asc" };
      } else {
        rosterAbilitySort = null;
      }
      // 名前選択中はその人のページに留まり、未選択なら先頭ページへ
      const selectedPage = rosterSelectedAdventurerId
        ? getRosterPageOf(rosterSelectedAdventurerId)
        : -1;
      rosterPage = selectedPage >= 0 ? selectedPage : 0;
      renderAdventurerRoster();
    });
    header.appendChild(th);
  });
  table.appendChild(header);

  list.forEach(function(adventurer) {
    const row = createRosterRow(adventurer);
    row.appendChild(createRosterNameCell(adventurer));

    const rankCell = document.createElement("td");
    rankCell.textContent =
      typeof getAdventurerRank === "function"
        ? getAdventurerRank(adventurer)
        : adventurer.rank;
    row.appendChild(rankCell);

    abilityFields.forEach(function(field) {
      const cell = document.createElement("td");
      cell.textContent = getFieldDisplay(adventurer, field);
      row.appendChild(cell);
    });

    const staminaCell = document.createElement("td");
    staminaCell.textContent = getFieldDisplay(
      adventurer,
      expeditionStaminaField
    );
    row.appendChild(staminaCell);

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

// 好みの表：料理（名前／食材／濃さ／調理法／ｽﾀﾝｽ）と
// 飲み物（名前／種類／度数／香り／口当）を別々の5列表にする。
// ボタン名が「料理の好み／飲み物の好み」なので、見出しは軸名の1段だけ。
// 軸名は短縮表記（ｽﾀﾝｽ・口当）。特殊な好みは来店カードの情報パネルでのみ表示する。
// list は表示する冒険者の配列（ページネーションで絞った分）、
// category は "dish"（料理）か "drink"（飲み物）
const ROSTER_PREF_AXIS_LABELS = {
  dish: { main: "食材", richness: "濃さ", cooking: "調理法", style: "ｽﾀﾝｽ" },
  drink: { type: "原料", alcohol: "度数", smell: "香り", mouthfeel: "口当" }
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
    alcohol: { 1: "1", 2: "2", 3: "3", 4: "4", 5: "5" },
    smell: { 1: "1", 2: "2", 3: "3", 4: "4" },
    mouthfeel: { 1: "1", 2: "2", 3: "3", 4: "4" }
  }
};

function createRosterPrefTable(list, category) {
  const table = document.createElement("table");
  table.className = "roster-table roster-pref-table";
  const axisKeys = Object.keys(PREF_CATEGORIES[category].values);

  // 列幅を固定し、スマホ幅でも横スクロールにならないようにする
  // （名前24%＋軸4列×19%）
  const colgroup = document.createElement("colgroup");
  const nameCol = document.createElement("col");
  nameCol.style.width = "24%";
  colgroup.appendChild(nameCol);
  axisKeys.forEach(function() {
    const col = document.createElement("col");
    col.style.width = "19%";
    colgroup.appendChild(col);
  });
  table.appendChild(colgroup);

  const thead = document.createElement("thead");
  const header = document.createElement("tr");
  const nameHeader = document.createElement("th");
  nameHeader.textContent = "名前";
  header.appendChild(nameHeader);
  axisKeys.forEach(function(key) {
    const th = document.createElement("th");
    th.textContent = ROSTER_PREF_AXIS_LABELS[category][key];
    header.appendChild(th);
  });
  thead.appendChild(header);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  list.forEach(function(adventurer) {
    const row = createRosterRow(adventurer);
    row.appendChild(createRosterNameCell(adventurer));

    axisKeys.forEach(function(key) {
      row.appendChild(createRosterPrefCell(adventurer, category, key));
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
      span.textContent = (abbr[value] || value) + "：" + (known ? rating : "？");
      line.appendChild(span);
    });
    cell.appendChild(line);
  }

  return cell;
}

// 好み表の凡例：1文字略称の正式名と、評価点の見方
function createRosterPrefLegend(category) {
  const legend = document.createElement("p");
  legend.className = "pref-legend";
  const parts = [];
  Object.keys(ROSTER_PREF_VALUE_ABBR[category]).forEach(function (key) {
    const abbr = ROSTER_PREF_VALUE_ABBR[category][key];
    const pairs = Object.keys(abbr)
      .filter(function (value) { return abbr[value] !== value; })
      .map(function (value) { return abbr[value] + "＝" + value; });
    if (pairs.length > 0) {
      parts.push(ROSTER_PREF_AXIS_LABELS[category][key] + "：" + pairs.join("、"));
    }
  });
  legend.textContent =
    "略称　" + parts.join("　") +
    "　／　数字は評価点（5：大好き　4：好き　3：普通　-1：苦手　-2：大嫌い　？：未判明）";
  return legend;
}
