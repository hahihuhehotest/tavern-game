// ===== このファイルについて =====
// data/ フォルダの、マスターデータ（変わらないデータ）の読み込みと、形式のチェック。

// マスターデータ
let adventurers = [];
let ingredients = [];
let seasonings = [];
let drinks = [];

// 冒険者のマスター（読み込んだままの控え）
// ゲーム中は adventurers のほうが、その周回用の名簿（state.rosterAdventurers）
// に差し替わる。固定コアや purpose の一覧は、こちらから取る
let adventurerMaster = [];

// 名前データ（data/names.json）：冒険者の生成に使う名前プールと姓プール
// pools：{ "種族|性別": [{ name, romaji }] }、surnames：{ "種族": [{ name, romaji }] }
let namesData = null;

// 地方データ（data/regions.json）：地方ごとの街道・場所・大型モンスター・竜の名前
let regionsData = [];

// 商会データ（data/commerce.json）：商会で買える、少しレアな食材・調味料・飲み物の候補の一覧
// 各エントリは { id, kind（ingredient／seasoning／drink）, name, price,
// condition（null＝最初から買える基本品、または解放条件）, conditionText }
// 解放条件の種類は areaInfo（地方の情報度）／placeSurvey（場所の調査度）／
// development（地方の開拓度）の3種。数値・条件はどれも【仮置き】
let commerceData = [];

// 地域限定イベントデータ（data/region-events.json）：地域ごとの条件付き道中イベント
// 各イベントは { id, area, placeIndex（任意）, conditions（発生条件のAND。
// 商会の解放条件と同じ areaInfo／placeSurvey／development）, text（イベント文章）,
// rumorText（市場の噂のヒント文。任意）, reward（{ kind, id, rawMaterial（飲み物の
// 場合の原料名。任意） }。kind は ingredient／seasoning／drink）,
// price（商会④の価格。任意） }
// 報酬マスターの acquisition.route は "event" である必要がある
let regionEventsData = [];

// 装飾品データ（data/decorations.json）：店に設置できる装飾品のマスター
// 各アイテムは { id, name, placeType（entrance／interior／kitchen）, rarity（1〜5）,
//   effect（{ kind, value }。種類で concept／ability／area を追加）, price,
//   sources（{ commerce, gift, keepsake, event }）, description }
// sources.commerce は null（商会で売らない）か { condition, conditionText }。
// condition が null なら初めから買える。条件の種類は商会のレア品と同じ3種。
let decorationsData = [];

// 性格データ（data/personalities.json）：性格の種類と口調、性格マトリクス
// types：[{ name, tone }]、matrix：{ "勇敢さ|判断傾向": [性格名×3] }
let personalitiesData = null;

// 料理データ
// data/dishes.json に書いた料理（あれば）と、ゲーム中に作った料理が入る
// 作った料理には generated: true が付く
let dishes = [];

// JSONファイルを読み込む（10秒で打ち切り、失敗の理由を分かりやすく返す）
// ファイルが見つからないときは、エラーに httpStatus（404 など）が付く
async function fetchJson(path, label) {
  const controller = new AbortController();
  const timer = setTimeout(function() {
    controller.abort();
  }, 10000);

  try {
    const response = await fetch(path, {
      signal: controller.signal,
      cache: "no-store"
    });

    if (!response.ok) {
      const httpError = new Error(
        label + "データを取得できませんでした。HTTP " + response.status +
        "（" + path + " の場所と名前を確認してください）"
      );
      httpError.httpStatus = response.status;
      throw httpError;
    }

    return await response.json();
  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error(
        label + "データの取得が10秒以内に終わりませんでした。"
      );
    }

    if (error instanceof SyntaxError) {
      throw new Error(
        label + "データのJSON形式が正しくありません。" +
        "カンマの抜けや余分なカンマ、ダブルクォートの閉じ忘れを確認してください。" +
        "（" + path + "：" + error.message + "）"
      );
    }

    if (error instanceof TypeError) {
      throw new Error(
        label + "データを取得できませんでした。" +
        "ファイルを直接開いている場合は、ローカルサーバーやGitHub Pagesなど経由で開いてください。"
      );
    }

    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// ===== ゲーム設定（data/settings.json） =====

// 設定を読み込んで、config.js の標準値を上書きする（ファイルがなければ標準値のまま）
async function loadSettings() {
  let data = null;

  try {
    data = await fetchJson("./data/settings.json", "ゲーム設定");
  } catch (error) {
    if (error.httpStatus === 404) {
      dataWarnings.push(
        "data/settings.json が見つからないので、標準の設定で始めます。"
      );
      return;
    }

    throw error;
  }

  if (!isPlainObject(data)) {
    throw new Error("ゲーム設定（settings.json）が、{ } の形式ではありません。");
  }

  // 数字の設定を読む（数字でない・範囲外のときは、標準値のまま警告を出す）
  function readNumber(key, fallback, min, integer) {
    if (!(key in data)) return fallback;

    const value = data[key];

    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      (min !== undefined && value < min) ||
      (integer && !Number.isInteger(value))
    ) {
      dataWarnings.push(
        "settings.json の " + key + " の値が正しくないので、標準の値（" +
        fallback + "）を使います。"
      );
      return fallback;
    }

    return value;
  }

  INITIAL_MONEY = readNumber("initial_money", INITIAL_MONEY, 0, true);
  INITIAL_REPUTATION = readNumber("initial_reputation", INITIAL_REPUTATION);

  MORNING_BONUS_MONEY = readNumber("morning_bonus_money", MORNING_BONUS_MONEY, 0, true);
  MORNING_BONUS_REPUTATION = readNumber("morning_bonus_reputation", MORNING_BONUS_REPUTATION);

  PURCHASE_MIN_RARITY = readNumber("purchase_min_rarity", PURCHASE_MIN_RARITY, 0);
  PURCHASE_MAX_RARITY = readNumber("purchase_max_rarity", PURCHASE_MAX_RARITY, 0);

  ORDER_AVERAGE = readNumber("order_average", ORDER_AVERAGE);
  FAVORITE_AVERAGE = readNumber("favorite_average", FAVORITE_AVERAGE);

  STAGE_ADVANCE_NORMAL = readNumber(
    "stage_advance_normal", STAGE_ADVANCE_NORMAL, 0, true
  );
  STAGE_ADVANCE_FAVORITE = readNumber(
    "stage_advance_favorite", STAGE_ADVANCE_FAVORITE, 0, true
  );
  HINT_COUNT = readNumber("hint_count", HINT_COUNT, 0, true);

  // 最初から持っている料理（"all" か、IDの一覧）
  // 食材・調味料・飲み物の初期所有は、各マスター品の acquisition.route が
  // "initial" のものに決まる（2026-12-12。settings では変えられない）
  if ("initial_owned_dishes" in data) {
    const value = data["initial_owned_dishes"];
    const valid =
      value === "all" ||
      (Array.isArray(value) && value.every(function(id) {
        return typeof id === "string";
      }));

    if (!valid) {
      dataWarnings.push(
        "settings.json の initial_owned_dishes は、\"all\" か、IDの一覧にしてください。標準の値（all）を使います。"
      );
    } else {
      INITIAL_OWNED_DISHES = value;
    }
  }
}

