// ===== このファイルについて =====
// 朝の行動（仕込み、市場、商会、広場、裏路地）。

// ===== 朝の行動の選択 =====

// 今日選べる朝の行動の一覧を返す
function getMorningActions() {
  let list = MORNING_ACTIONS.slice();

  if (day % 10 === 0) {
    list = list.concat(TEN_DAY_MORNING_ACTIONS);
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

  renderMorningHighlights();
}

// 朝画面の上部「今日の要点」（該当するものだけ、最大3行）
function renderMorningHighlights() {
  const box = document.getElementById("morningHighlights");
  if (!box) return;

  const lines = [];

  const requests =
    typeof getShopRequests === "function" ? getShopRequests() : [];
  if (requests.length > 0) {
    const nearest = Math.min.apply(
      null,
      requests.map(function (r) {
        return typeof r.deadlineTurns === "number" ? r.deadlineTurns : 99;
      }),
    );
    lines.push(
      "店主への依頼が" + requests.length + "件（最短の期限 あと" + nearest + "日）",
    );
  }

  if (typeof canExpand === "function" && canExpand()) {
    lines.push("増築できます（店の情報「規模・増築」タブ）");
  }

  const dishSlots = getDishServeSlots();
  const drinkSlots = getDrinkServeSlots();
  const dishCount = getSelectedDishes().length;
  const drinkCount = getSelectedDrinks().length;
  const emptyParts = [];
  if (dishCount < dishSlots)
    emptyParts.push("料理の枠が" + (dishSlots - dishCount) + "つ空いています");
  if (drinkCount < drinkSlots)
    emptyParts.push("飲み物の枠が" + (drinkSlots - drinkCount) + "つ空いています");
  if (emptyParts.length > 0) {
    lines.push("メニューの" + emptyParts.join("、"));
  }

  box.textContent = lines.slice(0, 3).join("\n");
  box.hidden = lines.length === 0;
}

// 朝の行動を選んだときの処理
// 「酒場で仕込みをする」は仕込みの画面、「市場に行く」は市場の画面、
// 「商会に行く」は商会の画面、「広場に行く」は広場の画面、
// 「裏路地に行く」は裏路地の画面、それ以外は営業準備へ進む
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
  } else if (action.type === "backAlley") {
    phase = "backAlley";
    resetBackAlleyScreen();
  } else {
    phase = "preparation";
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
//   市場：買い物（入手や噂の情報がある）、噂話でヒントが得られたとき、
//         宣伝が成功したとき
//   商会：レアな食材・飲み物の購入、情報の購入が成功したとき
//   裏路地：怪しい香辛料・飲み物の購入が成功したとき
//   広場：噂話で冒険者の情報が分かったとき、冒険者との会話を実行したとき、
//         宣伝が成功したとき（広場の行動は、このうち1つだけ）
// （条件未達・所持金不足で買えなかった場合、市場の噂話で何も聞けなかった
//   場合、広場の噂話で何も分からなかった場合、宣伝が効果中で再実行
//   できなかった場合は、実行したことにならない）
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
      phase === "plaza" ||
      phase === "backAlley");

  [
    "backToMorningFromCookingButton",
    "backToMorningFromMarketButton",
    "backToMorningFromCommerceButton",
    "backToMorningFromPlazaButton",
    "backToMorningFromBackAlleyButton",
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
    phase !== "plaza" &&
    phase !== "backAlley"
  ) {
    return;
  }

  phase = "morning";
  addLog(day + "日目：朝の行動を選び直すことにした。");
  updateStatus();
}

// ===== 市場 =====

// その品が今、市場の品揃えに入っているか
// 入手経路が市場（acquisition.route が "market"）の品だけが対象で、
// 地域連動品（area と minInfo があるもの）は、その地方の情報度が
// minInfo 以上になってから品揃えに加わる（2026-12-12 ユーザー決定）
function isMarketItemAvailable(item) {
  const acq = item.acquisition;
  if (!acq || acq.route !== "market") return false;
  if (acq.area) {
    return getRegionProgress(acq.area).info >= acq.minInfo;
  }
  return true;
}

// 市場の買い物：品揃えに入っていて、まだ持っていない食材・調味料・飲み物から、
// ランダムに1つ手に入れる
// 飲み物は「新しい種類を入手」する扱い（仕入れ・在庫は廃止したので、
// すでに持っている種類は候補にならない）。お金はかからない
// 手に入れたものを返す（買えるものがなければ null）
function buyRandomMaterial() {
  const candidates = [];

  [
    ["ingredients", "食材", ingredients],
    ["seasonings", "調味料", seasonings],
    ["drinks", "飲み物", drinks],
  ].forEach(function (def) {
    def[2].forEach(function (item) {
      if (
        isMarketItemAvailable(item) &&
        isItemUnlocked(def[0], item.id) &&
        !isItemOwned(def[0], item.id)
      ) {
        candidates.push({ kind: def[0], kindLabel: def[1], item: item });
      }
    });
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
// 「店の宣伝をする」は、効果中は押せなくし、説明に費用と効果を出す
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

    if (option.id === "advertise") {
      const daysLeft = state ? state.advertising.marketDaysLeft : 0;

      if (daysLeft > 0) {
        // 効果中は再実行できない（期間の延長・上書きもしない）
        button.disabled = true;
        description.textContent =
          "宣伝の効果中（一般客が来やすくなる。あと" + daysLeft + "日）";
      } else {
        description.textContent =
          MARKET_ADVERTISE_COST +
          " G で店を宣伝する（" +
          MARKET_ADVERTISE_DAYS +
          "日間、一般客が来やすくなる）";
      }
    }

    wrapper.appendChild(button);
    wrapper.appendChild(description);
    container.appendChild(wrapper);
  });
}

// ===== 市場：噂話 =====

// 商会品の解放条件が指す地域が解放済みかを返す。
// 現在の条件種別（areaInfo／placeSurvey／development）はすべて地域を
// 持つ。地域を特定できない条件は、未開拓地域の名前や品名を先に
// 明かさないよう、噂の候補から外す。
function isMarketRumorCommerceConditionAreaUnlocked(condition) {
  if (
    !condition ||
    !["areaInfo", "placeSurvey", "development"].includes(condition.type) ||
    typeof condition.area !== "string" ||
    condition.area === ""
  ) {
    return false;
  }

  return isAreaUnlocked(condition.area);
}

