// ===== このファイルについて =====
// 地域限定の条件付き道中イベントと、商会④「重要な情報を買う」。
//
// 仕組み（2026-12-11 ユーザー設計）：
// - data/region-events.json の各イベントは地域（任意で場所）に紐づき、
//   発生条件（areaInfo / placeSurvey / development のAND）を持つ。
// - 進行中クエストの中間イベント抽選では、行き先地域が一致し、条件を
//   満たし、未入手の限定イベントが通常イベントより重み付けで優先される
//   （確実にはしない。運が悪いと遭遇できないことがある）。
// - サポートは2段構え：市場の噂で地域・場所のヒントが聞ける（morning.js）。
//   発生条件を満たしていれば、商会④でお金を払って報酬を直接入手できる。
// - 報酬は食材・調味料・飲み物のいずれかで、マスター側の acquisition.route が
//   "event"（市場の買い物・初期所有など通常経路では出てこない）。
// - 飲み物の報酬は、自然界で飲み物そのものが見つかるのではなく、飲み物の原料
//   （reward.rawMaterial）を見つけて醸造してもらう体裁（2026-12-12
//   ユーザー決定）。入手と同時に飲み物の種類が増え、追加の手間はない。
// - 入手済みイベントは state.regionEventRewards に記録し、再発生しない。

// 報酬の kind（単数形）を、所持データ（state.items）の kind（複数形）に直す
function regionEventStateKind(kind) {
  if (kind === "ingredient") return "ingredients";
  if (kind === "seasoning") return "seasonings";
  if (kind === "drink") return "drinks";
  return null;
}

// 報酬の kind の表示名
function regionEventKindLabel(kind) {
  if (kind === "ingredient") return "食材";
  if (kind === "seasoning") return "調味料";
  if (kind === "drink") return "飲み物";
  return "品物";
}

// イベントの報酬に対応するマスターを返す（なければ null）
function getRegionEventRewardMaster(event) {
  if (!event || !event.reward) return null;

  const list =
    event.reward.kind === "ingredient"
      ? ingredients
      : event.reward.kind === "seasoning"
        ? seasonings
        : event.reward.kind === "drink"
          ? drinks
          : [];

  return (
    list.find(function (item) {
      return item.id === event.reward.id;
    }) || null
  );
}

// イベント一覧を返す
function getRegionEvents() {
  return Array.isArray(regionEventsData) ? regionEventsData.slice() : [];
}

// 入手済みイベントIDの一覧を返す（旧セーブ等で無ければ空として扱う）
function getObtainedRegionEventIds() {
  if (!state || !Array.isArray(state.regionEventRewards)) return [];
  return state.regionEventRewards;
}

// そのイベントの報酬を入手済みか
// （記録に加え、報酬アイテム自体を所持している場合も入手済みとして扱う）
function isRegionEventObtained(event) {
  if (!event) return true;
  if (getObtainedRegionEventIds().includes(event.id)) return true;

  const stateKind = event.reward
    ? regionEventStateKind(event.reward.kind)
    : null;
  return !!(
    stateKind &&
    state &&
    state.items &&
    state.items[stateKind] &&
    isItemOwned(stateKind, event.reward.id)
  );
}

// 発生条件をすべて満たしているか（複数条件はAND）
// 条件の判定自体は商会の解放条件と同じ isCommerceConditionMet を使う
function areRegionEventConditionsMet(event) {
  if (!event || !Array.isArray(event.conditions)) return false;
  return event.conditions.every(function (condition) {
    return isCommerceConditionMet({ condition: condition });
  });
}

// そのクエストの道中イベント候補になる限定イベント一覧
// （行き先地域が一致し、発生条件を満たし、未入手のもの）
function getEligibleRegionEventsForQuest(quest) {
  if (!quest || !quest.tags || !quest.tags.area) return [];

  return getRegionEvents().filter(function (event) {
    return (
      event.area === quest.tags.area &&
      !isRegionEventObtained(event) &&
      areRegionEventConditionsMet(event)
    );
  });
}

// 中間イベントの抽選で、限定イベントが選ばれるかを決める。
// 通常イベントの重み REGION_EVENT_NORMAL_WEIGHT に対して、該当する
// 限定イベント1件ごとに REGION_EVENT_WEIGHT の重みで抽選する。
// 限定イベントが選ばれたらそのイベント、通常イベントなら null を返す。
// randomValue を渡すと、その値（0以上1未満）で抽選する（テスト用）。
function chooseRegionEventForQuest(quest, randomValue) {
  const eligible = getEligibleRegionEventsForQuest(quest);
  if (eligible.length === 0) return null;

  const normalWeight = REGION_EVENT_NORMAL_WEIGHT;
  const eventWeight = REGION_EVENT_WEIGHT;
  const totalWeight = normalWeight + eventWeight * eligible.length;
  const roll =
    (typeof randomValue === "number" ? randomValue : Math.random()) *
    totalWeight;

  if (roll < normalWeight) return null;

  const index = Math.min(
    eligible.length - 1,
    Math.floor((roll - normalWeight) / eventWeight),
  );
  return eligible[index];
}