// ===== 冒険者 =====

async function loadAdventurers() {
  const data = await fetchJson("./data/" + ADVENTURERS_DATA_FILE, "冒険者");

  if (!Array.isArray(data) || data.length === 0) {
    throw new Error("冒険者データが空か、配列形式ではありません。");
  }

  const ids = new Set();

  data.forEach(function(a) {
    if (
      !a.id || !a.name || !a.race ||
      !a.purpose || !a.dialogue
    ) {
      throw new Error(
        "冒険者に id、name、race、purpose、dialogue が必要です。"
      );
    }

    if (ids.has(a.id)) {
      throw new Error("冒険者IDが重複しています：" + a.id);
    }
    ids.add(a.id);

    if (!validRanks.includes(a.rank)) {
      throw new Error(a.name + "のランクが不正です。");
    }

    if (!a.abilities || !a.personality) {
      throw new Error(
        a.name + "に abilities または personality がありません。"
      );
    }

    abilityFields.forEach(function(field) {
      const value = a.abilities[field.key];

      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < 1 ||
        value > 10 ||
        !Number.isInteger(value)
      ) {
        throw new Error(
          a.name + "の" + field.label + "は1～10の整数にしてください。"
        );
      }
    });

    if (!validBravery.includes(a.personality.bravery)) {
      throw new Error(a.name + "の勇敢さの設定が不正です。");
    }

    if (!validJudgment.includes(a.personality.judgment)) {
      throw new Error(a.name + "の判断傾向の設定が不正です。");
    }

    // 飲み物の好みを新方式（理想値）にそろえる
    // （マスターの旧カテゴリ好みは、一番好きな旧値から理想値へ移行する）
    if (typeof normalizeDrinkPreferences === "function") {
      normalizeDrinkPreferences(a);
    }

    // 料理・飲み物の好み（各項目の、すべての値に評価点が必要）
    if (
      !a.preferences ||
      !a.preferences.dish ||
      !a.preferences.drink
    ) {
      throw new Error(
        a.name + "に preferences（dish と drink）がありません。"
      );
    }

    PREF_CATEGORY_NAMES.forEach(function(category) {
      const info = PREF_CATEGORIES[category];
      const prefs = a.preferences[category];

      Object.keys(info.values).forEach(function(key) {
        const ratings = prefs[key];

        if (!ratings || typeof ratings !== "object") {
          throw new Error(
            a.name + "の" + info.heading + "に「" + info.labels[key] +
            "」（" + key + "）の評価がありません。"
          );
        }

        info.values[key].forEach(function(value) {
          if (!VALID_RATINGS.includes(ratings[value])) {
            throw new Error(
              a.name + "の" + info.heading + "（" + info.labels[key] +
              "「" + value + "」）の評価点が不正です：" + ratings[value] +
              "（5、4、3、0、-1、-2のいずれか）"
            );
          }
        });
      });
    });
  });

  adventurers = data;
  adventurerMaster = data;
}

// ===== 名前プール =====

