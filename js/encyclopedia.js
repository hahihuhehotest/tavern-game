// ===== このファイルについて =====
// 「世界の情報」ビューのタブ（地域／食材／調味料／飲み物）と、
// 食材・調味料・飲み物の図鑑（2026-12-14 ユーザー要望）。
//
// 図鑑の表示は3段階：
// 所持済み ：白字（通常色）で全部表示（説明文も出す）
// 名前だけ判明 ：灰色の字で名前・レアリティ・属性・入手方法の
// ヒントを表示（説明文は出さない）
// 未発見 ：名前もレアリティも属性も入手方法も「？」
//
// 「名前が判明している」の定義：
// - 商会品（acquisition.route が "commerce"）：商会画面で最初から
// 名前と条件が見えているので、最初から名前＋条件を表示する
// - 地域限定イベント品：市場の噂で聞いたら記録して表示する
// （state.rumoredItems。噂で聞いた範囲のヒントだけ出す）。
// 商会④「重要な情報を買う」に並んでいるもの（発生条件達成済み）も
// 名前を表示する
// - 市場品・裏路地品・初期所有品：入手するまで「？」
// （初期所有は最初から所持している）
//
// 並び順はカテゴリ順（食材は主材、調味料は軸、飲み物は種類）で、
// カテゴリ内はマスター順。レアリティ順にはしない
// （「？」の並び位置からレアリティが漏れないため）。

// 世界の情報のタブ（"regions"：地域／"ingredients"：食材／
// "seasonings"：調味料／"drinks"：飲み物）
var worldInfoTab = "regions";

const WORLD_INFO_TABS = [
{ key: "regions", label: "地域"},
{ key: "ingredients", label: "食材"},
{ key: "seasonings", label: "調味料"},
{ key: "drinks", label: "飲み物"}
];

const ENCYCLOPEDIA_KIND_LABELS = {
ingredients: "食材",
seasonings: "調味料",
drinks: "飲み物"
};

// 商会データ・地域イベントデータの kind（単数形）を、
// 所持データ（state.items）の kind（複数形）に直す
function encyclopediaStateKind(kind) {
if (kind === "ingredient") return "ingredients";
if (kind === "seasoning") return "seasonings";
if (kind === "drink") return "drinks";
return null;
}

// ===== 噂の記録 =====
// 市場の噂でヒントが出た品は state.rumoredItems に
// "kind:id"（kind は複数形）の文字列で記録し、図鑑に残す。
// 記録が無い旧セーブでは空として扱う（過去の噂は復元できない）。

function isRumoredItem(kind, id) {
if (!state ||!Array.isArray(state.rumoredItems)) return false;
return state.rumoredItems.includes(kind + ":" + id);
}

// 噂で聞いた品を記録する（新規に記録したら true）
function recordRumoredItem(kind, id) {
if (!state || typeof kind!== "string" || typeof id!== "string") {
return false;
}
if (!Array.isArray(state.rumoredItems)) {
state.rumoredItems = [];
}
const key = kind + ":" + id;
if (state.rumoredItems.includes(key)) return false;

state.rumoredItems.push(key);
saveGame();
return true;
}

// ===== 図鑑の判定材料 =====
// 描画のたびに1回だけ作る（商会候補・地域イベントとの対応表と、
// 商会④で今買えるイベント報酬の集合）
function buildEncyclopediaContext() {
const commerceByItemKey = {};
getCommerceEntries().forEach(function (entry) {
const kind = encyclopediaStateKind(entry.kind);
if (kind) commerceByItemKey[kind + ":" + entry.id] = entry;
});

const eventByItemKey = {};
getRegionEvents().forEach(function (event) {
if (!event.reward) return;
const kind = encyclopediaStateKind(event.reward.kind);
if (kind) eventByItemKey[kind + ":" + event.reward.id] = event;
});

const purchasableKeys = {};
getPurchasableRegionEvents().forEach(function (event) {
if (!event.reward) return;
const kind = encyclopediaStateKind(event.reward.kind);
if (kind) purchasableKeys[kind + ":" + event.reward.id] = event;
});

return {
commerceByItemKey: commerceByItemKey,
eventByItemKey: eventByItemKey,
purchasableKeys: purchasableKeys
};
}

// その品の図鑑での表示段階を返す："owned"／"known"／"unknown"
function getEncyclopediaItemState(kind, item, context) {
if (isItemOwned(kind, item.id)) return "owned";

const route = item.acquisition? item.acquisition.route: "";

// 商会品は商会画面で最初から名前と条件が見えている
if (route === "commerce") return "known";

// 派生飲み物も商会画面に条件つきで並ぶので、最初から名前と条件を表示する
if (route === "derivative") return "known";

// 市場の噂で聞いた品
if (isRumoredItem(kind, item.id)) return "known";

// 商会④「重要な情報を買う」に並んでいるイベント報酬
if (context && context.purchasableKeys[kind + ":" + item.id]) {
return "known";
}

return "unknown";
}

