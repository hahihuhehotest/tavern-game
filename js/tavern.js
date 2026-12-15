// ===== このファイルについて =====
// 営業準備（本日のおすすめ料理と、出す飲み物を選ぶ）と、酒場の営業（冒険者の来店、会話、1日の終わり）。
// 冒険者は注文条件を出し、条件に合う所持料理からプレイヤーが選んで出す
// （2026-12-15 注文方式）。料理は無制限に出せ、売れた分だけ利益が入る
// （仕込みコスト・在庫は廃止）。
// 営業準備で選ぶ料理は「本日のおすすめ」で、一般客向け。
// 飲み物は所持している種類から選んで出し、冒険者がその中から好みのものを自分で頼む。

// ===== 売上・利益 =====
// 利益のルール：注文されたものだけ、そのまま利益になる（好物かどうかは金額に影響しない）。
// 料理の利益は dishes.js の getDishProfit(dish)（レア度から計算済み）。
// 飲み物の利益は、マスターの profit を使う（getDrinkProfit）。
// 原価・仕入れ値は無く、売れた分だけ所持金が増える（資金はマイナスにならない）。
// 1人の注文は来店時に1回だけ数える（talkTo では数えない）。
// その日の合計は openTavern() でリセットし、リザルト画面（showDayResult）で精算ログを出す。
var todaysSales = {
  dish: 0,
  drink: 0,
  total: 0,
  dishOrders: 0,
  drinkOrders: 0,
};

function resetTodaysSales() {
  todaysSales = { dish: 0, drink: 0, total: 0, dishOrders: 0, drinkOrders: 0 };
}

// 飲み物1人分あたりの利益。マスターの profit をそのまま使う（金額はマスターで決める）
// profit が無い飲み物は 0
function getDrinkProfit(drink) {
  return drink && typeof drink.profit === "number" ? drink.profit : 0;
}

function calculateOrderSales(evaluation, menu) {
  const dishProfit =
    evaluation.dishOrdered && menu.dish ? getDishProfit(menu.dish) : 0;
  const drinkProfit =
    evaluation.drinkOrdered && menu.drink ? getDrinkProfit(menu.drink) : 0;
  return {
    dishProfit: dishProfit,
    drinkProfit: drinkProfit,
    total: dishProfit + drinkProfit,
    dishOrdered: !!evaluation.dishOrdered,
    drinkOrdered: !!evaluation.drinkOrdered,
  };
}

function formatSales(sales) {
  if (!sales || sales.total === 0) return "注文なし（売上 0 G）";
  const parts = [];
  if (sales.dishOrdered) parts.push("料理 +" + sales.dishProfit + " G");
  if (sales.drinkOrdered) parts.push("飲み物 +" + sales.drinkProfit + " G");
  return parts.join(" / ") + " ＝ 合計 +" + sales.total + " G";
}

// ===== その日の記録（品目別の売上・一般客） =====

// 品目別の売上（営業結果の表に使う）。キー：種類＋品目ID＋単価
var todaysItemSales = {};

// その日に来た一般客（冒険者以外）の人数
var todaysGeneralCustomers = 0;

// その日の一般客の注文件数（料理＋飲み物の品目数。日次評判②の判定用）
var todaysGeneralOrderCount = 0;

// その日の日次評判の精算結果（営業結果の表示用。保存しない）
// { gain, reasons: [成立した条件の文], satisfactionAverage }。精算前は null
var todaysDailyReputation = null;

// 営業の締めのステップ（保存しない）
//   null    ：営業中（冒険者への対応）
//   "pair"  ：冒険者同士のイベント画面
//   "result"：リザルト画面（一般客の精算済み。「次の日へ」で翌朝へ）
var tavernClosingStep = null;

// その日の一般客の精算が済んでいるか（二重精算の防止）
var dayResultSettled = false;

// 精算した日の日数と売上合計（翌朝のテロップ用に、精算時点で控えておく）
var settledDay = null;
var settledDayTotal = 0;

function resetTodaysItemSales() {
  todaysItemSales = {};
  todaysGeneralCustomers = 0;
  todaysGeneralOrderCount = 0;
  todaysDailyReputation = null;
}

// 売れた品目を1件ぶん記録する
// 集計は「品目 × 単価」単位で分けるので、どの行でも 単価 × 数量 ＝ 小計 が一致する。
// amount を渡すと、その金額がこの1件の単価になる（通常は定価の unitProfit でよい）
function recordItemSale(kind, item, unitProfit, amount) {
  const effectiveUnitProfit =
    typeof amount === "number" ? amount : unitProfit;
  const key = kind + ":" + item.id + ":" + effectiveUnitProfit;
  if (!todaysItemSales[key]) {
    todaysItemSales[key] = {
      kind: kind,
      name: item.name,
      unit: kind === "dish" ? "食" : "杯",
      count: 0,
      unitProfit: effectiveUnitProfit,
      total: 0,
    };
  }
  todaysItemSales[key].count++;
  todaysItemSales[key].total += effectiveUnitProfit;
}

// ===== 飲み物 =====
// 飲み物は「所持している種類」の中から、営業準備で今の増築段階で出せる種類数
// （getDrinkServeSlots()）までを選んで出す。
// 在庫・瓶・仕入れは廃止した（2026-12-07 の簡素化）。出した飲み物は減らない。
// 冒険者は、出ている飲み物の中から好みのものを自分で頼む。

// 選択中の飲み物のID（営業準備の選択UIと連動する。保存はしない）
// drinkSelectionInitialized が false のあいだは「まだ何も選んでいない」扱いで、
// 先頭の所持飲み物を既定として出す。プレイヤーが明示的に全部外したら、
// その日は飲み物を出さない（冒険者は代わりの飲み物を飲む）
var selectedDrinkIds = [];
var drinkSelectionInitialized = false;

// 所持している飲み物の一覧
function getOwnedDrinks() {
  return drinks.filter(function (d) {
    return ownedDrinkIds.includes(d.id);
  });
}

// 今日出す飲み物の一覧（営業中は営業開始時に決めた todaysMenu.drinks、
// 営業前は選択中の飲み物）
function getServedDrinks() {
  if (todaysMenu && Array.isArray(todaysMenu.drinks)) {
    return todaysMenu.drinks;
  }
  return getSelectedDrinks();
}

// 本日のおすすめ料理の一覧（一般客向け。営業中は営業開始時に決めた
// todaysMenu.dishes、営業前は選択中の料理）
// 冒険者に出す料理は、注文条件に合う所持料理からその場で選ぶので、ここには入らない
function getServedDishes() {
  if (todaysMenu && Array.isArray(todaysMenu.dishes)) {
    return todaysMenu.dishes;
  }
  return getSelectedDishes();
}

// 飲み物の原料（マスターの type）の表示順は、米・麦・果実・その他の順で固定
const DRINK_TYPE_DISPLAY_ORDER = ["米", "麦", "果実", "その他"];

// 飲み物の原料の種類を、表示順（米・麦・果実・その他）で返す
// この順に無い原料は、マスターに出てくる順で後ろに付ける
function getDrinkTypes() {
  const types = [];
  drinks.forEach(function (d) {
    if (d.type && !types.includes(d.type)) {
      types.push(d.type);
    }
  });

  return types
    .map(function (type, index) {
      const orderIndex = DRINK_TYPE_DISPLAY_ORDER.indexOf(type);
      return {
        type: type,
        order: orderIndex === -1 ? DRINK_TYPE_DISPLAY_ORDER.length : orderIndex,
        index: index,
      };
    })
    .sort(function (a, b) {
      return a.order - b.order || a.index - b.index;
    })
    .map(function (entry) {
      return entry.type;
    });
}

// 選択中の飲み物を返す（所持していない・重複は除き、
// 今の増築段階で出せる種類数＝getDrinkServeSlots() まで）。
// まだ何も選んでいない（初期化前）ときは、先頭の所持飲み物を既定として返す。
// プレイヤーが明示的に全部外したときは、空の一覧（飲み物を出さない）になる
function getSelectedDrinks() {
  const owned = getOwnedDrinks();
  const slots = getDrinkServeSlots();

  if (!drinkSelectionInitialized && selectedDrinkIds.length === 0) {
    return owned.slice(0, slots);
  }

  const selected = [];

  selectedDrinkIds.forEach(function (id) {
    const drink = owned.find(function (d) {
      return d.id === id;
    });
    if (drink && !selected.includes(drink)) {
      selected.push(drink);
    }
  });

  return selected.slice(0, slots);
}

// 選択中の飲み物のうち、先頭の1つを返す（互換用）
function getSelectedDrink() {
  const selected = getSelectedDrinks();
  return selected.length > 0 ? selected[0] : null;
}

// 原料ごとに、所持している飲み物のまとめを返す
// その原料で一番レア度の高い飲み物だけ名前を出し、あとは「他○種類」にまとめる
function getOwnedDrinkSummaryByType() {
  const ownedDrinks = getOwnedDrinks();

  return getDrinkTypes().map(function (type) {
    const owned = ownedDrinks
      .filter(function (d) {
        return d.type === type;
      })
      .sort(function (a, b) {
        const ra = typeof a.rarity === "number" ? a.rarity : 0;
        const rb = typeof b.rarity === "number" ? b.rarity : 0;
        return rb - ra;
      });

    return {
      type: type,
      topDrink: owned[0] || null,
      otherKindCount: Math.max(0, owned.length - 1),
    };
  });
}

// 所持している飲み物の表示の例：
//   米　　米の清酒
//   麦　　麦のエール
//   果実　（持っていない）
function formatOwnedDrinkSummary() {
  const lines = getOwnedDrinkSummaryByType();

  if (lines.length === 0) {
    return "飲み物のデータがありません。";
  }

  return lines
    .map(function (line) {
      const padding = "　".repeat(Math.max(1, 3 - line.type.length));
      if (!line.topDrink) {
        return line.type + padding + "（持っていない）";
      }
      return (
        line.type +
        padding +
        line.topDrink.name +
        (line.otherKindCount > 0 ? "　他" + line.otherKindCount + "種類" : "")
      );
    })
    .join("\n");
}

