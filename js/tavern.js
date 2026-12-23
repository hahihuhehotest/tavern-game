// ===== このファイルについて =====
// 営業準備（メニュー料理と、出す飲み物を選ぶ）と、酒場の営業（冒険者の来店、会話、1日の終わり）。
// 冒険者はメニュー料理の中から、足切り（料理パラメータの条件）を
// 通ったもので一番好みのものを自分で選んで食べる（2026-12-16 メニュー方式。
// 2026-12-15の注文方式はテンポが悪いため廃止した）。
// 料理は無制限に出せ、売れた分だけ利益が入る（仕込みコスト・在庫は廃止）。
// メニュー料理は冒険者・一般客の共通。飲み物は所持している種類から
// 選んで出し、冒険者がその中から好みのものを自分で頼む。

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
//   null       ：営業中（冒険者への対応）
//   "dispatch"：派遣フェイズ
//   "pair"     ：冒険者同士のイベント画面
//   "result"   ：リザルト画面（一般客の精算済み。「次の日へ」で翌朝へ）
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
// 飲み物は「所持している種類」の中から、店の情報の「メニュー」タブで
// 今の増築段階で出せる種類数
// （getDrinkServeSlots()）までを選んで出す。
// 在庫・瓶・仕入れは廃止した（2026-12-07 の簡素化）。出した飲み物は減らない。
// 冒険者は、出ている飲み物の中から好みのものを自分で頼む。

// 選択中の飲み物のID（店の情報の「メニュー」タブの選択UIと連動する。
// state.menuSelection に保存され、読み込み時にここへ戻される）
// drinkSelectionInitialized が false のあいだは「まだ何も選んでいない」扱いで、
// 先頭の所持飲み物を既定として出す。プレイヤーが明示的に全部外したら、
// その日は飲み物を出さない（冒険者は代わりの飲み物を飲む）
var selectedDrinkIds = [];
var drinkSelectionInitialized = false;

// 所持している飲み物の一覧（マスター固定の原料・度数・レア度・大衆向け度に、
// 入手時に決まった個体パラメータ（香り・口当たり・温度）と提供杯数を重ねた形）
function getOwnedDrinks() {
  return drinks
    .filter(function (d) {
      return ownedDrinkIds.includes(d.id);
    })
    .map(function (d) {
      const record = state && state.items.drinks[d.id];
      const merged = Object.assign({}, d);
      if (record) {
        ensureDrinkInstanceParams(record);
        merged.smell = record.smell;
        merged.mouthfeel = record.mouthfeel;
        merged.temperature = record.temperature;
        merged.servedCount = record.servedCount;
      }
      return merged;
    });
}

// 飲み物のパラメータ表示（例：「度数3・香り2・口当たり3・温度2・大衆向け度2」）
function drinkParamsToText(drink) {
  return (
    "度数" + drink.alcohol +
    "・香り" + drink.smell +
    "・口当たり" + drink.mouthfeel +
    "・温度" + drink.temperature +
    "・大衆向け度" + drink.popularity
  );
}

// 今日出す飲み物の一覧（営業中は営業開始時に決めた todaysMenu.drinks、
// 営業前は選択中の飲み物）
function getServedDrinks() {
  if (todaysMenu && Array.isArray(todaysMenu.drinks)) {
    return todaysMenu.drinks;
  }
  return getSelectedDrinks();
}

// メニュー料理の一覧（冒険者・一般客共通。営業中は営業開始時に決めた
// todaysMenu.dishes、営業前は選択中の料理）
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

// ===== 飲み物の一覧表（店の情報「メニュー」タブの選択UI）=====
// 料理と同じ作り：普段は選択済み表示＋「飲み物を入れ替える」ボタン、
// ボタンを押すと一覧表（複数チェック・ソート・絞り込み）が開く。
// チェック済みの飲み物は絞り込みの対象外でも常に表示する。
var drinkTableOpen = false;
var drinkTableSort = null;
var drinkTableFilter = { type: "", alcohol: "", popularity: "", temperature: "" };

const DRINK_TABLE_COLUMNS = [
  { key: "name", label: "飲み物名" },
  { key: "type", label: "原料" },
  { key: "alcohol", label: "度数" },
  { key: "smell", label: "香り" },
  { key: "mouthfeel", label: "口当たり" },
  { key: "temperature", label: "温度" },
  { key: "rarity", label: "レア度" },
  { key: "popularity", label: "大衆向け度" },
  { key: "profit", label: "利益" },
  { key: "servedCount", label: "提供杯数" },
];

function drinkMatchesFilter(drink) {
  if (drinkTableFilter.type && drink.type !== drinkTableFilter.type) {
    return false;
  }
  const alcoholFilter = drinkTableFilter.alcohol;
  if (alcoholFilter === "weak" && drink.alcohol > 2) return false;
  if (alcoholFilter === "strong" && drink.alcohol < 3) return false;
  if (alcoholFilter === "none" && drink.alcohol !== 1) return false;
  if (drinkTableFilter.popularity === "2+" && drink.popularity < 2) {
    return false;
  }
  if (drinkTableFilter.temperature === "2+" && drink.temperature < 2) {
    return false;
  }
  return true;
}

function getDrinkTableRows(owned) {
  const rows = owned.filter(function (drink) {
    return selectedDrinkIds.includes(drink.id) || drinkMatchesFilter(drink);
  });
  if (!drinkTableSort) return rows;
  const direction = drinkTableSort.direction === "desc" ? -1 : 1;
  return rows.slice().sort(function (a, b) {
    const key = drinkTableSort.key;
    let valueA = a[key];
    let valueB = b[key];
    if (key === "type") {
      valueA = validDrinkValues.type.indexOf(a.type);
      valueB = validDrinkValues.type.indexOf(b.type);
    }
    let compared;
    if (typeof valueA === "number" && typeof valueB === "number") {
      compared = valueA - valueB;
    } else {
      compared = String(valueA).localeCompare(String(valueB), "ja");
    }
    if (compared !== 0) return compared * direction;
    return a.name.localeCompare(b.name, "ja");
  });
}

function toggleDrinkSelection(drinkId, checked) {
  const slots = getDrinkServeSlots();
  if (checked) {
    if (
      !selectedDrinkIds.includes(drinkId) &&
      selectedDrinkIds.length < slots
    ) {
      selectedDrinkIds = selectedDrinkIds.concat([drinkId]);
    }
  } else {
    selectedDrinkIds = selectedDrinkIds.filter(function (id) {
      return id !== drinkId;
    });
  }
  // 設定はその場で保存する（営業中でも変更でき、反映は次回の営業開始から）
  if (typeof saveGame === "function") saveGame();
  renderDrinkSelect();
  updateMenuPreview();
}

function createDrinkTableFilterBar() {
  const bar = document.createElement("div");
  bar.className = "dish-table-filter";

  function addFilter(labelText, key, options) {
    const label = document.createElement("label");
    label.className = "dish-table-filter-item";
    label.textContent = labelText;
    const select = document.createElement("select");
    select.className = "drink-filter-" + key;
    options.forEach(function (def) {
      const option = document.createElement("option");
      option.value = def.value;
      option.textContent = def.label;
      select.appendChild(option);
    });
    select.value = drinkTableFilter[key];
    select.addEventListener("change", function () {
      drinkTableFilter[key] = select.value;
      renderDrinkSelect();
    });
    label.appendChild(select);
    bar.appendChild(label);
  }

  addFilter(
    "原料",
    "type",
    [{ value: "", label: "すべて" }].concat(
      validDrinkValues.type.map(function (type) {
        return { value: type, label: type };
      }),
    ),
  );
  addFilter("度数", "alcohol", [
    { value: "", label: "指定なし" },
    { value: "none", label: "なし（1）" },
    { value: "weak", label: "2以下" },
    { value: "strong", label: "3以上" },
  ]);
  addFilter("温度", "temperature", [
    { value: "", label: "指定なし" },
    { value: "2+", label: "2以上" },
  ]);
  addFilter("大衆向け度", "popularity", [
    { value: "", label: "指定なし" },
    { value: "2+", label: "2以上" },
  ]);

  return bar;
}

function openDrinkTable() {
  drinkTableOpen = true;
  renderDrinkSelect();
}

function closeDrinkTable() {
  drinkTableOpen = false;
  renderDrinkSelect();
}

function createSelectedDrinkSummary(owned, slots) {
  const fragment = document.createElement("div");
  fragment.className = "dish-selected-summary";

  const countLine = document.createElement("p");
  countLine.className = "dish-select-count";
  countLine.textContent =
    "選択中 " + selectedDrinkIds.length + " / " + slots + "種";
  fragment.appendChild(countLine);

  const selected = owned.filter(function (drink) {
    return selectedDrinkIds.includes(drink.id);
  });

  if (selected.length === 0) {
    const none = document.createElement("p");
    none.className = "dish-selected-none";
    none.textContent = "飲み物を出さない（選択なし）";
    fragment.appendChild(none);
  } else {
    const list = document.createElement("ul");
    list.className = "dish-selected-list";
    selected.forEach(function (drink) {
      const item = document.createElement("li");
      const name = document.createElement("span");
      name.className = "dish-selected-name";
      name.textContent = drink.name;
      item.appendChild(name);
      const detail = document.createElement("span");
      detail.className = "dish-selected-detail";
      detail.textContent =
        drink.type +
        "／レア度" + drink.rarity +
        "・利益" + getDrinkProfit(drink) + " G／" +
        drinkParamsToText(drink);
      item.appendChild(detail);
      list.appendChild(item);
    });
    fragment.appendChild(list);
  }

  const swapButton = document.createElement("button");
  swapButton.type = "button";
  swapButton.className = "dish-swap-button";
  swapButton.textContent = "飲み物を入れ替える";
  swapButton.addEventListener("click", openDrinkTable);
  fragment.appendChild(swapButton);

  return fragment;
}