// 名前データを読み込む（data/names.json）
// 冒険者の生成（generation.js）が使う、種族×性別ごとの名前プールと、
// プールが足りなくなったときの種族ごとの姓プール
async function loadNames() {
  const data = await fetchJson("./data/names.json", "名前");

  if (
    !isPlainObject(data) ||
    !isPlainObject(data.pools) ||
    !isPlainObject(data.surnames)
  ) {
    throw new Error(
      "名前データは pools（名前プール）と surnames（姓プール）が必要です。"
    );
  }

  function checkEntries(entries, where) {
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new Error(where + "が空か、配列形式ではありません。");
    }

    const seenNames = new Set();

    entries.forEach(function (entry) {
      if (
        !entry ||
        typeof entry.name !== "string" ||
        entry.name === "" ||
        typeof entry.romaji !== "string" ||
        entry.romaji === ""
      ) {
        throw new Error(where + "には name と romaji が必要です。");
      }

      if (seenNames.has(entry.name)) {
        throw new Error(where + "に名前が重複しています：" + entry.name);
      }
      seenNames.add(entry.name);
    });
  }

  Object.keys(data.pools).forEach(function (key) {
    checkEntries(data.pools[key], "名前プール「" + key + "」");
  });

  Object.keys(data.surnames).forEach(function (race) {
    checkEntries(data.surnames[race], "姓プール「" + race + "」");
  });

  namesData = data;
}

// ===== 地方 =====

// 地方データを読み込む（data/regions.json）
// 地方ごとに { area, roadName, places, largeMonster, dragon }
// places の各要素は { name, unlock } の形にそろえて保持する：
//   name  ：場所の名前
//   unlock：解放条件の一覧（[{ place, min }, ...]）。
//           place は同じ地方内の場所の番号（0から）、min はその場所の
//           調査度の下限。条件が無い（空の）場所は最初から探索できる。
// データ側では、条件の無い場所は文字列だけでも書ける（読み込み時に変換する）。
async function loadRegions() {
  const data = await fetchJson("./data/regions.json", "地方");

  if (!Array.isArray(data) || data.length === 0) {
    throw new Error("地方データが空か、配列形式ではありません。");
  }

  const areas = new Set();

  data.forEach(function (region) {
    if (
      !region ||
      typeof region.area !== "string" ||
      region.area === "" ||
      typeof region.roadName !== "string" ||
      !Array.isArray(region.places) ||
      region.places.length === 0 ||
      typeof region.largeMonster !== "string" ||
      typeof region.dragon !== "string"
    ) {
      throw new Error(
        "地方データには area、roadName、places（1つ以上の場所）、" +
          "largeMonster、dragon が必要です。",
      );
    }

    // 場所を { name, unlock } の形にそろえながら、解放条件を検証する
    region.places = region.places.map(function (place, placeIndex) {
      // 文字列だけの場所は、条件なしとして扱う
      if (typeof place === "string" && place !== "") {
        return { name: place, unlock: [] };
      }

      if (
        !place ||
        typeof place.name !== "string" ||
        place.name === "" ||
        (place.unlock !== undefined && !Array.isArray(place.unlock))
      ) {
        throw new Error(
          "地方「" +
            region.area +
            "」の場所データが不正です（name が必要です）。",
        );
      }

      const unlock = (place.unlock || []).map(function (condition) {
        if (
          !condition ||
          !Number.isInteger(condition.place) ||
          condition.place < 0 ||
          condition.place >= region.places.length ||
          condition.place === placeIndex ||
          !Number.isInteger(condition.min) ||
          condition.min < 1 ||
          condition.min > 100
        ) {
          throw new Error(
            "地方「" +
              region.area +
              "」の場所「" +
              place.name +
              "」の解放条件が不正です" +
              "（place は同じ地方の他の場所の番号、min は 1〜100）。",
          );
        }

        return { place: condition.place, min: condition.min };
      });

      return { name: place.name, unlock: unlock };
    });

    if (areas.has(region.area)) {
      throw new Error("地方が重複しています：" + region.area);
    }
    areas.add(region.area);
  });

  regionsData = data;
}

// ===== 商会 =====

