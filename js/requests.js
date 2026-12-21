// ===== このファイルについて =====
// 店主への依頼：斡旋する依頼（quests.js）とは別枠で、店主（プレイヤー）に
// 「〇〇という料理を作ってほしい」と頼まれる依頼の仕組み。
//
// 発生は毎ターン1回だけの確率判定（営業準備へ進むとき。
// processDailyQuests と同じ遷移で processDailyShopRequests を呼ぶ）。
// 対象は、所持しているレア度3以上の食材・調味料からランダムに1つ選ぶ
// （新しい食材を使う動機づけ。持っていない品を求められることはない）。
// 条件は「その品で生成した料理＋指定項目（濃さ／調理法／スタイルなど）」で、
// 指定項目の数は評判が高いほど増える。
//
// 達成の流れ：
//   条件に合う料理がメニューとして出された日（営業開始時）、または
//   冒険者が食べてくれた日に、報酬が支払われて依頼達成になる
//   （tavern.js の openTavern／showAdventurer から
//   processShopRequestsForServedDish を呼ぶ。
//   料理を作っただけでは達成にならない。出した料理そのものは消費されない）。
//
// 数値はどれも config.js の【仮置き】設定を使う。

// ===== 達成イベントの記録（その日だけ。保存しない）=====
// 達成したときにここへ貯めておき、営業準備の画面に出す。
// （達成は営業開始時に起きるので、その文は営業中の画面と記録にも残る）
// 記録（ログ）にも同じ文が残るので、読み直しても内容は追える。
var shopRequestEvents = [];

// ===== 依頼の基本 =====

// 店主への依頼の一覧を返す（state がまだ無いときは空）
function getShopRequests() {
  if (!state || !Array.isArray(state.shopRequests)) return [];
  return state.shopRequests;
}

// 依頼の条件を、文章にする
// 例：「大マグロの焼き物」「大マグロを使った、こってり・豪快な料理」
// spec は { kind（"ingredient"／"seasoning"）, itemId, itemName, itemRarity,
//           fields（{ 軸: 値 }。指定項目） }
function buildRequestSpecText(spec) {
  if (!spec || typeof spec.itemName !== "string") {
    return "（条件不明の料理）";
  }

  const fields = isPlainObject(spec.fields) ? spec.fields : {};
  const fieldKeys = ["main", "richness", "cooking", "style"].filter(
    function (key) {
      return typeof fields[key] === "string";
    },
  );

  if (fieldKeys.length === 0) {
    return spec.itemName + "を使った料理";
  }

  // 調理法だけの指定は「大マグロの焼き物」の形にする
  if (fieldKeys.length === 1 && fieldKeys[0] === "cooking") {
    return spec.itemName + "の" + fields.cooking;
  }

  const valuesText = fieldKeys
    .map(function (key) {
      return fields[key];
    })
    .join("・");

  return spec.itemName + "を使った、" + valuesText + "な料理";
}

// 依頼1件を、短い文章にする（記録などに使う）
function shopRequestToText(request) {
  return (
    "店主への依頼「" +
    buildRequestSpecText(request.spec) +
    "」（依頼人：" +
    request.requesterName +
    "、報酬 " +
    request.reward +
    "G、期限 あと" +
    request.deadlineTurns +
    "日）"
  );
}

// 仕込み画面の上部に、進行中の店主への依頼を1行ずつ出す
// （作る前に条件・期限・報酬を確認できるように。無い日は欄ごと隠す）
function renderCookingShopRequests() {
  const box = document.getElementById("cookingShopRequests");
  if (!box) return;

  const requests = getShopRequests();
  if (requests.length === 0) {
    box.textContent = "";
    box.hidden = true;
    return;
  }

  const lines = ["店主への依頼（条件に合う料理を出すと達成）"];
  requests.forEach(function (request) {
    lines.push(
      "・「" +
        buildRequestSpecText(request.spec) +
        "」（報酬 " +
        request.reward +
        "G、期限 あと" +
        request.deadlineTurns +
        "日）",
    );
  });

  box.textContent = lines.join("\n");
  box.hidden = false;
}