// 飲み物の選択UI（プルダウン）を、出せる種類数ぶん並べて作り直す
// 各プルダウンの選択肢は「（出さない）」＋所持している種類すべて。
// 他の枠で選択中の飲み物は、その枠では選べない（無効化する）ので、重複は起きない。
// 選び直すたびにメニュー表示を更新する
function renderDrinkSelect() {
  const owned = getOwnedDrinks();
  const slots = getDrinkServeSlots();

  // 所持していない飲み物の選択は外す
  selectedDrinkIds = selectedDrinkIds.filter(function (id) {
    return owned.some(function (d) {
      return d.id === id;
    });
  });
  // 初回だけ、先頭の所持飲み物を既定で選んでおく
  // （このあとプレイヤーが全部「出さない」にしたら、その日は飲み物を出さない扱いになる）
  if (!drinkSelectionInitialized) {
    drinkSelectionInitialized = true;
    if (selectedDrinkIds.length === 0 && owned.length > 0) {
      selectedDrinkIds = [owned[0].id];
    }
  }
  if (selectedDrinkIds.length > slots) {
    selectedDrinkIds = selectedDrinkIds.slice(0, slots);
  }

  const note = document.getElementById("drinkSelectNote");
  if (note) {
    note.textContent =
      "出す飲み物は、持っている種類から最大で" + slots + "種類まで選べます。";
  }

  const box = document.getElementById("drinkSelectBox");
  if (box) {
    box.replaceChildren();

    if (owned.length === 0) {
      const empty = document.createElement("p");
      empty.textContent = "持っている飲み物がありません。";
      box.appendChild(empty);
    } else {
      for (let slot = 0; slot < slots; slot++) {
        const select = document.createElement("select");
        select.className = "drink-slot-select";

        const noneOption = document.createElement("option");
        noneOption.value = "";
        noneOption.textContent = "（出さない）";
        select.appendChild(noneOption);

        owned.forEach(function (drink) {
          const option = document.createElement("option");
          option.value = drink.id;
          option.textContent =
            drink.name + "（利益 " + getDrinkProfit(drink) + "G）";
          // 他の枠で選択中の飲み物は選べないようにする（この枠で選択中のものは除く）
          if (
            selectedDrinkIds.includes(drink.id) &&
            selectedDrinkIds[slot] !== drink.id
          ) {
            option.disabled = true;
          }
          select.appendChild(option);
        });

        select.value = selectedDrinkIds[slot] || "";
        select.addEventListener("change", function () {
          setDrinkSlotSelection(slot, select.value);
        });

        box.appendChild(select);
      }
    }
  }

  const detail = document.getElementById("drinkDetail");
  if (detail) {
    detail.textContent = formatOwnedDrinkSummary();
  }
}

// 飲み物の選択枠（slotIndex 番目）の選択を、drinkId（"" は「出さない」）に変える
// 枠の並びは選択リストの並びに対応させる。空いた枠は詰める
function setDrinkSlotSelection(slotIndex, drinkId) {
  const next = selectedDrinkIds.slice();

  while (next.length <= slotIndex) {
    next.push("");
  }
  next[slotIndex] = drinkId;

  selectedDrinkIds = next.filter(function (id) {
    return id !== "";
  });

  renderDrinkSelect();
  updateMenuPreview();
}

function drinkToText(drink) {
  return (
    drink.name +
    "\n" +
    "種類：" +
    drink.type +
    "系\n" +
    "アルコール度数：" +
    drink.alcohol +
    "\n" +
    "香り：" +
    drink.smell +
    "\n" +
    "口当たり：" +
    drink.mouthfeel +
    "\n" +
    "利益：" +
    getDrinkProfit(drink) +
    "G"
  );
}

// ===== 営業準備 =====

// その日に各冒険者が頼んだ料理・飲み物と、そのときの評価（来店時に決める。talkTo では決め直さない）
var todaysDrinkOrders = {};

// ===== 冒険者とのやりとり（1人につき1日1アクションだけ）=====
// 2026-12-08 の「やりとり3択化」：営業中、各冒険者とのやりとりは
// 「話しかける（talk）」「情報交換（exchange）」「依頼の紹介（introduce）」の
// うち1つだけ。どれか1つを実行したら、その日のその冒険者のやりとりは終わり。
// その日だけの記録なので、セーブには含めない。
// { 冒険者ID: "talk" | "exchange" | "introduce" }
var todaysActionsUsed = {};

// 対応済み（handledCount）に数えた冒険者の添字の一覧。
// 二重に数えないための記録（会話できない冒険者は来店時に数える）
var todaysHandledIndexes = [];

function resetTodaysActions() {
  todaysActionsUsed = {};
  todaysHandledIndexes = [];
}

// その冒険者が、今日のやりとりをもう使ったかどうか
function hasUsedTodaysAction(adventurerId) {
  return !!todaysActionsUsed[adventurerId];
}

// その日の、その冒険者の機嫌が「悪（bad）」かどうか
// 機嫌は quests.js の getTodaysMood（来店時の評価から決まる）で判定する。
// 2026-12-08 の仕様：機嫌が悪い冒険者とは、情報交換と依頼の紹介ができない
// （話しかけるは従来どおり。どちらも注文しなかった冒険者は、もともと
//   会話自体ができないので、実質的には3つとも使えない状態になる）
function isTodaysMoodBad(index) {
  return (
    typeof getTodaysMood === "function" && getTodaysMood(index) === "bad"
  );
}

// やりとりのボタンの有効／無効と案内文を、今の状態に合わせて描き直す
// （やりとり済みなら、3つのボタンをすべて押せなくする。
//   機嫌が悪い冒険者は、情報交換と依頼の紹介だけ押せなくする）
function refreshAdventurerActionButtons(index) {
  const adventurer = adventurers[index];
  if (!adventurer) return;

  const used = hasUsedTodaysAction(adventurer.id);

  // 機嫌が悪い冒険者は、情報交換と依頼の紹介ができない（話しかけるは従来どおり）
  const moodBad = !used && isTodaysMoodBad(index);

  ["talkButton", "introduceQuestButton", "infoExchangeButton"].forEach(
    function (idPrefix) {
      const button = document.getElementById(idPrefix + index);
      if (!button) return;
      if (used) button.disabled = true;
      if (moodBad && idPrefix !== "talkButton") button.disabled = true;
    },
  );

  // 依頼の選択欄も、やりとり済み・機嫌が悪い場合は選べなくする
  // （紹介UI全体を「済み」の状態にする）
  const questSelect = document.getElementById("questIntroSelect" + index);
  if (questSelect) questSelect.disabled = used || moodBad;

  const note = document.getElementById("actionNote" + index);
  if (note) {
    note.textContent = used
      ? "今日のやりとりは済んでいます。"
      : moodBad
        ? "今日のやりとりは、話しかける・情報交換・依頼の紹介のうち1つだけです。機嫌が悪く、情報交換や依頼の紹介はできそうにない。"
        : "今日のやりとりは、話しかける・情報交換・依頼の紹介のうち1つだけです。";
  }
}

// やりとりを1つ消費する（話しかける／情報交換／依頼の紹介の実行直後に呼ぶ）。
// まだ対応済みに数えられていない冒険者は、ここで対応済みにして
// 「次へ」ボタンを出す。すでに消費済みなら何もしない（false を返す）
function consumeAdventurerAction(index, kind) {
  const adventurer = adventurers[index];
  if (!adventurer) return false;
  if (todaysActionsUsed[adventurer.id]) return false;

  todaysActionsUsed[adventurer.id] = kind;
  refreshAdventurerActionButtons(index);

  if (!todaysHandledIndexes.includes(index)) {
    todaysHandledIndexes.push(index);
    handledCount++;
    updateHandledCount();

    const nextButton = document.getElementById("nextButton" + index);
    if (nextButton) {
      nextButton.textContent =
        handledCount === getTodaysVisitorCount()
          ? "全員の対応を終える"
          : "次の冒険者へ";
      nextButton.hidden = false;
    }
  }

  // 冒険者同士の出来事は、ここでは発生させない。
  // 「全員の対応を終える」ボタンを押した時点で発生させる
  // （nextAdventurer を見ること）

  return true;
}

// その日に来店する冒険者の番号（adventurers の添字）の一覧
// 依頼で冒険中・帰還直後の冒険者は入らない。営業開始（openTavern）で決める。
// 営業が始まるまでは null で、その場合は全員が来店するものとして扱う
var todaysVisitorIndexes = null;

// その日に来店する冒険者の人数を返す
function getTodaysVisitorCount() {
  return Array.isArray(todaysVisitorIndexes)
    ? todaysVisitorIndexes.length
    : adventurers.length;
}

// その日に来店した冒険者の名前の一覧を返す（営業結果の表示用）
function getTodaysVisitorNames() {
  const indexes = Array.isArray(todaysVisitorIndexes)
    ? todaysVisitorIndexes
    : adventurers.map(function (a, i) {
        return i;
      });

  return indexes.map(function (i) {
    return adventurers[i].name;
  });
}

// ===== 冒険者の注文（2026-12-15 注文方式）=====
// 来店した冒険者は注文条件を出し、条件をすべて満たす所持料理の中から
// プレイヤーが1品選んで出す。合う料理が無ければ、その冒険者は料理を食べない。
// 条件に合っても、指定の無い軸が好みに合わなければ拒否されうる
// （好み評価は従来どおり evaluateMenu で判定する）。

// 注文条件の数を、評判に応じた重みで抽選する【仮置き：config.js】
// 評判100未満は1個、100〜449は1個70％／2個30％、
// 450以上は1個40％／2個40％／3個20％（必ず最大数にはならない）
function rollOrderConditionCount(rep) {
  const value = typeof rep === "number" ? rep : reputation;
  const row = ORDER_CONDITION_COUNT_BY_REPUTATION.find(function (entry) {
    return value >= entry.minReputation;
  });
  const weights = row ? row.weights : { 1: 1 };

  let roll = Math.random();
  const counts = Object.keys(weights)
    .map(Number)
    .sort(function (a, b) {
      return a - b;
    });
  for (let i = 0; i < counts.length; i++) {
    roll -= weights[counts[i]];
    if (roll < 0) return counts[i];
  }
  return counts[counts.length - 1];
}

// その冒険者がレアリティ条件を出すランクかどうか
// （ORDER_RARITY_MIN_RANK 以上。低ランクはレアリティ指定しない）
function canOrderRarity(adventurer) {
  return (
    rankDifference(getAdventurerRank(adventurer), ORDER_RARITY_MIN_RANK) >= 0
  );
}

// 注文条件の候補（種類）の一覧を作る。条件はこの中から重複なしで抽選する
//   pref:主材／濃さ／調理法／スタンス（評価 ORDER_PREF_MIN_RATING 以上の値だけ）
//   param:速さ／量／温度（料理の新パラメータへの条件）
//   param:レアリティ（ランクが足りる冒険者だけ）
function getOrderConditionCandidates(adventurer) {
  const candidates = [];

  Object.keys(validDishValues).forEach(function (field) {
    const values = validDishValues[field].filter(function (value) {
      return (
        getRating(adventurer, "dish", field, value) >= ORDER_PREF_MIN_RATING
      );
    });
    if (values.length > 0) {
      candidates.push({ kind: "pref", field: field, values: values });
    }
  });

  candidates.push({ kind: "param", param: "speed" });
  candidates.push({ kind: "param", param: "quantity" });
  candidates.push({ kind: "param", param: "temperature" });

  if (canOrderRarity(adventurer)) {
    candidates.push({ kind: "param", param: "rarity" });
  }

  return candidates;
}

// 候補1つから、具体的な注文条件を作る
// 条件の形：
//   { kind: "pref", field, value }            … その軸がその値の料理
//   { kind: "param", param, op, value }       … パラメータが op（">="／"<="／"="）を満たす料理
//     param は speed／quantity／temperature／rarity
function buildOrderCondition(adventurer, candidate) {
  if (candidate.kind === "pref") {
    return {
      kind: "pref",
      field: candidate.field,
      value: pickRandom(candidate.values),
    };
  }

  if (candidate.param === "speed") {
    // 速さは「○以上」（3が一番速い）
    return {
      kind: "param",
      param: "speed",
      op: ">=",
      value: pickRandom([2, 3]),
    };
  }
  if (candidate.param === "quantity") {
    const picked = pickRandom([
      { op: ">=", value: 3 },
      { op: ">=", value: 2 },
      { op: "<=", value: 1 },
    ]);
    return { kind: "param", param: "quantity", op: picked.op, value: picked.value };
  }
  if (candidate.param === "temperature") {
    const picked = pickRandom([
      { op: "=", value: 3 },
      { op: "=", value: 1 },
      { op: ">=", value: 2 },
    ]);
    return {
      kind: "param",
      param: "temperature",
      op: picked.op,
      value: picked.value,
    };
  }
  // レアリティ：「レア度○以上」。値はランクごとに候補が変わる【仮置き】
  const rank = getAdventurerRank(adventurer);
  const values = ORDER_RARITY_VALUES_BY_RANK[rank] || [3];
  return {
    kind: "param",
    param: "rarity",
    op: ">=",
    value: pickRandom(values),
  };
}