// 商会データを読み込む（data/commerce.json）
// 商会で買える、少しレアな食材・調味料・飲み物の候補の一覧（2026-12-12 に
// 基本品9種＋地域連動品18種の計27種へ増量。調味料も扱うようになった）。
// エントリの id は対応するマスターにある id で、そのマスター側の
// acquisition.route が "commerce" である必要がある。
// 解放条件（condition）は null（基本品：最初から買える）か、次の3種のいずれか：
//   areaInfo   ：{ type, area, min }              その地方の情報度が min 以上
//   placeSurvey：{ type, area, placeIndex, min } その地方の場所の調査度が min 以上
//   development：{ type, area, min }              その地方の開拓度が min ％以上
// 地方データ（regions.json）を先に読み込んでおくこと（地方・場所の確認に使う）
async function loadCommerce() {
  const data = await fetchJson("./data/commerce.json", "商会");

  if (!Array.isArray(data)) {
    throw new Error("商会データが配列形式ではありません。");
  }

  const ids = new Set();
  const areas = getRegionAreas();

  data.forEach(function (entry) {
    if (
      !entry ||
      typeof entry.id !== "string" ||
      entry.id === "" ||
      (entry.kind !== "ingredient" &&
        entry.kind !== "seasoning" &&
        entry.kind !== "drink") ||
      typeof entry.name !== "string" ||
      entry.name === "" ||
      !Number.isInteger(entry.price) ||
      entry.price <= 0 ||
      (entry.condition !== null && !isPlainObject(entry.condition)) ||
      (entry.condition !== null &&
        (typeof entry.conditionText !== "string" ||
          entry.conditionText === ""))
    ) {
      throw new Error(
        "商会データには id、kind（ingredient／seasoning／drink）、name、" +
          "正の整数の price、condition（null か解放条件）が必要です" +
          "（条件がある場合は conditionText も必要です）。",
      );
    }

    if (ids.has(entry.id)) {
      throw new Error("商会データのIDが重複しています：" + entry.id);
    }
    ids.add(entry.id);

    // 対応するマスターに実在し、入手経路が商会（route: commerce）であること
    const masterList =
      entry.kind === "ingredient"
        ? ingredients
        : entry.kind === "seasoning"
          ? seasonings
          : drinks;
    const master = masterList.find(function (item) {
      return item.id === entry.id;
    });

    if (!master) {
      throw new Error(
        "商会データの「" +
          entry.name +
          "」（" +
          entry.id +
          "）が、対応するマスターにありません。",
      );
    }

    if (!master.acquisition || master.acquisition.route !== "commerce") {
      throw new Error(
        "商会データの「" +
          entry.name +
          "」（" +
          entry.id +
          "）は、マスター側の acquisition.route が \"commerce\" である必要があります。",
      );
    }

    if (master.name !== entry.name) {
      dataWarnings.push(
        "商会データの「" +
          entry.id +
          "」の名前がマスターと違うので、マスターの名前（" +
          master.name +
          "）を使います。",
      );
    }

    const condition = entry.condition;

    // 条件なし（基本品）は最初から買えるので、条件のチェックはしない
    if (condition === null) return;

    if (!areas.includes(condition.area)) {
      throw new Error(
        "商会データの「" +
          entry.name +
          "」の解放条件の地方が不正です：" +
          condition.area,
      );
    }

    if (
      !Number.isInteger(condition.min) ||
      condition.min < 1 ||
      condition.min > 100
    ) {
      throw new Error(
        "商会データの「" +
          entry.name +
          "」の解放条件の min は1〜100の整数にしてください。",
      );
    }

    if (condition.type === "placeSurvey") {
      if (
        !Number.isInteger(condition.placeIndex) ||
        condition.placeIndex < 0 ||
        condition.placeIndex >= getRegionPlaceCount(condition.area)
      ) {
        throw new Error(
          "商会データの「" +
            entry.name +
            "」の解放条件の placeIndex が不正です。",
        );
      }
    } else if (
      condition.type !== "areaInfo" &&
      condition.type !== "development"
    ) {
      throw new Error(
        "商会データの「" +
          entry.name +
          "」の解放条件の type が不正です：" +
          condition.type +
          "（areaInfo／placeSurvey／development のいずれか）",
      );
    }
  });

  // 入手経路が商会のマスター品は、すべて候補リストに載っていること
  // （載っていないと、どこでも手に入らない品になってしまう）
  [ingredients, seasonings, drinks].forEach(function (list) {
    list.forEach(function (item) {
      if (
        item.acquisition &&
        item.acquisition.route === "commerce" &&
        !ids.has(item.id)
      ) {
        throw new Error(
          "「" + item.name + "」（" + item.id + "）は入手経路が商会ですが、" +
            "商会データ（data/commerce.json）に載っていません。",
        );
      }
    });
  });

  commerceData = data;
}


// ===== 地域限定イベント =====

// 発生条件1件の形式チェック（商会の解放条件と同じ3種）
// ownerLabel はエラーメッセージ用の名前（例：「地域限定イベント「天然海塩」」）
function validateAreaCondition(ownerLabel, condition) {
  const areas = getRegionAreas();

  if (!areas.includes(condition.area)) {
    throw new Error(
      ownerLabel + "の条件の地方が不正です：" + condition.area,
    );
  }

  if (
    !Number.isInteger(condition.min) ||
    condition.min < 1 ||
    condition.min > 100
  ) {
    throw new Error(
      ownerLabel + "の条件の min は1〜100の整数にしてください。",
    );
  }

  if (condition.type === "placeSurvey") {
    if (
      !Number.isInteger(condition.placeIndex) ||
      condition.placeIndex < 0 ||
      condition.placeIndex >= getRegionPlaceCount(condition.area)
    ) {
      throw new Error(ownerLabel + "の条件の placeIndex が不正です。");
    }
  } else if (
    condition.type !== "areaInfo" &&
    condition.type !== "development"
  ) {
    throw new Error(
      ownerLabel +
        "の条件の type が不正です：" +
        condition.type +
        "（areaInfo／placeSurvey／development のいずれか）",
    );
  }
}

