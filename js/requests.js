// ===== このファイルについて =====
// 店主への依頼：斡旋する依頼（quests.js）とは別枠で、店主（プレイヤー）に
// 「〇〇という料理を作ってほしい」と頼まれる依頼の仕組み。
//
// 出どころは2つ：
//   (a) 仲良くなった冒険者が、酒場での会話のあとに頼む
//       （tavern.js の talkTo から maybeCreateAdventurerRequest を呼ぶ）
//   (b) 朝の行動のあと（営業準備へ進むとき）に、町の人や偉い人などが頼む
//       （processDailyQuests と同じ4か所の遷移で processDailyShopRequests を呼ぶ）
//
// 達成の流れ（どちらの出どころでも同じ）：
//   条件に合う料理を「今日出す料理」として選んで営業を始めると、
//   営業開始時に依頼人が来て食べて、報酬が支払われて依頼達成になる
//   （tavern.js の openTavern から processShopRequestsForServedDish を呼ぶ。
//   料理を作っただけでは達成にならない。出した料理そのものは消費されない）。
//   依頼した冒険者が斡旋依頼で冒険中（isAdventurerAway）のときは、
//   戻って動けるようになるまで達成は先送りされる（町の人は常時対応できる）。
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
// 例：「肉・こってり・焼き物・豪快な料理（主材を含む3項目一致で達成、特殊タグ「激辛」つき、レア度3以上）」
// 達成は4項目の完全一致ではなく、主材必須で3項目以上一致すればよい
function buildRequestSpecText(spec) {
  if (!spec) return "（条件不明の料理）";

  let text =
    spec.main +
    "・" +
    spec.richness +
    "・" +
    spec.cooking +
    "・" +
    spec.style +
    "な料理";

  const conditions = ["主材を含む3項目一致で達成"];
  if (spec.requiredTag) {
    conditions.push("特殊タグ「" + spec.requiredTag + "」つき");
  }
  if (typeof spec.minRarity === "number" && spec.minRarity > 0) {
    conditions.push("レア度" + spec.minRarity + "以上");
  }

  text += "（" + conditions.join("、") + "）";

  return text;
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
    "G〜、期限 あと" +
    request.deadlineTurns +
    "日）"
  );
}

// 報酬を計算する【仮置き】
//   基本 ＋（料理のレア度 × PER_RARITY）
//       ＋（特殊タグの条件があれば TAG_BONUS）
//       ＋（レア度の下限 × PER_MIN_RARITY）
// 達成時の支払いは、達成した料理のレア度を渡して計算する。
// 依頼に保存する reward（目安）は、レア度に max(1, 下限) を渡した最低額。
function calculateRequestReward(spec, dishRarity) {
  if (!spec) return REQUEST_REWARD_BASE;

  const rarity = typeof dishRarity === "number" ? dishRarity : 1;

  let reward = REQUEST_REWARD_BASE + rarity * REQUEST_REWARD_PER_RARITY;

  if (spec.requiredTag) {
    reward += REQUEST_REWARD_TAG_BONUS;
  }

  if (typeof spec.minRarity === "number" && spec.minRarity > 0) {
    reward += spec.minRarity * REQUEST_REWARD_PER_MIN_RARITY;
  }

  return reward;
}

// 所持している食材・調味料の fixedTag の一覧を返す（重複なし）
// 依頼のタグ指定は、ここにあるタグだけから選ぶ
// （fixedTag 持ちを入手するまでは、タグ指定の依頼は来ない）
function getOwnedFixedTags() {
  const tags = [];

  function collect(kind, list) {
    if (!Array.isArray(list)) return;
    list.forEach(function (item) {
      if (
        item &&
        typeof item.fixedTag === "string" &&
        item.fixedTag &&
        typeof isItemOwned === "function" &&
        isItemOwned(kind, item.id) &&
        !tags.includes(item.fixedTag)
      ) {
        tags.push(item.fixedTag);
      }
    });
  }

  collect("ingredients", typeof ingredients !== "undefined" ? ingredients : []);
  collect("seasonings", typeof seasonings !== "undefined" ? seasonings : []);

  return tags;
}

// 依頼の条件（4項目＋任意の追加条件）をランダムに作る
// 特殊タグの指定とレア度の下限は、それぞれ独立に確率で付く。
// ただしタグ指定は、fixedTag 持ちの食材・調味料を所持しているときだけ付き、
// 指定されるタグは所持している fixedTag の中から選ぶ
function generateRequestSpec() {
  const spec = {
    main: pickRandom(validDishValues.main),
    richness: pickRandom(validDishValues.richness),
    cooking: pickRandom(validDishValues.cooking),
    style: pickRandom(validDishValues.style),
    requiredTag: null,
    minRarity: 0,
  };

  const ownedFixedTags = getOwnedFixedTags();
  if (ownedFixedTags.length > 0 && Math.random() < REQUEST_TAG_CHANCE) {
    spec.requiredTag = pickRandom(ownedFixedTags);
  }

  if (Math.random() < REQUEST_MIN_RARITY_CHANCE) {
    spec.minRarity =
      REQUEST_MIN_RARITY_MIN +
      Math.floor(
        Math.random() * (REQUEST_MIN_RARITY_MAX - REQUEST_MIN_RARITY_MIN + 1),
      );
  }

  return spec;
}