// その冒険者の今日の注文条件を生成する（重複なしで抽選）
function generateOrderConditions(adventurer) {
  const count = rollOrderConditionCount(reputation);
  const pool = getOrderConditionCandidates(adventurer).slice();
  const conditions = [];

  for (let i = 0; i < count && pool.length > 0; i++) {
    const index = Math.floor(Math.random() * pool.length);
    const candidate = pool.splice(index, 1)[0];
    conditions.push(buildOrderCondition(adventurer, candidate));
  }

  return conditions;
}

// 料理が注文条件1つを満たすかどうか
function dishMatchesOrderCondition(dish, condition) {
  if (!dish || !condition) return false;
  normalizeDish(dish);

  if (condition.kind === "pref") {
    return dish[condition.field] === condition.value;
  }

  const actual =
    condition.param === "rarity" ? getDishRarity(dish) : dish[condition.param];
  if (typeof actual !== "number") return false;
  if (condition.op === ">=") return actual >= condition.value;
  if (condition.op === "<=") return actual <= condition.value;
  return actual === condition.value;
}

// 料理が注文条件をすべて満たすかどうか
function dishMatchesOrder(dish, conditions) {
  return (conditions || []).every(function (condition) {
    return dishMatchesOrderCondition(dish, condition);
  });
}

// 注文条件をすべて満たす所持料理の一覧を返す
function getOrderMatchingDishes(conditions) {
  return getOwnedDishes().filter(function (dish) {
    return dishMatchesOrder(dish, conditions);
  });
}

// 注文条件1つを、注文文の断片にする
function orderConditionToPhrase(condition) {
  if (condition.kind === "pref") {
    if (condition.field === "main") return condition.value + "料理";
    if (condition.field === "richness") {
      // 濃さの値ごとに自然な言い方にする
      // （「濃いめしたやつ」ではなく「濃いめのやつ」）
      const richnessPhrases = {
        こってり: "こってりしたやつ",
        濃いめ: "濃いめのやつ",
        普通: "普通の味付けのやつ",
        あっさり: "あっさりしたやつ",
      };
      return richnessPhrases[condition.value] || condition.value + "のやつ";
    }
    if (condition.field === "cooking") return condition.value;
    return condition.value + "な料理";
  }

  if (condition.param === "speed") {
    return condition.value >= 3
      ? "すぐ出るやつ"
      : "あまり待たされないやつ";
  }
  if (condition.param === "quantity") {
    if (condition.op === "<=") return "軽めのやつ";
    return condition.value >= 3 ? "がっつり量のあるやつ" : "量が多めのやつ";
  }
  if (condition.param === "temperature") {
    if (condition.op === "=" && condition.value === 3) return "熱々のやつ";
    if (condition.op === "=" && condition.value === 1) return "冷たいやつ";
    return "温かいやつ";
  }
  return "レア度" + condition.value + "以上のいいやつ";
}

// 注文条件の一覧を、冒険者の注文文にする
// 例：「今日は肉料理、すぐ出るやつが食いてえ」
function buildOrderText(adventurer, conditions) {
  const phrases = (conditions || []).map(orderConditionToPhrase);
  const tone =
    typeof getPersonalityTone === "function"
      ? getPersonalityTone(adventurer)
      : null;
  const ending =
    tone === "豪快"
      ? "が食いてえ"
      : tone === "冷静"
        ? "をお願いしたい"
        : "が食べたいな";
  return "今日は" + phrases.join("、") + ending;
}

// 注文条件の一覧を、条件が分かる簡潔な表記にする（選択UIの案内・記録用）
// 例：「食材＝肉／速さ3以上」
function orderConditionsToText(conditions) {
  return (conditions || [])
    .map(function (condition) {
      if (condition.kind === "pref") {
        return dishFieldLabels[condition.field] + "＝" + condition.value;
      }
      const label =
        condition.param === "rarity"
          ? "レア度"
          : dishParamLabels[condition.param];
      const opText =
        condition.op === ">="
          ? "以上"
          : condition.op === "<="
            ? "以下"
            : "ちょうど";
      return label + condition.value + opText;
    })
    .join("／");
}

// 冒険者が自分で頼む飲み物を決める
// 今日出ている飲み物を1つずつ評価してみて（evaluateMenu をその飲み物で呼ぶ）、
// 飲み物の平均がいちばん高いものを、その人の「一番の好み」とする
// dish は、その人に出した料理（注文条件に合うものからプレイヤーが選んだもの。
// 条件に合う料理が無ければ null）
// 出ている飲み物が無ければ null。評価でエラーになる飲み物は飛ばす
function pickDrinkForAdventurer(adventurer, dish) {
  let best = null;

  getServedDrinks().forEach(function (drink) {
    let evaluation = null;
    try {
      evaluation = evaluateMenu(adventurer, {
        dish: dish,
        drink: drink,
      });
    } catch (error) {
      return;
    }
    if (!evaluation) return;

    if (!best || evaluation.drinkAverage > best.evaluation.drinkAverage) {
      best = { drink: drink, evaluation: evaluation };
    }
  });

  return best;
}

// 出ている飲み物が飲めなかったときの、代わりの飲み物
// 利益は0（いつでも出せる）
// アルコールで一番好みなのが「なし」（ノンアルコール）の冒険者は、ただの水にする
function getFallbackDrinkName(adventurer) {
  const alcoholPrefs =
    adventurer.preferences &&
    adventurer.preferences.drink &&
    adventurer.preferences.drink.alcohol;

  if (alcoholPrefs && typeof alcoholPrefs["なし"] === "number") {
    // 「なし」が他の度数より明確に好みなときだけ水にする（同点ならビール）
    const others = Object.keys(alcoholPrefs).filter(function (value) {
      return value !== "なし";
    });
    const isNonAlcoholFavorite = others.every(function (value) {
      return alcoholPrefs["なし"] > alcoholPrefs[value];
    });
    if (isNonAlcoholFavorite) {
      return "ただの水";
    }
  }

  return "ただのビール";
}

// 出ている飲み物が無い日のための、料理だけの評価
// 飲み物なしで評価できない場合は、適当な飲み物で評価してから飲み物の注文だけ無しにする
function evaluateWithoutDrink(adventurer, dish) {
  try {
    return evaluateMenu(adventurer, { dish: dish, drink: null });
  } catch (error) {
    const fallback = evaluateMenu(adventurer, {
      dish: dish,
      drink: drinks[0],
    });
    fallback.drinkOrdered = false;
    fallback.canTalk = !!fallback.dishOrdered;
    return fallback;
  }
}

function getMenu() {
  return {
    dishes: getSelectedDishes(),
    drinks: getSelectedDrinks(),
  };
}

function menuToText(menu) {
  const servedDishes = Array.isArray(menu.dishes) ? menu.dishes : [];
  const dishText =
    servedDishes.length > 0
      ? servedDishes
          .map(function (d) {
            return dishToText(d);
          })
          .join("\n\n")
      : "（おすすめ料理なし。一般客は料理を注文しません）";

  const servedDrinks = Array.isArray(menu.drinks) ? menu.drinks : [];
  const drinkText =
    servedDrinks.length > 0
      ? servedDrinks
          .map(function (d) {
            return d.name;
          })
          .join("、")
      : "（飲み物が未選択）";

  return (
    "本日のおすすめ（一般客向け）\n" +
    dishText +
    "\n\n" +
    "出す飲み物\n" +
    drinkText +
    "\n（冒険者は注文条件を出し、合う料理を出してもらいます。" +
    "飲み物はこの中から、好みのものを自分で頼みます）"
  );
}

function updateMenuPreview() {
  const selectedDishes = getSelectedDishes();

  document.getElementById("dishDetail").textContent =
    selectedDishes.length > 0
      ? selectedDishes
          .map(function (d) {
            return dishToText(d);
          })
          .join("\n\n")
      : "手持ちの料理がありません。";

  // 飲み物の選択UIと、所持している飲み物の表示を更新する
  renderDrinkSelect();

  document.getElementById("menuPreview").textContent = menuToText(getMenu());
}

// ===== 営業準備のステップ（料理→飲み物→営業開始） =====
// 営業準備の画面はスクロールなしで収まるよう、選択を2ステップに分け、
// 一度に1ステップだけ出す。ステップは保存しない（その日の準備だけの話）。
// 選択そのものは selectedDishIds / selectedDrinkIds にその場で反映されるので、
// 「決定」はステップを進める操作であり、営業開始（openTavern）の時点で
// 両方の選択は state 側の選択リストに反映済みになっている。
var prepStep = "dish";

// 営業準備のステップを切り替える（"dish" / "drink" / "confirm"）
function setPrepStep(step) {
  const changed = prepStep !== step;
  prepStep = step;

  const dishEl = document.getElementById("prepStepDish");
  const drinkEl = document.getElementById("prepStepDrink");
  const confirmEl = document.getElementById("prepStepConfirm");
  if (dishEl) dishEl.hidden = step !== "dish";
  if (drinkEl) drinkEl.hidden = step !== "drink";
  if (confirmEl) confirmEl.hidden = step !== "confirm";

  // 営業準備のステップが切り替わったら先頭に戻す
  if (changed) scrollToTop();
}

// 「おすすめ料理を決定」：飲み物の選択へ進む
function confirmDishSelection() {
  if (phase !== "preparation") return;
  setPrepStep("drink");
}

// 「おすすめ料理の選択に戻る」：飲み物の選択からおすすめ料理の選択へ戻る（選び直せる）
function backToDishStep() {
  if (phase !== "preparation") return;
  setPrepStep("dish");
}

// 「飲み物を決定」：本日のメニューの確認と営業開始の表示へ進む
function confirmDrinkSelection() {
  if (phase !== "preparation") return;
  updateMenuPreview();
  setPrepStep("confirm");
}

// 「飲み物の選択に戻る」：確認の表示から飲み物の選択へ戻る（選び直せる）
function backToDrinkStep() {
  if (phase !== "preparation") return;
  setPrepStep("drink");
}