// 地域限定イベントデータを読み込む（data/region-events.json）
// 食材・調味料・飲み物・地方データを先に読み込んでおくこと（報酬と地方の確認に使う）
async function loadRegionEvents() {
  const data = await fetchJson("./data/region-events.json", "地域限定イベント");

  if (!Array.isArray(data)) {
    throw new Error("地域限定イベントデータが配列形式ではありません。");
  }

  const ids = new Set();
  const areas = getRegionAreas();
  const rewardLists = {
    ingredient: ingredients,
    seasoning: seasonings,
    drink: drinks,
  };

  data.forEach(function (event) {
    if (
      !event ||
      typeof event.id !== "string" ||
      event.id === "" ||
      !areas.includes(event.area) ||
      !Array.isArray(event.conditions) ||
      event.conditions.length === 0 ||
      typeof event.text !== "string" ||
      event.text === "" ||
      !isPlainObject(event.reward) ||
      !rewardLists[event.reward.kind] ||
      typeof event.reward.id !== "string" ||
      event.reward.id === ""
    ) {
      throw new Error(
        "地域限定イベントデータには id、area、conditions（1件以上）、text、" +
          "reward（{ kind: ingredient／seasoning／drink, id }）が必要です。",
      );
    }

    if (ids.has(event.id)) {
      throw new Error("地域限定イベントデータのIDが重複しています：" + event.id);
    }
    ids.add(event.id);

    if (
      event.placeIndex !== undefined &&
      event.placeIndex !== null &&
      (!Number.isInteger(event.placeIndex) ||
        event.placeIndex < 0 ||
        event.placeIndex >= getRegionPlaceCount(event.area))
    ) {
      throw new Error(
        "地域限定イベント「" + event.id + "」の placeIndex が不正です。",
      );
    }

    event.conditions.forEach(function (condition) {
      if (!isPlainObject(condition)) {
        throw new Error(
          "地域限定イベント「" + event.id + "」の条件が不正です。",
        );
      }
      validateAreaCondition("地域限定イベント「" + event.id + "」", condition);
    });

    if (
      event.price !== undefined &&
      (!Number.isInteger(event.price) || event.price <= 0)
    ) {
      throw new Error(
        "地域限定イベント「" + event.id + "」の price は正の整数にしてください。",
      );
    }

    if (
      event.rumorText !== undefined &&
      typeof event.rumorText !== "string"
    ) {
      throw new Error(
        "地域限定イベント「" + event.id + "」の rumorText は文字列にしてください。",
      );
    }

    // 飲み物の報酬は「飲み物の原料を見つけて醸造してもらう」体裁なので、原料名を持つ
    // （2026-12-12 ユーザー決定。自然界で飲み物そのものは見つからない）
    if (
      event.reward.rawMaterial !== undefined &&
      (typeof event.reward.rawMaterial !== "string" ||
        event.reward.rawMaterial === "")
    ) {
      throw new Error(
        "地域限定イベント「" + event.id + "」の reward.rawMaterial は" +
          "空でない文字列にしてください。",
      );
    }

    // 報酬が対応するマスターに実在し、入手経路がイベントであること
    const master = rewardLists[event.reward.kind].find(function (item) {
      return item.id === event.reward.id;
    });

    if (!master) {
      throw new Error(
        "地域限定イベント「" +
          event.id +
          "」の報酬（" +
          event.reward.id +
          "）が、対応するマスターにありません。",
      );
    }

    if (!master.acquisition || master.acquisition.route !== "event") {
      throw new Error(
        "地域限定イベント「" +
          event.id +
          "」の報酬「" +
          master.name +
          "」は、マスター側の acquisition.route が \"event\" である必要があります。",
      );
    }
  });

  // 入手経路がイベントのマスター品は、ちょうど1つのイベントの報酬であること
  // （報酬に無いと手に入らず、複数あると入手経路が曖昧になる）
  const rewardCounts = new Map();
  data.forEach(function (event) {
    const key = event.reward.kind + ":" + event.reward.id;
    rewardCounts.set(key, (rewardCounts.get(key) || 0) + 1);
  });
  [
    ["ingredient", ingredients],
    ["seasoning", seasonings],
    ["drink", drinks],
  ].forEach(function (pair) {
    pair[1].forEach(function (item) {
      if (item.acquisition && item.acquisition.route === "event") {
        const count = rewardCounts.get(pair[0] + ":" + item.id) || 0;
        if (count !== 1) {
          throw new Error(
            "「" + item.name + "」（" + item.id + "）は入手経路がイベントですが、" +
              "地域限定イベントの報酬になっている回数が" + count + "回です（1回にしてください）。",
          );
        }
      }
    });
  });

  // 市場の地域連動品の地方名が実在すること
  // （食材・調味料・飲み物の読み込み時点では地方データが無かったので、ここで確認する）
  [ingredients, seasonings, drinks].forEach(function (list) {
    list.forEach(function (item) {
      const acq = item.acquisition;
      if (acq && acq.route === "market" && acq.area !== undefined &&
          !areas.includes(acq.area)) {
        throw new Error(
          "「" + item.name + "」の acquisition.area が不正です：" + acq.area,
        );
      }
    });
  });

  regionEventsData = data;
}

// ===== 装飾品 =====

// 装飾品データの解放条件のチェック（商会のレア品と同じ形）
// condition が null の品は「初めから買える」ので、ここでは対象にしない
function validateDecorationCondition(itemName, condition) {
  const areas = getRegionAreas();

  if (!areas.includes(condition.area)) {
    throw new Error(
      "装飾品データの「" + itemName + "」の解放条件の地方が不正です：" + condition.area,
    );
  }

  if (
    !Number.isInteger(condition.min) ||
    condition.min < 1 ||
    condition.min > 100
  ) {
    throw new Error(
      "装飾品データの「" + itemName + "」の解放条件の min は1〜100の整数にしてください。",
    );
  }

  if (condition.type === "placeSurvey") {
    if (
      !Number.isInteger(condition.placeIndex) ||
      condition.placeIndex < 0 ||
      condition.placeIndex >= getRegionPlaceCount(condition.area)
    ) {
      throw new Error(
        "装飾品データの「" + itemName + "」の解放条件の placeIndex が不正です。",
      );
    }
  } else if (
    condition.type !== "areaInfo" &&
    condition.type !== "development"
  ) {
    throw new Error(
      "装飾品データの「" +
        itemName +
        "」の解放条件の type が不正です：" +
        condition.type +
        "（areaInfo／placeSurvey／development のいずれか）",
    );
  }
}