// イベントの報酬を入手する（所有に追加し、入手済みとして記録する）
// 戻り値：報酬マスター（入手できなければ null）
function grantRegionEventReward(event) {
  if (!event || isRegionEventObtained(event)) return null;

  const master = getRegionEventRewardMaster(event);
  const stateKind = regionEventStateKind(event.reward.kind);
  if (!master || !stateKind) return null;

  if (!Array.isArray(state.regionEventRewards)) {
    state.regionEventRewards = [];
  }
  if (!state.regionEventRewards.includes(event.id)) {
    state.regionEventRewards.push(event.id);
  }

  giveItem(stateKind, event.reward.id);
  return master;
}

// 報酬入手の短い文章（例：「調味料「天然海塩」を手に入れた」）
// 飲み物の場合は原料→醸造の体裁にする
// （例：「飲み物の原料「雪稜の麦」を醸造してもらい、飲み物「雪稜の麦飲み物」を手に入れた」）
function formatRegionEventRewardText(event) {
  const master = getRegionEventRewardMaster(event);
  const name = master ? master.name : event.reward.id;

  if (event.reward.kind === "drink" && event.reward.rawMaterial) {
    return (
      "飲み物の原料「" + event.reward.rawMaterial + "」を醸造してもらい、飲み物「" +
      name + "」を手に入れた"
    );
  }

  return (
    regionEventKindLabel(event.reward.kind) + "「" + name + "」を手に入れた"
  );
}

// ===== 市場の噂用ヒント =====

// 未入手の限定イベント一覧
function getUnobtainedRegionEvents() {
  return getRegionEvents().filter(function (event) {
    return !isRegionEventObtained(event);
  });
}

// 市場の噂の候補になる限定イベント一覧。
// 未開拓地域の名前や品名を先に明かさないよう、解放済み地域の
// 未入手イベントだけに絞る（発生条件未達でもヒントは出る）。
function getMarketRumorRegionEvents() {
  return getUnobtainedRegionEvents().filter(function (event) {
    return isAreaUnlocked(event.area);
  });
}

// 限定イベントの噂ヒント文を作る（地域・場所だけ。条件の数字は出さない）
// 場所が未発見の間は場所名を伏せ、地域名と品名だけのヒントにする。
// マスターに rumorText があり、場所名を出してよい場合だけそれを使い、
// 無ければ汎用文に差し込む。
// 飲み物の報酬は、飲み物そのものではなく飲み物の原料の名前で噂する
function buildRegionEventRumor(event) {
  const master = getRegionEventRewardMaster(event);
  const name =
    event.reward.kind === "drink" && event.reward.rawMaterial
      ? event.reward.rawMaterial
      : master
        ? master.name
        : event.reward.id;
  const hasPlace = Number.isInteger(event.placeIndex);
  const placeDiscovered =
    hasPlace &&
    getRegionPlace(event.area, event.placeIndex) !== null &&
    isPlaceUnlocked(event.area, event.placeIndex);

  if (
    typeof event.rumorText === "string" &&
    event.rumorText !== "" &&
    (!hasPlace || placeDiscovered)
  ) {
    return { event: event, name: name, text: event.rumorText };
  }

  const place = placeDiscovered
    ? getRegionPlaceName(event.area, event.placeIndex)
    : "";
  const texts = place
    ? MARKET_RUMOR_REGION_EVENT_TEXTS.place
    : MARKET_RUMOR_REGION_EVENT_TEXTS.area;
  const text = pickRandom(texts)
    .split("{name}")
    .join(name)
    .split("{area}")
    .join(event.area || "")
    .split("{place}")
    .join(place || "");

  return { event: event, name: name, text: text };
}

// ===== 商会④「重要な情報を買う」 =====

// 商会④で今買えるイベント一覧
// （発生条件を満たしていて、未入手のものだけ。条件未達・入手済みは
// 一覧に出さない＝条件や報酬を先に明かさない）
function getPurchasableRegionEvents() {
  return getRegionEvents().filter(function (event) {
    return !isRegionEventObtained(event) && areRegionEventConditionsMet(event);
  });
}