// 飲み物の選択UIを作り直す（料理と同じ開閉式の一覧表）
function renderDrinkSelect() {
  const owned = getOwnedDrinks();
  const slots = getDrinkServeSlots();

  selectedDrinkIds = selectedDrinkIds.filter(function (id) {
    return owned.some(function (d) {
      return d.id === id;
    });
  });
  // 初回だけ、先頭から出せる種類数ぶんを既定で選んでおく（初期2枠）
  if (!drinkSelectionInitialized) {
    drinkSelectionInitialized = true;
    if (selectedDrinkIds.length === 0 && owned.length > 0) {
      selectedDrinkIds = owned.slice(0, slots).map(function (drink) {
        return drink.id;
      });
    }
  }
  if (selectedDrinkIds.length > slots) {
    selectedDrinkIds = selectedDrinkIds.slice(0, slots);
  }

  const note = document.getElementById("drinkSelectNote");
  if (note) {
    note.textContent =
      "出す飲み物は、持っている種類から最大で" + slots +
      "種類まで選べます（チェックを全部外すと飲み物を出しません）。" +
      "冒険者はこの中から好みのものを頼みます" +
      "（評判が高いと、度数・温度・レア度・大衆向け度の足切りで" +
      "選ばれない飲み物が出てきます）。";
  }

  const box = document.getElementById("drinkSelectBox");
  if (box) {
    box.replaceChildren();

    if (owned.length === 0) {
      const empty = document.createElement("p");
      empty.textContent = "持っている飲み物がありません。";
      box.appendChild(empty);
    } else if (!drinkTableOpen) {
      box.appendChild(createSelectedDrinkSummary(owned, slots));
    } else {
      const rows = getDrinkTableRows(owned);
      const atCap = selectedDrinkIds.length >= slots;

      const countLine = document.createElement("p");
      countLine.className = "dish-select-count";
      countLine.textContent =
        "選択中 " + selectedDrinkIds.length + " / " + slots + "種";
      box.appendChild(countLine);
      box.appendChild(createDrinkTableFilterBar());

      const wrap = document.createElement("div");
      wrap.className = "dish-table-wrap";
      const table = document.createElement("table");
      table.className = "dish-select-table";

      const header = document.createElement("tr");
      const checkHeader = document.createElement("th");
      checkHeader.textContent = "出す";
      header.appendChild(checkHeader);
      DRINK_TABLE_COLUMNS.forEach(function (column) {
        const th = document.createElement("th");
        th.className = "dish-sortable";
        th.dataset.sortKey = column.key;
        const active = drinkTableSort && drinkTableSort.key === column.key;
        th.textContent =
          column.label +
          (active ? (drinkTableSort.direction === "desc" ? " ▼" : " ▲") : "");
        if (active) th.classList.add("dish-sort-active");
        th.addEventListener("click", function () {
          if (!drinkTableSort || drinkTableSort.key !== column.key) {
            drinkTableSort = { key: column.key, direction: "desc" };
          } else if (drinkTableSort.direction === "desc") {
            drinkTableSort = { key: column.key, direction: "asc" };
          } else {
            drinkTableSort = null;
          }
          renderDrinkSelect();
        });
        header.appendChild(th);
      });
      table.appendChild(header);

      if (rows.length === 0) {
        const row = document.createElement("tr");
        const cell = document.createElement("td");
        cell.colSpan = DRINK_TABLE_COLUMNS.length + 1;
        cell.textContent = "絞り込み条件に合う飲み物がありません。";
        row.appendChild(cell);
        table.appendChild(row);
      }

      rows.forEach(function (drink) {
        const checked = selectedDrinkIds.includes(drink.id);
        const row = document.createElement("tr");
        if (checked) row.className = "dish-selected";

        const checkCell = document.createElement("td");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.className = "drink-check";
        checkbox.dataset.drinkId = drink.id;
        checkbox.checked = checked;
        checkbox.disabled = !checked && atCap;
        checkbox.setAttribute("aria-label", drink.name + "を出す");
        checkbox.addEventListener("change", function () {
          toggleDrinkSelection(drink.id, checkbox.checked);
        });
        checkCell.appendChild(checkbox);
        row.appendChild(checkCell);

        const values = {
          name: drink.name,
          type: drink.type,
          alcohol: drink.alcohol,
          smell: drink.smell,
          mouthfeel: drink.mouthfeel,
          temperature: drink.temperature,
          rarity: drink.rarity,
          popularity: drink.popularity,
          profit: getDrinkProfit(drink) + " G",
          servedCount: drink.servedCount || 0,
        };
        DRINK_TABLE_COLUMNS.forEach(function (column) {
          const cell = document.createElement("td");
          if (column.key === "name") cell.className = "dish-name";
          cell.textContent = values[column.key];
          row.appendChild(cell);
        });

        table.appendChild(row);
      });

      wrap.appendChild(table);
      box.appendChild(wrap);

      const closeButton = document.createElement("button");
      closeButton.type = "button";
      closeButton.className = "dish-table-close-button";
      closeButton.textContent = "決定して戻る";
      closeButton.addEventListener("click", closeDrinkTable);
      box.appendChild(closeButton);
    }
  }

  const detail = document.getElementById("drinkDetail");
  if (detail) {
    detail.textContent = formatOwnedDrinkSummary();
  }
}

function drinkToText(drink) {
  return (
    drink.name +
    "\n" +
    "原料：" + drink.type + "\n" +
    "レア度：" + drink.rarity + "\n" +
    drinkParamsToText(drink) + "\n" +
    "利益：" + getDrinkProfit(drink) + "G"
  );
}

// ===== 営業準備（本日のメニューの確認と営業開始） =====

// その日に各冒険者が頼んだ料理・飲み物と、そのときの評価（来店時に決める。talkTo では決め直さない）
var todaysDrinkOrders = {};

// ===== 冒険者への対応（1人につき1日1つだけ）=====
// 2026-12-17 の「対応4種化」：営業中、各冒険者への対応は
// 「好みの会話（pref）」「能力の会話（ability）」「情報交換（exchange）」
// 「雑談（chat）」のうち1つだけ。どれか1つを実行したら、その日のその
// 冒険者への対応は終わり。調査派遣の依頼は対応とは別枠で、全員の対応の後に
// 派遣フェイズでまとめて行う。
// その日だけの記録なので、セーブには含めない。
// { 冒険者ID: "pref" | "ability" | "exchange" | "chat" }
var todaysActionsUsed = {};

// 対応済み（handledCount）に数えた冒険者の添字の一覧。
// 二重に数えないための記録（会話できない冒険者は来店時に数える）
var todaysHandledIndexes = [];

function resetTodaysActions() {
  todaysActionsUsed = {};
  todaysHandledIndexes = [];
}

// その冒険者が、今日の対応をもう使ったかどうか
function hasUsedTodaysAction(adventurerId) {
  return !!todaysActionsUsed[adventurerId];
}

// その日の、その冒険者の機嫌が「悪（bad）」かどうか
// 機嫌は dispatch.js の getTodaysMood（来店時の評価から決まる）で判定する。
// 機嫌が悪い（料理も飲み物も注文しなかった）冒険者には対応できない
// （従来どおり。依頼の自動受注だけは、機嫌が悪くても対象になる。
//   ただし受諾判定のラインが上がるので、受けにくい）
function isTodaysMoodBad(index) {
  return (
    typeof getTodaysMood === "function" && getTodaysMood(index) === "bad"
  );
}

// 対応の4ボタン（好みの会話／能力の会話／情報交換／雑談）の
// 有効／無効と案内文を、今の状態に合わせて描き直す
const ADVENTURER_ACTION_BUTTON_IDS = [
  "prefTalkButton",
  "abilityTalkButton",
  "infoExchangeButton",
  "chatButton",
];

function refreshAdventurerActionButtons(index) {
  const adventurer = adventurers[index];
  if (!adventurer) return;

  const used = hasUsedTodaysAction(adventurer.id);
  const moodBad = isTodaysMoodBad(index);

  ADVENTURER_ACTION_BUTTON_IDS.forEach(function (idPrefix) {
    const button = document.getElementById(idPrefix + index);
    if (!button) return;
    button.disabled = used || moodBad;
  });

  const note = document.getElementById("actionNote" + index);
  if (note) {
    note.textContent = used
      ? "今日の対応は済んでいます。依頼は、全員の対応の後に冒険者が自分で受けます。"
      : moodBad
        ? "機嫌が悪く、対応はできそうにない。依頼は、全員の対応の後に自分で受けるかもしれません。"
        : "今日の対応は、好みの会話・能力の会話・情報交換・雑談のうち1つだけです。依頼は、全員の対応の後に冒険者が自分で受けます。";
  }
}

