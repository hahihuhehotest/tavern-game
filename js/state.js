// ===== このファイルについて =====
// ゲームの状態（所持金、日数、所持品、冒険者の状態など）と、その保存・読み込み。
//
// セーブデータは1つにまとめて保存する（state）：
//   player      ：日数、所持金、評判（借金は廃止した。2026-12-07 の簡素化）
//   expansionStage：増築の段階（0が初期状態。段階ごとの内容は config.js の
//                  EXPANSION_STAGES。メニュー料理・出せる飲み物の種類数と一般客のキャパが決まる）
//   items       ：食材・調味料・飲み物ごとの { unlocked（解禁）, owned（所持） }
//                  飲み物は「種類を持っているか」だけで管理する（瓶・在庫は廃止）
//   dishes      ：作った料理
//   menuSelection：メニュー設定（店の情報の「メニュー」タブで設定する
//                  メニュー料理と出す飲み物のID。dishIds / drinkIds が
//                  null のときは未設定で、先頭の手持ちを既定として出す。
//                  空配列は「出さない」の明示的な設定）
//   todaysQuests：その日に提示されている依頼の一覧（questCounter は依頼IDの連番、
//                  questProcessedDay は、その日の依頼を提示した日の記録。
//                  旧セーブの questStock（依頼の在庫）は読み捨てる）
//   activeQuests：冒険者が受けて、進行中の依頼の一覧
//   adventurerProgress：冒険者ごとの冒険の実績（今のランク、同ランクでの成功数、
//                  成功・受諾の累計、帰還直後で来店しない日の記録）
//   adventurerFriendship：店主（プレイヤー）と冒険者それぞれの友好度
//                  （冒険者IDごとに、0〜100 の数で保存する）
//   regionProgress：地方ごとの情報度・調査度（情報度、街道、場所ごと、
//                  大型モンスター、竜。どれも 0〜100。regions.js が管理する）
//   knownUnlockedAreas：解放済みとして把握している地方の一覧
//                  （新規解放の通知に使う。解放自体は regionProgress から
//                  導出する。regions.js の checkRegionUnlocks が更新する）
//   regionEventRewards：入手済みの地域限定イベントIDの一覧
//                  （region-events.js が管理する。再発生・再購入を防ぐ）
//   rumoredItems：市場の噂で名前を聞いた品の一覧（"kind:id" の文字列。
//                  encyclopedia.js の図鑑で「名前だけ判明」として出す）
//   unlockedRanks：来店解禁済みのランク帯の一覧（評判がしきい値に
//                  達したランク帯。一度解禁したら評判が下がっても維持。
//                  adventurer.js の checkRankUnlocks が更新する）
//   knownDishCutoffCount：料理の足切り項目数のうち、通知済みの段階
//                  （評判200で1項目、500で2項目。初めて達したときの
//                  通知に使う。tavern.js の checkDishCutoffNotice が更新する）
//   knownDrinkCutoffCount：飲み物の足切り項目数のうち、通知済みの段階
//                  （評判500で1項目、900で2項目。tavern.js が更新する）
//   items.drinks[id]：{ unlocked, owned, smell, mouthfeel, temperature,
//                  servedCount }。香り・口当たり・温度は入手時にランダムで
//                  決まる個体パラメータ、servedCount は提供杯数
//                  （派生飲み物の解禁判定に使う）
//   knownUnlockedPlaces：見つけたとして把握している「条件つき場所」の一覧
//                  （"地方:番号" の文字列。発見の通知に使う。発見自体は
//                  regionProgress から導出する。regions.js の
//                  checkPlaceUnlocks が更新する）
//   shopRequests：店主への依頼の一覧（斡旋する依頼とは別枠。shopRequestCounter は
//                  依頼IDの連番、requestProcessedDay は、その日に依頼の
//                  発生判定・期限処理をしたかの記録）
//   adventurers ：冒険者ごとの { knowledge（情報の判明状況）, intimacy（親密さ）, flags }
//   advertising ：宣伝の効果の残り期間（市場の宣伝の残り日数、広場の宣伝の
//                  コンセプトと残りターン。morning.js が管理する）
//   rosterAdventurers：その周回用の冒険者名簿（固定コア＋生成冒険者）。
//                  新規ゲームのときに generation.js が生成し、
//                  ゲーム全体はこの名簿を adventurers として使う
//   flags       ：全体のフラグ（まだ使っていない）
//   world       ：世界の状況（まだ使っていない）
//
// 日数・所持金・評判は、使いやすいように day、money、reputation という変数でも持ち、
// 保存するときに state.player へ写している。

// ===== 実行中の状態（保存しない） =====
// 現在の段階
// morning：朝の行動 ／ cooking：酒場で仕込み ／ market：市場 ／ commerce：商会
// preparation：営業準備 ／ tavern：酒場の営業
let phase = "morning";
let todaysMenu = {};

// 対応が済んだ冒険者の人数（会話した人＋注文しなかった人）
let handledCount = 0;
let currentAdventurerIndex = 0;

// 同じ名前の料理ができて、どちらを残すか選んでいる最中の情報（選んでいないときは null）
let pendingDish = null;

// 今回の仕込みで、すでに料理を作ったか（仕込みで料理を作れるのは1回だけ）
let cookedThisVisit = false;

// データ読み込み時の警告（読み込み後に記録へ出す）
const dataWarnings = [];

// ===== ゲームの状態（保存する） =====
let day = 1;
let money = INITIAL_MONEY;
let reputation = INITIAL_REPUTATION;

// ゲーム中に作った料理の数（料理のIDをつけるために使う）
let generatedCounter = 0;

// セーブデータ本体
let state = null;

// 冒険者ごとの情報の判明状況（state.adventurers[id].knowledge と同じもの）
let knowledge = {};

// 持っている食材・調味料・飲み物・料理のID（state から作る）
let ownedIngredientIds = [];
let ownedSeasoningIds = [];
let ownedDrinkIds = [];
let ownedDishIds = [];

// ===== 状態の作成 =====

// 飲み物の入手時ランダム項目（香り・口当たり・温度）を1つ分抽選する
// 入手経路によらず、入手した時点で決まる（2026-12-16 飲み物再設計）
function rollDrinkInstanceParams() {
  const params = {};
  Object.keys(DRINK_INSTANCE_PARAM_RANGES).forEach(function (key) {
    const range = DRINK_INSTANCE_PARAM_RANGES[key];
    params[key] =
      range[0] + Math.floor(Math.random() * (range[1] - range[0] + 1));
  });
  return params;
}

