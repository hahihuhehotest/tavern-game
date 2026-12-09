// ===== このファイルについて =====
// 地方・情報度・調査度・開拓度（依頼システム第4段階）。
//
// 地方（東・西・南・北・中央）ごとに、次の値を 0〜100 で持つ（state.regionProgress）：
//   info  ：情報度（その地方全体の理解度）
//   road  ：調査度（街道）
//   places：調査度（場所ごと。data/regions.json の場所の並びと同じ順）
//   large ：調査度（大型モンスター）
//   dragon：調査度（竜）
// 開拓度 ＝（info ＋ road ＋ places の合計 ＋ large ＋ dragon）÷（要素数 × 100）× 100％
// （今のデータでは要素数 7＝情報度1＋街道1＋場所3＋大型1＋竜1 なので、最大は 700）
//
// 値が増える出どころは3つ：
//   ① 依頼の解決と中間イベント（quests.js から呼ばれる）
//   ② 酒場での会話の選択肢「情報を交換する」（冒険者ごと1日1回）
//   ③ 朝の行動（市場の買い物の噂話／商会の「情報を買う」）
// 時間経過による低下はなし。開拓度による解禁もまだ入れていない。
// 表示は「地域情報を見る」ボタンを押したときだけ（朝の行動と営業準備）。

// ===== 地方のマスターデータ（data/regions.json）=====

// その地方のマスターデータを返す（なければ null）
function getRegionData(area) {
  if (!Array.isArray(regionsData)) return null;

  return (
    regionsData.find(function (region) {
      return region.area === area;
    }) || null
  );
}

// 地方の一覧を返す（マスターの並び順。読み込めていないときは依頼の地方一覧で代用）
function getRegionAreas() {
  if (Array.isArray(regionsData) && regionsData.length > 0) {
    return regionsData.map(function (region) {
      return region.area;
    });
  }

  return QUEST_AREAS.slice();
}

// その地方の場所の数を返す（マスターが無ければ 3）
function getRegionPlaceCount(area) {
  const region = getRegionData(area);
  return region ? region.places.length : 3;
}

// その地方の場所の名前を返す（番号は 0 から。無ければ「場所」）
function getRegionPlaceName(area, placeIndex) {
  const region = getRegionData(area);
  if (region && typeof region.places[placeIndex] === "string") {
    return region.places[placeIndex];
  }
  return "場所" + (placeIndex + 1);
}

// ===== 進み具合の作成・整形 =====

// 値1つを、0〜100 の整数に収める（数字でなければ 0）
function clampRegionValue(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.floor(value)));
}

// 地方1つぶんの、最初の進み具合を作る
function createDefaultRegionProgress(area) {
  const places = [];
  for (let i = 0; i < getRegionPlaceCount(area); i++) {
    places.push(0);
  }

  return { info: 0, road: 0, places: places, large: 0, dragon: 0 };
}

// 全地方ぶんの、最初の進み具合を作る
function createAllRegionProgress() {
  const result = {};

  getRegionAreas().forEach(function (area) {
    result[area] = createDefaultRegionProgress(area);
  });

  return result;
}

// 保存データの regionProgress を整える（state.js の normalizeState から呼ばれる）
// 無い地方は初期値で作り、値は 0〜100 に収め、場所の数はマスターに合わせる
function normalizeRegionProgress(raw) {
  const result = {};
  const savedAll = isPlainObject(raw) ? raw : {};

  getRegionAreas().forEach(function (area) {
    const progress = createDefaultRegionProgress(area);
    const saved = isPlainObject(savedAll[area]) ? savedAll[area] : null;

    if (saved) {
      progress.info = clampRegionValue(saved.info);
      progress.road = clampRegionValue(saved.road);
      progress.large = clampRegionValue(saved.large);
      progress.dragon = clampRegionValue(saved.dragon);

      if (Array.isArray(saved.places)) {
        for (let i = 0; i < progress.places.length; i++) {
          progress.places[i] = clampRegionValue(saved.places[i]);
        }
      }
    }

    result[area] = progress;
  });

  return result;
}

// ===== 進み具合の読み書き =====

// その地方の進み具合を返す（state に無ければ初期値で作って入れる）
function getRegionProgress(area) {
  if (!state) return createDefaultRegionProgress(area);

  if (!isPlainObject(state.regionProgress)) {
    state.regionProgress = {};
  }

  if (!isPlainObject(state.regionProgress[area])) {
    state.regionProgress[area] = createDefaultRegionProgress(area);
  }

  return state.regionProgress[area];
}