// 対応を1つ消費する（好みの会話／能力の会話／情報交換／雑談の実行直後に呼ぶ）。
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

  // 派遣フェイズは、ここでは始めない。
  // 「全員の対応を終える」ボタンを押した時点で始める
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

// ===== 冒険者の足切り判定（2026-12-16 メニュー方式）=====
// 冒険者はメニュー料理の中から食べるものを自分で選ぶが、その前に
// 料理の新パラメータ（量・温度・大衆向け度・価格帯）による足切りがある。
// 足切り項目は冒険者ごとにランダムで選び、量・温度・大衆向け度の条件は
// 「その項目が DISH_CUTOFF_MIN_VALUE 以上」。価格帯だけ向きがあり、
// 「安く済ませたい」は価格帯2以下、「奮発したい」は価格帯2以上で、
// 向きはランクで寄せる（config.js の
// DISH_PRICE_CUTOFF_CHEAP_CHANCE_BY_RANK【仮置き】）。
// 項目数は評判で段階的に増える
// （config.js の DISH_CUTOFF_COUNT_BY_REPUTATION【仮置き】。
//   評判200未満は0項目＝準備期間、200〜499は1項目、500以上は2項目）。
//
// 足切り項目1件は { param, direction } の形で持つ。
// direction は "min"（条件値以上）か "max"（条件値以下。価格帯の
// 「安く済ませたい」だけ）。文字列だけの項目も受け付け、
// その場合は "min" として扱う（normalizeCutoffEntry）。

// 評判に応じた足切り項目数を返す
function getDishCutoffCount(rep) {
  const value = typeof rep === "number" ? rep : reputation;
  const row = DISH_CUTOFF_COUNT_BY_REPUTATION.find(function (entry) {
    return value >= entry.minReputation;
  });
  return row ? row.count : 0;
}

// 足切り項目1件を { param, direction } の形にそろえる
function normalizeCutoffEntry(entry) {
  if (typeof entry === "string") {
    return { param: entry, direction: "min" };
  }
  return {
    param: entry && entry.param,
    direction: entry && entry.direction === "max" ? "max" : "min",
  };
}

// 価格帯の足切りの向きを、冒険者のランクで寄せて決める
// 低ランクは「安く済ませたい」（価格帯2以下）、
// 高ランクは「奮発したい」（価格帯2以上）が出やすい【仮置き】
function drawPriceCutoffDirection(adventurer) {
  const rank =
    adventurer && typeof getAdventurerRank === "function"
      ? getAdventurerRank(adventurer)
      : adventurer && adventurer.rank;
  const cheapChance = DISH_PRICE_CUTOFF_CHEAP_CHANCE_BY_RANK[rank];
  const chance = typeof cheapChance === "number" ? cheapChance : 0.5;
  return Math.random() < chance ? "max" : "min";
}

// 足切り項目をランダムに選ぶ（重複なし）。count を省略すると
// 今の評判に応じた項目数になる。価格帯が選ばれたら向きも決める。
// 戻り値は { param, direction } の一覧
function drawDishCutoffParams(count, adventurer) {
  const wanted =
    typeof count === "number" ? count : getDishCutoffCount(reputation);
  const pool = DISH_PARAM_KEYS.slice();
  const params = [];

  for (let i = 0; i < wanted && pool.length > 0; i++) {
    const index = Math.floor(Math.random() * pool.length);
    const param = pool.splice(index, 1)[0];
    params.push({
      param: param,
      direction:
        param === "priceBand"
          ? drawPriceCutoffDirection(adventurer)
          : "min",
    });
  }

  return params;
}

// 料理が足切り項目をすべて通るかどうか
function dishPassesCutoff(dish, cutoffParams) {
  if (!dish) return false;
  normalizeDish(dish);
  return (cutoffParams || []).every(function (entry) {
    const cutoff = normalizeCutoffEntry(entry);
    return cutoff.direction === "max"
      ? dish[cutoff.param] <= DISH_CUTOFF_MIN_VALUE
      : dish[cutoff.param] >= DISH_CUTOFF_MIN_VALUE;
  });
}

// 足切り項目の一覧を、記録用の簡潔な表記にする
// 例：「量2以上／価格帯2以下」。項目が無ければ「なし」
function cutoffParamsToText(cutoffParams) {
  if (!cutoffParams || cutoffParams.length === 0) return "なし";
  return cutoffParams
    .map(function (entry) {
      const cutoff = normalizeCutoffEntry(entry);
      return (
        dishParamLabels[cutoff.param] +
        DISH_CUTOFF_MIN_VALUE +
        (cutoff.direction === "max" ? "以下" : "以上")
      );
    })
    .join("／");
}

// 足切りで料理を食べなかったときの理由文（反応文の断片）
// 例：「今日は量の多いものが良かったようで、料理には手をつけなかった」
//     「今日は安く済ませたかったようで、料理には手をつけなかった」
//     「今日は温かいものが良かったし、奮発したかったようで、…」
function buildCutoffMissReason(cutoffParams) {
  const phrases = {
    quantity: "量の多いもの",
    temperature: "温かいもの",
    popularity: "定番らしいもの",
  };
  const wanted = [];
  const clauses = [];

  (cutoffParams || []).forEach(function (entry) {
    const cutoff = normalizeCutoffEntry(entry);
    if (cutoff.param === "priceBand") {
      clauses.push(
        cutoff.direction === "max"
          ? "安く済ませたかった"
          : "奮発したかった",
      );
    } else {
      wanted.push(phrases[cutoff.param] || dishParamLabels[cutoff.param]);
    }
  });

  if (wanted.length > 0) {
    clauses.unshift(wanted.join("や") + "が良かった");
  }

  return (
    "今日は" +
    clauses.join("し、") +
    "ようで、料理には手をつけなかった"
  );
}

// メニュー料理の中から、その冒険者が食べる料理を選ぶ
// 足切りをすべて通った料理だけが候補で、その中で好み評価平均が
// 一番高いものを選ぶ。特殊タグ・レア度の下限は従来どおり
// evaluateMenu で判定するので、注文できる料理がある場合は
// 注文できるもの（好物ならなお優先）を、平均より優先して選ぶ。
// 戻り値：{ dish, evaluation, cutoffParams, passingCount, cutoffBlocked }
//   dish は選ばれた料理（注文されなかった場合も、候補の中で一番
//   評価の高かった料理。足切りを通る料理が無ければ null）
//   evaluation はその料理だけの評価（飲み物なし）
//   cutoffBlocked は、メニューがあるのに足切りで全滅した場合に true
function pickDishForAdventurer(adventurer, menuDishes, cutoffParams) {
  const params = Array.isArray(cutoffParams)
    ? cutoffParams
    : drawDishCutoffParams(undefined, adventurer);
  const dishes = Array.isArray(menuDishes) ? menuDishes : [];
  const passing = dishes.filter(function (dish) {
    return dishPassesCutoff(dish, params);
  });

  let best = null;
  passing.forEach(function (dish) {
    let evaluation = null;
    try {
      evaluation = evaluateMenu(adventurer, { dish: dish, drink: null });
    } catch (error) {
      return;
    }
    if (!evaluation) return;

    const candidate = { dish: dish, evaluation: evaluation };
    if (!best || compareDishCandidates(candidate, best) > 0) {
      best = candidate;
    }
  });

  return {
    dish: best ? best.dish : null,
    evaluation: best ? best.evaluation : null,
    cutoffParams: params,
    passingCount: passing.length,
    cutoffBlocked: dishes.length > 0 && passing.length === 0,
  };
}

// 料理候補の比較（a が b より選ばれやすいなら正の数）
// 注文できるもの＞好物＞好み評価平均、の順で比べる
function compareDishCandidates(a, b) {
  if (!!a.evaluation.dishOrdered !== !!b.evaluation.dishOrdered) {
    return a.evaluation.dishOrdered ? 1 : -1;
  }
  if (!!a.evaluation.dishFavorite !== !!b.evaluation.dishFavorite) {
    return a.evaluation.dishFavorite ? 1 : -1;
  }
  return a.evaluation.dishAverage - b.evaluation.dishAverage;
}

// 評判が足切りのしきい値（200／500）に初めて達したら、
// テロップと記録で知らせる（state.knownDishCutoffCount に
// 通知済みの項目数を記録する。評判が下がっても記録は戻さないので、
// 同じ段階の通知は1回だけ。旧セーブでは記録が無いため、
// すでに評判がしきい値以上なら最初の営業で1回だけ知らせる）
// ===== 飲み物の足切り =====
// 評判で項目数が決まる（料理より1段階遅い）：
// 500未満0項目、500〜899で1項目、900以上で2項目【仮置き：config】
// 項目は度数（向きあり）・温度・レア度・大衆向け度から重複なく抽選する
function getDrinkCutoffCount(rep) {
  const value = typeof rep === "number" ? rep : reputation;
  for (const entry of DRINK_CUTOFF_COUNT_BY_REPUTATION) {
    if (value >= entry.minReputation) return entry.count;
  }
  return 0;
}