// 営業準備の画面を開いたときの準備
// 手持ちの料理が1つもないときは、営業できないので、その旨を出して、営業せずに終えるボタンを出す
function updatePreparationState() {
  const hasDish = getOwnedDishes().length > 0;

  document.getElementById("openTavernButton").disabled = !hasDish;
  document.getElementById("skipDayButton").hidden = hasDish;

  // 準備に入ったら、ステップは料理の選択から始める。
  // 料理が1つもない日は、選択のしようがないので確認ステップへ直接進み、
  // 「営業せずに1日を終える」をすぐ押せるようにする
  setPrepStep(hasDish ? "dish" : "confirm");
  const backToDrink = document.getElementById("backToDrinkStepButton");
  if (backToDrink) backToDrink.hidden = !hasDish;

  if (hasDish) {
    clearPrepMessage();
  } else {
    showPrepMessage(
      "手持ちの料理がないので、営業できません。" +
        "（朝の行動で「酒場で仕込みをする」を選ぶと、料理を作れます）",
    );
  }
}

// 手持ちの料理がない日に、営業せずに1日を終える
function skipDay() {
  if (phase !== "preparation") return;
  if (getOwnedDishes().length > 0) return;

  addLog(day + "日目：料理がなかったので、営業せずに1日を終えた。");

  // 営業しなかった日も1日は過ぎるので、宣伝の効果の残り期間は減らす
  // （morning.js）
  tickAdvertiseEffects();

  day++;
  phase = "morning";
  handledCount = 0;
  currentAdventurerIndex = 0;

  // 新しい朝は、朝の行動をまだ実行していない状態に戻す（morning.js）
  morningActed = false;

  // 新しい朝はテロップのアナウンスを貯め直す
  resetTelopForNewDay();

  clearPrepMessage();

  addLog(day + "日目：新しい朝を迎えました。");
  updateStatus();
}

// ===== 酒場の営業 =====

// 来店候補（冒険中でない冒険者）から、その日に来店する冒険者を抽選する
// 上限は VISITORS_PER_DAY 人。候補が上限以下なら全員が来る。
// 戻り値は adventurers の添字の一覧（マスターの並び順にそろえてある）
// 抽選は重み付き（重複なし）。通常は全員が重み1で均等だが、広場の
// 宣伝の効果中は、コンセプトの主材が好きな冒険者の重みが上がる
function drawVisitorIndexes(availableIndexes) {
  const pool = availableIndexes.slice();
  const picked = [];
  const count = Math.min(VISITORS_PER_DAY, pool.length);

  for (let n = 0; n < count; n++) {
    let totalWeight = 0;
    pool.forEach(function (index) {
      totalWeight += getVisitorDrawWeight(adventurers[index]);
    });

    let roll = Math.random() * totalWeight;
    let chosenPosition = pool.length - 1;

    for (let i = 0; i < pool.length; i++) {
      roll -= getVisitorDrawWeight(adventurers[pool[i]]);
      if (roll < 0) {
        chosenPosition = i;
        break;
      }
    }

    picked.push(pool[chosenPosition]);
    pool.splice(chosenPosition, 1);
  }

  return picked.sort(function (a, b) {
    return a - b;
  });
}

// 来客抽選での、その冒険者の重みを返す
// 広場の宣伝の効果中（state.advertising.plazaDaysLeft が残っている間）は、
// コンセプトの主材への好み評価が PLAZA_ADVERTISE_MIN_RATING 以上の
// 冒険者だけ、重みが PLAZA_ADVERTISE_WEIGHT になる【どちらも仮置き】
// 装飾品の visitorConcept は別枠で、最後に乗算される（両方あれば両方効く）
function getVisitorDrawWeight(adventurer) {
  let plazaWeight = 1;

  if (state && state.advertising) {
    const advertising = state.advertising;

    if (
      advertising.plazaDaysLeft > 0 &&
      advertising.plazaConcept &&
      adventurer.preferences &&
      adventurer.preferences.dish &&
      adventurer.preferences.dish.main
    ) {
      const rating = adventurer.preferences.dish.main[advertising.plazaConcept];

      if (typeof rating === "number" && rating >= PLAZA_ADVERTISE_MIN_RATING) {
        plazaWeight = PLAZA_ADVERTISE_WEIGHT;
      }
    }
  }

  const decorationMultiplier =
    typeof getDecorationVisitorConceptMultiplier === "function"
      ? getDecorationVisitorConceptMultiplier(adventurer)
      : 1;

  return plazaWeight * decorationMultiplier;
}

// 冒険者が来店したときの処理（2026-12-15 注文方式）
// 1. 注文条件を生成して表示し、条件に合う所持料理だけを選べるようにする
// 2. プレイヤーが料理を選んで出す（合う料理が無ければ「対応できない」）
// 3. 出した料理と飲み物を評価し、反応・売上・やりとりへ進む（serveDishDecision）
function showAdventurer(index) {
  const adventurer = adventurers[index];

  const conditions = generateOrderConditions(adventurer);
  const orderText = buildOrderText(adventurer, conditions);
  const matchingDishes = getOrderMatchingDishes(conditions);

  todaysDrinkOrders[index] = {
    orderConditions: conditions,
    orderText: orderText,
    dish: null,
    drink: null,
    evaluation: null,
    drinkServed: false,
    served: false,
    cannotServe: matchingDishes.length === 0,
  };

  document.getElementById("adventurerCard" + index).hidden = false;

  // 注文の表示と、出す料理の選択UI
  const orderBox = document.getElementById("orderBox" + index);
  if (orderBox) {
    orderBox.replaceChildren();
    orderBox.hidden = false;

    const orderLine = document.createElement("p");
    orderLine.textContent =
      adventurer.name +
      "「" +
      orderText +
      "」\n（注文条件：" +
      orderConditionsToText(conditions) +
      "）";
    orderBox.appendChild(orderLine);

    if (matchingDishes.length > 0) {
      const select = document.createElement("select");
      select.id = "orderDishSelect" + index;
      groupDishesByMain(matchingDishes).forEach(function (groupInfo) {
        const group = document.createElement("optgroup");
        group.label = groupInfo.label;
        groupInfo.items.forEach(function (dish) {
          const option = document.createElement("option");
          option.value = dish.id;
          option.textContent =
            dish.name +
            "（レア度" +
            getDishRarity(dish) +
            "・利益" +
            getDishProfit(dish) +
            " G・" +
            dishParamsToText(dish) +
            "）";
          group.appendChild(option);
        });
        select.appendChild(group);
      });
      orderBox.appendChild(select);

      const serveButton = document.createElement("button");
      serveButton.type = "button";
      serveButton.id = "serveDishButton" + index;
      serveButton.textContent = "この料理を出す";
      serveButton.addEventListener("click", function () {
        serveDishDecision(index, select.value);
      });
      orderBox.appendChild(serveButton);
    } else {
      const noneLine = document.createElement("p");
      noneLine.textContent =
        "条件に合う料理がありません。今日は料理を出せません。";
      orderBox.appendChild(noneLine);

      const cannotButton = document.createElement("button");
      cannotButton.type = "button";
      cannotButton.id = "serveDishButton" + index;
      cannotButton.textContent = "対応できないと伝える";
      cannotButton.addEventListener("click", function () {
        serveDishDecision(index, null);
      });
      orderBox.appendChild(cannotButton);
    }
  }

  // 反応・やりとりは、料理を出してから表示する
  const reaction = document.getElementById("reaction" + index);
  reaction.hidden = true;
  reaction.textContent = "";
  document.getElementById("talkButton" + index).hidden = true;
  document.getElementById("nextButton" + index).hidden = true;
  const questIntro = document.getElementById("questIntro" + index);
  if (questIntro) questIntro.hidden = true;
  const infoExchange = document.getElementById("infoExchange" + index);
  if (infoExchange) infoExchange.hidden = true;
  const actionNote = document.getElementById("actionNote" + index);
  if (actionNote) actionNote.hidden = true;

  renderAdventurerInfo(adventurer, document.getElementById("info" + index));

  addLog(
    day +
      "日目：" +
      adventurer.name +
      "が来店し、注文した。「" +
      orderText +
      "」（条件：" +
      orderConditionsToText(conditions) +
      "／合う料理" +
      matchingDishes.length +
      "品）",
  );
}