// 装飾品データを読み込む（data/decorations.json）
async function loadDecorations() {
  const data = await fetchJson("./data/decorations.json", "装飾品");

  if (!Array.isArray(data)) {
    throw new Error("装飾品データが配列形式ではありません。");
  }

  const ids = new Set();
  const placeTypes = ["entrance", "interior", "kitchen"];
  const abilityKeys = abilityFields.map(function (field) {
    return field.key;
  });

  data.forEach(function (item) {
    if (
      !item ||
      typeof item.id !== "string" ||
      item.id === "" ||
      typeof item.name !== "string" ||
      item.name === "" ||
      !placeTypes.includes(item.placeType) ||
      !Number.isInteger(item.rarity) ||
      item.rarity < 1 ||
      item.rarity > 5 ||
      !Number.isInteger(item.price) ||
      item.price <= 0 ||
      !isPlainObject(item.effect) ||
      !DECORATION_EFFECT_KINDS.includes(item.effect.kind) ||
      typeof item.effect.value !== "number" ||
      !Number.isFinite(item.effect.value) ||
      !isPlainObject(item.sources)
    ) {
      throw new Error(
        "装飾品データには id、name、placeType（entrance／interior／kitchen）、" +
          "rarity（1〜5）、正の整数の price、effect（kind と数値の value）、sources が必要です。",
      );
    }

    if (ids.has(item.id)) {
      throw new Error("装飾品データのIDが重複しています：" + item.id);
    }
    ids.add(item.id);

    const effect = item.effect;

    // 効果の種類ごとの追加項目のチェック
    if (effect.kind === "visitorConcept" && !validDishValues.main.includes(effect.concept)) {
      throw new Error(
        "装飾品データの「" + item.name + "」の visitorConcept の concept が不正です：" + effect.concept,
      );
    }

    if (effect.kind === "abilityBoost" && !abilityKeys.includes(effect.ability)) {
      throw new Error(
        "装飾品データの「" + item.name + "」の abilityBoost の ability が不正です：" + effect.ability,
      );
    }

    if (effect.kind === "infoRegionBonus" && !getRegionAreas().includes(effect.area)) {
      throw new Error(
        "装飾品データの「" + item.name + "」の infoRegionBonus の area が不正です：" + effect.area,
      );
    }

    // 入手区分のチェック（gift／keepsake／event は真偽値。未指定は false 扱い）
    const sources = item.sources;
    ["gift", "keepsake", "event"].forEach(function (key) {
      if (sources[key] !== undefined && typeof sources[key] !== "boolean") {
        throw new Error(
          "装飾品データの「" + item.name + "」の sources." + key + " は真偽値にしてください。",
        );
      }
    });

    // 商会で売る品は、解放条件（null＝初めから買える）を持つこと
    if (sources.commerce !== undefined && sources.commerce !== null) {
      if (!isPlainObject(sources.commerce)) {
        throw new Error(
          "装飾品データの「" + item.name + "」の sources.commerce は null かオブジェクトにしてください。",
        );
      }

      if (sources.commerce.condition !== undefined && sources.commerce.condition !== null) {
        if (!isPlainObject(sources.commerce.condition)) {
          throw new Error(
            "装飾品データの「" + item.name + "」の sources.commerce.condition が不正です。",
          );
        }
        validateDecorationCondition(item.name, sources.commerce.condition);

        if (
          typeof sources.commerce.conditionText !== "string" ||
          sources.commerce.conditionText === ""
        ) {
          throw new Error(
            "装飾品データの「" + item.name + "」には、解放条件の説明（conditionText）が必要です。",
          );
        }
      }
    }
  });

  decorationsData = data;
}

// ===== 性格 =====

// 性格データを読み込む（data/personalities.json）
// types：性格の種類（名前と口調）の一覧
// matrix：勇敢さ×判断傾向の組み合わせごとに、候補の性格を3つ
async function loadPersonalities() {
  const data = await fetchJson("./data/personalities.json", "性格");

  if (
    !isPlainObject(data) ||
    !Array.isArray(data.types) ||
    data.types.length === 0 ||
    !isPlainObject(data.matrix)
  ) {
    throw new Error(
      "性格データは types（性格の一覧）と matrix（組み合わせごとの候補）が必要です。"
    );
  }

  const names = new Set();

  data.types.forEach(function (type) {
    if (
      !type ||
      typeof type.name !== "string" ||
      type.name === "" ||
      typeof type.tone !== "string" ||
      type.tone === ""
    ) {
      throw new Error("性格には name と tone が必要です。");
    }

    if (names.has(type.name)) {
      throw new Error("性格の名前が重複しています：" + type.name);
    }
    names.add(type.name);
  });

  Object.keys(data.matrix).forEach(function (key) {
    const candidates = data.matrix[key];

    if (
      !Array.isArray(candidates) ||
      candidates.length === 0 ||
      !candidates.every(function (name) {
        return names.has(name);
      })
    ) {
      throw new Error(
        "性格マトリクス「" + key +
        "」の候補は、types にある性格名で指定してください。"
      );
    }
  });

  personalitiesData = data;
}