// 飲み物の所持記録に個体パラメータが無ければ抽選して付ける
function ensureDrinkInstanceParams(record) {
  if (!record) return record;
  const rolled = rollDrinkInstanceParams();
  Object.keys(DRINK_INSTANCE_PARAM_RANGES).forEach(function (key) {
    const range = DRINK_INSTANCE_PARAM_RANGES[key];
    if (
      !Number.isInteger(record[key]) ||
      record[key] < range[0] ||
      record[key] > range[1]
    ) {
      record[key] = rolled[key];
    }
  });
  if (!Number.isInteger(record.servedCount) || record.servedCount < 0) {
    record.servedCount = 0;
  }
  return record;
}

// 新しいゲームの、最初の状態を作る
function createNewState() {
  const items = { ingredients: {}, seasonings: {}, drinks: {} };

  // 最初から持っているのは、入手経路が初期所有（acquisition.route が
  // "initial"）の品だけ（2026-12-12 ユーザー決定で相当絞った：
  // 肉・魚・穀物・野菜 各1、調味料2、飲み物3の計9種）。
  // 既存セーブの所有は normalizeState がそのまま引き継ぐので減らない
  [
    ["ingredients", ingredients],
    ["seasonings", seasonings],
    ["drinks", drinks],
  ].forEach(function (pair) {
    pair[1].forEach(function (item) {
      const owned = !!(
        item.acquisition && item.acquisition.route === "initial"
      );
      items[pair[0]][item.id] = {
        unlocked: true,
        owned: owned,
      };
      // 初期所有の飲み物も、入手時パラメータを抽選して持たせる
      if (pair[0] === "drinks") {
        ensureDrinkInstanceParams(items[pair[0]][item.id]);
      }
    });
  });

  return {
    version: STATE_VERSION,
    player: {
      day: 1,
      money: INITIAL_MONEY,
      reputation: INITIAL_REPUTATION,
    },
    expansionStage: 0,
    items: items,
    // メニュー設定（店の情報の「メニュー」タブで設定。null は未設定で、
    // 先頭の手持ち料理・飲み物が既定として出る）
    menuSelection: { dishIds: null, drinkIds: null },
    dishes: { counter: 0, list: [] },
    todaysQuests: [],
    questCounter: 0,
    questProcessedDay: 0,
    // 依頼傾向（依頼状況画面で設定。null は指定なし。quests.js が管理する）
    // area：地域／category：種類／rank：中心ランク／rankFloor：ランク下限
    questTendency: { area: null, category: null, rank: null, rankFloor: null },
    adventureProcessedDay: 0,
    activeQuests: [],
    shopRequests: [],
    shopRequestCounter: 0,
    requestProcessedDay: 0,
    adventurerProgress: {},
    adventurerFriendship: {},
    // 宣伝の効果（市場の宣伝は残り日数、広場の宣伝はコンセプトと残りターン。
    // 0 / null は効果なし。morning.js が管理する）
    advertising: { marketDaysLeft: 0, plazaConcept: null, plazaDaysLeft: 0 },
    // 店の装飾品（decorations.js が管理する）
    // owned：所持している装飾品のIDの一覧
    // equipped：スロットごとの装備中の装飾品ID（DECORATION_SLOTS の key。未装備は null）
    decorations: {
      owned: [],
      equipped: { entrance: null, interior1: null, interior2: null, interior3: null, kitchen: null },
    },
    regionProgress: createAllRegionProgress(),
    // 解放済みとして把握している地方（新規解放の通知に使う。
    // regions.js の checkRegionUnlocks が更新する）
    knownUnlockedAreas: [REGION_START_AREA],
    // 見つけたとして把握している条件つき場所（発見の通知に使う。
    // regions.js の checkPlaceUnlocks が更新する。新しいゲームでは
    // まだ何も見つかっていない）
    knownUnlockedPlaces: [],
    // 入手済みの地域限定イベント（region-events.js が管理する）
    regionEventRewards: [],
    // 市場の噂で名前を聞いた品（encyclopedia.js の図鑑が管理する）
    rumoredItems: [],
    // 来店解禁済みのランク帯（adventurer.js の checkRankUnlocks が更新する。
    // 新しいゲームでは初期評判で解禁される E・F・G のみ）
    unlockedRanks: computeUnlockedRanks(INITIAL_REPUTATION),
    // 料理の足切りの通知済み段階（新しいゲームでは未通知）
    knownDishCutoffCount: 0,
    // 飲み物の足切りの通知済み段階（新しいゲームでは未通知）
    knownDrinkCutoffCount: 0,
    adventurers: {},
    // 名簿は、データ読み込みのあとで applyRosterToGame が用意する
    // （この関数は data-loader.js より先に読み込まれるので、ここでは生成しない）
    rosterAdventurers: null,
    flags: {},
    world: { activeEffects: [] },
  };
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// 保存してあったデータを、今のマスターデータに合わせて整える
// マスターに新しく増えた食材・飲み物などは、「持っていない」状態で加わる
function normalizeState(saved) {
  const s = isPlainObject(saved) ? saved : {};
  const p = isPlainObject(s.player) ? s.player : {};

  const result = { version: STATE_VERSION };

  // 借金は廃止したので、旧セーブに debt が残っていても読み込まない（無視する）
  result.player = {
    day: Number.isInteger(p.day) && p.day >= 1 ? p.day : 1,
    money: Number.isFinite(p.money) ? Math.max(0, p.money) : INITIAL_MONEY,
    reputation: Number.isFinite(p.reputation)
      ? p.reputation
      : INITIAL_REPUTATION,
  };

  // 増築の段階（無い古いセーブでは0。範囲外の値は、最終段階までに丸める）
  result.expansionStage =
    Number.isInteger(s.expansionStage) && s.expansionStage >= 0
      ? Math.min(s.expansionStage, EXPANSION_STAGES.length - 1)
      : 0;

  const savedItems = isPlainObject(s.items) ? s.items : {};
  result.items = { ingredients: {}, seasonings: {}, drinks: {} };

  [
    ["ingredients", ingredients],
    ["seasonings", seasonings],
    ["drinks", drinks],
  ].forEach(function (pair) {
    const kind = pair[0];
    const master = pair[1];
    const savedKind = isPlainObject(savedItems[kind]) ? savedItems[kind] : {};

    master.forEach(function (item) {
      const record = isPlainObject(savedKind[item.id])
        ? savedKind[item.id]
        : {};

      result.items[kind][item.id] = {
        unlocked: typeof record.unlocked === "boolean" ? record.unlocked : true,
        owned: typeof record.owned === "boolean" ? record.owned : false,
      };

      // 飲み物の個体パラメータ（香り・口当たり・温度）と提供杯数。
      // 旧セーブの所持飲み物には、読み込み時にランダム付与する
      if (kind === "drinks") {
        const drinkRecord = result.items[kind][item.id];
        ["smell", "mouthfeel", "temperature"].forEach(function (key) {
          if (Number.isInteger(record[key])) {
            drinkRecord[key] = record[key];
          }
        });
        drinkRecord.servedCount =
          Number.isInteger(record.servedCount) && record.servedCount >= 0
            ? record.servedCount
            : 0;
        if (drinkRecord.owned) {
          ensureDrinkInstanceParams(drinkRecord);
        }
      }
    });
  });

  // 旧セーブの移行：飲み物の倉庫（drinkWarehouse）が残っているセーブでは、
  // 倉庫に入っていた飲み物の種類を「所持している種類」に含める。
  // 倉庫そのものはもう保存しない（結果の state には含めない）。
  if (Array.isArray(s.drinkWarehouse)) {
    s.drinkWarehouse.forEach(function (slot) {
      if (
        isPlainObject(slot) &&
        typeof slot.drinkId === "string" &&
        result.items.drinks[slot.drinkId]
      ) {
        result.items.drinks[slot.drinkId].owned = true;
        result.items.drinks[slot.drinkId].unlocked = true;
      }
    });
  }

  const savedDishes = isPlainObject(s.dishes) ? s.dishes : {};
  result.dishes = {
    counter: Number.isInteger(savedDishes.counter) ? savedDishes.counter : 0,
    list: Array.isArray(savedDishes.list) ? savedDishes.list : [],
  };

  // その日の依頼（無い古いセーブでは空にする）。
  // 旧仕様の依頼の在庫（questStock）は、仕組みの作り替えに伴い読み捨てる
  // （進行中の依頼は下でそのまま引き継ぐ）
  result.todaysQuests = Array.isArray(s.todaysQuests)
    ? s.todaysQuests.filter(isPlainObject)
    : [];

  // 依頼傾向（無い古いセーブでは全て指定なし。不正な値は指定なしに戻す。
  // 地域は解放済みかどうかを生成時に見るので、ここでは文字列かどうかだけ見る）
  const savedTendency = isPlainObject(s.questTendency) ? s.questTendency : {};
  const validQuestRanks = ["S", "A", "B", "C", "D", "E", "F", "G"];
  result.questTendency = {
    area:
      typeof savedTendency.area === "string" && savedTendency.area
        ? savedTendency.area
        : null,
    category: ["討伐", "採取", "調査", "研究"].includes(savedTendency.category)
      ? savedTendency.category
      : null,
    rank: validQuestRanks.includes(savedTendency.rank)
      ? savedTendency.rank
      : null,
    rankFloor: validQuestRanks.includes(savedTendency.rankFloor)
      ? savedTendency.rankFloor
      : null,
  };

  // メニュー設定（無い古いセーブでは未設定＝null で、先頭の手持ちが
  // 既定として出る。配列のときは文字列IDだけを重複なしで残す。
  // 空配列は「出さない」の明示的な設定としてそのまま残す。
  // 手持ちにないIDや枠数超過は、表示・取得側で外れる）
  const savedMenuSelection = isPlainObject(s.menuSelection)
    ? s.menuSelection
    : {};
  const normalizeMenuIds = function (ids) {
    if (!Array.isArray(ids)) return null;
    return ids.filter(function (id, index) {
      return typeof id === "string" && id !== "" && ids.indexOf(id) === index;
    });
  };
  result.menuSelection = {
    dishIds: normalizeMenuIds(savedMenuSelection.dishIds),
    drinkIds: normalizeMenuIds(savedMenuSelection.drinkIds),
  };

  // 進行中の依頼（無い古いセーブでは空にする）
  result.activeQuests = Array.isArray(s.activeQuests)
    ? s.activeQuests.filter(isPlainObject)
    : [];

  // 依頼IDの連番（壊れていたら、残っている依頼のIDから一番大きい番号を引き継ぐ）
  if (Number.isInteger(s.questCounter) && s.questCounter >= 0) {
    result.questCounter = s.questCounter;
  } else {
    const remainingQuests = result.todaysQuests.concat(
      result.activeQuests.map(function (active) {
        return active.quest;
      }),
    );
    result.questCounter = remainingQuests.reduce(function (max, q) {
      const match =
        q && typeof q.id === "string" ? /^q(\d+)$/.exec(q.id) : null;
      return match ? Math.max(max, Number(match[1])) : max;
    }, 0);
  }

  result.questProcessedDay =
    Number.isInteger(s.questProcessedDay) && s.questProcessedDay >= 0
      ? s.questProcessedDay
      : 0;

  // 旧仕様（依頼の在庫）のセーブでは、その日の依頼がまだ提示されていないので、
  // 次の営業準備で新しく提示されるよう、提示済みの記録を戻す
  if (Array.isArray(s.questStock) && !Array.isArray(s.todaysQuests)) {
    result.questProcessedDay = 0;
  }

  // 冒険の進行処理をした日の記録（依頼の追加処理とは別に数える）
  result.adventureProcessedDay =
    Number.isInteger(s.adventureProcessedDay) && s.adventureProcessedDay >= 0
      ? s.adventureProcessedDay
      : 0;

  // 依頼タグの改名（2026-12-08）：旧セーブに残っている旧タグ名を新タグ名に置き換える
  // （値の置換のみで、セーブの形式は変えない）
  const RENAMED_QUEST_TAGS = { 指名手配: "賞金首", 社会貢献: "慈善" };
  const renameQuestTags = function (quest) {
    if (!isPlainObject(quest) || !isPlainObject(quest.tags)) return;
    ["area", "target"].forEach(function (key) {
      if (RENAMED_QUEST_TAGS[quest.tags[key]]) {
        quest.tags[key] = RENAMED_QUEST_TAGS[quest.tags[key]];
      }
    });
    if (Array.isArray(quest.tags.others)) {
      quest.tags.others = quest.tags.others.map(function (tag) {
        return RENAMED_QUEST_TAGS[tag] || tag;
      });
    }
  };
  result.todaysQuests.forEach(renameQuestTags);
  result.activeQuests.forEach(function (active) {
    renameQuestTags(active.quest);
  });

  // 店主への依頼（無い古いセーブでは空にする）
  // 現行の条件（spec：対象品＋指定項目）の形の依頼だけを残す。
  // 旧形式（4項目条件）の依頼は、仕組みの作り替えに伴い読み込み時に消す
  result.shopRequests = Array.isArray(s.shopRequests)
    ? s.shopRequests.filter(function (request) {
        if (!isPlainObject(request) || !isPlainObject(request.spec)) {
          return false;
        }
        const spec = request.spec;
        if (spec.kind !== "ingredient" && spec.kind !== "seasoning") {
          return false;
        }
        if (typeof spec.itemId !== "string" || spec.itemId === "") {
          return false;
        }
        if (typeof spec.itemName !== "string" || spec.itemName === "") {
          return false;
        }
        if (!isPlainObject(spec.fields)) return false;
        return Object.keys(spec.fields).every(function (field) {
          return (
            Array.isArray(validDishValues[field]) &&
            validDishValues[field].includes(spec.fields[field])
          );
        });
      })
    : [];

  // 店主への依頼IDの連番（壊れていたら、残っている依頼のIDから引き継ぐ）
  if (Number.isInteger(s.shopRequestCounter) && s.shopRequestCounter >= 0) {
    result.shopRequestCounter = s.shopRequestCounter;
  } else {
    result.shopRequestCounter = result.shopRequests.reduce(function (max, r) {
      const match = typeof r.id === "string" ? /^sr(\d+)$/.exec(r.id) : null;
      return match ? Math.max(max, Number(match[1])) : max;
    }, 0);
  }

  // 依頼の発生判定・期限処理をした日の記録
  result.requestProcessedDay =
    Number.isInteger(s.requestProcessedDay) && s.requestProcessedDay >= 0
      ? s.requestProcessedDay
      : 0;

  // 冒険者ごとの冒険の実績（無い古いセーブでは空にする）
  // rank は「ランクが上がって、マスターと違う値になったとき」だけ入る（null はマスター通り）
  result.adventurerProgress = {};
  if (isPlainObject(s.adventurerProgress)) {
    Object.keys(s.adventurerProgress).forEach(function (id) {
      const saved = s.adventurerProgress[id];
      if (!isPlainObject(saved)) return;

      result.adventurerProgress[id] = {
        rank:
          typeof saved.rank === "string" && saved.rank !== ""
            ? saved.rank
            : null,
        successesAtRank:
          Number.isInteger(saved.successesAtRank) && saved.successesAtRank >= 0
            ? saved.successesAtRank
            : 0,
        totalSuccess:
          Number.isInteger(saved.totalSuccess) && saved.totalSuccess >= 0
            ? saved.totalSuccess
            : 0,
        totalAccepted:
          Number.isInteger(saved.totalAccepted) && saved.totalAccepted >= 0
            ? saved.totalAccepted
            : 0,
        awayUntilDay:
          Number.isInteger(saved.awayUntilDay) && saved.awayUntilDay >= 0
            ? saved.awayUntilDay
            : 0,
      };
    });
  }

  // 店主と冒険者の友好度（無い古いセーブでは空にする）
  // 冒険者IDごとに、0〜100 の整数で保存する（記録が無い冒険者は 0 として扱う）
  result.adventurerFriendship = {};
  if (isPlainObject(s.adventurerFriendship)) {
    Object.keys(s.adventurerFriendship).forEach(function (id) {
      const value = s.adventurerFriendship[id];
      if (typeof value !== "number" || !Number.isFinite(value)) return;

      result.adventurerFriendship[id] = Math.min(
        FRIENDSHIP_MAX,
        Math.max(0, Math.floor(value)),
      );
    });
  }

  // 地方ごとの情報度・調査度（無い古いセーブでは全地方が初期値になる。
  // 整え方は regions.js の normalizeRegionProgress が担当する）
  result.regionProgress = normalizeRegionProgress(s.regionProgress);

  // 解放済みとして把握している地方（新規解放の通知に使う。
  // regions.js の checkRegionUnlocks が更新する）
  // 旧セーブに無い場合は、今の進み具合から導出した解放状態で初期化する
  // （読み込んだだけで新規解放の通知が出ないようにするため）
  if (Array.isArray(s.knownUnlockedAreas)) {
    result.knownUnlockedAreas = s.knownUnlockedAreas.filter(function (area) {
      return typeof area === "string" && getRegionAreas().includes(area);
    });
  } else {
    result.knownUnlockedAreas = computeUnlockedAreas(result.regionProgress);
  }

  // 見つけたとして把握している条件つき場所（発見の通知に使う。
  // regions.js の checkPlaceUnlocks が更新する）
  // 旧セーブに無い場合は、今の進み具合から導出した発見状態で初期化する
  // （読み込んだだけで発見の通知が出ないようにするため）
  if (Array.isArray(s.knownUnlockedPlaces)) {
    result.knownUnlockedPlaces = s.knownUnlockedPlaces.filter(
      function (key) {
        if (typeof key !== "string") return false;

        const separator = key.lastIndexOf(":");
        if (separator < 0) return false;

        const area = key.slice(0, separator);
        const placeIndex = Number(key.slice(separator + 1));

        return (
          getRegionAreas().includes(area) &&
          Number.isInteger(placeIndex) &&
          placeIndex >= 0 &&
          placeIndex < getRegionPlaceCount(area) &&
          hasPlaceUnlockConditions(area, placeIndex)
        );
      },
    );
  } else {
    result.knownUnlockedPlaces = computeUnlockedPlaces(result.regionProgress);
  }

  // 入手済みの地域限定イベント（無い古いセーブでは空にする。
  // 文字列のIDだけを、重複なしで引き継ぐ）
  result.regionEventRewards = [];
  if (Array.isArray(s.regionEventRewards)) {
    s.regionEventRewards.forEach(function (id) {
      if (
        typeof id === "string" &&
        id !== "" &&
        !result.regionEventRewards.includes(id)
      ) {
        result.regionEventRewards.push(id);
      }
    });
  }

  // 市場の噂で名前を聞いた品（encyclopedia.js の図鑑用。"kind:id" の
  // 文字列で保存する。無い古いセーブでは空にする＝過去の噂は復元できない。
  // マスターに実在する品だけを、重複なしで引き継ぐ）
  result.rumoredItems = [];
  if (Array.isArray(s.rumoredItems)) {
    const masterByKind = {
      ingredients: ingredients,
      seasonings: seasonings,
      drinks: drinks,
    };
    s.rumoredItems.forEach(function (key) {
      if (typeof key !== "string") return;

      const separator = key.indexOf(":");
      if (separator < 0) return;

      const kind = key.slice(0, separator);
      const id = key.slice(separator + 1);
      const master = masterByKind[kind];

      if (
        master &&
        master.some(function (item) {
          return item.id === id;
        }) &&
        !result.rumoredItems.includes(key)
      ) {
        result.rumoredItems.push(key);
      }
    });
  }

  // 来店解禁済みのランク帯（adventurer.js の checkRankUnlocks が更新する）
  // 旧セーブに無い場合は、今の評判から導出した解禁状態で初期化する
  // （既にしきい値を超えているランク帯は、解禁済みとして扱う）
  if (Array.isArray(s.unlockedRanks)) {
    result.unlockedRanks = s.unlockedRanks.filter(function (rank) {
      return ["B", "C", "D", "E", "F", "G"].includes(rank);
    });
    // E・F・G は最初から解禁なので、記録から漏れていても補う
    computeUnlockedRanks(0).forEach(function (rank) {
      if (!result.unlockedRanks.includes(rank)) {
        result.unlockedRanks.push(rank);
      }
    });
  } else {
    result.unlockedRanks = computeUnlockedRanks(result.player.reputation);
  }

  // 料理の足切りの通知済み段階（tavern.js の checkDishCutoffNotice が更新する）
  // 旧セーブに無い場合は未通知（0）にする。すでに評判がしきい値以上なら、
  // 最初の営業で足切りの開始が1回だけ通知される
  result.knownDishCutoffCount =
    Number.isInteger(s.knownDishCutoffCount) && s.knownDishCutoffCount >= 0
      ? Math.min(s.knownDishCutoffCount, 2)
      : 0;

  // 飲み物の足切りの通知済み段階（旧セーブでは未通知）
  result.knownDrinkCutoffCount =
    Number.isInteger(s.knownDrinkCutoffCount) && s.knownDrinkCutoffCount >= 0
      ? Math.min(s.knownDrinkCutoffCount, 2)
      : 0;

  result.adventurers = isPlainObject(s.adventurers) ? s.adventurers : {};

  // 旧セーブの移行（形式バージョン2、2026-12-11）：
  // 能力の判明が3段階（段階名→狭めた範囲→正確値）から
  // 2段階（段階名→正確な数字）に変わったので、旧形式のセーブでは
  // 能力の判明段階を読み替える（旧2→新1、旧3→新2。旧0・旧1はそのまま）。
  // 新形式（バージョン2）のセーブには適用しないので、何度読み込んでも変わらない。
  // 性格（勇敢さ・判断傾向）の段階は従来どおりなので触らない。
  const savedVersion = Number.isInteger(s.version) ? s.version : 1;

  // 旧セーブの移行（形式バージョン3、2026-12-23）：
  // 利益体系を設定し直し、料理利益が旧水準の÷4.5になったので、
  // 所持中の生成料理の利益を÷4.5（四捨五入、最低1G）で移行する。
  // 相対的な高低は保持される。手設定料理はマスター参照なので触らない。
  // 飲み物もマスター参照（state には利益を持たない）ので自動で新利益になる。
  // 新形式（バージョン3）のセーブには適用しないので、何度読み込んでも変わらない。
  if (savedVersion < 3) {
    result.dishes.list.forEach(function (dish) {
      if (isPlainObject(dish) && typeof dish.profit === "number") {
        dish.profit = Math.max(1, Math.round(dish.profit / 4.5));
      }
    });
  }

  if (savedVersion < 2) {
    Object.keys(result.adventurers).forEach(function (id) {
      const entry = result.adventurers[id];
      if (!isPlainObject(entry) || !isPlainObject(entry.knowledge)) return;

      abilityFields.forEach(function (field) {
        const stage = entry.knowledge[field.key];
        if (stage === 2) {
          entry.knowledge[field.key] = 1;
        } else if (stage === 3) {
          entry.knowledge[field.key] = 2;
        }
      });
    });
  }

  // その周回用の冒険者名簿（無い古いセーブでは null のままにして、
  // あとで applyRosterToGame が固定コアだけの名簿を補う）
  // 形が整っていない冒険者は外す（外した結果が空なら、名簿が無い扱いになる）
  result.rosterAdventurers = null;
  if (Array.isArray(s.rosterAdventurers)) {
    const roster = s.rosterAdventurers.filter(function (a) {
      return (
        isPlainObject(a) &&
        typeof a.id === "string" &&
        a.id !== "" &&
        typeof a.name === "string" &&
        a.name !== "" &&
        isPlainObject(a.preferences)
      );
    });

    if (roster.length > 0) {
      result.rosterAdventurers = roster;
    }
  }

  // 宣伝の効果の残り期間（無い古いセーブでは効果なしにする。
  // 広場のコンセプトは、選べる主材の値のときだけ引き継ぐ）
  const savedAdvertising = isPlainObject(s.advertising) ? s.advertising : {};
  result.advertising = {
    marketDaysLeft:
      Number.isInteger(savedAdvertising.marketDaysLeft) &&
      savedAdvertising.marketDaysLeft > 0
        ? savedAdvertising.marketDaysLeft
        : 0,
    plazaConcept:
      typeof savedAdvertising.plazaConcept === "string" &&
      ADVERTISE_CONCEPTS.includes(savedAdvertising.plazaConcept)
        ? savedAdvertising.plazaConcept
        : null,
    plazaDaysLeft:
      Number.isInteger(savedAdvertising.plazaDaysLeft) &&
      savedAdvertising.plazaDaysLeft > 0
        ? savedAdvertising.plazaDaysLeft
        : 0,
  };

  // 広場の宣伝は、期間が残っていないのにコンセプトだけ残らないようにする
  if (result.advertising.plazaDaysLeft <= 0) {
    result.advertising.plazaConcept = null;
  }

  // 店の装飾品（無い古いセーブでは、所持なし・装備なしにする。
  // マスターに無いID、所持していないID、置ける場所が違うIDは引き継がない。
  // 同じ品が2つのスロットに入っていたら、先のスロットを優先する）
  const savedDecorations = isPlainObject(s.decorations) ? s.decorations : {};
  const decorationIds = new Set(
    decorationsData.map(function (item) {
      return item.id;
    }),
  );
  result.decorations = { owned: [], equipped: {} };

  if (Array.isArray(savedDecorations.owned)) {
    savedDecorations.owned.forEach(function (id) {
      if (
        typeof id === "string" &&
        decorationIds.has(id) &&
        !result.decorations.owned.includes(id)
      ) {
        result.decorations.owned.push(id);
      }
    });
  }

  const savedEquipped = isPlainObject(savedDecorations.equipped)
    ? savedDecorations.equipped
    : {};
  const usedDecorationIds = new Set();
  DECORATION_SLOTS.forEach(function (slot) {
    const id = savedEquipped[slot.key];
    const item =
      typeof id === "string"
        ? decorationsData.find(function (decoration) {
            return decoration.id === id;
          })
        : null;
    result.decorations.equipped[slot.key] =
      item &&
      item.placeType === slot.placeType &&
      result.decorations.owned.includes(id) &&
      !usedDecorationIds.has(id)
        ? id
        : null;
    if (result.decorations.equipped[slot.key]) {
      usedDecorationIds.add(id);
    }
  });

  result.flags = isPlainObject(s.flags) ? s.flags : {};

  result.world = Object.assign(
    { activeEffects: [] },
    isPlainObject(s.world) ? s.world : {},
  );

  if (!Array.isArray(result.world.activeEffects)) {
    result.world.activeEffects = [];
  }

  return result;
}

// 冒険者1人ぶんの状態を、整える（なければ作る）
function ensureAdventurerState(a) {
  if (!isPlainObject(state.adventurers[a.id])) {
    state.adventurers[a.id] = {};
  }

  const s = state.adventurers[a.id];

  if (typeof s.intimacy !== "number" || !Number.isFinite(s.intimacy)) {
    s.intimacy = 0;
  }

  if (!isPlainObject(s.flags)) {
    s.flags = {};
  }

  if (!isPlainObject(s.knowledge)) {
    s.knowledge = {};
  }

  const k = s.knowledge;

  // 能力の判明段階は0〜2（2で正確な数字まで判明）、性格は0〜3
  abilityFields.forEach(function (field) {
    const stage = k[field.key];

    if (!Number.isInteger(stage) || stage < 0) {
      k[field.key] = 0;
    } else if (stage > ABILITY_KNOWLEDGE_MAX_STAGE) {
      // 移行を通っていない旧形式の値が残っていた場合の安全網（正確値として扱う）
      k[field.key] = ABILITY_KNOWLEDGE_MAX_STAGE;
    }
  });

  personalityFields.forEach(function (field) {
    const stage = k[field.key];

    if (!Number.isInteger(stage) || stage < 0 || stage > 3) {
      k[field.key] = 0;
    }
  });

  // 性格（勇敢さ・判断傾向）は1回で確定するので、途中段階のものは確定に直す
  personalityFields.forEach(function (field) {
    if (k[field.key] > 0) {
      k[field.key] = 3;
    }
  });

  // 旧方式の飲み物好みの知識（移行判定用に、作り直す前の形を控える）
  const oldDrinkPrefKnowledge = isPlainObject(k.drinkPref) ? k.drinkPref : null;

  // 料理・飲み物の好みの調査状況
  // 項目ごと・値ごとに、判明した評価点を保存する（未判明は null）
  // 例：foodPref.main = { "肉": 5, "魚": null, "穀物": null, "野菜": null }
  // 保存してある評価点が、今の冒険者データの評価点と違う場合は、未判明に戻す
  PREF_CATEGORY_NAMES.forEach(function (category) {
    const info = PREF_CATEGORIES[category];
    const savedStore = k[info.storeKey];
    const store = {};

    Object.keys(info.values).forEach(function (key) {
      const savedEntry =
        isPlainObject(savedStore) && isPlainObject(savedStore[key])
          ? savedStore[key]
          : {};

      const entry = {};

      info.values[key].forEach(function (value) {
        const rating = savedEntry[value];
        const actual = a.preferences[category][key][value];

        entry[value] =
          VALID_RATINGS.includes(rating) && rating === actual ? rating : null;
      });

      store[key] = entry;
    });

    k[info.storeKey] = store;
  });

  // 旧方式の飲み物好みの知識の移行（2026-12-16 再設計）：
  // 旧カテゴリ値で評価5（大好き）が判明していた数値項目は、理想値が
  // 分かっていたものとして、新方式の全値の評価を判明済みにする
  if (oldDrinkPrefKnowledge) {
    DRINK_NUMERIC_PREF_KEYS.forEach(function (key) {
      const oldEntry = oldDrinkPrefKnowledge[key];
      if (!isPlainObject(oldEntry)) return;
      const idealKnown = Object.keys(oldEntry).some(function (oldValue) {
        return oldEntry[oldValue] === 5;
      });
      if (!idealKnown) return;
      validDrinkValues[key].forEach(function (value) {
        k.drinkPref[key][value] = a.preferences.drink[key][value];
      });
    });
  }

  // 特殊な好み（特殊タグ）の調査状況
  // タグごとに、判明したら true、未判明は null を保存する
  // 例：specialPref.love = { "激辛": true, "甘い": null, ... }
  // 保存してある内容が、今の冒険者データの特殊な好みと違う場合は、未判明に戻す
  const savedSpecial = isPlainObject(k.specialPref) ? k.specialPref : {};
  const specialStore = { love: {}, hate: {} };

  ["love", "hate"].forEach(function (kind) {
    const savedKind = isPlainObject(savedSpecial[kind])
      ? savedSpecial[kind]
      : {};
    const actual =
      isPlainObject(a.specialPrefs) && Array.isArray(a.specialPrefs[kind])
        ? a.specialPrefs[kind]
        : [];

    SPECIAL_TAGS.forEach(function (tag) {
      specialStore[kind][tag] =
        savedKind[tag] === true && actual.includes(tag) ? true : null;
    });
  });

  k.specialPref = specialStore;

  knowledge[a.id] = k;
}

// 食材・調味料・飲み物が、それぞれ1つも手元にないと困るので、
// 空の場合は、いちばんレア度の低いものを1つ持たせる
function ensureOwnedStarters() {
  function ensureOne(kind, list) {
    if (list.length === 0) return;

    const hasOwned = list.some(function (item) {
      return state.items[kind][item.id].owned;
    });

    if (hasOwned) return;

    // 補充は初期所有の品から選ぶ（商会・イベント専用の品は対象にしない）
    const candidates = list.filter(function (item) {
      return item.acquisition && item.acquisition.route === "initial";
    });
    if (candidates.length === 0) return;

    const lowest = candidates.slice().sort(function (a, b) {
      const ra = typeof a.rarity === "number" ? a.rarity : 0;
      const rb = typeof b.rarity === "number" ? b.rarity : 0;
      return ra - rb;
    })[0];

    state.items[kind][lowest.id].owned = true;
  }

  ensureOne("ingredients", ingredients);
  ensureOne("seasonings", seasonings);
  ensureOne("drinks", drinks);
}

// state の所持情報から、持っているもののIDの一覧を作り直す
function refreshOwnedLists() {
  function ownedIds(kind, list) {
    return list
      .filter(function (item) {
        return state.items[kind][item.id].owned;
      })
      .map(function (item) {
        return item.id;
      });
  }

  ownedIngredientIds = ownedIds("ingredients", ingredients);
  ownedSeasoningIds = ownedIds("seasonings", seasonings);
  ownedDrinkIds = ownedIds("drinks", drinks);
}

function isItemOwned(kind, id) {
  const record = state.items[kind][id];
  return !!(record && record.owned);
}

function isItemUnlocked(kind, id) {
  const record = state.items[kind][id];
  return !!(record && record.unlocked);
}

// 食材・調味料・飲み物を、1つ手に入れる（kind：ingredients、seasonings、drinks）
// 飲み物の場合は「新しい種類を入手した」扱いで、所持している種類に加わる
function giveItem(kind, id) {
  const record = state.items[kind][id];
  if (!record) return false;

  record.owned = true;
  record.unlocked = true;

  // 飲み物は入手した時点で香り・口当たり・温度が決まる
  // （入手経路によらない。すでに決まっている場合はそのまま）
  if (kind === "drinks") {
    ensureDrinkInstanceParams(record);
  }

  refreshOwnedLists();
  saveGame();
  return true;
}

// 飲み物の提供杯数を返す（派生飲み物の解禁判定用）
function getDrinkServedCount(id) {
  const record = state && state.items.drinks[id];
  return record && Number.isInteger(record.servedCount)
    ? record.servedCount
    : 0;
}

// 飲み物の提供杯数を加算する（冒険者・一般客の注文成立分）
function addDrinkServedCount(id, amount) {
  if (!state) return;
  const record = state.items.drinks[id];
  if (!record) return;
  ensureDrinkInstanceParams(record);
  record.servedCount += typeof amount === "number" ? amount : 1;
}

// 保存してある、作った料理を読み込んで、手持ちに加える
function loadGeneratedDishesFromState() {
  let maxCounter = state.dishes.counter;
  let skipped = 0;

  state.dishes.list.forEach(function (d) {
    const valid =
      d &&
      typeof d.id === "string" &&
      typeof d.name === "string" &&
      Object.keys(validDishValues).every(function (key) {
        return validDishValues[key].includes(d[key]);
      });

    if (!valid) {
      skipped++;
      return;
    }

    if (
      dishes.some(function (x) {
        return x.id === d.id;
      })
    ) {
      return;
    }

    dishes.push({
      id: d.id,
      name: d.name,
      main: d.main,
      richness: d.richness,
      cooking: d.cooking,
      style: d.style,
      generated: true,
      ingredientId: d.ingredientId || "",
      seasoningId: d.seasoningId || "",
      rarity: typeof d.rarity === "number" ? d.rarity : undefined,
      profit: typeof d.profit === "number" ? d.profit : undefined,
      tags: Array.isArray(d.tags)
        ? d.tags.filter(function (tag) {
            return typeof tag === "string";
          })
        : [],
      // 新パラメータ（量・温度・大衆向け度・価格帯）。旧セーブには無いので、
      // その場合は undefined のままにして、normalizeDish でランダム付与する
      // （旧パラメータの speed は価格帯として読み替えない）
      priceBand: Number.isInteger(d.priceBand) ? d.priceBand : undefined,
      quantity: Number.isInteger(d.quantity) ? d.quantity : undefined,
      temperature: Number.isInteger(d.temperature) ? d.temperature : undefined,
      popularity: Number.isInteger(d.popularity) ? d.popularity : undefined,
    });
    ownedDishIds.push(d.id);

    const match = /^generated_(\d+)$/.exec(d.id);
    if (match) {
      maxCounter = Math.max(maxCounter, Number(match[1]));
    }
  });

  generatedCounter = maxCounter;

  if (skipped > 0) {
    dataWarnings.push(
      "保存してあった、作った料理のうち " +
        skipped +
        " 品は、今のデータの値と合わなかったため、読み込みませんでした。",
    );
  }
}

// ===== 保存と読み込み =====

// ゲームの状態を保存する
function saveGame() {
  if (!state) return;

  state.player.day = day;
  state.player.money = money;
  state.player.reputation = reputation;

  // メニュー設定（実行中の選択を写す。まだ何も選んでいない
  // （初期化前）側は null のままにして、既定表示に任せる）
  if (!isPlainObject(state.menuSelection)) {
    state.menuSelection = { dishIds: null, drinkIds: null };
  }
  if (typeof dishSelectionInitialized !== "undefined" && dishSelectionInitialized) {
    state.menuSelection.dishIds = selectedDishIds.slice();
  }
  if (
    typeof drinkSelectionInitialized !== "undefined" &&
    drinkSelectionInitialized
  ) {
    state.menuSelection.drinkIds = selectedDrinkIds.slice();
  }

  state.dishes.counter = generatedCounter;
  state.dishes.list = dishes
    .filter(function (d) {
      return d.generated && ownedDishIds.includes(d.id);
    })
    .map(function (d) {
      // 新パラメータが未付与の料理（旧セーブ由来）には、保存前に付与しておく
      if (typeof normalizeDish === "function") normalizeDish(d);
      return {
        id: d.id,
        name: d.name,
        main: d.main,
        richness: d.richness,
        cooking: d.cooking,
        style: d.style,
        ingredientId: d.ingredientId || "",
        seasoningId: d.seasoningId || "",
        rarity: typeof d.rarity === "number" ? d.rarity : undefined,
        profit: typeof d.profit === "number" ? d.profit : undefined,
        tags: Array.isArray(d.tags) ? d.tags.slice() : [],
        priceBand: Number.isInteger(d.priceBand) ? d.priceBand : undefined,
        quantity: Number.isInteger(d.quantity) ? d.quantity : undefined,
        temperature: Number.isInteger(d.temperature)
          ? d.temperature
          : undefined,
        popularity: Number.isInteger(d.popularity) ? d.popularity : undefined,
      };
    });

  try {
    localStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(state));
    setSaveStatus("ゲームの状態を保存しました。");
  } catch (error) {
    console.error("保存に失敗しました", error);
    setSaveStatus("保存に失敗しました。ブラウザの設定を確認してください。");
  }
}