// 属性の表示文
function getEncyclopediaAttributeText(kind, item) {
let text = "";

if (kind === "ingredients") {
text = item.main;
} else if (kind === "seasonings") {
text = item.fieldLabel + "：" + item.dishValue;
} else {
text =
"原料・" + item.type +
"／度数" + item.alcohol +
"／大衆向け度" + item.popularity +
"（利益" + item.profit + " G）";
// 所持済みなら、入手時に決まった香り・口当たり・温度と提供杯数も出す
const record = state && state.items.drinks[item.id];
if (record && record.owned) {
ensureDrinkInstanceParams(record);
text +=
"／香り" + record.smell +
"・口当たり" + record.mouthfeel +
"・温度" + record.temperature +
"／提供" + record.servedCount + "杯";
}
}

if (item.fixedTag) {
text += "・特殊タグ「" + item.fixedTag + "」";
}

return text;
}

// 入手方法の表示文（表示段階が owned / known のときだけ使う。
// イベント品の場所名は、噂で聞いた範囲を超えて明かさない：
// 所持済み・商会④に並んでいる・場所が発見済みのときだけ出す）
function getEncyclopediaAcquisitionText(kind, item, itemState, context) {
const acq = item.acquisition || {};
const key = kind + ":" + item.id;

if (acq.route === "initial") {
return "初期所有";
}

if (acq.route === "market") {
return acq.area
? "市場（" + acq.area + "の情報度" + acq.minInfo + "以上で出回る）"
: "市場";
}

if (acq.route === "commerce") {
const entry = context? context.commerceByItemKey[key]: null;
if (!entry) return "商会";
return (
"商会（" +
entry.price +
" G" +
(entry.conditionText? "、条件：" + entry.conditionText: "") +
"）"
);
}

if (acq.route === "backAlley") {
return "裏路地";
}

if (acq.route === "derivative") {
const entry = context? context.commerceByItemKey[key]: null;
const base = drinks.find(function (d) { return d.id === acq.baseId; });
const threshold = entry && entry.condition
? entry.condition.min
: DRINK_DERIVATIVE_SERVE_THRESHOLD_BY_BASE_RARITY[base? base.rarity: 3];
return (
"商会（「" + (base? base.name: acq.baseId) + "」を" + threshold +
"杯提供で並ぶ／現在" + getDrinkServedCount(acq.baseId) + "杯" +
(entry? "／" + entry.price + " G": "") + "）"
);
}

if (acq.route === "event") {
const event = context? context.eventByItemKey[key]: null;
if (!event) return "地域限定イベント";

const purchasable =!!(
context && context.purchasableKeys[key]
);
const hasPlace = Number.isInteger(event.placeIndex);
const showPlace =
hasPlace &&
(itemState === "owned" ||
purchasable ||
isPlaceUnlocked(event.area, event.placeIndex));

let text = showPlace
? event.area +
"地方「" +
getRegionPlaceName(event.area, event.placeIndex) +
"」のイベント"
: event.area + "地方のイベント";

if (event.reward && event.reward.rawMaterial) {
text += "（飲み物の原料「" + event.reward.rawMaterial + "」）";
}

if (itemState === "known" && purchasable) {
text += "／商会で購入可（" + getRegionEventPrice(event) + " G）";
}

return text;
}

return "？";
}

// ===== 図鑑の表 =====

// カテゴリごとのグループ（カテゴリ内はマスター順のまま）
function getEncyclopediaGroups(kind) {
if (kind === "ingredients") {
return INGREDIENT_FILES.map(function (def) {
return {
label: def.main,
items: ingredients.filter(function (item) {
return item.main === def.main;
})
};
});
}

if (kind === "seasonings") {
return SEASONING_FILES.map(function (def) {
return {
label: def.label,
items: seasonings.filter(function (item) {
return item.field === def.field;
})
};
});
}

return validDrinkValues.type.map(function (type) {
return {
label: type + "の飲み物",
items: drinks.filter(function (item) {
return item.type === type;
})
};
});
}

function getEncyclopediaMasterList(kind) {
if (kind === "ingredients") return ingredients;
if (kind === "seasonings") return seasonings;
return drinks;
}