// 噂話のヒント文を作る。候補は2種類：
// ①商会の少しレアな食材・調味料・飲み物のうち、解放条件があり、まだ持っていないもの
//   （条件なしの基本品は最初から買えるので、ヒントの対象にしない）。
//   条件が指す地域が未開拓のものも、名前や品名を先に明かさないよう外す。
//   解放条件の種類ごとに、config の MARKET_RUMOR_TEXTS のテンプレートへ、
//   品物の名前・地方名・場所名を差し込む（条件の数値そのものは言わない）。
//   場所条件でも、その場所が未発見の間は場所名を伏せて地域名だけ言う。
// ②地域限定イベント（region-events.js）のうち、解放済み地域の未入手のもの。
//   地域・場所のヒントだけを言い、発生条件の数字は出さない。
// 両方の候補があるときは MARKET_RUMOR_REGION_EVENT_CHANCE の確率で②、
// それ以外は①。対象が無ければ null
function buildMarketRumorText() {
  const unowned = getCommerceEntries().filter(function (entry) {
    return (
      entry.condition &&
      isMarketRumorCommerceConditionAreaUnlocked(entry.condition) &&
      !isItemOwned(commerceStateKind(entry), entry.id)
    );
  });
  const regionEvents =
    typeof getMarketRumorRegionEvents === "function"
      ? getMarketRumorRegionEvents()
      : [];

  if (unowned.length === 0 && regionEvents.length === 0) return null;

  const useRegionEvent =
    regionEvents.length > 0 &&
    (unowned.length === 0 ||
      Math.random() < MARKET_RUMOR_REGION_EVENT_CHANCE);

  if (useRegionEvent) {
    const rumor = buildRegionEventRumor(pickRandom(regionEvents));
    return { entry: null, event: rumor.event, name: rumor.name, text: rumor.text };
  }

  const entry = pickRandom(unowned);
  const master = getCommerceMasterItem(entry);
  const name = master ? master.name : entry.name;
  const condition = entry.condition || {};

  const placeDiscovered =
    condition.type === "placeSurvey" &&
    Number.isInteger(condition.placeIndex) &&
    getRegionPlace(condition.area, condition.placeIndex) !== null &&
    isPlaceUnlocked(condition.area, condition.placeIndex);

  let texts = MARKET_RUMOR_TEXTS[condition.type];

  if (condition.type === "placeSurvey" && !placeDiscovered) {
    // 未発見の場所名は伏せ、地域名だけのヒントにする
    texts = MARKET_RUMOR_TEXTS.areaInfo;
  } else if (condition.type === "placeSurvey" && entry.kind === "ingredient") {
    texts = MARKET_RUMOR_TEXTS.placeSurveyIngredient;
  }

  if (!texts) texts = MARKET_RUMOR_TEXTS.areaInfo;

  const place = placeDiscovered
    ? getRegionPlaceName(condition.area, condition.placeIndex)
    : "";

  const text = pickRandom(texts)
    .split("{name}")
    .join(name)
    .split("{area}")
    .join(condition.area || "")
    .split("{place}")
    .join(place || "");

  return { entry: entry, event: null, name: name, text: text };
}

// 市場の「噂話を聞く」の中身（chooseMarketOption から呼ばれる）。
// ヒントが得られたら朝の行動は確定する。未所持のレアが無くて
// 何も聞けなかった場合は、確定しない（朝の行動に戻れる）
function listenToMarketRumor() {
  const rumor = buildMarketRumorText();

  if (rumor === null) {
    return "市場で噂話を聞いたが、目新しい噂は聞けなかった。（手がかりのある品は、もうすべて持っている）";
  }

  // 聞いた品の名前を図鑑（世界の情報）に記録する（encyclopedia.js）
  if (rumor.entry) {
    recordRumoredItem(commerceStateKind(rumor.entry), rumor.entry.id);
  } else if (rumor.event && rumor.event.reward) {
    recordRumoredItem(
      regionEventStateKind(rumor.event.reward.kind),
      rumor.event.reward.id
    );
  }

  pushTelop("噂話で「" + rumor.name + "」の手がかりを聞いた");

  // ヒントが得られたら実行したことにする（朝の行動は確定し、戻れなくなる）
  markMorningActed();

  return "市場で噂話を聞いた。\n「" + rumor.text + "」";
}

// ===== 市場：宣伝 =====

// 市場の「店の宣伝をする」の中身（chooseMarketOption から呼ばれる）。
// お金を払うと、MARKET_ADVERTISE_DAYS 日間（当日を含む）、一般客が
// 来やすくなる（人数は tavern.js の rollGeneralCustomerCount が
// MARKET_ADVERTISE_MULTIPLIER 倍にする。キャパ上限は従来どおり）。
// 効果中は再実行できない（期間の延長・上書きはしない）。
// 所持金不足・効果中の場合は何も消費せず、朝の行動も確定しない
function advertiseAtMarket() {
  const advertising = state.advertising;

  if (advertising.marketDaysLeft > 0) {
    return (
      "店の宣伝は、すでに効果が続いている。（一般客が来やすくなる効果：あと" +
      advertising.marketDaysLeft +
      "日）"
    );
  }

  if (money < MARKET_ADVERTISE_COST) {
    return (
      "店の宣伝をするには " +
      MARKET_ADVERTISE_COST +
      " G が必要だが、お金が足りない。（所持金 " +
      money +
      " G）"
    );
  }

  money -= MARKET_ADVERTISE_COST;
  advertising.marketDaysLeft = MARKET_ADVERTISE_DAYS;
  saveGame();

  pushTelop(
    "店の宣伝をした（" +
      MARKET_ADVERTISE_DAYS +
      "日間、一般客が来やすくなる）",
  );

  // お金を払ったら実行したことにする（朝の行動は確定し、戻れなくなる）
  markMorningActed();

  return (
    "市場で店の宣伝をした。（" +
    MARKET_ADVERTISE_COST +
    " G 支払い）\n" +
    MARKET_ADVERTISE_DAYS +
    "日間、一般客が来やすくなる。"
  );
}