// 注文への対応を確定する（dishId が null なら、条件に合う料理が無く対応できない）
// 出した料理と、冒険者が自分で選ぶ飲み物を評価し、反応・売上・やりとりへ進む
function serveDishDecision(index, dishId) {
  if (phase !== "tavern") return;
  if (index !== currentAdventurerIndex) return;

  const adventurer = adventurers[index];
  const stored = todaysDrinkOrders[index];
  if (!adventurer || !stored || stored.served) return;

  let chosenDish = null;
  if (dishId) {
    chosenDish =
      getOwnedDishes().find(function (dish) {
        return dish.id === dishId;
      }) || null;
    // 条件に合わない料理は出せない
    if (!chosenDish || !dishMatchesOrder(chosenDish, stored.orderConditions)) {
      return;
    }
  }

  stored.served = true;
  stored.dish = chosenDish;

  // 注文UIは、注文文と対応結果だけを残して選択欄を閉じる
  const orderBox = document.getElementById("orderBox" + index);
  if (orderBox) {
    orderBox.replaceChildren();
    const orderLine = document.createElement("p");
    orderLine.textContent =
      adventurer.name +
      "「" +
      stored.orderText +
      "」\n（注文条件：" +
      orderConditionsToText(stored.orderConditions) +
      "）";
    orderBox.appendChild(orderLine);
    orderBox.hidden = false;
  }
  const actionNote = document.getElementById("actionNote" + index);
  if (actionNote) actionNote.hidden = false;

  // 飲み物は冒険者が自分で選ぶ。出ている飲み物の中で一番好みのものを評価の対象にする
  const pick = pickDrinkForAdventurer(adventurer, chosenDish);
  const chosenDrink = pick ? pick.drink : null;
  const evaluation = pick
    ? pick.evaluation
    : evaluateWithoutDrink(adventurer, chosenDish);
  const adventurerMenu = { dish: chosenDish, drink: chosenDrink };

  // 飲み物の注文は1回だけ数える（飲み物は減らないので、出せないことはない）
  const drinkServed = !!(evaluation.drinkOrdered && chosenDrink);

  const isFirstEvaluationToday = !stored.evaluation;

  // 料理の注文も1回だけ数える（料理は無制限に出せる）
  const dishServed = !!evaluation.dishOrdered;

  stored.drink = chosenDrink;
  stored.evaluation = evaluation;
  stored.drinkServed = drinkServed;

  // 出ている飲み物が出なかったときは、代わりにただのビール（または水）を飲む
  // 利益は0、会話や情報の進み具合には影響しない
  const fallbackDrinkName = drinkServed
    ? null
    : getFallbackDrinkName(adventurer);
  stored.fallbackDrinkName = fallbackDrinkName;

  // 店主との友好度：好物の料理・飲み物を出せたら上がる（1回だけ。下がることはない）
  if (isFirstEvaluationToday) {
    if (evaluation.dishFavorite) {
      addFriendship(adventurer.id, FRIENDSHIP_GAIN_DISH_FAVORITE);
    }
    if (evaluation.drinkFavorite) {
      addFriendship(adventurer.id, FRIENDSHIP_GAIN_DRINK_FAVORITE);
    }
  }

  // 売上は1回だけ数える。注文したものだけ利益になる
  const sales = calculateOrderSales(
    {
      dishOrdered: dishServed,
      drinkOrdered: drinkServed,
    },
    adventurerMenu,
  );
  if (sales.total > 0) {
    money += sales.total;
    todaysSales.dish += sales.dishProfit;
    todaysSales.drink += sales.drinkProfit;
    todaysSales.total += sales.total;
    if (sales.dishOrdered) todaysSales.dishOrders++;
    if (sales.drinkOrdered) todaysSales.drinkOrders++;
    updateStatus();
    if (typeof saveGame === "function") saveGame();
  }
  if (dishServed && chosenDish) {
    recordItemSale("dish", chosenDish, sales.dishProfit);
    // 店主への依頼：その日に出されて食べられた料理で達成を判定する
    processShopRequestsForServedDish(chosenDish);
  }
  if (drinkServed && chosenDrink) {
    recordItemSale("drink", chosenDrink, sales.drinkProfit);
  }

  // 好みの調査
  const hints = [];
  for (let i = 0; i < HINT_COUNT; i++) {
    const hint = discoverPreference(adventurer, adventurerMenu, evaluation);

    if (hint === null) break;
    hints.push(hint);
  }

  // 反応文は短くまとめる（売上は冒険者の画面には出さず、1日のまとめでだけ見る）
  let reactionText =
    "【反応】\n" +
    adventurer.name +
    buildReactionLine(evaluation, adventurer, {
      dishName: chosenDish ? chosenDish.name : null,
      dishUnavailable: !chosenDish,
      drinkName: drinkServed && chosenDrink ? chosenDrink.name : null,
      fallbackDrinkName: fallbackDrinkName,
    });

  if (hints.length > 0) {
    reactionText +=
      "\n\n" +
      hints
        .map(function (hint) {
          return adventurer.name + "「" + hint.text + "」\n→ " + hint.summary;
        })
        .join("\n\n");
  }

  const reaction = document.getElementById("reaction" + index);
  reaction.textContent = reactionText;
  reaction.hidden = false;

  // 判明した好みを、冒険者の情報に反映する
  renderAdventurerInfo(adventurer, document.getElementById("info" + index));

  const talkButton = document.getElementById("talkButton" + index);
  const nextButton = document.getElementById("nextButton" + index);

  if (evaluation.canTalk) {
    // 注文した：話しかけるボタンを出す
    talkButton.hidden = false;
    talkButton.disabled = false;
    talkButton.textContent = "話しかける";
    nextButton.hidden = true;
  } else {
    // 注文しなかった：この冒険者の対応はここで終わり
    // （機嫌が悪いので、情報交換・依頼の紹介もできない。話しかける対象にもならない）
    talkButton.hidden = true;
    if (!todaysHandledIndexes.includes(index)) {
      todaysHandledIndexes.push(index);
      handledCount++;
      updateHandledCount();
    }

    nextButton.textContent =
      handledCount === getTodaysVisitorCount()
        ? "全員の対応を終える"
        : "次の冒険者へ";
    nextButton.hidden = false;
  }

  // 依頼の紹介エリア（ストックと、その冒険者の紹介状況を反映する）
  renderQuestIntro(index);

  // 情報交換エリア（今日すでに交換したかどうかを反映する）
  renderInfoExchange(index);

  // やりとりのボタンの状態と案内文をそろえる
  refreshAdventurerActionButtons(index);

  addLog(
    day +
      "日目：" +
      adventurer.name +
      "への対応。（テスト表示）料理の平均：" +
      evaluation.dishAverage.toFixed(2) +
      "（" +
      getItemStateLabel(evaluation.dishOrdered, evaluation.dishFavorite) +
      "）、飲み物の平均：" +
      evaluation.drinkAverage.toFixed(2) +
      "（" +
      getItemStateLabel(evaluation.drinkOrdered, evaluation.drinkFavorite) +
      "）。" +
      (evaluation.canTalk
        ? "会話できる。情報収集：" +
          evaluation.advances
            .map(function (n) {
              return n + "段階";
            })
            .join("・")
        : "会話なし。") +
      (dishServed && chosenDish && drinkServed && chosenDrink
        ? " 「" + chosenDish.name + "」と「" + chosenDrink.name + "」を注文。"
        : (dishServed && chosenDish
            ? " 「" + chosenDish.name + "」を注文。"
            : chosenDish
              ? " 料理「" + chosenDish.name + "」は口に合わず、注文されなかった。"
              : " 条件に合う料理が無く、料理は出せなかった。") +
          (drinkServed && chosenDrink
            ? " 「" + chosenDrink.name + "」を注文。"
            : fallbackDrinkName
              ? " " + fallbackDrinkName + "を渋々飲んだ。"
              : "")) +
      (evaluation.dishRarityBlocked
        ? " 料理は庶民的すぎて、注文されなかった。"
        : "") +
      (evaluation.dishTagLove
        ? " 料理の特殊タグ「" + evaluation.dishTagLove + "」が大好きだった。"
        : "") +
      (evaluation.dishTagHate
        ? " 料理の特殊タグ「" + evaluation.dishTagHate + "」が苦手だった。"
        : "") +
      " 売上：" +
      formatSales(sales) +
      "。",
  );

  hints.forEach(function (hint) {
    addLog(day + "日目：" + adventurer.name + "の好みの調査：" + hint.summary);
  });

  // 冒険者同士の出来事は、ここでは発生させない。
  // 注文しなかった冒険者は対応時点で対応済みに数えるが、出来事の発生は
  // プレイヤーが「全員の対応を終える」ボタンを押した時点にそろえる
  // （nextAdventurer で判定する）
}

function openTavern() {
  clearPrepMessage();

  try {
    if (phase !== "preparation") {
      showPrepMessage(
        "営業準備の場面ではないため、営業を始められません。現在の場面：" +
          phase,
      );
      return;
    }

    if (adventurers.length === 0) {
      showPrepMessage("冒険者データが読み込まれていません。");
      return;
    }

    const menu = getMenu();

    // 本日のおすすめが無くても営業できる（一般客が料理を注文しないだけ。
    // 冒険者には、注文条件に合う所持料理をその場で出す）

    // 仕込みコストは無いので、営業開始でお金は減らない。
    // 選んだ料理・飲み物が、その日のメニューになる
    todaysMenu = menu;
    phase = "tavern";
    handledCount = 0;
    currentAdventurerIndex = 0;
    resetTodaysSales();
    resetTodaysItemSales();
    todaysDrinkOrders = {};
    resetTodaysIntroductions();
    resetTodaysInfoExchanges();
    resetTodaysActions();

    // 今日来店する冒険者を決める（依頼で冒険中・帰還直後の人は来ない。
    // 評判がしきい値に達していないランク帯の人も、まだ来店しない）
    // 来られる冒険者の中から、1日 VISITORS_PER_DAY 人までを抽選する
    checkRankUnlocks();
    const availableIndexes = [];
    adventurers.forEach(function (adventurer, index) {
      if (!isAdventurerUnlocked(adventurer)) {
        // 未解禁のランク帯。静かに候補から外すだけ（記録には出さない）
      } else if (isAdventurerAway(adventurer.id)) {
        addLog(
          day +
            "日目：" +
            adventurer.name +
            "は" +
            (isAdventurerOnQuest(adventurer.id)
              ? "依頼を受けて冒険中"
              : "依頼から戻ったばかり") +
            "のため、本日は来店しない。",
        );
      } else {
        availableIndexes.push(index);
      }
    });

    todaysVisitorIndexes = drawVisitorIndexes(availableIndexes);

    // 来客が確定したので、営業終了文言の人数を実際の来客数に合わせる
    // （初期描画の時点では来客が未確定で、ロスター全員の人数になっている）
    updateAllTalkedMessage();

    if (todaysVisitorIndexes.length < availableIndexes.length) {
      const notDrawn = availableIndexes.filter(function (index) {
        return !todaysVisitorIndexes.includes(index);
      });
      addLog(
        day +
          "日目：本日の来店は" +
          todaysVisitorIndexes.length +
          "人（抽選）。" +
          notDrawn
            .map(function (index) {
              return adventurers[index].name;
            })
            .join("、") +
          "は本日は来店しなかった。",
      );
    }

    // 冒険者同士の出来事の準備（来店者から2人を抽選し、一般客への影響を初期状態に戻す）
    setupTodaysPair();

    // 営業の締めのステップを営業中に戻す
    tavernClosingStep = null;
    dayResultSettled = false;
    settledDay = null;
    settledDayTotal = 0;
    setTavernClosingStep(null);

    // 全員のカードを初期状態に戻す
    adventurers.forEach(function (adventurer, index) {
      document.getElementById("adventurerCard" + index).hidden = true;

      const orderBox = document.getElementById("orderBox" + index);
      if (orderBox) {
        orderBox.hidden = true;
        orderBox.replaceChildren();
      }

      const reaction = document.getElementById("reaction" + index);
      reaction.hidden = true;
      reaction.textContent = "";

      const button = document.getElementById("talkButton" + index);
      button.hidden = true;
      button.disabled = false;
      button.textContent = "話しかける";

      const dialogue = document.getElementById("dialogue" + index);
      dialogue.hidden = true;
      dialogue.textContent = "";

      const questIntro = document.getElementById("questIntro" + index);
      if (questIntro) questIntro.hidden = true;

      const questResult = document.getElementById("questIntroResult" + index);
      if (questResult) {
        questResult.hidden = true;
        questResult.textContent = "";
      }

      const infoExchange = document.getElementById("infoExchange" + index);
      if (infoExchange) infoExchange.hidden = true;

      const infoResult = document.getElementById(
        "infoExchangeResult" + index,
      );
      if (infoResult) {
        infoResult.hidden = true;
        infoResult.textContent = "";
      }

      document.getElementById("nextButton" + index).hidden = true;
    });

    // 前日の営業結果の表示が、営業中にも残って見えないように消しておく
    // （当日の結果はリザルト画面で改めて表示する。翌朝の morningSummary も
    //  翌朝へ進むときに描き直すので、ここで消しても翌朝の表示は壊れない）
    const daySummaryEl = document.getElementById("daySummary");
    if (daySummaryEl) {
      daySummaryEl.replaceChildren();
      daySummaryEl.hidden = true;
    }
    const morningSummaryEl = document.getElementById("morningSummary");
    if (morningSummaryEl) {
      morningSummaryEl.replaceChildren();
      morningSummaryEl.hidden = true;
    }

    document.getElementById("tavernResult").textContent =
      day + "日目の酒場を営業しています。";

    document.getElementById("activeMenu").textContent = menuToText(todaysMenu);

    updateHandledCount();

    document.getElementById("allTalkedMessage").hidden = true;
    document.getElementById("endDayButton").disabled = true;
    document.getElementById("endDayButton").textContent =
      "営業結果を見る（全員の対応後）";

    addLog(
      day +
        "日目：酒場の営業を開始。本日のおすすめは " +
        (todaysMenu.dishes.length > 0
          ? todaysMenu.dishes
              .map(function (d) {
                return "「" + d.name + "」";
              })
              .join("、")
          : "なし") +
        "。出す飲み物は " +
        (todaysMenu.drinks.length > 0
          ? todaysMenu.drinks
              .map(function (d) {
                return "「" + d.name + "」";
              })
              .join("、")
          : "なし") +
        "（冒険者は注文条件を出し、飲み物はこの中から自分で頼む）。",
    );

    // 店主への依頼：本日のおすすめが条件に合う依頼があれば、
    // 営業開始時に依頼人が来て食べて、達成になる。
    // 冒険者に出して食べられた料理でも達成になる（serveDishDecision）
    todaysMenu.dishes.forEach(function (dish) {
      processShopRequestsForServedDish(dish);
    });

    // 画面を営業中に切り替えてから、最初の冒険者を迎える
    updateStatus();

    if (todaysVisitorIndexes.length > 0) {
      currentAdventurerIndex = todaysVisitorIndexes[0];
      showAdventurer(currentAdventurerIndex);
    } else {
      // 全員が冒険中で、今日は冒険者が来ない日。一般客だけで営業する。
      // ペアが組めないので、ボタンで直接リザルトへ進む
      document.getElementById("allTalkedMessage").hidden = false;
      document.getElementById("endDayButton").disabled = false;
      document.getElementById("endDayButton").textContent = "営業結果を見る";
      addLog(
        day + "日目：本日は冒険者の来店がなかった。一般客のみの営業になる。",
      );
    }
  } catch (error) {
    console.error(error);
    showPrepMessage("営業開始でエラーが起きました：" + error.message);
  }
}