// その地方の情報・調査を増やす
// gains：{ info, road, place, large, dragon }（無い項目は 0 として扱う）
// place は「場所のうちランダムな1つ」にだけ加わる（場所ごとに均等ではない）
// 戻り値：{ placeIndex, placeName }（place を加えた場所。加えなければ placeIndex は -1）
function addRegionInfo(area, gains) {
  const result = { placeIndex: -1, placeName: null };
  if (!gains) return result;

  const progress = getRegionProgress(area);

  progress.info = clampRegionValue(progress.info + (gains.info || 0));
  progress.road = clampRegionValue(progress.road + (gains.road || 0));
  progress.large = clampRegionValue(progress.large + (gains.large || 0));
  progress.dragon = clampRegionValue(progress.dragon + (gains.dragon || 0));

  if (gains.place) {
    const placeIndex = Math.floor(Math.random() * progress.places.length);
    progress.places[placeIndex] = clampRegionValue(
      progress.places[placeIndex] + gains.place,
    );
    result.placeIndex = placeIndex;
    result.placeName = getRegionPlaceName(area, placeIndex);
  }

  if (typeof saveGame === "function") saveGame();

  return result;
}

// 増えた内容を、短い文章にする（0 の項目は出さない）
// 例：「情報度+2、街道+3、場所「朝露の森」+4、大型「大岩熊」+5」
function formatRegionGainParts(area, gains, placeName) {
  if (!gains) return "";

  const region = getRegionData(area);
  const parts = [];

  if (gains.info) parts.push("情報度+" + gains.info);
  if (gains.road) parts.push("街道+" + gains.road);
  if (gains.place) {
    parts.push(
      "場所" + (placeName ? "「" + placeName + "」" : "") + "+" + gains.place,
    );
  }
  if (gains.large) {
    parts.push(
      "大型" + (region ? "「" + region.largeMonster + "」" : "") + "+" + gains.large,
    );
  }
  if (gains.dragon) {
    parts.push(
      "竜" + (region ? "「" + region.dragon + "」" : "") + "+" + gains.dragon,
    );
  }

  return parts.join("、");
}

// その地方の開拓度（％）を返す
// （情報度＋調査度の合計）÷（要素数×100）×100 を四捨五入する
function getDevelopmentRate(area) {
  const progress = getRegionProgress(area);

  const values = [progress.info, progress.road]
    .concat(progress.places)
    .concat([progress.large, progress.dragon]);

  const sum = values.reduce(function (total, value) {
    return total + value;
  }, 0);

  return Math.round((sum / (values.length * 100)) * 100);
}

// ===== 出どころ①：依頼（quests.js から呼ばれる）=====

// 依頼の解決時に、その地方の情報・調査を増やす
// result は "great"（大成功）／"success"（成功）／"failed"（未達成）
function applyQuestResolutionRegionGains(quest, result) {
  if (!quest || !quest.tags || !quest.tags.area) return;

  const area = quest.tags.area;

  const base =
    result === "great"
      ? REGION_GAIN_QUEST_GREAT
      : result === "success"
        ? REGION_GAIN_QUEST_SUCCESS
        : REGION_GAIN_QUEST_FAILED;

  const gains = { info: base.info, road: base.road, place: base.place };

  // 対象が大型モンスター・竜の依頼は、その対象の調査も増える
  const targetGain =
    result === "failed" ? REGION_GAIN_TARGET_FAILED : REGION_GAIN_TARGET_SUCCESS;
  if (quest.tags.target === "大型") gains.large = targetGain;
  if (quest.tags.target === "竜") gains.dragon = targetGain;

  // 「調査」分類の依頼は、情報度が追加で増える
  if (quest.category === "調査") {
    gains.info += REGION_GAIN_SURVEY_INFO_BONUS;
  }

  const applied = addRegionInfo(area, gains);

  addLog(
    day +
      "日目：依頼の成果で、" +
      area +
      "の情報が集まった（" +
      formatRegionGainParts(area, gains, applied.placeName) +
      "）。",
  );
}

// 依頼の中間イベントで、その地方の調査を少し増やす
// 戻り値は、記録の文章に付け足す短い文（増えなければ空）
function applyQuestEventRegionGains(quest, outcome) {
  if (!quest || !quest.tags || !quest.tags.area) return "";

  const area = quest.tags.area;
  const gains = { road: outcome.points };

  if (outcome.result === "success" || outcome.result === "great") {
    gains.place = REGION_GAIN_EVENT_PLACE;
  }

  if (outcome.result === "great") {
    if (quest.tags.target === "大型") gains.large = REGION_GAIN_EVENT_TARGET;
    if (quest.tags.target === "竜") gains.dragon = REGION_GAIN_EVENT_TARGET;
  }

  const applied = addRegionInfo(area, gains);
  const parts = formatRegionGainParts(area, gains, applied.placeName);

  return parts ? area + "の調査が進んだ（" + parts + "）" : "";
}