// 食材／調味料／飲み物の図鑑パネルを描く
function buildEncyclopediaPanel(container, kind) {
const master = getEncyclopediaMasterList(kind);
const context = buildEncyclopediaContext();
const ownedCount = master.filter(function (item) {
return isItemOwned(kind, item.id);
}).length;

const heading = document.createElement("h3");
heading.textContent =
ENCYCLOPEDIA_KIND_LABELS[kind] +
"（" +
ownedCount +
" / " +
master.length +
"種）";
container.appendChild(heading);

const legend = document.createElement("p");
legend.className = "encyclopedia-legend";
legend.textContent =
"白字は所持済み、灰色は名前だけ分かっているもの、「？」は未発見。";
container.appendChild(legend);

// 名前検索と所持／未所持フィルタ。未発見（？）の行は名前を持たないので、
// 検索しても名前は漏れない（表示名だけで照合する）
const controls = document.createElement("div");
controls.className = "encyclopedia-controls";

const searchInput = document.createElement("input");
searchInput.type = "search";
searchInput.placeholder = "名前で検索";
searchInput.setAttribute("aria-label", "名前で検索");
controls.appendChild(searchInput);

const filterSelect = document.createElement("select");
filterSelect.setAttribute("aria-label", "所持で絞り込み");
[
{ value: "", label: "全部" },
{ value: "owned", label: "所持済み" },
{ value: "unowned", label: "未所持" },
].forEach(function (option) {
const el = document.createElement("option");
el.value = option.value;
el.textContent = option.label;
filterSelect.appendChild(el);
});
controls.appendChild(filterSelect);
container.appendChild(controls);

const table = document.createElement("table");
table.className = "encyclopedia-table";

const thead = document.createElement("thead");
const headerRow = document.createElement("tr");
["名前", "レアリティ", "属性", "入手方法"].forEach(function (label) {
const th = document.createElement("th");
th.textContent = label;
headerRow.appendChild(th);
});
thead.appendChild(headerRow);
table.appendChild(thead);

const tbody = document.createElement("tbody");

getEncyclopediaGroups(kind).forEach(function (group) {
if (group.items.length === 0) return;

const groupRow = document.createElement("tr");
groupRow.className = "encyclopedia-group";
const groupCell = document.createElement("td");
groupCell.colSpan = 4;
groupCell.textContent = group.label;
groupRow.appendChild(groupCell);
tbody.appendChild(groupRow);

group.items.forEach(function (item) {
const itemState = getEncyclopediaItemState(kind, item, context);
const row = document.createElement("tr");
row.className = "encyclopedia-" + itemState;
// テスト・将来の参照用に、品の特定情報を付けておく
row.dataset.kind = kind;
row.dataset.itemId = item.id;
row.dataset.state = itemState;
row.dataset.displayName = itemState === "unknown"? "": item.name;

const nameCell = document.createElement("td");
nameCell.className = "encyclopedia-name";
if (itemState === "unknown") {
nameCell.textContent = "？";
} else {
nameCell.textContent = item.name;
// 説明文は所持済みのときだけ、名前の下に出す
if (itemState === "owned" && item.description) {
const description = document.createElement("div");
description.className = "encyclopedia-description";
description.textContent = item.description;
nameCell.appendChild(description);
}
}
row.appendChild(nameCell);

const rarityCell = document.createElement("td");
rarityCell.className = "encyclopedia-rarity";
rarityCell.textContent =
itemState === "unknown"? "？": String(item.rarity);
row.appendChild(rarityCell);

const attributeCell = document.createElement("td");
attributeCell.textContent =
itemState === "unknown"
? "？"
: getEncyclopediaAttributeText(kind, item);
row.appendChild(attributeCell);

const acquisitionCell = document.createElement("td");
acquisitionCell.textContent =
itemState === "unknown"
? "？"
: getEncyclopediaAcquisitionText(kind, item, itemState, context);
row.appendChild(acquisitionCell);

tbody.appendChild(row);
});
});

table.appendChild(tbody);
container.appendChild(table);

const applyFilter = function () {
const query = searchInput.value.trim();
const filter = filterSelect.value;
let currentGroup = null;
let groupVisible = 0;
const flushGroup = function () {
if (currentGroup) currentGroup.hidden = groupVisible === 0;
};
Array.prototype.forEach.call(tbody.children, function (row) {
if (row.className === "encyclopedia-group") {
flushGroup();
currentGroup = row;
groupVisible = 0;
return;
}
const owned = row.dataset.state === "owned";
const matchFilter =
!filter || (filter === "owned"? owned: !owned);
const matchQuery =
!query ||
(row.dataset.displayName &&
row.dataset.displayName.includes(query));
row.hidden = !(matchFilter && matchQuery);
if (!row.hidden) groupVisible++;
});
flushGroup();
};
searchInput.addEventListener("input", applyFilter);
filterSelect.addEventListener("change", applyFilter);
}

// ===== 世界の情報ビュー =====
// タブで地域表と図鑑を切り替える（店の情報のタブと同じ作り）。
// 地域タブの中身は従来の regionInfoView のままなので、
// updateStatus からの描き直し（refreshOpenRegionInfos）もそのまま効く。
function renderWorldInfo() {
const container = document.getElementById("worldInfoContent");
if (!container) return;
container.replaceChildren();

if (!WORLD_INFO_TABS.some(function (def) { return def.key === worldInfoTab;})) {
worldInfoTab = "regions";
}

const tabBar = document.createElement("div");
tabBar.className = "tab-bar";

WORLD_INFO_TABS.forEach(function (def) {
const button = document.createElement("button");
button.type = "button";
button.textContent = def.label;
if (worldInfoTab === def.key) {
button.classList.add("active");
}
button.addEventListener("click", function () {
worldInfoTab = def.key;
renderWorldInfo();
});
tabBar.appendChild(button);
});

container.appendChild(tabBar);

if (worldInfoTab === "regions") {
const box = document.createElement("div");
box.id = "regionInfoView";
box.className = "info-box";
container.appendChild(box);
renderRegionInfo(box);
} else {
buildEncyclopediaPanel(container, worldInfoTab);
}
}