function talkTo(index) {
  if (phase !== "tavern") return;
  if (index !== currentAdventurerIndex) return;

  const adventurer = adventurers[index];
  if (!adventurer) return;

  const button = document.getElementById("talkButton" + index);
  if (button.disabled || button.hidden) return;

  // 今日のやりとりは1つだけ（情報交換・依頼の紹介を済ませた相手とは話せない）
  if (hasUsedTodaysAction(adventurer.id)) return;

  // 来店時に決めた評価を使う（飲み物を選び直したり、出したりはしない）
  // 来店時の記録が無い場合だけ、出ている飲み物から選び直して評価する
  const storedOrder = todaysDrinkOrders[index];
  let evaluation = storedOrder ? storedOrder.evaluation : null;
  if (!evaluation) {
    // まだ料理を出していない相手とは話せない（注文対応が先）
    return;
  }
  if (!evaluation.canTalk) return;

  button.disabled = true;
  button.textContent = "会話済み";

  // 店主との友好度：会話すると上がる（下がることはない）
  addFriendship(adventurer.id, FRIENDSHIP_GAIN_TALK);

  // 機嫌が「良（good）」の冒険者は、機嫌が良いぶん話してくれる情報が増える
  // （通常の開示に、情報項目を TALK_GOOD_MOOD_EXTRA_ADVANCES 件ぶん追加する）
  const advances = evaluation.advances.slice();
  if (getTodaysMood(index) === "good") {
    for (let i = 0; i < TALK_GOOD_MOOD_EXTRA_ADVANCES; i++) {
      advances.push(STAGE_ADVANCE_NORMAL);
    }
  }

  // 装飾品の talkExtra：上機嫌の追加分とは別枠で、判明が増える【仮置き】
  const talkExtra =
    typeof getDecorationEffectValue === "function"
      ? getDecorationEffectValue("talkExtra")
      : 0;
  for (let i = 0; i < talkExtra; i++) {
    advances.push(STAGE_ADVANCE_NORMAL);
  }

  const messages = discoverByAdvances(adventurer, advances);

  const dialogue = document.getElementById("dialogue" + index);
  dialogue.textContent =
    adventurer.dialogue + "\n\n【会話から得た情報】\n" + messages.join("\n");
  dialogue.hidden = false;

  renderAdventurerInfo(adventurer, document.getElementById("info" + index));

  // 今日のやりとりを消費し、対応済みにして「次へ」ボタンを出す
  // （依頼の紹介・情報交換のボタンも、ここで押せなくなる）
  consumeAdventurerAction(index, "talk");

  addLog(
    day +
      "日目：" +
      adventurer.name +
      "と会話。情報収集：「" +
      messages.join(" / ") +
      "」",
  );

  // 冒険者同士の出来事は、ここでは発生させない
  // （「全員の対応を終える」ボタンを押した時点で発生させる）
}

function nextAdventurer(index) {
  if (phase !== "tavern") return;
  if (index !== currentAdventurerIndex) return;

  // 今日の来店者の中での位置（冒険中で来ていない人は飛ばす）
  const visitors = Array.isArray(todaysVisitorIndexes)
    ? todaysVisitorIndexes
    : adventurers.map(function (a, i) {
        return i;
      });
  const position = visitors.indexOf(index);
  if (position === -1) return;
  if (handledCount <= position) return;

  // 冒険者同士の出来事は、「全員の対応を終える」ボタンを押したときに発生させる
  // （最後の冒険者のやりとりを消費した時点では発生させない。
  //   ボタンの文言が「全員の対応を終える」になっているときだけが、
  //   そのボタンにあたる。「次の冒険者へ」のときは発生させない）
  const pressedButton = document.getElementById("nextButton" + index);
  const finishingAll =
    pressedButton && pressedButton.textContent === "全員の対応を終える";

  document.getElementById("adventurerCard" + index).hidden = true;

  if (handledCount >= visitors.length) {
    addLog(day + "日目：全員への対応が終了。");

    // 全員の対応が終わったら、冒険者同士のイベント画面へ進む
    // （ペアが組めない日は直接リザルトへ。finishTavernBusiness）
    if (finishingAll) {
      finishTavernBusiness();
    }
    return;
  }

  currentAdventurerIndex = visitors[position + 1];
  showAdventurer(currentAdventurerIndex);

  // 次の冒険者の画面に切り替わったら先頭に戻す
  scrollToTop();
}

// 依頼の紹介エリアを表示する
// 選択欄にはストックの依頼（名前・分類・ランク・報酬）を入れ、
// 紹介できない状態（受け済み・冒険中・紹介の回数を使い切った・ストックなし・
// 今日のやりとりを他で使った）ではボタンを押せなくする
function renderQuestIntro(index) {
  const container = document.getElementById("questIntro" + index);
  if (!container) return;

  const adventurer = adventurers[index];
  if (!adventurer) return;

  container.hidden = false;

  const select = document.getElementById("questIntroSelect" + index);
  const button = document.getElementById("introduceQuestButton" + index);
  if (!select || !button) return;

  const currentValue = select.value;
  select.replaceChildren();

  const stock = getQuestStock();

  if (stock.length === 0) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "紹介できる依頼がありません";
    select.appendChild(option);
  } else {
    stock.forEach(function (quest) {
      const option = document.createElement("option");
      option.value = quest.id;
      option.textContent =
        quest.name +
        "（" +
        quest.category +
        "／ランク" +
        quest.rank +
        "／報酬" +
        quest.reward +
        "）";
      select.appendChild(option);
    });
    if (
      currentValue &&
      stock.some(function (quest) {
        return quest.id === currentValue;
      })
    ) {
      select.value = currentValue;
    }
  }

  const introState = getIntroductionState(adventurer.id);
  button.disabled =
    stock.length === 0 ||
    introState.accepted ||
    introState.attempts >= QUEST_INTRO_MAX_ATTEMPTS ||
    isAdventurerOnQuest(adventurer.id) ||
    hasUsedTodaysAction(adventurer.id) ||
    isTodaysMoodBad(index);

  // 今日のやりとりを使い終わった相手と、機嫌が悪い相手は、
  // 依頼の選択欄も選べなくする。
  // 紹介が済んだ依頼はストックから消えて選択肢が作り直されるが、
  // 結果文（紹介した依頼のもの）はそのまま残る
  select.disabled =
    hasUsedTodaysAction(adventurer.id) || isTodaysMoodBad(index);
}

// 「この依頼を紹介する」ボタンの処理
// 結果（受けた／断った／紹介できない＋判定の内訳）は、結果欄と反応欄と記録に出す
function introduceQuestToAdventurer(index) {
  if (phase !== "tavern") return;
  if (index !== currentAdventurerIndex) return;

  // 今日のやりとりは1つだけ（話しかける・情報交換を済ませた相手には紹介できない）
  const adventurer = adventurers[index];
  if (!adventurer || hasUsedTodaysAction(adventurer.id)) return;

  // 機嫌が悪い冒険者には、依頼を紹介できない
  if (isTodaysMoodBad(index)) return;

  const select = document.getElementById("questIntroSelect" + index);
  const resultBox = document.getElementById("questIntroResult" + index);
  if (!select || !resultBox) return;

  const showResult = function (text) {
    resultBox.textContent = text;
    resultBox.hidden = false;

    const reaction = document.getElementById("reaction" + index);
    if (reaction) {
      reaction.textContent += "\n\n【依頼の紹介】\n" + text;
    }
  };

  if (!select.value) {
    showResult("紹介できる依頼がありません。");
    return;
  }

  const outcome = introduceQuest(index, select.value);

  showResult(outcome.message);

  // 実際に紹介した（受けた／断られた）ときだけ、今日のやりとりを消費する。
  // ランク不足で紹介できなかった場合や、紹介できる依頼が無い場合は消費しない
  if (outcome && outcome.ok) {
    consumeAdventurerAction(index, "introduce");
  }

  renderQuestIntro(index);
  renderInfoExchange(index);
  refreshAdventurerActionButtons(index);
}

// ===== 増築 =====
// 増築は4段階。段階は state.expansionStage に保存する（0が初期状態）。
// 段階ごとの内容（本日のおすすめ料理・出せる飲み物の種類数、一般客のキャパ、必要な評判と費用）は
// config.js の EXPANSION_STAGES【仮置き】。
// 評判がしきい値以上で、費用を払えば増築できる。費用は所持金が足りるときだけ
// 払えるので、資金がマイナスになることはない。

// 今の増築の段階（番号）を返す。state がまだ無いときは0
function getExpansionStage() {
  if (!state || !Number.isInteger(state.expansionStage)) return 0;
  return Math.min(
    Math.max(state.expansionStage, 0),
    EXPANSION_STAGES.length - 1,
  );
}

// 今の段階の定義を返す
function getExpansionStageDef() {
  return EXPANSION_STAGES[getExpansionStage()];
}

// 次の段階の定義を返す（最終段階では null）
function getNextExpansionStageDef() {
  const next = getExpansionStage() + 1;
  return next < EXPANSION_STAGES.length ? EXPANSION_STAGES[next] : null;
}

// 今の段階で選べる本日のおすすめ料理の種類数
function getDishServeSlots() {
  return getExpansionStageDef().dishSlots;
}

// 今の段階で出せる飲み物の種類数
function getDrinkServeSlots() {
  return getExpansionStageDef().drinkSlots;
}

// 次の段階へ増築できない理由の一覧を返す（増築できるときは空）
// 最終段階では、その旨を1件返す
function getExpansionBlockers() {
  const next = getNextExpansionStageDef();
  if (!next) return ["最大まで増築済み"];

  const blockers = [];

  if (reputation < next.requiredReputation) {
    blockers.push(
      "評判があと " +
        (next.requiredReputation - reputation) +
        " 必要（現在 " +
        reputation +
        " ／ 必要 " +
        next.requiredReputation +
        "）",
    );
  }

  if (money < next.cost) {
    blockers.push(
      "所持金があと " +
        (next.cost - money) +
        " G 必要（現在 " +
        money +
        " G ／ 必要 " +
        next.cost +
        " G）",
    );
  }

  return blockers;
}

// 次の段階へ増築できるかどうか
function canExpand() {
  return (
    getNextExpansionStageDef() !== null && getExpansionBlockers().length === 0
  );
}