// その周回用の冒険者名簿を用意して、グローバル adventurers に適用する
// データの読み込みが終わったあと（loadGame の中）で呼ぶこと。
// 名簿が無いときは：
//   新規ゲーム → generation.js で「固定コア＋生成冒険者」の名簿を生成する
//   旧セーブ   → 固定コア（マスター）だけの名簿を補い、従来通り遊べるようにする
// 「最初からやり直す」（resetAllGame）はセーブを消して再読み込みするので、
// 次回の loadGame が新規ゲームとして名簿を生成し直す。
function applyRosterToGame(isNewGame) {
  if (
    !Array.isArray(state.rosterAdventurers) ||
    state.rosterAdventurers.length === 0
  ) {
    state.rosterAdventurers = isNewGame
      ? generateRunRoster()
      : cloneGameData(adventurerMaster);
  }

  // 飲み物の好みを新方式（理想値）にそろえる
  // （旧セーブの名簿・固定コアの旧カテゴリ好みは理想値へ移行する）
  if (typeof normalizeDrinkPreferences === "function") {
    state.rosterAdventurers.forEach(normalizeDrinkPreferences);
  }

  adventurers = state.rosterAdventurers;
}

// ゲームの状態を読み込む（保存データがなければ、新しいゲームを始める）
// 新しいゲームのときは true を返す
function loadGame() {
  let saved = null;

  try {
    const raw = localStorage.getItem(SAVE_STORAGE_KEY);
    if (raw) {
      saved = JSON.parse(raw);
    }
  } catch (error) {
    console.error("保存データの読み込みに失敗しました", error);
    saved = null;
  }

  let isNewGame = true;

  // 旧形式のセーブも読み込む（normalizeState が今の形式に移行する）
  if (
    isPlainObject(saved) &&
    Number.isInteger(saved.version) &&
    saved.version >= 1 &&
    saved.version <= STATE_VERSION
  ) {
    state = normalizeState(saved);
    isNewGame = false;
  } else {
    state = createNewState();
  }

  // 冒険者名簿を用意して、ゲーム全体が使う adventurers に適用する
  // （このあとの、冒険者ごとの状態の整理は、適用後の名簿に対して行う）
  applyRosterToGame(isNewGame);

  // 冒険者ごとの状態（データから消えた冒険者は外す）
  knowledge = {};

  Object.keys(state.adventurers).forEach(function (id) {
    if (
      !adventurers.some(function (a) {
        return a.id === id;
      })
    ) {
      delete state.adventurers[id];
    }
  });

  Object.keys(state.adventurerProgress).forEach(function (id) {
    if (
      !adventurers.some(function (a) {
        return a.id === id;
      })
    ) {
      delete state.adventurerProgress[id];
    }
  });

  // 店主と冒険者の友好度のうち、データから消えた冒険者のものは外す
  if (isPlainObject(state.adventurerFriendship)) {
    Object.keys(state.adventurerFriendship).forEach(function (id) {
      if (
        !adventurers.some(function (a) {
          return a.id === id;
        })
      ) {
        delete state.adventurerFriendship[id];
      }
    });
  }

  adventurers.forEach(ensureAdventurerState);

  // 持ち物
  ensureOwnedStarters();
  refreshOwnedLists();

  // 作った料理
  loadGeneratedDishesFromState();

  // メニュー設定を実行中の選択へ戻す（null は未設定で、既定表示に任せる。
  // 手持ちにないIDや枠数超過は、表示・取得側で外れる）
  if (isPlainObject(state.menuSelection)) {
    if (Array.isArray(state.menuSelection.dishIds)) {
      selectedDishIds = state.menuSelection.dishIds.slice();
      dishSelectionInitialized = true;
    }
    if (Array.isArray(state.menuSelection.drinkIds)) {
      selectedDrinkIds = state.menuSelection.drinkIds.slice();
      drinkSelectionInitialized = true;
    }
  }

  // 日数・所持金・評判
  day = state.player.day;
  money = state.player.money;
  reputation = state.player.reputation;

  saveGame();

  return isNewGame;
}