// ===== 食材・調味料 =====

// 入手経路（acquisition）の形式チェックと整形（食材・調味料・飲み物で共通）
// route：initial（初期所有）／market（市場）／commerce（商会）／event（地域限定イベント）／backAlley（裏路地）
// market の品は、area と minInfo があると「その地方の情報度が minInfo 以上で
// 市場の品揃えに加わる」地域連動品になる（地方名の実在チェックは、地方データを
// 読み込んだあとの loadRegionEvents で行う）
function normalizeAcquisition(item, where) {
  const acq = item.acquisition;
  const routes = ["initial", "market", "commerce", "event", "backAlley", "derivative"];

  if (!isPlainObject(acq) || !routes.includes(acq.route)) {
    throw new Error(
      where + "の「" + item.name + "」には acquisition（入手経路）が必要です" +
      "（route は initial／market／commerce／event／backAlley／derivative のいずれか）。"
    );
  }

  // 派生飲み物は、元の飲み物のID（baseId）が必要
  if (acq.route === "derivative") {
    if (typeof acq.baseId !== "string" || acq.baseId === "") {
      throw new Error(
        where + "の「" + item.name + "」は派生飲み物ですが、" +
        "acquisition.baseId（元の飲み物のID）がありません。"
      );
    }
    return { route: "derivative", baseId: acq.baseId };
  }

  if (acq.route === "market" && acq.area !== undefined) {
    if (
      typeof acq.area !== "string" || acq.area === "" ||
      !Number.isInteger(acq.minInfo) || acq.minInfo < 1 || acq.minInfo > 100
    ) {
      throw new Error(
        where + "の「" + item.name + "」の acquisition が不正です" +
        "（市場の地域連動品は area と minInfo（1〜100の整数）が必要です）。"
      );
    }
    return { route: "market", area: acq.area, minInfo: acq.minInfo };
  }

  return { route: acq.route };
}

// 食材・調味料の1件分を、読み込める形に整える
// id の前後の空白は取り除き、rarity が文字列でも数字に直す（どちらも警告を出す）
function normalizeMaterial(item, where) {
  if (
    !item ||
    typeof item.id !== "string" ||
    !item.name ||
    !item.food_text
  ) {
    throw new Error(where + "に id、name、food_text が必要です。");
  }

  const id = item.id.trim();

  if (id === "") {
    throw new Error(where + "の「" + item.name + "」の id が空です。");
  }

  if (id !== item.id) {
    dataWarnings.push(
      where + "の id「" + item.id +
      "」の前後に空白があったので、取り除いて読み込みました。"
    );
  }

  const rarity = Number(item.rarity);

  if (!Number.isFinite(rarity)) {
    throw new Error(
      where + "の「" + item.name + "」の rarity が数字ではありません。"
    );
  }

  if (typeof item.rarity === "string") {
    dataWarnings.push(
      where + "の「" + item.name + "」の rarity が文字列でした。数字（" +
      rarity + "）として読み込みました。"
    );
  }

  const result = {
    id: id,
    name: item.name,
    rarity: rarity,
    food_text: item.food_text,
    description: item.description || ""
  };

  // 特殊タグが付くときの固定タグ（食材・調味料が持つ。例：爆裂唐辛子・斬り裂きワサビ → 激辛）
  if (typeof item.fixedTag === "string" && item.fixedTag !== "") {
    result.fixedTag = item.fixedTag;
  }

  // 入手経路（acquisition）。旧 commerceOnly / eventOnly の印は route から導出する
  // （市場の買い物・初期所有などの除外判定は、従来どおりこの印を見る）
  result.acquisition = normalizeAcquisition(item, where);
  if (result.acquisition.route === "commerce") {
    result.commerceOnly = true;
  }
  if (result.acquisition.route === "event") {
    result.eventOnly = true;
  }
  if (result.acquisition.route === "backAlley") {
    result.backAlleyOnly = true;
  }

  return result;
}

// 食材データを読み込む（data/ingredients/ の4ファイル）
async function loadIngredients() {
  const list = [];
  const ids = new Set();

  for (const def of INGREDIENT_FILES) {
    const data = await fetchJson(
      "./data/ingredients/" + def.file + ".json",
      "食材（" + def.file + ".json）"
    );

    if (!Array.isArray(data)) {
      throw new Error(
        "食材データ（" + def.file + ".json）が配列形式ではありません。"
      );
    }

    data.forEach(function(item) {
      const material = normalizeMaterial(
        item,
        "食材（" + def.file + ".json）"
      );

      if (ids.has(material.id)) {
        throw new Error("食材のIDが重複しています：" + material.id);
      }
      ids.add(material.id);

      material.main = def.main;
      list.push(material);
    });
  }

  if (list.length === 0) {
    throw new Error("食材が1つもありません。");
  }

  ingredients = list;
}