// イベントの価格（マスターに price が無ければ既定価格）
function getRegionEventPrice(event) {
  return Number.isInteger(event.price) && event.price > 0
    ? event.price
    : REGION_EVENT_DEFAULT_PRICE;
}

// 商会④でイベントの報酬を買う。結果の文章を返す。
// 条件未達・入手済み・所持金不足のときは買えず、所持金は減らない。
function buyRegionEventInfo(eventId) {
  const event = getRegionEvents().find(function (e) {
    return e.id === eventId;
  });

  if (!event) {
    return "その情報は商会にありません。";
  }

  const master = getRegionEventRewardMaster(event);
  const name = master ? master.name : event.reward.id;
  const kindLabel = regionEventKindLabel(event.reward.kind);
  const price = getRegionEventPrice(event);

  if (isRegionEventObtained(event)) {
    return kindLabel + "「" + name + "」は、もう持っています。";
  }

  if (!areRegionEventConditionsMet(event)) {
    return (
      kindLabel +
      "「" +
      name +
      "」の情報は、まだ商会でも扱えません（発生条件を満たしていません）。"
    );
  }

  if (money < price) {
    return (
      kindLabel +
      "「" +
      name +
      "」の情報を買うには " +
      price +
      " G が必要ですが、所持金が " +
      money +
      " G しかありません。"
    );
  }

  money -= price;
  grantRegionEventReward(event);

  // 買えたら、その日の朝の行動は確定する（朝の行動に戻れなくなる。morning.js）
  markMorningActed();

  updateStatus();

  // 飲み物の場合は、原料の在り処を聞いて醸造してもらう体裁にする
  const message =
    event.reward.kind === "drink" && event.reward.rawMaterial
      ? "商会で重要な情報を買った。飲み物の原料「" +
        event.reward.rawMaterial +
        "」の在り処を教えてもらい、醸造してもらって飲み物「" +
        name +
        "」（レア度" +
        (master ? master.rarity : "?") +
        "）が店に並ぶようになった（" +
        price +
        " G）。出せる飲み物の種類が増えた。"
      : "商会で重要な情報を買った。" +
        kindLabel +
        "「" +
        name +
        "」（レア度" +
        (master ? master.rarity : "?") +
        "）を手に入れた（" +
        price +
        " G）。" +
        (event.reward.kind === "drink" ? "出せる飲み物の種類が増えた。" : "") +
        (master && master.description ? "\n" + master.description : "");

  addLog(day + "日目：" + message.replace(/\n/g, " "));

  return message;
}

// 商会④のリストを描き直す（commerce.js の renderCommerceLists から呼ばれる）
function renderRegionEventCommerceList() {
  const container = document.getElementById("commerceRegionEvents");
  if (!container) return;

  container.replaceChildren();

  const purchasable = getPurchasableRegionEvents();

  if (purchasable.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = "今買える重要な情報はありません。";
    container.appendChild(empty);
    return;
  }

  purchasable.forEach(function (event) {
    const master = getRegionEventRewardMaster(event);
    const name = master ? master.name : event.reward.id;
    const price = getRegionEventPrice(event);
    const place = Number.isInteger(event.placeIndex)
      ? "「" + getRegionPlaceName(event.area, event.placeIndex) + "」"
      : "";

    const wrapper = document.createElement("div");
    wrapper.className = "market-option";

    const label = document.createElement("p");
    label.textContent =
      event.reward.kind === "drink" && event.reward.rawMaterial
        ? "飲み物の原料「" +
          event.reward.rawMaterial +
          "」→飲み物「" +
          name +
          "」（レア度" +
          (master ? master.rarity : "?") +
          "）：" +
          price +
          " G"
        : regionEventKindLabel(event.reward.kind) +
          "「" +
          name +
          "」（レア度" +
          (master ? master.rarity : "?") +
          "）：" +
          price +
          " G";

    const status = document.createElement("p");
    status.textContent =
      event.area + place + "の情報。購入できます";

    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "買う（" + price + " G）";
    button.addEventListener("click", function () {
      purchaseRegionEventFromList(event.id);
    });

    wrapper.appendChild(label);
    wrapper.appendChild(status);
    wrapper.appendChild(button);
    container.appendChild(wrapper);
  });
}

// リストの購入ボタンから買う（結果を商会の結果欄に出し、リストと所持金を更新する）
function purchaseRegionEventFromList(eventId) {
  if (phase !== "commerce") return;

  const message = buyRegionEventInfo(eventId);

  const resultBox = document.getElementById("commerceResult");
  if (resultBox) {
    resultBox.textContent = message;
    resultBox.hidden = false;
  }

  renderCommerceLists();
  updateStatus();
}