// 増築を実行する（費用を引いて段階を1つ上げる）。成功したら true
function doExpansion() {
  const next = getNextExpansionStageDef();
  if (!next || !canExpand()) return false;

  money -= next.cost;
  state.expansionStage = getExpansionStage() + 1;

  addLog(
    day +
      "日目：店を増築した（段階" +
      state.expansionStage +
      "）。費用 " +
      next.cost +
      " G。本日のおすすめ料理 " +
      next.dishSlots +
      "種類・飲み物 " +
      next.drinkSlots +
      "種類、一般客のキャパ " +
      next.capacity +
      "人になった。",
  );

  // 選べる種類数が増えたので、選択UIを作り直す
  renderDishSelect();
  renderDrinkSelect();
  renderExpansion();
  updateMenuPreview();
  updateStatus();

  // 「店の情報」の画面を開いたまま増築したときは、その表示も作り直す
  if (typeof currentView !== "undefined" && currentView === "shop") {
    renderShopInfo();
  }

  return true;
}

// 「店の情報」ビューの「規模・増築」タブにある増築欄を作り直す
// （増築UIは 2026-12-08 に営業準備から店の情報へ移設した。
// 欄が無い画面では何もしない）
// 今の段階の内容と、次の段階の内容（必要な評判・費用）を出す。
// 条件を満たせばボタンで増築でき、満たさなければ不足している条件を出す
function renderExpansion() {
  const box = document.getElementById("expansionBox");
  if (!box) return;
  box.replaceChildren();

  const stage = getExpansionStage();
  const current = getExpansionStageDef();
  const next = getNextExpansionStageDef();

  const currentLine = document.createElement("p");
  currentLine.textContent =
    "現在の広さ：段階" +
    stage +
    "（本日のおすすめ料理 " +
    current.dishSlots +
    "種類・出せる飲み物 " +
    current.drinkSlots +
    "種類／一般客のキャパ " +
    current.capacity +
    "人）";
  box.appendChild(currentLine);

  if (!next) {
    const done = document.createElement("p");
    done.textContent = "最大まで増築済みです。";
    box.appendChild(done);
    return;
  }

  const nextLine = document.createElement("p");
  nextLine.textContent =
    "次の増築（段階" +
    (stage + 1) +
    "）：本日のおすすめ料理 " +
    next.dishSlots +
    "種類・飲み物 " +
    next.drinkSlots +
    "種類／一般客のキャパ " +
    next.capacity +
    "人　必要：評判 " +
    next.requiredReputation +
    " 以上・費用 " +
    next.cost +
    " G";
  box.appendChild(nextLine);

  const blockers = getExpansionBlockers();

  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "増築する（" + next.cost + " G）";
  button.disabled = blockers.length > 0;
  button.addEventListener("click", function () {
    doExpansion();
  });
  box.appendChild(button);

  if (blockers.length > 0) {
    const note = document.createElement("p");
    note.textContent = "まだ増築できません：" + blockers.join("／");
    box.appendChild(note);
  }
}

// ===== 一般客（冒険者以外の来客） =====
// 評判に応じて来る。会話やイベントはなく、本日のおすすめ料理と飲み物を食べて売上になるだけ。

// 今の店のキャパ（今の増築段階のキャパ）
function getGeneralCustomerCapacity() {
  return getExpansionStageDef().capacity;
}

// 一般客の人数：評判の10%〜15%の範囲でランダム。ただし店のキャパ（収容上限）を超えない
// キャパは増築で上がる（getGeneralCustomerCapacity）
// 係数の目安：評判が平均+4/ターンで伸びると、60ターン目（評判約240）に平均30人＝キャパに届く
// 最低人数：評判が低くても、0〜GENERAL_CUSTOMER_MIN_FLOOR 人の範囲でランダムな下限が毎日ある
// 装飾品の generalBonus は、素の人数に加算してから宣伝倍率をかける【仮置き】
// （＝装飾品は「店の基礎的な集客力」として扱う。適用順：
//   素の人数（評判＋下限）→ 装飾品の加算 → 市場の宣伝倍率 → キャパで切る）
// 市場の宣伝の効果中（state.advertising.marketDaysLeft が残っている間）は、
// 人数が MARKET_ADVERTISE_MULTIPLIER 倍になる【仮置き】。キャパ上限は効果中も効く
function rollGeneralCustomerCount() {
  const base = Math.max(0, reputation);
  const rolled = Math.round(base * (0.1 + Math.random() * 0.05));
  const floor = Math.floor(Math.random() * (GENERAL_CUSTOMER_MIN_FLOOR + 1));

  let count = Math.max(rolled, floor);

  const decorationBonus =
    typeof getDecorationEffectValue === "function"
      ? getDecorationEffectValue("generalBonus")
      : 0;
  count += decorationBonus;

  if (state && state.advertising && state.advertising.marketDaysLeft > 0) {
    count = Math.floor(count * MARKET_ADVERTISE_MULTIPLIER);
  }

  return Math.min(count, getGeneralCustomerCapacity());
}

// 一般客の対応：1人につき、本日のおすすめ料理と飲み物を注文するかどうか決める
// （料理・飲み物とも無制限に出せるので、売り切れはない）
// 料理はおすすめごとに判定し、注文確率はその料理の大衆向け度で決まる
// （GENERAL_CUSTOMER_DISH_CHANCE_BY_POPULARITY【仮置き】）。
// 複数のおすすめが通ったら、売り上げ（利益）の高い1品だけを採用する（2品は食べない）。
// 飲み物は従来どおり、確率 GENERAL_CUSTOMER_ORDER_CHANCE で判定する。
// 冒険者同士の出来事の影響（todaysGeneralOrderEffect）：
//   "down"（険悪な雰囲気）の日は、料理・飲み物とも注文確率が
//     GENERAL_CUSTOMER_ORDER_CHANCE_DOWN を上限に下がる。
//   "double"（良い出来事）の日は料理・飲み物それぞれ2回判定する。
//     飲み物は2回とも当たれば2杯売れる。料理は2回判定しても採用は1品だけ。
// 金額に倍率はかからない（単価は定価のまま）。売上は冒険者と同じく、
// その場で所持金とその日の合計に足す。
// 注文確率の影響を受けた日は、営業結果のまとめにもその旨が出る
// （buildDaySummary / renderDaySummary）。
function processGeneralCustomers() {
  todaysGeneralCustomers = rollGeneralCustomerCount();
  todaysGeneralOrderCount = 0;

  const effect =
    typeof todaysGeneralOrderEffect !== "undefined"
      ? todaysGeneralOrderEffect
      : null;
  const drinkChance =
    effect === "down"
      ? GENERAL_CUSTOMER_ORDER_CHANCE_DOWN
      : GENERAL_CUSTOMER_ORDER_CHANCE;
  const rolls = effect === "double" ? 2 : 1;

  const servedDrinks = getServedDrinks();
  const recommendedDishes = getServedDishes();

  for (let i = 0; i < todaysGeneralCustomers; i++) {
    // 料理：おすすめごとに判定し、通った中で一番利益の高い1品を採用する
    let adoptedDish = null;
    recommendedDishes.forEach(function (dish) {
      normalizeDish(dish);
      let chance =
        GENERAL_CUSTOMER_DISH_CHANCE_BY_POPULARITY[dish.popularity];
      if (typeof chance !== "number") chance = GENERAL_CUSTOMER_ORDER_CHANCE;
      if (effect === "down") {
        chance = Math.min(chance, GENERAL_CUSTOMER_ORDER_CHANCE_DOWN);
      }
      for (let r = 0; r < rolls; r++) {
        if (Math.random() < chance) {
          if (
            !adoptedDish ||
            getDishProfit(dish) > getDishProfit(adoptedDish)
          ) {
            adoptedDish = dish;
          }
          break;
        }
      }
    });
    if (adoptedDish) {
      const profit = getDishProfit(adoptedDish);
      money += profit;
      todaysSales.dish += profit;
      todaysSales.total += profit;
      todaysSales.dishOrders++;
      todaysGeneralOrderCount++;
      recordItemSale("dish", adoptedDish, profit);
    }

    // 飲み物：従来どおり
    for (let r = 0; r < rolls; r++) {
      if (servedDrinks.length > 0 && Math.random() < drinkChance) {
        const drink = pickRandom(servedDrinks);
        const profit = getDrinkProfit(drink);
        money += profit;
        todaysSales.drink += profit;
        todaysSales.total += profit;
        todaysSales.drinkOrders++;
        todaysGeneralOrderCount++;
        recordItemSale("drink", drink, profit);
      }
    }
  }

  if (todaysGeneralCustomers > 0) {
    updateStatus();
    if (typeof saveGame === "function") saveGame();
  }
}

// ===== 日次評判（2026-12-15）=====
// 営業終了時の精算で、3条件をそれぞれ満たしたら評判+1（1日最大+3）。
// 数値・条件の定義は config.js の「日次評判」の節を見ること。
// 険悪な日でも半減はしない（一般客の注文減として②に反映される）。
// 既存の評判源（クエスト達成・店主依頼・ペアイベント主効果等）とは別枠で、
// ③はペアイベント主効果の評判+1とは別に加算される。

// ① 来店した冒険者の満足度の平均を返す（来店者0人の日は null）
// 冒険者ごとに（料理の評価平均＋飲み物の評価平均）÷2 を求め、来店者全員で平均する。
// 料理を出せなかった冒険者は料理分0（拒否された場合は出した料理の評価平均）、
// 飲み物を出していない場合は飲み物分0（注文しなかった場合も、出した飲み物の評価平均を使う）
function getTodaysSatisfactionAverage() {
  const visitors = Array.isArray(todaysVisitorIndexes)
    ? todaysVisitorIndexes
    : [];
  if (visitors.length === 0) return null;

  let sum = 0;
  visitors.forEach(function (index) {
    const stored = todaysDrinkOrders[index];
    const evaluation = stored ? stored.evaluation : null;
    const dishAverage =
      stored && stored.dish && evaluation ? evaluation.dishAverage : 0;
    const drinkAverage =
      stored && stored.drink && evaluation ? evaluation.drinkAverage : 0;
    sum += (dishAverage + drinkAverage) / 2;
  });

  return sum / visitors.length;
}

// 日次評判の3条件を判定し、結果を返す（評判への加算はしない）
// 戻り値：{ gain, reasons, satisfactionAverage }
function evaluateDailyReputation() {
  const reasons = [];

  // ① 冒険者の満足度平均がしきい値以上（来店者0人は不成立）
  const satisfactionAverage = getTodaysSatisfactionAverage();
  if (
    satisfactionAverage !== null &&
    satisfactionAverage >= DAILY_REPUTATION_SATISFACTION_THRESHOLD - 1e-9
  ) {
    reasons.push(
      "冒険者の満足度が高かった（平均" +
        satisfactionAverage.toFixed(2) +
        "）",
    );
  }

  // ② 一般客の注文件数が来客数の過半数を超えた（一般客0人は不成立）
  if (
    todaysGeneralCustomers > 0 &&
    todaysGeneralOrderCount > todaysGeneralCustomers / 2
  ) {
    reasons.push(
      "一般客がよく注文した（" +
        todaysGeneralOrderCount +
        "件／" +
        todaysGeneralCustomers +
        "人）",
    );
  }

  // ③ 冒険者同士イベントが良イベントだった（和らいだ日は不成立）
  if (
    typeof todaysPairEventOutcome !== "undefined" &&
    todaysPairEventOutcome === "good"
  ) {
    reasons.push("冒険者同士が意気投合した");
  }

  return {
    gain: reasons.length,
    reasons: reasons,
    satisfactionAverage: satisfactionAverage,
  };
}