// 調味料データを読み込む（data/seasonings/ の3ファイル）
async function loadSeasonings() {
  const list = [];
  const ids = new Set();

  for (const def of SEASONING_FILES) {
    const data = await fetchJson(
      "./data/seasonings/" + def.file + ".json",
      "調味料（" + def.file + ".json）"
    );

    if (!Array.isArray(data)) {
      throw new Error(
        "調味料データ（" + def.file + ".json）が配列形式ではありません。"
      );
    }

    data.forEach(function(item) {
      const material = normalizeMaterial(
        item,
        "調味料（" + def.file + ".json）"
      );

      if (ids.has(material.id)) {
        throw new Error("調味料のIDが重複しています：" + material.id);
      }
      ids.add(material.id);

      const dishValue = def.values[item.value];

      if (!dishValue) {
        throw new Error(
          "調味料「" + material.name + "」（" + def.file +
          ".json）の value が不正です：" + item.value +
          "（" + Object.keys(def.values).join("、") + "のいずれか）"
        );
      }

      material.field = def.field;
      material.fieldLabel = def.label;
      material.dishValue = dishValue;
      list.push(material);
    });
  }

  if (list.length === 0) {
    throw new Error("調味料が1つもありません。");
  }

  seasonings = list;
}

// ===== 飲み物 =====

// 飲み物データを読み込む
async function loadDrinks() {
  const data = await fetchJson("./data/drinks.json", "飲み物");

  if (!Array.isArray(data) || data.length === 0) {
    throw new Error("飲み物データが空か、配列形式ではありません。");
  }

  const ids = new Set();

  data.forEach(function(d) {
    // マスター固定は原料（type）・度数（alcohol 1〜5）・レア度・大衆向け度。
    // 香り・口当たり・温度は入手時ランダムなのでマスターには持たない
    if (
      !d.id || !d.name || !d.type ||
      !Number.isInteger(d.alcohol) ||
      !Number.isInteger(d.rarity) ||
      !Number.isInteger(d.popularity)
    ) {
      throw new Error(
        "飲み物に id、name、type、alcohol（度数1〜5）、rarity、popularity（大衆向け度1〜3）が必要です。"
      );
    }

    if (ids.has(d.id)) {
      throw new Error("飲み物IDが重複しています：" + d.id);
    }
    ids.add(d.id);

    if (!validDrinkValues.type.includes(d.type)) {
      throw new Error(
        d.name + "の type（原料）が不正です：" + d.type +
        "（" + validDrinkValues.type.join("、") + "のいずれか）"
      );
    }
    if (!validDrinkValues.alcohol.includes(d.alcohol)) {
      throw new Error(d.name + "の alcohol（度数）が不正です：" + d.alcohol + "（1〜5）");
    }
    if (d.rarity < 1 || d.rarity > 5) {
      throw new Error(d.name + "の rarity が不正です：" + d.rarity + "（1〜5）");
    }
    if (d.popularity < 1 || d.popularity > 3) {
      throw new Error(d.name + "の popularity が不正です：" + d.popularity + "（1〜3）");
    }

    // 入手経路（acquisition）。旧 commerceOnly / eventOnly の印は route から導出する
    d.acquisition = normalizeAcquisition(d, "飲み物");
    if (d.acquisition.route === "commerce") {
      d.commerceOnly = true;
    } else {
      delete d.commerceOnly;
    }
    if (d.acquisition.route === "event") {
      d.eventOnly = true;
    } else {
      delete d.eventOnly;
    }
    if (d.acquisition.route === "backAlley") {
      d.backAlleyOnly = true;
    } else {
      delete d.backAlleyOnly;
    }
  });

  // 派生飲み物の元の飲み物が実在すること
  data.forEach(function(d) {
    if (
      d.acquisition.route === "derivative" &&
      !ids.has(d.acquisition.baseId)
    ) {
      throw new Error(
        "派生飲み物「" + d.name + "」の元の飲み物（" +
        d.acquisition.baseId + "）がマスターにありません。"
      );
    }
  });

  drinks = data;
}

// ===== 料理（data/dishes.json は、なくても動く） =====

// あらかじめ書いておいた料理を読み込む
async function loadPresetDishes() {
  let data = [];

  try {
    data = await fetchJson("./data/dishes.json", "料理");
  } catch (error) {
    if (error.httpStatus === 404) {
      data = [];
    } else {
      throw error;
    }
  }

  if (!Array.isArray(data)) {
    throw new Error("料理データが配列形式ではありません。");
  }

  const ids = new Set();

  data.forEach(function(d) {
    if (
      !d.id || !d.name || !d.main ||
      !d.richness || !d.cooking || !d.style
    ) {
      throw new Error(
        "料理に id、name、main、richness、cooking、style が必要です。"
      );
    }

    if (ids.has(d.id)) {
      throw new Error("料理IDが重複しています：" + d.id);
    }
    ids.add(d.id);

    // 好みと照合できない値は、エラーにせず警告だけ出す（評価は「普通」として扱う）
    Object.keys(validDishValues).forEach(function(key) {
      if (!validDishValues[key].includes(d[key])) {
        dataWarnings.push(
          "料理「" + d.name + "」の" + dishFieldLabels[key] +
          "「" + d[key] + "」は、冒険者の好みと一致しない値です（" +
          validDishValues[key].join("、") + "のいずれかにすると照合されます）。"
        );
      }
    });
  });

  dishes = data;

  // 手持ちの料理を決める（存在しないIDは無視）
  if (INITIAL_OWNED_DISHES === "all") {
    ownedDishIds = dishes.map(function(d) { return d.id; });
  } else {
    ownedDishIds = INITIAL_OWNED_DISHES.filter(function(id) {
      return ids.has(id);
    });
  }
}