// 報酬を計算する【仮置き】
//   基本 ＋（対象品のレア度 × PER_RARITY）＋（指定項目の数 × PER_FIELD）
function calculateRequestReward(spec) {
  if (!spec) return REQUEST_REWARD_BASE;

  const rarity = typeof spec.itemRarity === "number" ? spec.itemRarity : 1;
  const fieldCount = isPlainObject(spec.fields)
    ? Object.keys(spec.fields).length
    : 0;

  return (
    REQUEST_REWARD_BASE +
    rarity * REQUEST_REWARD_PER_RARITY +
    fieldCount * REQUEST_REWARD_PER_FIELD
  );
}

// 評判に応じた指定項目の数を返す（config の表を上から判定）
function getRequestFieldCount() {
  const currentReputation = typeof reputation === "number" ? reputation : 0;

  for (const entry of REQUEST_FIELD_COUNT_BY_REPUTATION) {
    if (currentReputation >= entry.minReputation) return entry.count;
  }

  return 1;
}

// 依頼の対象にできる品の一覧を返す
// 所持しているレア度 REQUEST_TARGET_MIN_RARITY 以上の食材・調味料のうち、
// すでに同じ品の依頼が進行中でないもの（同じ品の依頼は同時に重複しない）
function getShopRequestTargets() {
  const activeItemKeys = getShopRequests()
    .filter(function (request) {
      return request.spec && typeof request.spec.itemId === "string";
    })
    .map(function (request) {
      return request.spec.kind + ":" + request.spec.itemId;
    });

  const targets = [];

  function collect(kind, listKind, list) {
    if (!Array.isArray(list)) return;
    list.forEach(function (item) {
      if (!item || typeof item.rarity !== "number") return;
      if (item.rarity < REQUEST_TARGET_MIN_RARITY) return;
      if (typeof isItemOwned !== "function" || !isItemOwned(listKind, item.id)) {
        return;
      }
      if (activeItemKeys.includes(kind + ":" + item.id)) return;
      targets.push({ kind: kind, item: item });
    });
  }

  collect(
    "ingredient",
    "ingredients",
    typeof ingredients !== "undefined" ? ingredients : [],
  );
  collect(
    "seasoning",
    "seasonings",
    typeof seasonings !== "undefined" ? seasonings : [],
  );

  return targets;
}

// 対象の品について、指定項目にできる軸の一覧を返す
// 食材は主材がその品で決まるので、残りの3軸が対象。
// 調味料は主材を含む4軸が対象だが、その調味料が固定する軸は外す
// （固定される値と矛盾する指定をして達成不能にしないため）
function getRequestFieldCandidates(kind, item) {
  if (kind === "ingredient") {
    return ["richness", "cooking", "style"];
  }

  return ["main", "richness", "cooking", "style"].filter(function (field) {
    return field !== item.field;
  });
}

// 依頼の条件を作る。対象にできる品が無ければ null
// 指定項目は、候補の軸から重複なしでランダムに選び、値もランダムに決める。
// 項目数は評判で増えるが、候補の軸の数を超えない
function generateRequestSpec() {
  const targets = getShopRequestTargets();
  if (targets.length === 0) return null;

  const target = pickRandom(targets);
  const candidates = getRequestFieldCandidates(target.kind, target.item);
  const fieldCount = Math.min(getRequestFieldCount(), candidates.length);

  // 候補の軸をシャッフルして、先頭から fieldCount 個を選ぶ
  const shuffled = candidates.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = shuffled[i];
    shuffled[i] = shuffled[j];
    shuffled[j] = tmp;
  }

  const fields = {};
  shuffled.slice(0, fieldCount).forEach(function (field) {
    fields[field] = pickRandom(validDishValues[field]);
  });

  return {
    kind: target.kind,
    itemId: target.item.id,
    itemName: target.item.name,
    itemRarity: target.item.rarity,
    fields: fields,
  };
}

// 店主への依頼を1件作って、一覧に加える。
// 上限に達しているか、対象にできる品が無ければ null
// 依頼人は町の人などの名前を候補から選ぶ
function createShopRequest() {
  if (!state) return null;
  if (getShopRequests().length >= REQUEST_MAX_ACTIVE) return null;

  const spec = generateRequestSpec();
  if (!spec) return null;

  state.shopRequestCounter++;

  const request = {
    id: "sr" + state.shopRequestCounter,
    requesterType: "npc",
    requesterId: null,
    requesterName: pickRandom(REQUEST_NPC_NAMES),
    spec: spec,
    reward: calculateRequestReward(spec),
    deadlineTurns: REQUEST_DEADLINE_DAYS,
    createdDay: day,
  };

  state.shopRequests.push(request);
  saveGame();

  return request;
}