// 市場で行動を選んだときの処理
// 「買い物をする」は、食材・調味料・飲み物（新しい種類）を1つ入手する。
// 「噂話を聞く」は、少しレアな食材・飲み物の入手条件のヒントが聞ける。
// 「店の宣伝をする」は、お金を払うと数日間、一般客が来やすくなる。
// （冒険者の噂話は広場の担当。2026-12-09 のユーザー訂正で配置を入れ替えた）
function chooseMarketOption(option) {
  if (phase !== "market") return;

  let message = "";

  if (option.id === "shopping") {
    const bought = buyRandomMaterial();

    if (bought && bought.kind === "drinks") {
      message =
        "市場で買い物をして、新しい飲み物「" +
        bought.item.name +
        "」（レア度" +
        bought.item.rarity +
        "）を手に入れた。出せる飲み物の種類が増えた。" +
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
        "市場で買い物をしたが、今の品揃えにあるものは、もうすべて持っている。" +
        "（地方の情報が集まると、品揃えが増えるらしい）";
    }

    // 買い物のついでに聞いた噂話で、地方の情報が少し集まる（regions.js）
    message += "\n" + applyMarketRumor();

    // 手に入れたものはテロップでも知らせる（詳細は市場画面の結果と記録に残る）
    if (bought) {
      pushTelop(
        bought.kind === "drinks"
          ? "市場で新しい飲み物「" + bought.item.name + "」を手に入れた"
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
  } else if (option.id === "rumor") {
    // 噂話：ヒントが得られたときだけ、実行したことにする
    // （listenToMarketRumor の中で markMorningActed する）
    message = listenToMarketRumor();
  } else if (option.id === "advertise") {
    // 宣伝：成功したときだけ、実行したことにする
    // （advertiseAtMarket の中で markMorningActed する）
    message = advertiseAtMarket();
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

  // 選択肢から結果の表示に切り替わったら先頭に戻す
  scrollToTop();
}

// 「営業準備へ進む」ボタンの処理（市場から営業準備へ）
function finishMarket() {
  if (phase !== "market") return;

  phase = "preparation";
  processDailyShopRequests();
  updateMenuPreview();
  updatePreparationState();
  updateStatus();
}

// ===== 商会 =====

// 商会の画面を開いたときの準備（選択肢と候補リストを出し、結果の表示は隠す）
// 候補リスト（少しレアな食材・飲み物）は commerce.js が描く。
// リストで買い物だけして終えることもあるので、「営業準備へ進む」ボタンは
// 最初から出しておく
function resetCommerceScreen() {
  renderCommerceOptions();
  renderCommerceLists();

  document.getElementById("commercePrompt").hidden = false;
  document.getElementById("commerceOptions").hidden = false;
  document.getElementById("commerceResult").hidden = true;
  document.getElementById("finishCommerceButton").hidden = false;
  document.getElementById("finishCommerceButtonTop").hidden = false;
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
// 選択肢は「情報を買う」だけ（少しレアな食材・飲み物は、画面の候補リストから
// 買う。commerce.js）。
// （旧「食材を仕入れる」は市場の役割と重なるため撤去。飲み物の仕入れと融資も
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
  document.getElementById("finishCommerceButtonTop").hidden = false;

  // 情報を買うと地域の情報・調査が進み、候補の解放条件を新たに満たすことが
  // あるので、リストを最新の状態に描き直す（リスト自体は隠さない）
  renderCommerceLists();

  // 選択肢から結果の表示に切り替わったら先頭に戻す
  scrollToTop();
}

// 「営業準備へ進む」ボタンの処理（商会から営業準備へ）
function finishCommerce() {
  if (phase !== "commerce") return;

  phase = "preparation";
  processDailyShopRequests();
  updateMenuPreview();
  updatePreparationState();
  updateStatus();
}


// ===== 裏路地 =====
// 10の倍数日（10日目・20日目・30日目…）の朝だけ行ける行き先。
// できることは物の購入のみで、「怪しい食材を買う」（裏路地限定の
// 香辛料5種）と「怪しい飲み物を買う」（裏路地限定の飲み物4種）から選ぶ。
// 品物はレア度3〜4で、価格は商会より高い【仮置き】。
// 複数購入でき、1つでも買えたら朝の行動は確定する
// （朝の行動に戻れなくなる）。所持金不足・所持済みでは買えない。

// 裏路地で表示中の品目（"seasonings" / "drinks"。未選択は null）
var backAlleySelectedKind = null;

// 裏路地の品物一覧を返す（kind は "seasonings" / "drinks"）
function getBackAlleyItems(kind) {
  const list = kind === "seasonings" ? seasonings : drinks;
  return list.filter(function (item) {
    return item.acquisition && item.acquisition.route === "backAlley";
  });
}

// 裏路地の品物の価格を返す（レア度ごと。config.js）【仮置き】
function getBackAlleyPrice(item) {
  return BACK_ALLEY_PRICE_BY_RARITY[item.rarity] || 0;
}

// 裏路地の画面を開いたときの準備（選択肢を出し、品一覧と結果は隠す）
// 「営業準備へ進む」ボタンは最初から出しておく（買わずに進むこともできる）
function resetBackAlleyScreen() {
  backAlleySelectedKind = null;
  renderBackAlleyOptions();

  document.getElementById("backAlleyPrompt").hidden = false;
  document.getElementById("backAlleyOptions").hidden = false;
  document.getElementById("backAlleyListBox").hidden = true;
  document.getElementById("backAlleyResult").hidden = true;
  document.getElementById("finishBackAlleyButton").hidden = false;
}

// 裏路地で選べる行動のボタンを作る（説明つき）
function renderBackAlleyOptions() {
  const container = document.getElementById("backAlleyOptions");
  if (!container) return;
  container.replaceChildren();

  BACK_ALLEY_OPTIONS.forEach(function (option) {
    const wrapper = document.createElement("div");
    wrapper.className = "market-option";

    const button = document.createElement("button");
    button.type = "button";
    button.textContent = option.label;
    if (option.id === backAlleySelectedKind) {
      button.className = "selected";
    }
    button.addEventListener("click", function () {
      chooseBackAlleyOption(option);
    });

    const description = document.createElement("p");
    description.textContent = option.description;

    wrapper.appendChild(button);
    wrapper.appendChild(description);
    container.appendChild(wrapper);
  });
}

// 裏路地で行動を選んだときの処理：その品目の一覧を出す
// （選んだだけでは朝の行動は確定しない。香辛料と飲み物を行き来できる）
function chooseBackAlleyOption(option) {
  if (phase !== "backAlley") return;
  if (option.id !== "seasonings" && option.id !== "drinks") return;

  backAlleySelectedKind = option.id;
  renderBackAlleyOptions();
  renderBackAlleyList();

  document.getElementById("backAlleyListBox").hidden = false;

  // 品一覧の表示に切り替わったら先頭に戻す
  scrollToTop();
}

// 品一覧を閉じて、選択肢だけの状態に戻る
function closeBackAlleyList() {
  if (phase !== "backAlley") return;

  backAlleySelectedKind = null;
  renderBackAlleyOptions();
  document.getElementById("backAlleyListBox").hidden = true;

  // 選択肢だけの表示に戻ったら先頭に戻す
  scrollToTop();
}

// 品物の属性を1行で表す
// 香辛料：確定する項目と値、fixedTag があればその旨
// 飲み物：種類・度数・香り・口当たりと利益
function buildBackAlleyAttributeText(kind, item) {
  if (kind === "seasonings") {
    return (
      item.fieldLabel +
      "：" +
      item.dishValue +
      (item.fixedTag
        ? "／特殊タグ「" + item.fixedTag + "」がつきやすい"
        : "")
    );
  }

  return (
    "原料：" + item.type +
    "／度数：" + item.alcohol +
    "／大衆向け度：" + item.popularity +
    "／利益 " + item.profit + "G" +
    "（香り・口当たり・温度は入手時に決まる）"
  );
}

// 品一覧を描く（名前・レア度・価格・属性・説明、所持済み表示、購入ボタン）
function renderBackAlleyList() {
  const kind = backAlleySelectedKind;
  const title = document.getElementById("backAlleyListTitle");
  const container = document.getElementById("backAlleyList");
  if (!container) return;

  if (title) {
    title.textContent =
      kind === "seasonings" ? "怪しい食材（香辛料）" : "怪しい飲み物";
  }

  container.replaceChildren();
  if (!kind) return;

  getBackAlleyItems(kind).forEach(function (item) {
    const price = getBackAlleyPrice(item);
    const owned = isItemOwned(kind, item.id);

    const wrapper = document.createElement("div");
    wrapper.className = "market-option";

    const label = document.createElement("p");
    label.textContent =
      item.name + "（レア度" + item.rarity + "）：" + price + " G";

    const attribute = document.createElement("p");
    attribute.textContent = buildBackAlleyAttributeText(kind, item);

    const description = document.createElement("p");
    description.textContent = item.description || "";

    const status = document.createElement("p");

    if (owned) {
      status.textContent = "所持済み";
    } else {
      status.textContent =
        money >= price ? "購入できます" : "所持金不足（所持金 " + money + " G）";

      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "買う（" + price + " G）";
      button.addEventListener("click", function () {
        purchaseBackAlleyItemFromList(kind, item.id);
      });
      wrapper.appendChild(button);
    }

    wrapper.appendChild(label);
    wrapper.appendChild(attribute);
    wrapper.appendChild(description);
    wrapper.appendChild(status);
    container.appendChild(wrapper);
  });
}

// 裏路地で品物を1つ買う。結果の文章を返す。
// 所持済み・所持金不足のときは買えず、所持金は減らない。
// 買えたら所持金が価格ぶん減り、所持に加わり、朝の行動は確定する
function buyBackAlleyItem(kind, itemId) {
  if (phase !== "backAlley") return "";

  const item = getBackAlleyItems(kind).find(function (candidate) {
    return candidate.id === itemId;
  });

  if (!item) {
    return "その品物は裏路地にありません。";
  }

  const kindLabel = kind === "seasonings" ? "香辛料" : "飲み物";
  const price = getBackAlleyPrice(item);

  if (isItemOwned(kind, item.id)) {
    return kindLabel + "「" + item.name + "」は、もう持っています。";
  }

  if (money < price) {
    return (
      kindLabel +
      "「" +
      item.name +
      "」を買うには " +
      price +
      " G が必要ですが、所持金が " +
      money +
      " G しかありません。"
    );
  }

  money -= price;
  giveItem(kind, item.id);

  // 買えたら、その日の朝の行動は確定する（朝の行動に戻れなくなる）
  markMorningActed();

  const message =
    "裏路地で" +
    kindLabel +
    "「" +
    item.name +
    "」（レア度" +
    item.rarity +
    "）を買った（" +
    price +
    " G）。" +
    (kind === "drinks" ? "出せる飲み物の種類が増えた。" : "") +
    (item.description ? "\n" + item.description : "");

  addLog(day + "日目：" + message.replace(/\n/g, " "));
  pushTelop("裏路地で" + kindLabel + "「" + item.name + "」を手に入れた");

  return message;
}

// 品一覧の購入ボタンから買う（結果を出し、一覧と所持金を更新する）
function purchaseBackAlleyItemFromList(kind, itemId) {
  if (phase !== "backAlley") return;

  const message = buyBackAlleyItem(kind, itemId);

  const resultBox = document.getElementById("backAlleyResult");
  if (resultBox) {
    resultBox.textContent = message;
    resultBox.hidden = false;
  }

  renderBackAlleyList();
  updateStatus();
}

// 「営業準備へ進む」ボタンの処理（裏路地から営業準備へ）
function finishBackAlley() {
  if (phase !== "backAlley") return;

  phase = "preparation";
  processDailyShopRequests();
  updateMenuPreview();
  updatePreparationState();
  updateStatus();
}

// ===== 広場 =====
// 2026-12-09 の朝の再編で追加した行き先。できることは3つ：
//   ① 噂話を聞く（冒険者の噂。ランダムな冒険者の、まだ分かって
//      いない情報が1つ分かる。かつて市場の「世間話」だったものを、
//      同日のユーザー訂正で広場に復活させた）
//   ② 冒険者と話す（その場にいる冒険者3人の名前が選択肢に並び、
//      1人を選ぶと、営業中と同じ対応4種（好みの会話／能力の会話／
//      情報交換／雑談）ができる。派遣は広場ではしない）
//   ③ 宣伝をする（店のコンセプト＝料理の主材を1つ選んで広めると、
//      数ターンの間、その主材が好きな冒険者が来店しやすくなる）
// ①は誰の話が聞けるかランダムで、②は狙った冒険者と（候補に
// いれば）話せる、という違いがある。
// 広場の行動は、①②③のうち1回の訪問につき1つだけ（2026-12-09
// ユーザー指示）。どれかを実行すると、その訪問での行動は終わり、
// 朝の行動も確定する（朝の行動に戻れなくなる）。
// 冒険者を1人選んでパネルを開いただけでは消費しない（パネルから
// 選択肢の一覧に戻れる）。
// その場にいる冒険者3人は、その日1回だけ抽選し、日が変わるまで
// 入れ替わらない（広場を出て入り直しても同じ3人）。
// 広場の状態は保存しない（その朝だけの話）。
// （少しレアな食材・飲み物の入手条件のヒントを聞く噂話は、市場の担当）

// 広場の訪問状態（保存しない）
var plazaActed = false; // この訪問で行動（噂話・会話・宣伝）を実行したか
var plazaCandidateIndexes = []; // その場にいる冒険者（adventurers の添字）
var plazaCandidatesDay = 0; // 候補を抽選した日（0は未抽選。その日は固定）
var plazaSelectedIndex = null; // 話しかける相手に選んだ冒険者の添字

// 広場の画面を開いたときの準備（訪問状態をリセットする。
// 候補は、その日はじめて広場に入ったときにだけ抽選する）
function resetPlazaScreen() {
  plazaActed = false;
  plazaSelectedIndex = null;

  if (plazaCandidatesDay !== day) {
    plazaCandidateIndexes = drawPlazaCandidateIndexes();
    plazaCandidatesDay = day;
  }

  document.getElementById("plazaPrompt").hidden = false;
  document.getElementById("plazaOptions").hidden = false;
  document.getElementById("plazaResult").hidden = true;
  document.getElementById("plazaTalkPanel").hidden = true;
  document.getElementById("plazaAdvertiseBox").hidden = true;

  renderPlazaOptions();
}

// その場にいる冒険者を引く：派遣で不在でなく、来店解禁済みの
// 冒険者からランダムに3人（候補が3人未満なら全員）
function drawPlazaCandidateIndexes() {
  checkRankUnlocks();
  const available = [];

  adventurers.forEach(function (adventurer, index) {
    if (!isAdventurerAway(adventurer.id) && isAdventurerUnlocked(adventurer)) {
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

// 広場で選べる行動を並べる（市場の renderMarketOptions と同じ形）
//   ・「噂話を聞く」：冒険者の噂（ランダムな冒険者の情報が1つ分かる）
//   ・その場にいる冒険者の名前（「○○がいる」）：選ぶと、その冒険者との
//     やりとりのパネルが出る
//   ・「宣伝をする」：コンセプト（料理の主材）を選んで広める
// 行動は1つだけなので、どれかを実行したら全部押せなくなる
function renderPlazaOptions() {
  const container = document.getElementById("plazaOptions");
  if (!container) return;
  container.replaceChildren();

  const options = [
    {
      label: "噂話を聞く",
      description:
        "冒険者の噂話。ランダムな冒険者の、まだ分かっていない情報が1つ分かる",
      disabled: plazaActed,
      selected: false,
      onClick: listenToPlazaGossip,
    },
  ];

  plazaCandidateIndexes.forEach(function (index) {
    const adventurer = adventurers[index];
    if (!adventurer) return;

    options.push({
      label: adventurer.name + "がいる",
      description:
        adventurer.name +
        "（ランク" +
        getAdventurerRank(adventurer) +
        "）に話しかけられる",
      disabled: plazaActed,
      selected: index === plazaSelectedIndex,
      onClick: function () {
        selectPlazaCandidate(index);
      },
    });
  });

  if (plazaCandidateIndexes.length === 0) {
    options.push({
      label: "広場に冒険者はいない",
      description: "今日は、話しかけられる冒険者がいない",
      disabled: true,
      selected: false,
      onClick: function () {},
    });
  }

  // 宣伝：効果中は、今のコンセプトと残りターンを説明に出す
  // （宣伝し直すと、コンセプトの差し替えになる）
  const advertising = state ? state.advertising : null;
  let advertiseDescription =
    PLAZA_ADVERTISE_COST +
    " G で店のコンセプトを広める（料理の主材を1つ選ぶ。" +
    PLAZA_ADVERTISE_DAYS +
    "ターンの間、その主材が好きな冒険者が来店しやすくなる）";

  if (advertising && advertising.plazaDaysLeft > 0 && advertising.plazaConcept) {
    advertiseDescription =
      "宣伝中：「" +
      advertising.plazaConcept +
      "」を押している（あと" +
      advertising.plazaDaysLeft +
      "ターン）。宣伝し直すと " +
      PLAZA_ADVERTISE_COST +
      " G でコンセプトを差し替える";
  }

  options.push({
    label: "宣伝をする",
    description: advertiseDescription,
    disabled: plazaActed,
    selected: false,
    onClick: openPlazaAdvertiseBox,
  });

  options.forEach(function (option) {
    const wrapper = document.createElement("div");
    wrapper.className = "market-option";

    const button = document.createElement("button");
    button.type = "button";
    button.textContent = option.label;
    button.disabled = !!option.disabled;
    if (option.selected) {
      button.className = "selected";
    }
    button.addEventListener("click", option.onClick);

    const description = document.createElement("p");
    description.textContent = option.description;

    wrapper.appendChild(button);
    wrapper.appendChild(description);
    container.appendChild(wrapper);
  });
}

// ===== 広場：噂話（冒険者の噂） =====

// 噂話で話題にできる、冒険者の「まだ分かっていない情報」を、種類ごとに集める
//   ability：能力、personality：性格、preference：料理・飲み物の好み（値ごと）
function listGossipCandidates(adventurer) {
  const candidates = { ability: [], personality: [], preference: [] };

  abilityFields.concat([expeditionStaminaField]).forEach(function (field) {
    if (knowledge[adventurer.id][field.key] < ABILITY_KNOWLEDGE_MAX_STAGE) {
      candidates.ability.push({ type: "ability", field: field });
    }
  });

  personalityFields.forEach(function (field) {
    if (knowledge[adventurer.id][field.key] < 3) {
      candidates.personality.push({ type: "personality", field: field });
    }
  });

  // 好み（特殊な好みは噂話の対象にしない）
  candidates.preference = listUnknownPreferenceCandidates(adventurer, false);

  return candidates;
}

// 噂話の相手と話題を、ランダムに1つ選ぶ
// 来店解禁済みで、まだ分かっていない情報が残っている冒険者の中から選び、
// 情報の種類（能力・性格・好み）を先に選んでから、その中の1つを選ぶ
// どの冒険者にも話題が残っていなければ null
function pickGossip() {
  checkRankUnlocks();
  const shuffled = adventurers
    .filter(function (adventurer) {
      return isAdventurerUnlocked(adventurer);
    })
    .sort(function () {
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

// 好みの値の評価点に合わせた、噂話のセリフを作る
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

// 噂話を1つ聞いて、情報を判明させる。話の内容を返す
// 情報が分かったら、テロップで知らせ、朝の行動は確定する
function listenToGossip() {
  const picked = pickGossip();

  if (picked === null) {
    return "広場で噂話を聞いたが、新しい話は聞けなかった。（どの冒険者の情報も、すべて分かっている）";
  }

  const adventurer = picked.adventurer;
  const item = picked.item;

  let talk = "";
  let result = "";

  if (item.type === "preference") {
    const info = PREF_CATEGORIES[item.category];
    const rating = adventurer.preferences[item.category][item.key][item.value];

    if (item.numericIdeal) {
      validDrinkValues[item.key].forEach(function (value) {
        knowledge[adventurer.id][info.storeKey][item.key][value] =
          adventurer.preferences.drink[item.key][value];
      });
    } else {
      knowledge[adventurer.id][info.storeKey][item.key][item.value] = rating;
    }
    saveGame();

    talk = buildGossipPreferenceText(adventurer, item, rating);
    result = item.numericIdeal
      ? info.prefix + info.labels[item.key] + "の理想は" + item.value + "だと分かった。"
      : info.prefix +
        info.labels[item.key] +
        "「" +
        item.value +
        "」は" +
        getRatingLabel(rating) +
        "（" +
        rating +
        "）だと分かった。";
  } else if (item.type === "ability") {
    const isStamina = item.field.key === expeditionStaminaField.key;
    const value = isStamina
      ? ensureExpeditionStamina(adventurer)
      : adventurer.abilities[item.field.key];
    const band = isStamina
      ? { "低": "low", "中": "mid", "高": "high" }[
          getExpeditionStaminaTier(value).label
        ]
      : getAbilityBand(value);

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

  pushTelop("噂話で、冒険者の情報が1つ分かった");

  // 情報が分かったら実行したことにする（朝の行動は確定し、戻れなくなる）
  markMorningActed();

  return "広場で噂話を聞いた。\n「" + talk + "」\n→ " + result;
}

// 「噂話を聞く」ボタンの処理（広場の行動は1つだけなので、
// 他の行動を実行済みなら聞けない）
// すべて判明済みで何も分からなかった場合は、広場の行動も朝の行動も
// 確定しない（朝の行動に戻れる。listenToGossip の中で、分かったとき
// だけ markMorningActed するので、その前後で判定する）
function listenToPlazaGossip() {
  if (phase !== "plaza") return null;
  if (plazaActed) return null;

  const actedBefore = morningActed;

  const message = listenToGossip();

  addLog(day + "日目：" + message.replace(/\n/g, " "));

  const resultBox = document.getElementById("plazaResult");
  resultBox.textContent = message;
  resultBox.hidden = false;

  // 情報が分かったら、この訪問での行動は終わり
  if (morningActed && !actedBefore) {
    plazaActed = true;
  }

  renderPlazaOptions();
  refreshPlazaTalkPanel();
  refreshMorningBackButtons();

  return message;
}

// ===== 広場：冒険者と話す =====
// 候補の冒険者は、広場の選択肢に名前（「○○がいる」）で並ぶ
// （renderPlazaOptions）。選ぶと、下のやりとりパネルが出る

// 話しかける相手を選んだときの処理：やりとりのパネルを出す
// パネルを開いただけでは、広場の行動は消費しない
function selectPlazaCandidate(index) {
  if (phase !== "plaza") return;
  if (plazaActed) return;
  if (!plazaCandidateIndexes.includes(index)) return;

  plazaSelectedIndex = index;

  const adventurer = adventurers[index];

  document.getElementById("plazaTalkTargetName").textContent =
    adventurer.name + "と話す";

  const infoBox = document.getElementById("plazaAdventurerInfo");
  if (infoBox && typeof renderAdventurerInfo === "function") {
    renderAdventurerInfo(adventurer, infoBox);
  }

  const resultBox = document.getElementById("plazaTalkResult");
  resultBox.textContent = "";
  resultBox.hidden = true;

  document.getElementById("plazaTalkPanel").hidden = false;

  refreshPlazaTalkPanel();
  renderPlazaOptions();

  // やりとりのパネル表示に切り替わったら先頭に戻す
  scrollToTop();
}

// やりとりのパネルを閉じて、選択肢の一覧に戻る
// （パネルを開いただけでは消費していないので、そのまま戻れる）
function closePlazaTalkPanel() {
  if (phase !== "plaza") return;

  plazaSelectedIndex = null;
  document.getElementById("plazaTalkPanel").hidden = true;

  renderPlazaOptions();

  // 選択肢の一覧に戻ったら先頭に戻す
  scrollToTop();
}

// 広場のやりとりパネルのボタンの有効／無効をそろえる
// （広場の行動を実行済みなら、すべて押せなくする）
function refreshPlazaTalkPanel() {
  const used = plazaActed;
  const noSelection = plazaSelectedIndex === null;

  [
    "plazaPrefTalkButton",
    "plazaAbilityTalkButton",
    "plazaExchangeButton",
    "plazaChatButton",
  ].forEach(function (id) {
    const button = document.getElementById(id);
    if (button) button.disabled = used || noSelection;
  });
}

// 広場の会話の結果を表示し、会話を消費する（広場の行動は1つだけ）
// 朝の会話は夜の営業中のやりとり（todaysActionsUsed）とは別枠なので、
// そちらは消費しない。夜に来店したら、通常どおりやりとりできる
function finishPlazaTalk(resultText) {
  plazaActed = true;

  // 会話で判明した分を、情報パネルにも反映する
  const infoBox = document.getElementById("plazaAdventurerInfo");
  const target =
    plazaSelectedIndex !== null ? adventurers[plazaSelectedIndex] : null;
  if (infoBox && target && typeof renderAdventurerInfo === "function") {
    renderAdventurerInfo(target, infoBox);
  }

  const resultBox = document.getElementById("plazaTalkResult");
  if (resultBox) {
    resultBox.textContent = resultText;
    resultBox.hidden = false;
  }

  // 会話を実行したら、朝の行動は確定する（朝の行動に戻れなくなる）
  markMorningActed();

  renderPlazaOptions();
  refreshPlazaTalkPanel();
  refreshMorningBackButtons();
}

// 広場で会話系3種（好みの会話／能力の会話／雑談）のボタンの処理
// kind："pref"／"ability"／"chat"。営業中の対応と同じ中身。
// 朝は料理・飲み物を出していないので、機嫌は「普通」として扱う。
// 好みの会話の判明は機嫌普通ぶんの1項目（2026-12-18。
// config の PREF_TALK_DISCOVER_COUNT_NORMAL。装飾品 talkExtra の
// 分だけ上乗せされる）。
// 能力の会話の判明は従来どおり通常の会話1回ぶん
// （STAGE_ADVANCE_NORMAL × 2項目）にする。
// 友好度が上がるのは雑談だけ。
function plazaTalkToAdventurer(kind) {
  if (phase !== "plaza") return;
  if (plazaActed || plazaSelectedIndex === null) return;
  if (!["pref", "ability", "chat"].includes(kind)) return;

  const adventurer = adventurers[plazaSelectedIndex];
  if (!adventurer) return;

  if (kind === "chat") {
    addFriendship(adventurer.id, FRIENDSHIP_GAIN_CHAT);

    const line = buildChatLine(adventurer);
    const text =
      adventurer.name +
      "「" +
      line +
      "」\n（→友好度が+" +
      FRIENDSHIP_GAIN_CHAT +
      "上がった。）";

    addLog(
      day +
        "日目：広場で" +
        adventurer.name +
        "と雑談。友好度 +" +
        FRIENDSHIP_GAIN_CHAT +
        "。",
    );

    finishPlazaTalk(text);
    return;
  }

  // 装飾品の talkExtra：営業中の会話と同じく、判明が増える【仮置き】
  const talkExtra =
    typeof getDecorationEffectValue === "function"
      ? getDecorationEffectValue("talkExtra")
      : 0;

  let messages;
  let logLabel;
  if (kind === "pref") {
    // 機嫌は普通扱いなので1項目（＋装飾品 talkExtra の分）
    const count = PREF_TALK_DISCOVER_COUNT_NORMAL + talkExtra;
    messages = discoverPreferencesByTalk(adventurer, count);
    logLabel = "好みの会話";
  } else {
    const advances = [STAGE_ADVANCE_NORMAL, STAGE_ADVANCE_NORMAL];
    for (let i = 0; i < talkExtra; i++) {
      advances.push(STAGE_ADVANCE_NORMAL);
    }
    messages = discoverByAdvances(adventurer, advances);
    logLabel = "能力の会話";
  }

  // messages は会話ブロック（{ dialogue, summary }）の一覧。
  // 画面には会話を、ログには要約だけを残す（営業中と同じ文面）
  // 好みの会話も能力の会話も、最初の一言（雑談風の汎用セリフ）は
  // 出さず、見出しも付けない（2026-12-19。営業中と同じ文面）
  const text = messages
    .map(function (message) {
      return message.dialogue;
    })
    .join("\n\n");

  addLog(
    day +
      "日目：広場で" +
      adventurer.name +
      "と" +
      logLabel +
      "。情報収集：「" +
      messages
        .map(function (message) {
          return message.summary;
        })
        .join(" / ") +
      "」",
  );

  finishPlazaTalk(text);
}

// 広場で「情報交換」ボタンの処理
// 中身は営業中と同じ performInfoExchange（regions.js）。
// 朝は機嫌が「普通」なので、不機嫌による制限はかからない
function plazaExchangeInfo() {
  if (phase !== "plaza") return;
  if (plazaActed || plazaSelectedIndex === null) return;

  const adventurer = adventurers[plazaSelectedIndex];
  if (!adventurer) return;

  const result = performInfoExchange(adventurer);

  addLog(day + "日目：広場で" + result.logText);

  finishPlazaTalk(result.dialogue);
}

// ===== 広場：宣伝 =====
// 「宣伝をする」を選ぶと、コンセプト（料理の主材）を選ぶ欄が出る。
// お金を払ってコンセプトを広めると、PLAZA_ADVERTISE_DAYS ターンの間、
// その主材への好み評価が PLAZA_ADVERTISE_MIN_RATING 以上の冒険者が、
// 夜の来客抽選で当たりやすくなる（tavern.js の drawVisitorIndexes が
// getVisitorDrawWeight を見る）。
// 効果は1コンセプトのみ。宣伝し直すとコンセプトを差し替えて期間を
// 数え直す。効果は state.advertising に保存する（セーブをまたぐ）。

// 宣伝のコンセプト選択欄を開く（開いただけでは消費しない）
function openPlazaAdvertiseBox() {
  if (phase !== "plaza") return;
  if (plazaActed) return;

  document.getElementById("plazaOptions").hidden = true;
  document.getElementById("plazaTalkPanel").hidden = true;
  document.getElementById("plazaAdvertiseBox").hidden = false;

  renderPlazaAdvertiseConcepts();

  // 宣伝のコンセプト選択欄に切り替わったら先頭に戻す
  scrollToTop();
}

// 宣伝のコンセプト選択欄を閉じて、選択肢の一覧に戻る
function closePlazaAdvertiseBox() {
  if (phase !== "plaza") return;

  document.getElementById("plazaAdvertiseBox").hidden = true;
  document.getElementById("plazaOptions").hidden = false;

  // 選択肢の一覧に戻ったら先頭に戻す
  scrollToTop();
}

// コンセプトのボタンを並べる（今の効果中のコンセプトも分かるようにする）
function renderPlazaAdvertiseConcepts() {
  const note = document.getElementById("plazaAdvertiseNote");
  const advertising = state ? state.advertising : null;

  if (advertising && advertising.plazaDaysLeft > 0 && advertising.plazaConcept) {
    note.textContent =
      "宣伝中：「" +
      advertising.plazaConcept +
      "」を押している（あと" +
      advertising.plazaDaysLeft +
      "ターン）。新しく宣伝すると差し替わります。";
  } else {
    note.textContent =
      "どの主材を押す店として広めますか？（" +
      PLAZA_ADVERTISE_COST +
      " G）";
  }

  const container = document.getElementById("plazaAdvertiseConcepts");
  container.replaceChildren();

  ADVERTISE_CONCEPTS.forEach(function (concept) {
    const wrapper = document.createElement("div");
    wrapper.className = "market-option";

    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "「" + concept + "」を押す";
    button.addEventListener("click", function () {
      plazaAdvertise(concept);
    });

    const description = document.createElement("p");
    description.textContent =
      "うちは" +
      concept +
      "料理を押している店だと広める（" +
      concept +
      "が好きな冒険者が来店しやすくなる）";

    wrapper.appendChild(button);
    wrapper.appendChild(description);
    container.appendChild(wrapper);
  });
}

// 広場の宣伝を実行する。所持金不足なら何も消費しない
// （コンセプトの選択欄は開いたままにする）
function plazaAdvertise(concept) {
  if (phase !== "plaza") return;
  if (plazaActed) return;
  if (!ADVERTISE_CONCEPTS.includes(concept)) return;

  const note = document.getElementById("plazaAdvertiseNote");

  if (money < PLAZA_ADVERTISE_COST) {
    note.textContent =
      "宣伝するには " +
      PLAZA_ADVERTISE_COST +
      " G が必要だが、お金が足りない。（所持金 " +
      money +
      " G）";
    return;
  }

  money -= PLAZA_ADVERTISE_COST;
  state.advertising.plazaConcept = concept;
  state.advertising.plazaDaysLeft = PLAZA_ADVERTISE_DAYS;
  saveGame();

  const message =
    "広場で店の宣伝をした。（" +
    PLAZA_ADVERTISE_COST +
    " G 支払い）\n「うちは" +
    concept +
    "料理を押している店だ」と広めた。" +
    PLAZA_ADVERTISE_DAYS +
    "ターンの間、" +
    concept +
    "が好きな冒険者が来店しやすくなる。";

  addLog(day + "日目：" + message.replace(/\n/g, " "));
  pushTelop(
    "広場で「" + concept + "」を押す店だと宣伝した（あと" +
      PLAZA_ADVERTISE_DAYS +
      "ターン）",
  );

  // 宣伝したら、この訪問での行動は終わり。朝の行動も確定する
  plazaActed = true;
  markMorningActed();

  document.getElementById("plazaAdvertiseBox").hidden = true;
  document.getElementById("plazaOptions").hidden = false;

  const resultBox = document.getElementById("plazaResult");
  resultBox.textContent = message;
  resultBox.hidden = false;

  renderPlazaOptions();
  refreshPlazaTalkPanel();
  renderAdvertiseStatus();
}

// ===== 宣伝の効果の残り期間 =====

// 1日が終わるときに、宣伝の効果の残り期間を1つ減らす
// （tavern.js の showDayResult と skipDay から呼ばれる。当日を含む期間なので、
//   その日の営業が終わったあとに減らす）
function tickAdvertiseEffects() {
  if (!state || !state.advertising) return;

  const advertising = state.advertising;

  if (advertising.marketDaysLeft > 0) {
    advertising.marketDaysLeft--;
  }

  if (advertising.plazaDaysLeft > 0) {
    advertising.plazaDaysLeft--;

    if (advertising.plazaDaysLeft <= 0) {
      advertising.plazaConcept = null;
    }
  }
}

// 宣伝の効果中かどうかと残り期間を、メイン画面に出す
// （updateStatus から呼ばれる。効果が無ければ隠す）
function renderAdvertiseStatus() {
  const box = document.getElementById("advertiseStatus");
  if (!box) return;

  const lines = [];

  if (state && state.advertising) {
    const advertising = state.advertising;

    if (advertising.marketDaysLeft > 0) {
      lines.push(
        "宣伝の効果中：一般客が来やすくなっている（市場の宣伝。あと" +
          advertising.marketDaysLeft +
          "日）",
      );
    }

    if (advertising.plazaDaysLeft > 0 && advertising.plazaConcept) {
      lines.push(
        "宣伝中：「" +
          advertising.plazaConcept +
          "」を押す店として知られている（あと" +
          advertising.plazaDaysLeft +
          "ターン。" +
          advertising.plazaConcept +
          "が好きな冒険者が来店しやすい）",
      );
    }
  }

  box.textContent = lines.join("\n");
  box.hidden = lines.length === 0;
}

// 「営業準備へ進む」ボタンの処理（広場から営業準備へ）
function finishPlaza() {
  if (phase !== "plaza") return;

  phase = "preparation";
  processDailyShopRequests();
  updateMenuPreview();
  updatePreparationState();
  updateStatus();
}