// ===== 出どころ②：酒場での情報交換 =====
// 冒険者ごとに1日1回まで（その日だけの記録。保存しない）。
// 2026-12-08 の「やりとり3択化」以降は、1日1アクションの消費に吸収されている
// （tavern.js の todaysActionsUsed。"exchange" として消費する）。

var todaysInfoExchanges = {};

function resetTodaysInfoExchanges() {
  todaysInfoExchanges = {};
}

// 情報交換のエリアを表示する
// （今日すでに交換した相手と、今日のやりとりを他で使った相手と、
//   機嫌が悪い相手はボタンを押せなくする）
function renderInfoExchange(index) {
  const container = document.getElementById("infoExchange" + index);
  if (!container) return;

  const adventurer = adventurers[index];
  if (!adventurer) return;

  container.hidden = false;

  const button = document.getElementById("infoExchangeButton" + index);
  if (button) {
    button.disabled =
      !!todaysInfoExchanges[adventurer.id] ||
      (typeof hasUsedTodaysAction === "function" &&
        hasUsedTodaysAction(adventurer.id)) ||
      (typeof isTodaysMoodBad === "function" && isTodaysMoodBad(index));
  }
}

// 情報交換の中身（酒場の営業中と、朝の広場で共用する）
// ランダムな地方について、冒険者のランクと店主との関係性（友好度と
// 好みの判明率の平均）に応じた量の
// 情報度・場所・大型モンスターの情報が増える（竜と街道は増えない）。
// 結果の文章を返す。1日1回などの回数制限や、やりとりの消費は、
// 呼び出し側（営業中は todaysInfoExchanges と todaysActionsUsed、
// 広場は広場の訪問状態）で管理する。
function performInfoExchange(adventurer) {
  const rank = getAdventurerRank(adventurer);
  const base = REGION_INFO_EXCHANGE_BY_RANK[rank] || 1;

  const relationship = getRelationshipScore(adventurer);
  let bonus = 0;
  if (relationship >= REGION_INFO_EXCHANGE_RELATIONSHIP_MIN_3) {
    bonus = REGION_INFO_EXCHANGE_RELATIONSHIP_BONUS_3;
  } else if (relationship >= REGION_INFO_EXCHANGE_RELATIONSHIP_MIN_2) {
    bonus = REGION_INFO_EXCHANGE_RELATIONSHIP_BONUS_2;
  } else if (relationship >= REGION_INFO_EXCHANGE_RELATIONSHIP_MIN_1) {
    bonus = REGION_INFO_EXCHANGE_RELATIONSHIP_BONUS_1;
  }

  const total = base + bonus;
  const area = pickRandom(getRegionAreas());

  // 装飾品の効果：情報量そのものへの加算【仮置き】
  // infoBonus（全体）と、選ばれた地方が対象の infoRegionBonus（地方土産系）を足す
  const decorationBonus =
    (typeof getDecorationEffectValue === "function"
      ? getDecorationEffectValue("infoBonus")
      : 0) +
    (typeof getDecorationRegionInfoBonus === "function"
      ? getDecorationRegionInfoBonus(area)
      : 0);
  const effectiveTotal = total + decorationBonus;

  const gains = {
    info: effectiveTotal,
    place: effectiveTotal,
    large: Math.ceil(effectiveTotal / 2),
  };

  const applied = addRegionInfo(area, gains);
  const parts = formatRegionGainParts(area, gains, applied.placeName);

  return (
    adventurer.name +
    "と情報を交換した。" +
    area +
    "の情報が集まった（" +
    parts +
    "）。\n（基本 " +
    base +
    "（ランク" +
    rank +
    "）" +
    (bonus > 0 ? "＋関係性ボーナス " + bonus : "") +
    (decorationBonus > 0 ? "＋装飾品の効果 " + decorationBonus : "") +
    "）"
  );
}

// 「情報を交換する」ボタンの処理
// 中身は performInfoExchange（朝の広場と共用）。
// 2026-12-08 の「やりとり3択化」で、情報交換はその日のその冒険者との
// やりとり1回ぶんになる（交換したら、話しかける・依頼の紹介はできない）。
function exchangeInfoWithAdventurer(index) {
  if (phase !== "tavern") return;
  if (index !== currentAdventurerIndex) return;

  const adventurer = adventurers[index];
  if (!adventurer) return;

  // 今日のやりとりは1つだけ（話しかける・依頼の紹介を済ませた相手とは交換できない）
  if (
    typeof hasUsedTodaysAction === "function" &&
    hasUsedTodaysAction(adventurer.id)
  ) {
    return;
  }

  // 機嫌が悪い冒険者とは、情報を交換できない
  if (typeof isTodaysMoodBad === "function" && isTodaysMoodBad(index)) {
    return;
  }

  const resultBox = document.getElementById("infoExchangeResult" + index);
  if (!resultBox) return;

  const showResult = function (text) {
    resultBox.textContent = text;
    resultBox.hidden = false;

    const reaction = document.getElementById("reaction" + index);
    if (reaction) {
      reaction.textContent += "\n\n【情報交換】\n" + text;
    }
  };

  if (todaysInfoExchanges[adventurer.id]) {
    showResult(adventurer.name + "とは、今日はもう情報を交換しました。");
    return;
  }

  todaysInfoExchanges[adventurer.id] = true;

  const message = performInfoExchange(adventurer);

  showResult(message);
  addLog(day + "日目：" + message.replace(/\n/g, " "));

  // 今日のやりとりを消費する（話しかける・依頼の紹介はできなくなり、
  // まだなら対応済みになって「次へ」ボタンが出る）
  if (typeof consumeAdventurerAction === "function") {
    consumeAdventurerAction(index, "exchange");
  }

  renderInfoExchange(index);
}