// 店主への依頼を1件作って、一覧に加える。上限に達していたら null
// requesterType："adventurer"（冒険者）か "npc"（町の人など）
// 冒険者の場合は adventurer を渡す。町の人の場合は名前を候補から選ぶ
function createShopRequest(requesterType, adventurer) {
  if (!state) return null;
  if (getShopRequests().length >= REQUEST_MAX_ACTIVE) return null;

  const spec = generateRequestSpec();

  state.shopRequestCounter++;

  const request = {
    id: "sr" + state.shopRequestCounter,
    requesterType: requesterType,
    requesterId: requesterType === "adventurer" ? adventurer.id : null,
    requesterName:
      requesterType === "adventurer"
        ? adventurer.name
        : pickRandom(REQUEST_NPC_NAMES),
    spec: spec,
    // 一覧表示用の目安（最低額）。実際の支払いは達成時に計算し直す
    reward: calculateRequestReward(spec, Math.max(1, spec.minRarity)),
    deadlineTurns: REQUEST_DEADLINE_DAYS,
    createdDay: day,
  };

  state.shopRequests.push(request);
  saveGame();

  return request;
}

// ===== (a) 冒険者からの依頼 =====

// その冒険者について、判明した「好み」の数を数える
// 料理・酒の好み（knowledge の foodPref／drinkPref で、評価点が入っている項目）と、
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
// total：好みの項目の総数（料理の好み＋酒の好み＋特殊な好み（大好き・苦手））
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
// 2つの軸（友好度と、好みの判明率）の平均。情報交換のボーナスや、
// 店主への依頼を頼んでくる条件の判定に使う
function getRelationshipScore(adventurer) {
  const friendship = getFriendship(adventurer.id);
  const knowledgeInfo = getPreferenceKnowledge(adventurer);

  return Math.round((friendship + knowledgeInfo.ratio) / 2);
}

// 会話のあとに、その冒険者が店主への依頼を頼んでくるかの判定と作成
// 条件：その冒険者との関係性（友好度と好みの判明率の平均）が
//       REQUEST_FRIEND_MIN_RELATIONSHIP 以上、
//       同時に抱えられる上限未満、その冒険者の依頼がまだ無いこと。
//       そのうえで、会話のたびに REQUEST_FRIEND_CHANCE の確率で頼んでくる。
// 頼んできたら依頼を返し、そうでなければ null
function maybeCreateAdventurerRequest(adventurer) {
  if (!state || !adventurer) return null;
  if (getShopRequests().length >= REQUEST_MAX_ACTIVE) return null;

  const alreadyAsked = getShopRequests().some(function (request) {
    return (
      request.requesterType === "adventurer" &&
      request.requesterId === adventurer.id
    );
  });
  if (alreadyAsked) return null;

  if (getRelationshipScore(adventurer) < REQUEST_FRIEND_MIN_RELATIONSHIP) {
    return null;
  }

  if (Math.random() >= REQUEST_FRIEND_CHANCE) return null;

  const request = createShopRequest("adventurer", adventurer);
  if (!request) return null;

  addLog(
    day +
      "日目：" +
      adventurer.name +
      "から、" +
      shopRequestToText(request) +
      "が届いた。",
  );

  pushTelop(adventurer.name + "から店主への依頼が届いた");

  return request;
}

// ===== (b) 町の人からの依頼と、期限の処理 =====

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

// 1日に1回だけ、店主への依頼の期限処理と、町の人からの新しい依頼の追加を行う
// 呼ぶタイミングは依頼（斡旋）の処理と同じ「朝の行動が終わって、営業準備へ進むとき」
// （morning.js の morning()／finishMarket()／finishCommerce()、dishes.js の finishCooking()）
// 先に期限を進めてから新しい依頼を足すので、届いたばかりの依頼の期限は減らない
function processDailyShopRequests() {
  if (!state) return;
  if (state.requestProcessedDay === day) return;

  state.requestProcessedDay = day;

  tickShopRequestDeadlines();

  // 町の人や偉い人などからの依頼（上限未満のときだけ、確率で届く）
  if (
    getShopRequests().length < REQUEST_MAX_ACTIVE &&
    Math.random() < REQUEST_NPC_CHANCE
  ) {
    const request = createShopRequest("npc", null);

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
// 4項目のうち主材は必須で、合わせて3項目以上が一致すること。
// 特殊タグの指定があればそのタグが付いていて、
// レア度の下限があれば、料理のレア度がそれ以上であること
function shopRequestMatchesDish(request, dish) {
  if (!request || !request.spec || !dish) return false;

  const spec = request.spec;

  if (dish.main !== spec.main) return false;

  const matchedCount = ["main", "richness", "cooking", "style"].filter(
    function (key) {
      return dish[key] === spec[key];
    },
  ).length;
  if (matchedCount < 3) return false;

  if (spec.requiredTag) {
    if (!Array.isArray(dish.tags) || !dish.tags.includes(spec.requiredTag)) {
      return false;
    }
  }

  if (typeof spec.minRarity === "number" && spec.minRarity > 0) {
    if (getDishRarity(dish) < spec.minRarity) return false;
  }

  return true;
}

// 営業開始時に「今日出す料理」として選ばれた料理について呼ぶ。
// 条件に合う依頼があれば達成処理をする。
// 料理を作った（生成した）だけでは呼ばれないので、達成にはならない。
// 依頼人が冒険者で、その人が斡旋依頼で冒険中（isAdventurerAway）のときは
// 達成せずに残す（戻ってから、その料理をまた出せば達成になる）。
// 先送りのときは記録も出さない（同じ料理を出すたびに記録が増えるのを防ぐため）。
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

    // 依頼した冒険者が冒険中のあいだは、達成を先送りする
    if (
      request.requesterType === "adventurer" &&
      typeof isAdventurerAway === "function" &&
      isAdventurerAway(request.requesterId)
    ) {
      remaining.push(request);
      return;
    }

    // 達成：報酬（達成した料理のレア度で計算）と評判を払う
    const reward = calculateRequestReward(request.spec, getDishRarity(dish));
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
        { text: String(request.reward) + "〜", num: true },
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