// ===== 関係性（友好度と好みの判明率）=====

// その冒険者について、判明した「好み」の数を数える
// 料理・飲み物の好み（knowledge の foodPref／drinkPref で、評価点が入っている項目）と、
// 特殊な好み（specialPref で、判明したタグ）の合計。
// 能力・性格の判明段階は「好み」ではないので数えない。
function countRevealedPreferences(adventurer) {
  const store = knowledge[adventurer.id];
  if (!store) return 0;

  let count = 0;

  PREF_CATEGORY_NAMES.forEach(function (category) {
    const info = PREF_CATEGORIES[category];
    const prefStore = store[info.storeKey];
    if (!isPlainObject(prefStore)) return;

    Object.keys(info.values).forEach(function (key) {
      const entry = prefStore[key];
      if (!isPlainObject(entry)) return;

      info.values[key].forEach(function (value) {
        if (typeof entry[value] === "number") count++;
      });
    });
  });

  if (isPlainObject(store.specialPref)) {
    ["love", "hate"].forEach(function (kind) {
      const kindStore = store.specialPref[kind];
      if (!isPlainObject(kindStore)) return;

      Object.keys(kindStore).forEach(function (tag) {
        if (kindStore[tag] === true) count++;
      });
    });
  }

  return count;
}

// その冒険者の「好みの判明率」を返す
// total：好みの項目の総数（料理の好み＋飲み物の好み＋特殊な好み（大好き・苦手））
// revealed：そのうち判明している数（countRevealedPreferences と同じ数え方）
// ratio：revealed ÷ total × 100（％、四捨五入。total が 0 なら 0）
function getPreferenceKnowledge(adventurer) {
  let total = 0;

  PREF_CATEGORY_NAMES.forEach(function (category) {
    const info = PREF_CATEGORIES[category];
    const categoryPrefs =
      adventurer.preferences && isPlainObject(adventurer.preferences[category])
        ? adventurer.preferences[category]
        : {};

    Object.keys(info.values).forEach(function (key) {
      const entries = categoryPrefs[key];

      total += isPlainObject(entries)
        ? Object.keys(entries).length
        : info.values[key].length;
    });
  });

  const special = getSpecialPrefs(adventurer);
  total += special.love.length + special.hate.length;

  const revealed = countRevealedPreferences(adventurer);
  const ratio = total > 0 ? Math.round((revealed / total) * 100) : 0;

  return { revealed: revealed, total: total, ratio: ratio };
}

// 店主とその冒険者の「関係性」を返す（0〜100）
// 2つの軸（友好度と、好みの判明率）の平均。情報交換のボーナスに使う
function getRelationshipScore(adventurer) {
  const friendship = getFriendship(adventurer.id);
  const knowledgeInfo = getPreferenceKnowledge(adventurer);

  return Math.round((friendship + knowledgeInfo.ratio) / 2);
}

// ===== 依頼の発生と、期限の処理 =====

// 依頼の期限を1日ぶん進める。期限切れの依頼は消える（ペナルティなし）
// deadlineTurns が数値でない依頼（期限なし）は、そのまま残す
function tickShopRequestDeadlines() {
  if (!state || !Array.isArray(state.shopRequests)) return;

  const remaining = [];

  state.shopRequests.forEach(function (request) {
    if (typeof request.deadlineTurns !== "number") {
      remaining.push(request);
      return;
    }

    request.deadlineTurns--;

    if (request.deadlineTurns <= 0) {
      addLog(
        day +
          "日目：店主への依頼「" +
          buildRequestSpecText(request.spec) +
          "」（" +
          request.requesterName +
          "）は、期限を過ぎたので消えた。",
      );
    } else {
      remaining.push(request);
    }
  });

  state.shopRequests = remaining;
}