// 日次評判を精算して評判に加算し、結果を todaysDailyReputation に控える
// （営業結果の表示・記録・テロップ用）。精算結果を返す
function settleDailyReputation() {
  const result = evaluateDailyReputation();
  todaysDailyReputation = result;

  if (result.gain > 0) {
    reputation += result.gain;
    addLog(
      day +
        "日目：今日の営業で評判が上がった（評判 +" +
        result.gain +
        "）。内訳：" +
        result.reasons.join("／") +
        "。",
    );
    pushTelop("今日の営業で評判が上がった（評判 +" + result.gain + "）");
    if (typeof saveGame === "function") saveGame();
  } else {
    addLog(day + "日目：今日の営業では評判は上がらなかった。");
  }

  return result;
}

// ===== 本日の営業結果 =====

// 営業結果のまとめ文を作る（冒険者・一般客・品目別の売上表・合計）
function buildDaySummary() {
  const lines = [];

  lines.push("【本日の営業結果】");
  const visitorNames = getTodaysVisitorNames();
  lines.push(
    "訪れた冒険者　" +
      (visitorNames.length > 0 ? visitorNames.join("、") : "（来店なし）"),
  );
  lines.push("その他の来客　" + todaysGeneralCustomers + "人");
  lines.push("");
  lines.push("飲食の売上");

  const items = Object.keys(todaysItemSales).map(function (key) {
    return todaysItemSales[key];
  });

  if (items.length === 0) {
    lines.push("（売上なし）");
  } else {
    const nameWidth = Math.max.apply(
      null,
      items.map(function (item) {
        return item.name.length;
      }),
    );
    items.forEach(function (item) {
      lines.push(
        item.name +
          "　".repeat(Math.max(0, nameWidth - item.name.length)) +
          "　" +
          item.count +
          item.unit +
          " × " +
          item.unitProfit +
          "G = " +
          item.total +
          "G",
      );
    });
  }

  lines.push("合計売上　" + todaysSales.total + "G");
  const orderEffectNote = getGeneralOrderEffectNote();
  if (orderEffectNote) {
    lines.push(orderEffectNote);
  }
  const reputationLine = getDailyReputationSummaryLine();
  if (reputationLine) {
    lines.push(reputationLine);
  }

  return lines.join("\n");
}

// 日次評判の精算結果を表す1行を返す（精算前は null）
function getDailyReputationSummaryLine() {
  if (!todaysDailyReputation) return null;

  if (todaysDailyReputation.gain <= 0) {
    return "今日の営業では評判は上がらなかった";
  }

  return (
    "今日の営業で評判が上がった（+" +
    todaysDailyReputation.gain +
    "）：\n　" +
    todaysDailyReputation.reasons.join("\n　")
  );
}

// 一般客の注文への、冒険者同士の出来事の影響を表す注記を返す（影響が無い日は null）
function getGeneralOrderEffectNote() {
  if (
    typeof todaysGeneralOrderEffect === "undefined" ||
    !todaysGeneralOrderEffect
  ) {
    return null;
  }

  return todaysGeneralOrderEffect === "down"
    ? "一般客の注文確率ダウン（冒険者同士の出来事の影響）"
    : "一般客がよく注文する日だった（冒険者同士の出来事の影響）";
}

// 営業結果を、本物の表（HTMLテーブル）として表示する
// 文字の表はフォント次第で桁がずれるので、画面表示はこちらを使う（記録用は buildDaySummary）
function renderDaySummary(container) {
  if (!container) return;

  container.replaceChildren();
  container.hidden = false;

  const visitors = document.createElement("p");
  const visitorNames = getTodaysVisitorNames();
  visitors.textContent =
    "訪れた冒険者　" +
    (visitorNames.length > 0 ? visitorNames.join("、") : "（来店なし）") +
    "\nその他の来客　" +
    todaysGeneralCustomers +
    "人";
  container.appendChild(visitors);

  const orderEffectNote = getGeneralOrderEffectNote();
  if (orderEffectNote) {
    const effectNote = document.createElement("p");
    effectNote.textContent = orderEffectNote;
    container.appendChild(effectNote);
  }

  const reputationLine = getDailyReputationSummaryLine();
  if (reputationLine) {
    const reputationNote = document.createElement("p");
    reputationNote.textContent = reputationLine;
    container.appendChild(reputationNote);
  }

  const table = document.createElement("table");
  table.className = "summary-table";

  const addRow = function (cells, isHeader) {
    const tr = document.createElement("tr");
    cells.forEach(function (cell) {
      const el = document.createElement(isHeader ? "th" : "td");
      el.textContent = cell.text;
      if (cell.num) el.className = "num";
      if (cell.span) el.colSpan = cell.span;
      tr.appendChild(el);
    });
    table.appendChild(tr);
    return tr;
  };

  addRow(
    [
      { text: "品目" },
      { text: "数", num: true },
      { text: "単価", num: true },
      { text: "売上", num: true },
    ],
    true,
  );

  const items = Object.keys(todaysItemSales).map(function (key) {
    return todaysItemSales[key];
  });

  if (items.length === 0) {
    addRow([{ text: "（売上なし）", span: 4 }], false);
  } else {
    items.forEach(function (item) {
      addRow(
        [
          { text: item.name },
          { text: item.count + item.unit, num: true },
          { text: item.unitProfit + "G", num: true },
          { text: item.total + "G", num: true },
        ],
        false,
      );
    });
  }

  addRow(
    [
      { text: "合計売上", span: 3 },
      { text: todaysSales.total + "G", num: true },
    ],
    false,
  );

  container.appendChild(table);
}

// ===== 営業の締め（全員の対応終了→イベント→リザルト→翌朝） =====

// 営業画面のステップ表示を切り替える
// step：null（営業中）／"pair"（冒険者同士のイベント）／"result"（リザルト）
function setTavernClosingStep(step) {
  const changed = tavernClosingStep !== step;
  tavernClosingStep = step;
  document.getElementById("tavernBusinessStep").hidden = step !== null;
  document.getElementById("pairEventStep").hidden = step !== "pair";
  document.getElementById("dayResultStep").hidden = step !== "result";

  // 締めのステップ（イベント画面／リザルト）へ進んだら先頭に戻す
  // （null へのリセットは翌朝のフェーズ遷移側で戻す）
  if (changed && step !== null) scrollToTop();
}

// 冒険者同士のイベント画面を表示する（pair-events.js の tryFirePairEvent から呼ばれる）
// 状況→会話→結果の3部構成（番号は表示しない）
function showPairEventStep(result) {
  document.getElementById("pairEventSituation").textContent = result.situation;

  const dialogue = document.getElementById("pairEventDialogue");
  dialogue.replaceChildren();
  result.dialogueLines.forEach(function (line) {
    const p = document.createElement("p");
    const speaker = document.createElement("span");
    speaker.className = "speaker";
    speaker.textContent = line.name;
    p.appendChild(speaker);
    p.appendChild(document.createTextNode("「" + line.text + "」"));
    dialogue.appendChild(p);
  });

  document.getElementById("pairEventResult").textContent =
    result.resultLines.join("\n");

  setTavernClosingStep("pair");
}

// 全員の対応が終わったときの入り口（「全員の対応を終える」ボタン、
// 来客0人の日の「営業結果を見る」ボタン）。
// ペアが組める日は冒険者同士のイベント画面へ、組めない日は直接リザルトへ進む
function finishTavernBusiness() {
  if (phase !== "tavern") return;
  if (tavernClosingStep !== null) return;
  if (handledCount < getTodaysVisitorCount()) return;

  if (hasPendingPairEvent()) {
    tryFirePairEvent();
    return;
  }

  showDayResult();
}

// リザルト画面へ進む。一般客の精算はこの時点で行う
// （冒険者同士の出来事の一般客への影響は、精算の前に確定している）
function showDayResult() {
  if (phase !== "tavern") return;
  if (handledCount < getTodaysVisitorCount()) return;

  // 保険：何らかの経路でイベント画面を経ずにここへ来ても、
  // 出来事の一般客への影響が消えないよう、先にイベント画面を表示する
  if (hasPendingPairEvent()) {
    tryFirePairEvent();
    return;
  }

  if (!dayResultSettled) {
    dayResultSettled = true;

    // 冒険者の対応が終わったら、一般客のぶんを精算する
    processGeneralCustomers();

    // 日次評判を精算する（一般客の注文件数が確定してから）
    settleDailyReputation();

    // 宣伝の効果の残り期間を1日ぶん減らす（市場の宣伝は今日の一般客に
    // 効かせたあと、広場の宣伝は今日の来客抽選に効かせたあと。morning.js）
    tickAdvertiseEffects();

    const summary = buildDaySummary();

    addLog(
      day +
        "日目：営業を終了。本日の売上は、料理 +" +
        todaysSales.dish +
        " G（" +
        todaysSales.dishOrders +
        "件）、飲み物 +" +
        todaysSales.drink +
        " G（" +
        todaysSales.drinkOrders +
        "件）、合計 +" +
        todaysSales.total +
        " G。",
    );
    summary.split("\n").forEach(function (line) {
      if (line) addLog(day + "日目：" + line);
    });

    settledDay = day;
    settledDayTotal = todaysSales.total;

    renderDaySummary(document.getElementById("daySummary"));
  }

  setTavernClosingStep("result");
  updateStatus();
}

// リザルト画面の「次の日へ」。日にちが進むのはこの時点
function goToNextDay() {
  if (phase !== "tavern") return;
  if (tavernClosingStep !== "result" || !dayResultSettled) return;

  const finishedDay = settledDay;
  const finishedTotal = settledDayTotal;

  day++;
  phase = "morning";
  handledCount = 0;
  currentAdventurerIndex = 0;
  tavernClosingStep = null;
  dayResultSettled = false;
  settledDay = null;
  settledDayTotal = 0;
  setTavernClosingStep(null);

  // 新しい朝は、朝の行動をまだ実行していない状態に戻す（morning.js）
  morningActed = false;

  // 新しい朝はテロップのアナウンスを貯め直し、昨日の売上を伝える
  resetTelopForNewDay();
  pushTelop(
    finishedDay + "日目の売上は、合計 +" + finishedTotal + " Gでした",
  );

  // 次の朝の画面にも、表で結果を残す
  renderDaySummary(document.getElementById("morningSummary"));

  addLog(day + "日目：新しい朝を迎えました。");
  updateStatus();
}

// 営業の締めを1ステップ進める（旧 endDay の互換用。
// 画面のボタンは finishTavernBusiness／showDayResult／goToNextDay を直接呼ぶ）
function endDay() {
  if (phase !== "tavern") return;

  if (tavernClosingStep === "result") {
    goToNextDay();
  } else if (tavernClosingStep === "pair") {
    showDayResult();
  } else {
    finishTavernBusiness();
  }
}