// 度数の向き：理想値が低いほど「弱いのがいい」、高いほど「強いのがいい」
function drawDrinkAlcoholCutoff(adventurer) {
  const ideal = getDrinkIdeal(adventurer, "alcohol");
  const weakChance =
    DRINK_ALCOHOL_CUTOFF_WEAK_CHANCE_BY_IDEAL[ideal] !== undefined
      ? DRINK_ALCOHOL_CUTOFF_WEAK_CHANCE_BY_IDEAL[ideal]
      : 0.5;
  if (Math.random() < weakChance) {
    return { param: "alcohol", direction: "max", value: 2 };
  }
  return { param: "alcohol", direction: "min", value: 3 };
}

function drawDrinkCutoffParams(adventurer, count) {
  const n =
    typeof count === "number" ? count : getDrinkCutoffCount(reputation);
  if (n <= 0) return [];
  const keys = shuffledCopy(DRINK_CUTOFF_PARAM_KEYS).slice(0, n);
  return keys.map(function (key) {
    if (key === "alcohol") return drawDrinkAlcoholCutoff(adventurer);
    if (key === "rarity") return { param: key, direction: "min", value: 3 };
    return { param: key, direction: "min", value: 2 };
  });
}

function drinkPassesCutoff(drink, cutoffParams) {
  return (cutoffParams || []).every(function (cutoff) {
    if (cutoff.direction === "max") {
      return drink[cutoff.param] <= cutoff.value;
    }
    return drink[cutoff.param] >= cutoff.value;
  });
}

// 足切り条件の自然な文（例：「弱い飲み物がいい」「温度2以上」）
function drinkCutoffConditionText(cutoff) {
  if (cutoff.param === "alcohol") {
    return cutoff.direction === "max"
      ? "弱い飲み物がいい"
      : "強い飲み物がいい";
  }
  return drinkParamLabels[cutoff.param] + cutoff.value + "以上";
}

function drinkCutoffParamsToText(cutoffParams) {
  return (cutoffParams || []).map(drinkCutoffConditionText).join("、");
}

// 足切りで飲めなかった理由文（反応・ログ用）
function drinkCutoffMissReason(cutoffParams) {
  const texts = (cutoffParams || []).map(function (cutoff) {
    if (cutoff.param === "alcohol") {
      return cutoff.direction === "max"
        ? "強い飲み物ばかりだった"
        : "弱い飲み物ばかりだった";
    }
    if (cutoff.param === "temperature") return "冷たい飲み物ばかりだった";
    if (cutoff.param === "rarity") return "庶民的な飲み物ばかりだった";
    return "大衆向けの飲み物がなかった";
  });
  return texts.join("し、");
}

// 飲み物の足切りが始まる／増える段階に達したら一度だけ知らせる
function checkDrinkCutoffNotice() {
  if (!state) return;
  const count = getDrinkCutoffCount(reputation);
  const known =
    Number.isInteger(state.knownDrinkCutoffCount)
      ? state.knownDrinkCutoffCount
      : 0;
  if (count <= known) return;

  state.knownDrinkCutoffCount = count;
  const message =
    count === 1
      ? "評判が上がり、客が飲み物にもこだわるようになった" +
        "（度数・温度・レア度・大衆向け度のどれか1つの条件を満たさない飲み物は選ばれないことがある）。"
      : "評判がさらに上がり、客の飲み物へのこだわりが強くなった" +
        "（条件は2つになる）。";
  addLog(day + "日目：" + message);
  if (typeof pushTelop === "function") {
    pushTelop("客が飲み物にもこだわるようになった（飲み物の足切り開始）");
  }
  saveGame();
}

function checkDishCutoffNotice() {
  if (!state) return;

  const current = getDishCutoffCount(reputation);
  const known = Number.isInteger(state.knownDishCutoffCount)
    ? state.knownDishCutoffCount
    : 0;

  if (current <= known) return;

  state.knownDishCutoffCount = current;
  const message =
    current === 1
      ? "評判が上がり、冒険者の好みがうるさくなってきた。" +
        "料理の量・温度・大衆向け度・価格帯のうち1項目の条件に" +
        "合わない料理は、冒険者に選ばれなくなることがある。"
      : "評判がさらに上がり、冒険者の好みがもっとうるさくなった。" +
        "料理の量・温度・大衆向け度・価格帯のうち2項目の条件に" +
        "合わない料理は、冒険者に選ばれなくなることがある。";
  addLog(day + "日目：" + message);
  if (typeof pushTelop === "function") {
    pushTelop("冒険者の好みがうるさくなってきた（料理の足切り開始）");
  }
  if (typeof saveGame === "function") saveGame();
}