// 1日に1回だけ、店主への依頼の期限処理と、新しい依頼の発生判定を行う
// 呼ぶタイミングは依頼（斡旋）の処理と同じ「朝の行動が終わって、営業準備へ進むとき」
// （morning.js の morning()／finishMarket()／finishCommerce()、dishes.js の finishCooking()）
// 先に期限を進めてから新しい依頼を足すので、届いたばかりの依頼の期限は減らない
function processDailyShopRequests() {
  if (!state) return;
  if (state.requestProcessedDay === day) return;

  state.requestProcessedDay = day;

  tickShopRequestDeadlines();

  // 新しい依頼の発生（上限未満のときだけ、確率で届く。
  // 対象にできる高レアの所持品が無ければ、createShopRequest が null を返す）
  if (
    getShopRequests().length < REQUEST_MAX_ACTIVE &&
    Math.random() < REQUEST_CHANCE
  ) {
    const request = createShopRequest();

    if (request) {
      addLog(
        day +
          "日目：" +
          request.requesterName +
          "から、" +
          shopRequestToText(request) +
          "が届いた。",
      );

      pushTelop(request.requesterName + "から店主への依頼が届いた");
    }
  }

  saveGame();
}

// ===== 達成の判定と処理 =====

// 生成した料理が、依頼の条件に合うか
// 対象の品で生成した料理であること（食材なら ingredientId、
// 調味料なら seasoningId が一致）と、指定項目がすべて一致すること
function shopRequestMatchesDish(request, dish) {
  if (!request || !request.spec || !dish) return false;

  const spec = request.spec;

  if (spec.kind === "ingredient") {
    if (dish.ingredientId !== spec.itemId) return false;
  } else if (spec.kind === "seasoning") {
    if (dish.seasoningId !== spec.itemId) return false;
  } else {
    return false;
  }

  const fields = isPlainObject(spec.fields) ? spec.fields : {};

  return Object.keys(fields).every(function (field) {
    return dish[field] === fields[field];
  });
}

// その日に出された料理（メニュー料理／冒険者が食べてくれた料理）について呼ぶ。
// 条件に合う依頼があれば達成処理をする。
// 料理を作った（生成した）だけでは呼ばれないので、達成にはならない。
// 出した料理そのものは消費されない。
// 戻り値：達成した依頼のイベント文の一覧
function processShopRequestsForServedDish(dish) {
  if (!state || !dish) return [];

  const messages = [];
  const remaining = [];

  getShopRequests().forEach(function (request) {
    if (!shopRequestMatchesDish(request, dish)) {
      remaining.push(request);
      return;
    }

    // 達成：報酬と評判を払う
    const reward = calculateRequestReward(request.spec);
    money += reward;
    reputation += REQUEST_REWARD_REPUTATION;

    const message =
      request.requesterName +
      "が来て、「" +
      dish.name +
      "」を食べてくれた！" +
      "店主への依頼「" +
      buildRequestSpecText(request.spec) +
      "」を達成。報酬 " +
      reward +
      "G、評判 +" +
      REQUEST_REWARD_REPUTATION +
      "。";

    messages.push(message);
    shopRequestEvents.push({ day: day, text: message });
    addLog(day + "日目：" + message);

    pushTelop(
      request.requesterName +
        "の店主への依頼を達成した（報酬 " +
        reward +
        "G）",
    );
  });

  if (messages.length > 0) {
    state.shopRequests = remaining;
    saveGame();
  }

  return messages;
}

// ===== 表示 =====

// 店主への依頼を、表として表示する（依頼一覧と同じ summary-table を使う）
function renderShopRequests(container) {
  if (!container) return;

  container.replaceChildren();

  const requests = getShopRequests();

  if (requests.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = "現在、店主への依頼はありません。";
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
      { text: "依頼人" },
      { text: "作ってほしい料理" },
      { text: "報酬", num: true },
      { text: "期限", num: true },
    ],
    true,
  );

  requests.forEach(function (request) {
    addRow(
      [
        { text: request.requesterName },
        { text: buildRequestSpecText(request.spec) },
        { text: String(request.reward), num: true },
        {
          text:
            typeof request.deadlineTurns === "number"
              ? String(request.deadlineTurns)
              : "期限なし",
          num: true,
        },
      ],
      false,
    );
  });

  container.appendChild(table);
}

// 今日達成した店主への依頼のイベントを、営業準備の画面に出す
// （達成は営業開始時に起きるので、営業準備へ進んだときに見えるようにする）
function renderShopRequestEvents() {
  const container = document.getElementById("shopRequestEventsPrep");
  if (!container) return;

  const todays = shopRequestEvents.filter(function (event) {
    return event.day === day;
  });

  if (todays.length === 0) {
    container.hidden = true;
    container.textContent = "";
    return;
  }

  container.textContent =
    "【店主への依頼の達成】\n" +
    todays
      .map(function (event) {
        return event.text;
      })
      .join("\n");
  container.hidden = false;
}