// ===== リセット =====

// 冒険者の調査情報（情報の判明状況）をリセットする
function resetKnowledge() {
  if (!confirm("冒険者の調査情報をすべてリセットしますか？")) {
    return;
  }

  adventurers.forEach(function (a) {
    if (isPlainObject(state.adventurers[a.id])) {
      state.adventurers[a.id].knowledge = {};
    }
  });

  knowledge = {};
  adventurers.forEach(ensureAdventurerState);
  saveGame();

  addLog("冒険者の調査情報をリセットしました。");
  renderAdventurers();
}

// 所持品をリセットする（持っている食材・調味料・飲み物を最初の状態に戻し、作った料理も消す）
function resetOwnedItems() {
  if (
    !confirm(
      "持っている食材・調味料・飲み物を最初の状態に戻し、作った料理もすべて消します。よろしいですか？",
    )
  ) {
    return;
  }

  const freshState = createNewState();
  state.items = freshState.items;
  ensureOwnedStarters();
  refreshOwnedLists();

  // 作った料理を消す
  dishes = dishes.filter(function (d) {
    return !d.generated;
  });
  ownedDishIds = ownedDishIds.filter(function (id) {
    return dishes.some(function (d) {
      return d.id === id;
    });
  });
  generatedCounter = 0;
  pendingDish = null;

  // 料理・飲み物の選択も最初の状態に戻す
  // （消えた料理や、持たなくなった飲み物が選ばれたままにならないように）
  selectedDishIds = [];
  dishSelectionInitialized = false;
  selectedDrinkIds = [];
  drinkSelectionInitialized = false;
  state.menuSelection = { dishIds: null, drinkIds: null };

  saveGame();

  renderDishSelect();
  renderDrinkSelect();
  updateMenuPreview();

  addLog(
    "持っている食材・調味料・飲み物を最初の状態に戻し、作った料理を消しました。",
  );

  if (phase === "cooking") {
    updateCookingScreen();
  }
}

// セーブデータをすべて消して、最初からやり直す
function resetAllGame() {
  if (
    !confirm(
      "セーブデータをすべて消して、最初からやり直します。よろしいですか？",
    )
  ) {
    return;
  }

  try {
    localStorage.removeItem(SAVE_STORAGE_KEY);
  } catch (error) {
    console.error("セーブデータの削除に失敗しました", error);
  }

  location.reload();
}