// ===== 出どころ③：朝の行動（morning.js から呼ばれる）=====

// 市場の噂話：ランダムな地方の情報が少し集まる
// 市場の「買い物をする」を終えたときに呼ばれる。戻り値は結果の文章。
function applyMarketRumor() {
  const area = pickRandom(getRegionAreas());
  const applied = addRegionInfo(area, REGION_MARKET_RUMOR_GAINS);

  return (
    "噂話で" +
    area +
    "の情報が少し集まった（" +
    formatRegionGainParts(area, REGION_MARKET_RUMOR_GAINS, applied.placeName) +
    "）。"
  );
}

// 商会の「情報を買う」：お金を払って、ランダムな地方の情報・調査が多めに進む
// 竜の情報は REGION_INFO_BUY_DRAGON_CHANCE の確率で当たったときだけ増える。
// お金が足りなければ何も消費せず、その旨の文章を返す。
function buyRegionInfo() {
  if (money < REGION_INFO_BUY_COST) {
    return (
      "情報を買うには " +
      REGION_INFO_BUY_COST +
      " G が必要ですが、所持金が " +
      money +
      " G しかありません。"
    );
  }

  money -= REGION_INFO_BUY_COST;

  const area = pickRandom(getRegionAreas());

  const gains = {
    info: REGION_INFO_BUY_GAINS.info,
    road: REGION_INFO_BUY_GAINS.road,
    place: REGION_INFO_BUY_GAINS.place,
    large: REGION_INFO_BUY_GAINS.large,
    dragon:
      Math.random() < REGION_INFO_BUY_DRAGON_CHANCE
        ? REGION_INFO_BUY_DRAGON_GAIN
        : 0,
  };

  const applied = addRegionInfo(area, gains);

  updateStatus();

  return (
    "商会で情報を買った（" +
    REGION_INFO_BUY_COST +
    " G）。" +
    area +
    "の情報が集まった（" +
    formatRegionGainParts(area, gains, applied.placeName) +
    "）。"
  );
}

// ===== 地域情報の表示（見たいときだけ）=====

// 地域情報を、表として表示する（地方ごとに1行）
function renderRegionInfo(container) {
  if (!container) return;

  container.replaceChildren();

  const areas = getRegionAreas();

  if (areas.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = "地方データがありません。";
    container.appendChild(empty);
    return;
  }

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
      { text: "地方" },
      { text: "情報度", num: true },
      { text: "街道" },
      { text: "場所" },
      { text: "大型" },
      { text: "竜" },
      { text: "開拓度", num: true },
    ],
    true,
  );

  areas.forEach(function (area) {
    const region = getRegionData(area);
    const progress = getRegionProgress(area);

    const placesText = progress.places
      .map(function (value, placeIndex) {
        return getRegionPlaceName(area, placeIndex) + "：" + value;
      })
      .join("、");

    addRow(
      [
        { text: area },
        { text: String(progress.info), num: true },
        { text: (region ? region.roadName : "街道") + "：" + progress.road },
        { text: placesText },
        {
          text:
            (region ? region.largeMonster : "大型モンスター") +
            "：" +
            progress.large,
        },
        { text: (region ? region.dragon : "竜") + "：" + progress.dragon },
        { text: getDevelopmentRate(area) + "%", num: true },
      ],
      false,
    );
  });

  container.appendChild(table);
}

// 地域情報の表示／非表示を切り替える（開くたびに最新の内容で作り直す）
function toggleRegionInfo(targetId) {
  const container = document.getElementById(targetId);
  if (!container) return;

  if (container.hidden) {
    renderRegionInfo(container);
    container.hidden = false;
  } else {
    container.hidden = true;
  }
}

// 「世界の情報」のビューの地域情報を、最新の内容で描き直す
function refreshOpenRegionInfos() {
  const el = document.getElementById("regionInfoView");
  if (el) renderRegionInfo(el);
}