// 冒険者が自分で頼む飲み物を決める
// 今日出ている飲み物を1つずつ評価してみて（evaluateMenu をその飲み物で呼ぶ）、
// 飲み物の平均がいちばん高いものを、その人の「一番の好み」とする
// dish は、その人が選んだ料理（足切りで全滅した場合は null）
// 出ている飲み物が無ければ null。評価でエラーになる飲み物は飛ばす
function pickDrinkForAdventurer(adventurer, dish, cutoffParams) {
  const params = Array.isArray(cutoffParams)
    ? cutoffParams
    : drawDrinkCutoffParams(adventurer);
  const served = getServedDrinks();
  const passing = served.filter(function (drink) {
    return drinkPassesCutoff(drink, params);
  });

  let best = null;
  passing.forEach(function (drink) {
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

  return {
    drink: best ? best.drink : null,
    evaluation: best ? best.evaluation : null,
    cutoffParams: params,
    passingCount: passing.length,
    cutoffBlocked: served.length > 0 && passing.length === 0,
  };
}

// 出ている飲み物が飲めなかったときの、代わりの飲み物
// 利益は0（いつでも出せる）
// 度数の理想値が1（ノンアルコール）の冒険者は、ただの水にする
function getFallbackDrinkName(adventurer) {
  if (getDrinkIdeal(adventurer, "alcohol") === 1) {
    return "ただの水";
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
      drink: { type: "その他", alcohol: 3, smell: 2, mouthfeel: 2 },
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
      : "（メニュー料理なし。料理は注文されません）";

  const servedDrinks = Array.isArray(menu.drinks) ? menu.drinks : [];
  const drinkText =
    servedDrinks.length > 0
      ? servedDrinks
          .map(function (d) {
            return drinkToText(d);
          })
          .join("\n\n")
      : "（飲み物が未選択）";

  return (
    "メニュー料理\n" +
    dishText +
    "\n\n" +
    "出す飲み物\n" +
    drinkText +
    "\n（冒険者はこの中から好みのものを自分で頼みます。" +
    "評判が高いと料理の足切り（量・温度・大衆向け度・価格帯）、" +
    "さらに高いと飲み物の足切り（度数・温度・レア度・大衆向け度）で" +
    "選ばれないものが出てきます）"
  );
}

// 営業中画面の「本日のメニュー」要約（1品1行：料理は名前＋主材、
// 飲み物は名前＋原料。足切りは項目数だけ短く出す）。
// 詳細（menuToText）は折りたたみの中に出す。renderActiveMenu 参照
function menuSummaryText(menu) {
  const servedDishes = Array.isArray(menu.dishes) ? menu.dishes : [];
  const servedDrinks = Array.isArray(menu.drinks) ? menu.drinks : [];

  const lines = [];
  lines.push(
    servedDishes.length > 0
      ? "料理：" +
          servedDishes
            .map(function (d) {
              return d.name + "（" + d.main + "）";
            })
            .join("、")
      : "料理：なし（料理は注文されません）",
  );
  lines.push(
    servedDrinks.length > 0
      ? "飲み物：" +
          servedDrinks
            .map(function (d) {
              return d.name + "（" + d.type + "）";
            })
            .join("、")
      : "飲み物：未選択",
  );
  lines.push(
    "足切り：料理" +
      getDishCutoffCount(reputation) +
      "項目／飲み物" +
      getDrinkCutoffCount(reputation) +
      "項目（冒険者はこの中から好みのものを自分で頼みます）",
  );

  return lines.join("\n");
}

// 営業中画面のメニュー欄を描く。要約は常時、詳細は折りたたみの中。
// 折りたたみ（details）の開閉状態は触らないので、来客が替わって
// 描き直されても開いたまま／閉じたままが維持される
function renderActiveMenu(menu) {
  const summary = document.getElementById("activeMenu");
  if (summary) {
    summary.textContent = menuSummaryText(menu);
  }

  const detail = document.getElementById("activeMenuDetail");
  if (detail) {
    detail.textContent = menuToText(menu);
  }
}

// 営業準備画面の「本日の料理／本日の飲み物」の表示を作り直す。
// 表示のみで、選択UIは店の情報の「メニュー」タブにある。
// ここに出るのは今の設定で、営業開始を押した時点で確定する
function renderPreparationMenu() {
  const dishList = document.getElementById("prepDishList");
  if (dishList) {
    const selectedDishes = getSelectedDishes();
    dishList.textContent =
      selectedDishes.length > 0
        ? selectedDishes
            .map(function (dish) {
              return (
                "・" + dish.name +
                "（食材：" + dish.main +
                "／レア度" + getDishRarity(dish) + "）"
              );
            })
            .join("\n")
        : getOwnedDishes().length > 0
          ? "料理を出さない（選択なし）"
          : "手持ちの料理がありません。";
  }

  const drinkList = document.getElementById("prepDrinkList");
  if (drinkList) {
    const selectedDrinks = getSelectedDrinks();
    drinkList.textContent =
      selectedDrinks.length > 0
        ? selectedDrinks
            .map(function (drink) {
              return (
                "・" + drink.name +
                "（原料：" + drink.type +
                "／レア度" + drink.rarity + "）"
              );
            })
            .join("\n")
        : getOwnedDrinks().length > 0
          ? "飲み物を出さない（選択なし）"
          : "持っている飲み物がありません。";
  }

  const infoLine = document.getElementById("prepInfoLine");
  if (infoLine) {
    const requests =
      typeof getShopRequests === "function" ? getShopRequests() : [];
    const requestText =
      requests.length > 0
        ? "店主への依頼 " + requests.length + "件（最短の期限 あと" +
          Math.min.apply(null, requests.map(function (r) {
            return typeof r.deadlineTurns === "number" ? r.deadlineTurns : 99;
          })) + "日）"
        : "店主への依頼なし";
    const destinations =
      typeof getDispatchDestinations === "function"
        ? getDispatchDestinations()
        : [];
    const completedCount = destinations.filter(function (dest) {
      return dest.survey >= 100;
    }).length;
    const dispatchText =
      "調査できる場所 " +
      destinations.length +
      "か所（踏破 " +
      completedCount +
      "か所）";
    infoLine.textContent = requestText + "／" + dispatchText;
    infoLine.hidden = false;
  }
}

// メニュー設定が変わったときに、関係する表示を作り直す
// （店の情報「メニュー」タブの選択中料理の詳細・飲み物の選択UIと、
//   営業準備画面の本日のメニュー表示。欄が無い画面では何もしない）
function updateMenuPreview() {
  const selectedDishes = getSelectedDishes();

  const dishDetail = document.getElementById("dishDetail");
  if (dishDetail) {
    dishDetail.textContent =
      selectedDishes.length > 0
        ? selectedDishes
            .map(function (d) {
              return dishToText(d);
            })
            .join("\n\n")
        : getOwnedDishes().length > 0
          ? "料理を出さない（選択なし）"
          : "手持ちの料理がありません。";
  }

  // 飲み物の選択UIと、所持している飲み物の表示を更新する
  renderDrinkSelect();

  renderPreparationMenu();
}

// 営業準備の画面を開いたときの準備（表示のみ。設定は店の情報で行う）
// 手持ちの料理が1つもないときは、営業できないので、その旨を出して、営業せずに終えるボタンを出す
function updatePreparationState() {
  const hasDish = getOwnedDishes().length > 0;

  renderPreparationMenu();

  document.getElementById("openTavernButton").disabled = !hasDish;
  document.getElementById("skipDayButton").hidden = hasDish;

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
  todaysMenu = {};

  // 1ターンぶんのスタミナ回復（不在中も回復する）
  recoverAllExpeditionStamina();

  // 新しい朝は、朝の行動をまだ実行していない状態に戻す（morning.js）
  morningActed = false;

  // 新しい朝はテロップのアナウンスを貯め直す
  resetTelopForNewDay();

  clearPrepMessage();

  addLog(day + "日目：新しい朝を迎えました。");

  // 派遣の報告があれば、朝の行動の前に報告ステップを出す
  if (!showDispatchReportStep()) {
    updateStatus();
  }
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

// 冒険者が来店したときの処理（2026-12-16 メニュー方式）
// メニュー料理から足切り判定で食べる料理を自動で決め、
// 飲み物も冒険者が自分で選び、反応・売上・対応へ進む
function showAdventurer(index) {
  const adventurer = adventurers[index];

  document.getElementById("adventurerCard" + index).hidden = false;
  const progressEl = document.getElementById("visitorProgress" + index);
  if (progressEl) {
    const visitors = Array.isArray(todaysVisitorIndexes)
      ? todaysVisitorIndexes
      : [];
    const position = visitors.indexOf(index);
    progressEl.textContent =
      position >= 0
        ? "冒険者 " + (position + 1) + " / " + visitors.length + "人"
        : "冒険者";
  }
  const actionNote = document.getElementById("actionNote" + index);
  if (actionNote) actionNote.hidden = false;

  // 食べる料理を決める（足切りを通った中で一番好みのもの）
  const pickDish = pickDishForAdventurer(adventurer, getServedDishes());
  const chosenDish = pickDish.dish;

  // 飲み物は冒険者が自分で選ぶ。足切りを通った中で一番好みのものを評価の対象にする
  const pick = pickDrinkForAdventurer(adventurer, chosenDish);
  const chosenDrink = pick.drink;
  let evaluation = pick.evaluation;
  if (!evaluation) {
    // 足切りで全部外れた／飲み物が出ていない：飲み物なしの評価にする
    evaluation = evaluateWithoutDrink(adventurer, chosenDish);
    evaluation.drinkAverage = 0;
    evaluation.drinkOrdered = false;
    evaluation.drinkFavorite = false;
    evaluation.canTalk = !!evaluation.dishOrdered;
  }
  const adventurerMenu = { dish: chosenDish, drink: chosenDrink };

  // 飲み物の注文は1回だけ数える（飲み物は減らないので、出せないことはない）
  const drinkServed = !!(evaluation.drinkOrdered && chosenDrink);

  // 料理の注文も1回だけ数える（料理は無制限に出せる）
  const dishServed = !!evaluation.dishOrdered;

  const alreadyServedToday = !!(
    todaysDrinkOrders[index] && todaysDrinkOrders[index].served
  );
  todaysDrinkOrders[index] = {
    cutoffParams: pickDish.cutoffParams,
    cutoffBlocked: pickDish.cutoffBlocked,
    drinkCutoffParams: pick.cutoffParams,
    drinkCutoffBlocked: pick.cutoffBlocked,
    dish: chosenDish,
    drink: chosenDrink,
    evaluation: evaluation,
    drinkServed: drinkServed,
    served: true,
  };
  const stored = todaysDrinkOrders[index];

  // 出ている飲み物が出なかったときは、代わりにただのビール（または水）を飲む
  // 利益は0、会話や情報の進み具合には影響しない
  const fallbackDrinkName = drinkServed
    ? null
    : getFallbackDrinkName(adventurer);
  stored.fallbackDrinkName = fallbackDrinkName;

  // 店主との友好度：好物の料理・飲み物を出せたら上がる（1回だけ。下がることはない）
  if (evaluation.dishFavorite) {
    addFriendship(adventurer.id, FRIENDSHIP_GAIN_DISH_FAVORITE);
  }

  // 料理を食べるとスタミナが回復する（上限への割合。お気に入りは多め。飲み物は対象外）
  // 同じ来店で二重に回復しないよう、来店記録に残して1回だけにする
  let staminaRecovered = 0;
  if (dishServed && chosenDish && !alreadyServedToday) {
    staminaRecovered = recoverExpeditionStamina(
      adventurer,
      getDishStaminaRecovery(adventurer, evaluation.dishFavorite),
    );
    stored.staminaRecovered = staminaRecovered;
    if (staminaRecovered > 0 && typeof saveGame === "function") {
      saveGame();
    }
  }
  if (evaluation.drinkFavorite) {
    addFriendship(adventurer.id, FRIENDSHIP_GAIN_DRINK_FAVORITE);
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
    // 店主への依頼：その日に冒険者が食べてくれた料理で達成を判定する
    processShopRequestsForServedDish(chosenDish);
  }
  if (drinkServed && chosenDrink) {
    recordItemSale("drink", chosenDrink, sales.drinkProfit);
    // 提供杯数を数える（派生飲み物の解禁判定用）
    addDrinkServedCount(chosenDrink.id, 1);
    if (typeof saveGame === "function") saveGame();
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
      dishMissReason: pickDish.cutoffBlocked
        ? buildCutoffMissReason(pickDish.cutoffParams)
        : null,
      drinkName: drinkServed && chosenDrink ? chosenDrink.name : null,
      drinkMissReason: pick.cutoffBlocked
        ? drinkCutoffMissReason(pick.cutoffParams)
        : null,
      fallbackDrinkName: fallbackDrinkName,
    });

  if (staminaRecovered > 0) {
    reactionText +=
      "\n（料理を食べて、スタミナが" + staminaRecovered + "回復した）";
  }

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

  const nextButton = document.getElementById("nextButton" + index);

  if (evaluation.canTalk) {
    // 注文した：対応の4ボタンを出す
    ADVENTURER_ACTION_BUTTON_IDS.forEach(function (idPrefix) {
      const actionButton = document.getElementById(idPrefix + index);
      if (actionButton) {
        actionButton.hidden = false;
        actionButton.disabled = false;
      }
    });
    nextButton.hidden = true;
  } else {
    // 注文しなかった：この冒険者への対応はここで終わり
    // （機嫌が悪いので対応できない。依頼は後のフェイズで自分で受けるかもしれない）
    ADVENTURER_ACTION_BUTTON_IDS.forEach(function (idPrefix) {
      const actionButton = document.getElementById(idPrefix + index);
      if (actionButton) actionButton.hidden = true;
    });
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

  // 対応のボタンの状態と案内文をそろえる
  refreshAdventurerActionButtons(index);

  addLog(
    day +
      "日目：" +
      adventurer.name +
      "が来店。（テスト表示）足切り：" +
      cutoffParamsToText(pickDish.cutoffParams) +
      "（通った料理" +
      pickDish.passingCount +
      "品）、飲み物の足切り：" +
      (pick.cutoffParams.length > 0
        ? drinkCutoffParamsToText(pick.cutoffParams)
        : "なし") +
      "（通った飲み物" +
      pick.passingCount +
      "種）。料理の平均：" +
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
            : pickDish.cutoffBlocked
              ? " 足切り（" +
                cutoffParamsToText(pickDish.cutoffParams) +
                "）で料理には手をつけなかった。"
              : chosenDish
                ? " 料理「" + chosenDish.name + "」は口に合わず、注文されなかった。"
                : " メニュー料理が無く、料理は食べなかった。") +
          (drinkServed && chosenDrink
            ? " 「" + chosenDrink.name + "」を注文。"
            : pick.cutoffBlocked
              ? " 足切り（" +
                drinkCutoffParamsToText(pick.cutoffParams) +
                "）で飲み物には手をつけず、" +
                fallbackDrinkName + "を渋々飲んだ。"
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
      (staminaRecovered > 0
        ? " スタミナ+" + staminaRecovered + "回復。"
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

    // メニュー料理が無くても営業できる（料理が注文されないだけ。
    // 飲み物だけでも冒険者は来る）

    // 仕込みコストは無いので、営業開始でお金は減らない。
    // この時点で設定されている料理・飲み物が、その日のメニューとして
    // 確定する（todaysMenu）。営業中に店の情報で設定を変えても
    // その日の注文判定には影響せず、次回の営業開始から反映される
    todaysMenu = menu;
    phase = "tavern";
    handledCount = 0;
    currentAdventurerIndex = 0;
    resetTodaysSales();
    resetTodaysItemSales();
    todaysDrinkOrders = {};
    resetTodaysInfoExchanges();
    resetTodaysActions();
    dispatchResults = null;
    dispatchSelections = null;

    // 今日来店する冒険者を決める（派遣で不在の人は来ない。
    // 評判がしきい値に達していないランク帯の人も、まだ来店しない。
    // 不在が明ければ、スタミナ未回復でも来店候補に戻る）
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
            "調査派遣で不在" +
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

      const reaction = document.getElementById("reaction" + index);
      reaction.hidden = true;
      reaction.textContent = "";

      ADVENTURER_ACTION_BUTTON_IDS.forEach(function (idPrefix) {
        const actionButton = document.getElementById(idPrefix + index);
        if (actionButton) {
          actionButton.hidden = true;
          actionButton.disabled = false;
        }
      });

      const dialogue = document.getElementById("dialogue" + index);
      dialogue.hidden = true;
      dialogue.textContent = "";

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

    renderActiveMenu(todaysMenu);

    updateHandledCount();

    document.getElementById("allTalkedMessage").hidden = true;
    document.getElementById("endDayButton").disabled = true;
    document.getElementById("endDayButton").textContent =
      "営業結果を見る（全員の対応後）";

    addLog(
      day +
        "日目：酒場の営業を開始。メニュー料理は " +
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
        "（冒険者はメニューから好みのものを自分で頼む）。",
    );

    // 店主への依頼：メニュー料理が条件に合う依頼があれば、
    // 営業開始時に依頼人が来て食べて、達成になる。
    // 冒険者が食べてくれた料理でも達成になる（showAdventurer）
    todaysMenu.dishes.forEach(function (dish) {
      processShopRequestsForServedDish(dish);
    });

    // 評判が足切りのしきい値に初めて達していたら、ここで知らせる
    // （クエスト達成・店主依頼で評判が上がった分も拾う）
    checkDishCutoffNotice();
    checkDrinkCutoffNotice();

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

// 対応のうち、会話系3種（好みの会話／能力の会話／雑談）の処理。
// 情報交換は regions.js の exchangeInfoWithAdventurer が担当する。
// kind："pref"（好みの会話）／"ability"（能力の会話）／"chat"（雑談）
// 能力の会話の判明の進み方は、注文した料理・飲み物から決まる
// advances を使う（好物なら段階が増える。上機嫌の追加分と
// 装飾品 talkExtra も同じ）。
// 好みの会話で判明する項目数は機嫌だけで決まる（2026-12-18）：
// 普通なら1項目、良ければ2項目（config の PREF_TALK_DISCOVER_COUNT_*）。
// 注文が好物でも増えない。装飾品 talkExtra の分だけ上乗せされる。
// 友好度が上がるのは雑談だけ（好物だった分の上昇は来店時に別途入る）。
function talkTo(index, kind) {
  if (phase !== "tavern") return;
  if (index !== currentAdventurerIndex) return;
  if (!["pref", "ability", "chat"].includes(kind)) return;

  const adventurer = adventurers[index];
  if (!adventurer) return;

  // 今日の対応は1つだけ
  if (hasUsedTodaysAction(adventurer.id)) return;

  // 来店時に決めた評価を使う（飲み物を選び直したり、出したりはしない）
  const storedOrder = todaysDrinkOrders[index];
  const evaluation = storedOrder ? storedOrder.evaluation : null;
  if (!evaluation || !evaluation.canTalk) return;

  const dialogue = document.getElementById("dialogue" + index);

  if (kind === "chat") {
    // 雑談：友好度が上がる。判明はしない
    addFriendship(adventurer.id, FRIENDSHIP_GAIN_CHAT);

    const line = buildChatLine(adventurer);
    dialogue.textContent =
      adventurer.name +
      "「" +
      line +
      "」\n（→友好度が+" +
      FRIENDSHIP_GAIN_CHAT +
      "上がった。）";
    dialogue.hidden = false;

    consumeAdventurerAction(index, "chat");

    addLog(
      day +
        "日目：" +
        adventurer.name +
        "と雑談。友好度 +" +
        FRIENDSHIP_GAIN_CHAT +
        "。",
    );
    return;
  }

  // 装飾品の talkExtra：判明が増える【仮置き】
  // （好みの会話では項目数に、能力の会話では advances に上乗せする）
  const talkExtra =
    typeof getDecorationEffectValue === "function"
      ? getDecorationEffectValue("talkExtra")
      : 0;

  let messages;
  let logLabel;
  if (kind === "pref") {
    // 好みの会話：料理と飲み物の好み（特殊な好み含む）が判明する。
    // 能力・志向は判明しない。
    // 項目数は機嫌だけで決まる（普通1項目／良ければ2項目。
    // 機嫌が悪いときは対応自体ができないので、ここには来ない）
    const count =
      (getTodaysMood(index) === "good"
        ? PREF_TALK_DISCOVER_COUNT_GOOD
        : PREF_TALK_DISCOVER_COUNT_NORMAL) + talkExtra;
    messages = discoverPreferencesByTalk(adventurer, count);
    logLabel = "好みの会話";
  } else {
    // 能力の会話：能力と志向が判明する。好みは判明しない。
    // 判明の進み方は従来どおり、注文内容から決まる advances に、
    // 機嫌が「良（good）」なら追加分と装飾品 talkExtra を足す
    const advances = evaluation.advances.slice();
    if (getTodaysMood(index) === "good") {
      for (let i = 0; i < TALK_GOOD_MOOD_EXTRA_ADVANCES; i++) {
        advances.push(STAGE_ADVANCE_NORMAL);
      }
    }
    for (let i = 0; i < talkExtra; i++) {
      advances.push(STAGE_ADVANCE_NORMAL);
    }
    messages = discoverByAdvances(adventurer, advances);
    logLabel = "能力の会話";
  }

  // messages は会話ブロック（{ dialogue, summary }）の一覧。
  // 画面には会話を、ログには要約だけを残す
  // 好みの会話も能力の会話も、最初の一言（雑談風の汎用セリフ）は
  // 出さず、見出しも付けない（2026-12-19）
  dialogue.textContent = messages
    .map(function (message) {
      return message.dialogue;
    })
    .join("\n\n");
  dialogue.hidden = false;

  renderAdventurerInfo(adventurer, document.getElementById("info" + index));

  // 今日の対応を消費し、対応済みにして「次へ」ボタンを出す
  consumeAdventurerAction(index, kind);

  addLog(
    day +
      "日目：" +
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

  // 冒険者同士の出来事は、ここでは発生させない
  // （全員の対応終了後、派遣フェイズの前に発生させる）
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

  // 派遣フェイズは、「全員の対応を終える」ボタンを押したときに始める
  // （最後の冒険者の対応を消費した時点では発生させない。
  //   ボタンの文言が「全員の対応を終える」になっているときだけが、
  //   そのボタンにあたる。「次の冒険者へ」のときは発生させない）
  const pressedButton = document.getElementById("nextButton" + index);
  const finishingAll =
    pressedButton && pressedButton.textContent === "全員の対応を終える";

  document.getElementById("adventurerCard" + index).hidden = true;

  if (handledCount >= visitors.length) {
    addLog(day + "日目：全員への対応が終了。");

    // 全員の対応が終わったら、派遣フェイズへ進む
    // （来客が無い日は、その先へ。finishTavernBusiness）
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

// ===== 派遣フェイズ（2026-12-23、旧・依頼斡旋フェイズの置き換え）=====
// 全員の対応を終えた後に、その日の来店者へ調査派遣を頼む。
// 派遣先は解放済み地域の発見済み場所からプレイヤーが選ぶ。
// 不機嫌な冒険者は受けない（それ以外は必ず受ける）。
// 前回と同じ派遣先は初期選択として繰り返せる。
// 確定した夜は出発までで、結果は翌朝の報告で判明する
// （判定は dispatch.js の planDispatch が確定して保持する）。
// スタミナは消費した分が残り、1日ごとに回復する。派遣後は到達した
// 深さで1〜6ターン不在になり、不在が明けて来店しても受諾ラインまで
// 回復していない間は断る（料理回復で届かせることもできる）。

// その日の派遣の選択（来店者の添字→"地方:場所番号"、"" は派遣しない）と出発記録
var dispatchSelections = null;
var dispatchResults = null;

// 派遣先の選択肢の値を作る／読む
function dispatchDestinationValue(area, placeIndex) {
  return area + ":" + placeIndex;
}

function parseDispatchDestinationValue(value) {
  if (!value) return null;
  const separator = value.lastIndexOf(":");
  if (separator < 0) return null;
  return {
    area: value.slice(0, separator),
    placeIndex: Number(value.slice(separator + 1)),
  };
}

// 派遣フェイズの画面を描く（確定前は選択欄、確定後は結果一覧）
function renderDispatchPhase() {
  const list = document.getElementById("dispatchList");
  if (!list) return;
  list.replaceChildren();

  const confirmButton = document.getElementById("confirmDispatchButton");
  const finishButton = document.getElementById("finishDispatchButton");

  // 確定後は出発の記録だけを出す（結果は翌朝の報告で）
  if (Array.isArray(dispatchResults)) {
    if (dispatchResults.length === 0) {
      const note = document.createElement("p");
      note.textContent = "今日は、誰も派遣しなかった。";
      list.appendChild(note);
    }
    dispatchResults.forEach(function (result) {
      const row = document.createElement("div");
      row.className = "brokerage-row";
      const line = document.createElement("p");
      line.textContent = result.accepted
        ? result.adventurerName +
          "は" +
          result.area +
          "「" +
          result.placeName +
          "」の調査へ出発した。報告は明日の朝に届く。"
        : result.lines.join("");
      row.appendChild(line);
      list.appendChild(row);
    });
    if (confirmButton) confirmButton.hidden = true;
    if (finishButton) finishButton.hidden = false;
    return;
  }

  if (confirmButton) confirmButton.hidden = false;
  if (finishButton) finishButton.hidden = true;

  const destinations = getDispatchDestinations();
  const visitors = Array.isArray(todaysVisitorIndexes)
    ? todaysVisitorIndexes
    : [];

  visitors.forEach(function (index) {
    const adventurer = adventurers[index];
    if (!adventurer) return;

    const mood = getTodaysMood(index);
    const row = document.createElement("div");
    row.className = "brokerage-row";

    const heading = document.createElement("p");
    heading.className = "dispatch-heading";
    heading.textContent =
      adventurer.name +
      "（ランク" +
      getAdventurerRank(adventurer) +
      "／スタミナ" +
      getExpeditionStaminaDisplay(adventurer) +
      "／機嫌：" +
      getMoodLabel(mood) +
      "）";
    row.appendChild(heading);

    if (mood === "bad") {
      const note = document.createElement("p");
      note.className = "dispatch-note";
      note.textContent = "機嫌が悪く、調査の依頼を受けない。";
      row.appendChild(note);
      list.appendChild(row);
      return;
    }

    // スタミナが受諾ラインまで回復していない人は派遣先を選べない。
    // 現在割合はスタミナが正確に判明しているときだけ出し、
    // 受諾ラインは判明している志向の軸だけを反映した幅で出す
    // （未判明の志向・スタミナの真の値を漏らさない）
    if (!canAcceptDispatch(adventurer)) {
      if (dispatchSelections) dispatchSelections[index] = "";
      const note = document.createElement("p");
      note.className = "dispatch-note";
      const acceptRange = getDispatchAcceptRateRange(adventurer);
      const braveryLabels = { cautious: "慎重", normal: "普通", brave: "勇敢" };
      const judgmentLabels = {
        deliberation: "熟考",
        normal: "普通",
        intuition: "直感"
      };
      const knownAxisText = [
        acceptRange.braveryKnown
          ? braveryLabels[adventurer.personality.bravery]
          : null,
        acceptRange.judgmentKnown
          ? judgmentLabels[adventurer.personality.judgment]
          : null
      ]
        .filter(Boolean)
        .join("・");
      const acceptRateText =
        acceptRange.min === acceptRange.max
          ? Math.round(acceptRange.min * 100) + "％"
          : Math.round(acceptRange.min * 100) +
            "〜" +
            Math.round(acceptRange.max * 100) +
            "％";
      let staminaText = "";
      if (
        getExpeditionStaminaKnowledgeStage(adventurer) >=
        ABILITY_KNOWLEDGE_MAX_STAGE
      ) {
        const currentStamina = getCurrentExpeditionStamina(adventurer);
        const maxStamina = getMaxExpeditionStamina(adventurer);
        staminaText =
          "スタミナは現在" +
          currentStamina +
          "／" +
          maxStamina +
          "（" +
          Math.floor((currentStamina / maxStamina) * 100) +
          "％）。";
      }
      note.textContent =
        "まだ回復していないので、調査の依頼を受けない。" +
        staminaText +
        (knownAxisText ? knownAxisText + "なので、" : "") +
        "スタミナが上限の" +
        acceptRateText +
        "まで回復すれば受けられる" +
        (acceptRange.min === acceptRange.max
          ? "。"
          : "（未判明の志向による）。");
      row.appendChild(note);
      list.appendChild(row);
      return;
    }

    const select = document.createElement("select");
    select.id = "dispatchSelect" + index;

    const noneOption = document.createElement("option");
    noneOption.value = "";
    noneOption.textContent = "派遣しない";
    select.appendChild(noneOption);

    destinations.forEach(function (dest) {
      const option = document.createElement("option");
      option.value = dispatchDestinationValue(dest.area, dest.placeIndex);
      option.textContent =
        dest.area +
        "・" +
        dest.placeName +
        "（調査度" +
        dest.survey +
        "％、" +
        formatPlaceAreaSurveys(dest.areas) +
        (dest.projectedSurvey > dest.survey
          ? "、報告待ちで" +
            dest.projectedSurvey +
            "％：" +
            formatPlaceAreaSurveys(dest.projectedAreas)
          : "") +
        (dest.projectedSurvey >= 100 ? "・踏破済み" : "") +
        "）";
      select.appendChild(option);
    });

    select.value =
      dispatchSelections && dispatchSelections[index]
        ? dispatchSelections[index]
        : "";

    const note = document.createElement("p");
    const updateNote = function () {
      const chosen = parseDispatchDestinationValue(select.value);
      if (!chosen) {
        note.textContent = "";
        return;
      }
      const dest = destinations.find(function (d) {
        return d.area === chosen.area && d.placeIndex === chosen.placeIndex;
      });
      if (!dest) {
        note.textContent = "";
        return;
      }
      const last =
        state.lastDispatchByAdventurer &&
        state.lastDispatchByAdventurer[adventurer.id];
      const isRepeat =
        last &&
        last.area === dest.area &&
        last.placeIndex === dest.placeIndex;
      const checkpointText =
        dest.checkpoints.length > 0
          ? dest.checkpoints
              .map(function (cp) {
                return (
                  cp.boundary +
                  "％：" +
                  cp.label +
                  (cp.cleared ? "（突破済み）" : "")
                );
              })
              .join("、")
          : "なし";
      // 到達見込みはスタミナが正確に判明しているときだけ出す
      // （未判明・帯のみのときは、残量も見込みも出さない）。
      // 撤退ラインは行動志向×判断志向で決まる。判明している軸だけを
      // 反映し、未判明の軸はあり得る範囲の幅で出す（真の値を漏らさない）
      const staminaStage = getExpeditionStaminaKnowledgeStage(adventurer);
      const braveryLabels = { cautious: "慎重", normal: "普通", brave: "勇敢" };
      const judgmentLabels = {
        deliberation: "熟考",
        normal: "普通",
        intuition: "直感"
      };
      const retreatRange = getDispatchRetreatRateRange(adventurer);
      const knownAxisText = [
        retreatRange.braveryKnown
          ? braveryLabels[adventurer.personality.bravery]
          : null,
        retreatRange.judgmentKnown
          ? judgmentLabels[adventurer.personality.judgment]
          : null
      ]
        .filter(Boolean)
        .join("・");
      const retreatRateText =
        retreatRange.min === retreatRange.max
          ? Math.round(retreatRange.min * 100) + "％"
          : Math.round(retreatRange.min * 100) +
            "〜" +
            Math.round(retreatRange.max * 100) +
            "％";
      const retreatText =
        (knownAxisText ? knownAxisText + "なので" : "") +
        "スタミナ残り" +
        retreatRateText +
        "で撤退" +
        (retreatRange.min === retreatRange.max
          ? ""
          : "（未判明の志向による）");
      let estimateText;
      if (staminaStage >= ABILITY_KNOWLEDGE_MAX_STAGE) {
        const currentStamina = getCurrentExpeditionStamina(adventurer);
        const maxStamina = getMaxExpeditionStamina(adventurer);
        const baseText =
          "残りスタミナ" + currentStamina + "／" + maxStamina + "で、";
        // 温存する側（ラインが高い）ほど進行は小さく、深く行く側ほど大きい。
        // 見込みはエリア調査度と通過コストを反映した、調査度合計の到達目安
        const shallowReach = estimateDispatchReachSurvey(
          currentStamina,
          dest.projectedAreas,
          Math.ceil(maxStamina * retreatRange.max),
        );
        const deepReach = estimateDispatchReachSurvey(
          currentStamina,
          dest.projectedAreas,
          Math.ceil(maxStamina * retreatRange.min),
        );
        estimateText =
          baseText +
          "調査度が" +
          (shallowReach === deepReach
            ? shallowReach + "％あたり"
            : shallowReach + "〜" + deepReach + "％あたり") +
          "まで進む見込み（" +
          retreatText +
          "。チェックポイントと道中イベントで前後する）。";
      } else {
        estimateText =
          "スタミナが正確に判明すると、到達見込みが分かる。" +
          retreatText +
          "する。";
      }
      note.textContent =
        (isRepeat ? "前回と同じ派遣先。" : "") +
        estimateText +
        "チェックポイント：" +
        checkpointText;
    };
    select.addEventListener("change", function () {
      if (!dispatchSelections) dispatchSelections = {};
      dispatchSelections[index] = select.value;
      updateNote();
    });
    updateNote();

    row.appendChild(select);
    row.appendChild(note);
    list.appendChild(row);
  });
}

// 派遣フェイズへ進む（冒険者同士のイベントの後。ペアが無い日は対応終了後）
// 初期選択は前回と同じ派遣先（まだ派遣できる場所のときだけ）
function startDispatchPhase() {
  if (!dispatchSelections) {
    dispatchSelections = {};
    const destinations = getDispatchDestinations();
    (todaysVisitorIndexes || []).forEach(function (index) {
      const adventurer = adventurers[index];
      if (!adventurer) return;
      if (getTodaysMood(index) === "bad") return;
      const last =
        state.lastDispatchByAdventurer &&
        state.lastDispatchByAdventurer[adventurer.id];
      if (
        last &&
        destinations.some(function (dest) {
          return dest.area === last.area && dest.placeIndex === last.placeIndex;
        })
      ) {
        dispatchSelections[index] = dispatchDestinationValue(
          last.area,
          last.placeIndex,
        );
      }
    });
  }
  renderDispatchPhase();
  setTavernClosingStep("dispatch");
}

// 派遣を確定する（判定は内部で確定して保持し、結果は翌朝の報告で出す）
function confirmDispatch() {
  if (phase !== "tavern") return;
  if (tavernClosingStep !== "dispatch") return;
  if (Array.isArray(dispatchResults)) return;

  dispatchResults = [];
  (todaysVisitorIndexes || []).forEach(function (index) {
    const adventurer = adventurers[index];
    if (!adventurer) return;
    const chosen = parseDispatchDestinationValue(
      dispatchSelections ? dispatchSelections[index] : "",
    );
    if (!chosen) return;
    dispatchResults.push(
      planDispatch(adventurer, chosen.area, chosen.placeIndex, index),
    );
  });

  renderDispatchPhase();
  updateStatus();
}

// 派遣を終えてリザルトへ進む（冒険者同士のイベントは派遣の前に済んでいる）
function finishDispatchPhase() {
  if (phase !== "tavern") return;
  if (tavernClosingStep !== "dispatch") return;

  // showDayResult は派遣中（"dispatch"）の呼び出しを弾くので、
  // 派遣を終えた印としてステップを戻してから進む
  tavernClosingStep = null;
  showDayResult();
}


// ===== 増築 =====
// 増築は4段階。段階は state.expansionStage に保存する（0が初期状態）。
// 段階ごとの内容（メニュー料理・出せる飲み物の種類数、一般客のキャパ、必要な評判と費用）は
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

// 今の段階で選べるメニュー料理の種類数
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
      " G。メニュー料理 " +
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
    "（メニュー料理 " +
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
    "）：メニュー料理 " +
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
// 評判に応じて来る。会話やイベントはなく、メニュー料理と飲み物を食べて売上になるだけ。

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

// 一般客の対応：1人につき、メニュー料理と飲み物を注文するかどうか決める
// （料理・飲み物とも無制限に出せるので、売り切れはない）
// 料理はメニューごとに判定し、注文確率はその料理の大衆向け度で決まる
// （GENERAL_CUSTOMER_DISH_CHANCE_BY_POPULARITY【仮置き】）。
// 複数のメニューが通ったら、売り上げ（利益）の高い1品だけを採用する（2品は食べない）。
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
  const menuDishes = getServedDishes();

  for (let i = 0; i < todaysGeneralCustomers; i++) {
    // 料理：メニューごとに判定し、通った中で一番利益の高い1品を採用する
    let adoptedDish = null;
    menuDishes.forEach(function (dish) {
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
        addDrinkServedCount(drink.id, 1);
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
// 足切りで料理を食べなかった冒険者は料理分0（拒否された場合は選んだ料理の評価平均）、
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

  // ② 一般客の注文件数が来客数の1.5倍を超えた（一般客0人は不成立）
  if (
    todaysGeneralCustomers > 0 &&
    todaysGeneralOrderCount >
      todaysGeneralCustomers * DAILY_REPUTATION_ORDER_RATIO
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
    // 足切りのしきい値に初めて達したら知らせる
    checkDishCutoffNotice();
    checkDrinkCutoffNotice();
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

// ===== 営業の締め（全員の対応終了→イベント→派遣→リザルト→翌朝） =====

// 営業画面のステップ表示を切り替える
// step：null（営業中）／"dispatch"（派遣）／
//       "pair"（冒険者同士のイベント）／"result"（リザルト）
function setTavernClosingStep(step) {
  const changed = tavernClosingStep !== step;
  tavernClosingStep = step;
  document.getElementById("tavernBusinessStep").hidden = step !== null;
  document.getElementById("dispatchStep").hidden = step !== "dispatch";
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

  document.getElementById("showDayResultButton").textContent =
    getTodaysVisitorCount() > 0 ? "依頼を出す" : "営業結果を見る";

  setTavernClosingStep("pair");
}

// 全員の対応が終わったときの入り口（「全員の対応を終える」ボタン、
// 来客0人の日の「営業結果を見る」ボタン）。
// 冒険者同士のイベント画面→派遣フェイズ→リザルトの順に進む。
// ペアが組めない日は派遣へ直接進み、来客が無い日は直接リザルトへ進む
function finishTavernBusiness() {
  if (phase !== "tavern") return;
  if (tavernClosingStep !== null) return;
  if (handledCount < getTodaysVisitorCount()) return;

  if (hasPendingPairEvent()) {
    tryFirePairEvent();
    return;
  }

  if (getTodaysVisitorCount() > 0) {
    startDispatchPhase();
    return;
  }

  showDayResult();
}

// 冒険者同士のイベント画面を終えて、派遣フェイズ
// （来客が無い日はリザルト）へ進む
function finishPairEventStep() {
  if (phase !== "tavern") return;
  if (tavernClosingStep !== "pair") return;

  if (getTodaysVisitorCount() > 0) {
    startDispatchPhase();
    return;
  }

  showDayResult();
}

// リザルト画面へ進む。一般客の精算はこの時点で行う
// （冒険者同士の出来事の一般客への影響は、精算の前に確定している）
function showDayResult() {
  if (phase !== "tavern") return;
  if (tavernClosingStep === "dispatch") return;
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

  // 1ターンぶんのスタミナ回復（不在中も回復する）
  recoverAllExpeditionStamina();

  // その日の営業で確定したメニューはここで終わり。
  // 次の営業は、その時点のメニュー設定で改めて確定する
  todaysMenu = {};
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

  // 派遣の報告があれば、朝の行動の前に報告ステップを出す
  if (!showDispatchReportStep()) {
    updateStatus();
  }
}

// 営業の締めを1ステップ進める（旧 endDay の互換用。
// 画面のボタンは finishTavernBusiness／showDayResult／goToNextDay を直接呼ぶ）
function endDay() {
  if (phase !== "tavern") return;

  if (tavernClosingStep === "result") {
    goToNextDay();
  } else if (tavernClosingStep === "pair") {
    finishPairEventStep();
  } else if (tavernClosingStep === "dispatch") {
    finishDispatchPhase();
  } else {
    finishTavernBusiness();
  }
}
