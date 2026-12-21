// ===== このファイルについて =====
// 商会の新しい役割（2026-12-07 のユーザー決定）のうち、
// 「少しレアな食材・飲み物が手に入る」部分。
//
// 仕組み：
// 商会には候補リスト（data/commerce.json）があって、少しレアな食材・調味料・飲み物
// 27件が「見えて」いる（2026-12-12 に増量。基本品9件は最初から購入可能、
// 地域連動品18件は解放条件を満たすと購入可能になる）。
// お金を払って買うと、所持に加わる（1回買えば所持済みで、以後はリストに
// 「所持済み」と出る）。未解放の候補は条件文つきで見えるので、目標が分かる。
// 候補の品はマスター側の acquisition.route が "commerce" で、市場の
// 買い物など通常の入手経路では出てこない。
// アイテム名・価格・条件・数値はすべて（data/commerce.json）。
//
// 商会のもう1つの役割「情報を買う」は regions.js の buyRegionInfo で、
// 朝の商会画面（morning.js）から使う。
// ④「重要な情報を買う」（条件を満たした地域限定イベントの報酬を買う救済）は
// region-events.js が担当し、このファイルのリスト描画から呼ばれる。

// ===== 候補とマスターの対応 =====

// 商会データの kind を、所持データ（state.items）の kind に直す
function commerceStateKind(entry) {
if (entry.kind === "ingredient") return "ingredients";
if (entry.kind === "seasoning") return "seasonings";
return "drinks";
}

// 候補の kind の表示名
function commerceKindLabel(entry) {
if (entry.kind === "ingredient") return "食材";
if (entry.kind === "seasoning") return "調味料";
return "飲み物";
}

// 候補に対応するマスター（食材・調味料・飲み物）を返す（なければ null）
function getCommerceMasterItem(entry) {
const list =
entry.kind === "ingredient"
? ingredients
: entry.kind === "seasoning"
? seasonings
: drinks;

return (
list.find(function (item) {
return item.id === entry.id;
}) || null
);
}

// 候補の一覧を返す（kind を渡すと、その種別だけ）
function getCommerceEntries(kind) {
if (!Array.isArray(commerceData)) return [];

// 派生飲み物は commerce.json ではなくマスターから候補を作る
// （元の飲み物を一定杯数提供すると買えるようになる）
const derivativeEntries = drinks
.filter(function (d) {
return d.acquisition && d.acquisition.route === "derivative";
})
.map(function (d) {
const base = drinks.find(function (b) {
return b.id === d.acquisition.baseId;
});
const threshold =
DRINK_DERIVATIVE_SERVE_THRESHOLD_BY_BASE_RARITY[base ? base.rarity : 3];
return {
id: d.id,
kind: "drink",
name: d.name,
price: DRINK_DERIVATIVE_PRICE_BY_RARITY[d.rarity] || 900,
condition: {
type: "servedCount",
baseId: d.acquisition.baseId,
min: threshold,
},
conditionText:
"「" + (base ? base.name : d.acquisition.baseId) + "」を" +
threshold + "杯提供する",
};
});

const all = commerceData.concat(derivativeEntries);
if (!kind) return all;

return all.filter(function (entry) {
return entry.kind === kind;
});
}

// 派生飲み物の解禁に必要な提供杯数と現在の杯数（表示用）
function getDerivativeServeProgress(entry) {
if (!entry.condition || entry.condition.type !== "servedCount") return null;
return {
current: getDrinkServedCount(entry.condition.baseId),
threshold: entry.condition.min,
};
}

// ===== 解放条件の判定 =====

// 候補の解放条件を満たしているかを返す
// 条件が無い（condition が null）基本品は、最初から購入可能。
// 条件の種類（data/commerce.json の condition.type）：
// areaInfo ：その地方の情報度が min 以上
// placeSurvey：その地方の場所（placeIndex）の調査度が min 以上
// development：その地方の開拓度が min ％以上
// 判定には regions.js の getRegionProgress / getDevelopmentRate を使う
// （地域限定イベントの発生条件の判定にも、この関数を使う）
function isCommerceConditionMet(entry) {
const condition = entry.condition;
if (!condition) return true;

// 派生飲み物：元の飲み物の提供杯数がしきい値以上
if (condition.type === "servedCount") {
return getDrinkServedCount(condition.baseId) >= condition.min;
}

if (condition.type === "areaInfo") {
return getRegionProgress(condition.area).info >= condition.min;
}

if (condition.type === "placeSurvey") {
const progress = getRegionProgress(condition.area);
const value = progress.places[condition.placeIndex];
return typeof value === "number" && value >= condition.min;
}

if (condition.type === "development") {
return getDevelopmentRate(condition.area) >= condition.min;
}

return false;
}

// 候補の状態を返す："owned"（所持済み）／"available"（購入可能）／"locked"（条件未達）
function getCommerceItemState(entry) {
if (isItemOwned(commerceStateKind(entry), entry.id)) return "owned";
return isCommerceConditionMet(entry)? "available": "locked";
}

// ===== 購入 =====

// 商会で候補を1つ買う。結果の文章を返す。
// 所持済み・条件未達・所持金不足のときは買えず、その旨の文章を返す
// （所持金は減らない）。買えたら所持金が価格ぶん減り、所持に加わる。
function buyCommerceItem(entryId) {
const entry = getCommerceEntries().find(function (e) {
return e.id === entryId;
});

if (!entry) {
return "その品物は商会にありません。";
}

const master = getCommerceMasterItem(entry);
const name = master? master.name: entry.name;
const kindLabel = commerceKindLabel(entry);

const itemState = getCommerceItemState(entry);

if (itemState === "owned") {
return kindLabel + "「" + name + "」は、もう持っています。";
}

if (itemState === "locked") {
return (
kindLabel +
"「" +
name +
"」は、まだ条件を満たしていません（条件：" +
entry.conditionText +
"）。"
);
}

if (money < entry.price) {
return (
kindLabel +
"「" +
name +
"」を買うには " +
entry.price +
" G が必要ですが、所持金が " +
money +
" G しかありません。"
);
}

money -= entry.price;
giveItem(commerceStateKind(entry), entry.id);

// 買えたら、その日の朝の行動は確定する（朝の行動に戻れなくなる。morning.js）
markMorningActed();

updateStatus();

const message =
"商会で" +
kindLabel +
"「" +
name +
"」（レア度" +
(master? master.rarity: "?") +
"）を買った（" +
entry.price +
" G）。" +
(entry.kind === "drink"? "出せる飲み物の種類が増えた。": "") +
(master && master.description? "\n" + master.description: "");

addLog(day + "日目：" + message.replace(/\n/g, " "));

return message;
}

// ===== 商会画面のリスト表示 =====


// 解放条件に対する現在の自分の値を文にする（条件が無い品は空）
function commerceConditionCurrentText(entry) {
const condition = entry.condition;
if (!condition) return "";
if (condition.type === "areaInfo") {
return "現在：" + condition.area + "の情報度" +
getRegionProgress(condition.area).info + "／必要" + condition.min;
}
if (condition.type === "placeSurvey") {
const progress = getRegionProgress(condition.area);
const value = progress.places[condition.placeIndex];
return "現在：" + condition.area + "「" +
getRegionPlaceName(condition.area, condition.placeIndex) +
"」の調査度" + (typeof value === "number"? value: 0) +
"／必要" + condition.min;
}
if (condition.type === "development") {
return "現在：" + condition.area + "の開拓度" +
Math.floor(getDevelopmentRate(condition.area)) +
"％／必要" + condition.min + "％";
}
if (condition.type === "servedCount") {
const progress = getDerivativeServeProgress(entry);
return progress
? "現在：提供" + progress.current + "／" + progress.threshold + "杯"
: "";
}
return "";
}

// 候補1件の行を作る（名前・価格・状態。買えるときは購入ボタン）
function buildCommerceRow(entry) {
const master = getCommerceMasterItem(entry);
const name = master? master.name: entry.name;
const itemState = getCommerceItemState(entry);

const wrapper = document.createElement("div");
wrapper.className = "market-option";

const label = document.createElement("p");
label.textContent =
name +
"（レア度" +
(master? master.rarity: "?") +
"）：" +
entry.price +
" G";

// 属性1行（買う判断の材料。図鑑まで行かなくて済むように）
const attribute = document.createElement("p");
if (master) {
if (entry.kind === "ingredient") {
attribute.textContent =
"主材：" + master.main +
(master.fixedTag? "／特殊タグ「" + master.fixedTag + "」": "");
} else if (entry.kind === "seasoning") {
attribute.textContent =
"確定：" + master.fieldLabel + "「" + master.dishValue + "」" +
(master.fixedTag? "／特殊タグ「" + master.fixedTag + "」": "");
} else {
attribute.textContent =
"原料：" + master.type + "／度数" + master.alcohol +
"／利益" + master.profit + " G";
}
}
wrapper.appendChild(attribute);

// 条件付き品は、現在の自分の値も併記する
const current = commerceConditionCurrentText(entry);
if (current) {
const currentLine = document.createElement("p");
currentLine.textContent = current;
wrapper.appendChild(currentLine);
}

const status = document.createElement("p");

if (itemState === "owned") {
status.textContent = "所持済み";
} else if (itemState === "available") {
status.textContent = "購入できます";

const button = document.createElement("button");
button.type = "button";
button.textContent = "買う（" + entry.price + " G）";
button.addEventListener("click", function () {
purchaseCommerceItemFromList(entry.id);
});
wrapper.appendChild(button);
 } else {
const progress = getDerivativeServeProgress(entry);
status.textContent =
"条件未達：" + entry.conditionText +
(progress
? "（現在" + progress.current + "／" + progress.threshold + "杯）"
: "");
}

wrapper.appendChild(label);
wrapper.appendChild(status);

return wrapper;
}

// ===== 商会のカテゴリ別タブ =====
// 全カテゴリを縦一列に出すと長く、「営業準備へ進む」と購入結果が
// 最下部に埋もれるため、タブで1カテゴリだけ出す（2026-12-22）。
// 派生飲み物は飲み物タブの中に並ぶ（getCommerceEntries が混ぜる）。
// 「情報を買う」（③）はタブの上の選択肢のまま、「重要な情報を買う」
// （④）は「重要な情報」タブ。選んでいるタブは保存しない
var commerceTab = "ingredient";

const COMMERCE_TABS = [
{ key: "ingredient", label: "食材", panelId: "commercePanelIngredient" },
{ key: "seasoning", label: "調味料", panelId: "commercePanelSeasoning" },
{ key: "drink", label: "飲み物", panelId: "commercePanelDrink" },
{ key: "decoration", label: "装飾品", panelId: "commercePanelDecoration" },
{ key: "info", label: "重要な情報", panelId: "commercePanelInfo" },
];

// タブのボタンを描き、選んでいるカテゴリのパネルだけ出す
function renderCommerceTabs() {
const tabBar = document.getElementById("commerceTabBar");
if (tabBar) {
tabBar.replaceChildren();

COMMERCE_TABS.forEach(function (def) {
const button = document.createElement("button");
button.type = "button";
button.textContent = def.label;
button.setAttribute("data-commerce-tab", def.key);
if (commerceTab === def.key) {
button.classList.add("active");
}
button.addEventListener("click", function () {
commerceTab = def.key;
renderCommerceTabs();
});
tabBar.appendChild(button);
});
}

COMMERCE_TABS.forEach(function (def) {
const panel = document.getElementById(def.panelId);
if (panel) {
panel.hidden = commerceTab !== def.key;
}
});
}

// 候補リスト（食材・調味料・飲み物）を描き直す（商会画面を開いたときと、購入のあとに呼ぶ）
function renderCommerceLists() {
renderCommerceTabs();
const kinds = [
{ kind: "ingredient", containerId: "commerceRareIngredients"},
{ kind: "seasoning", containerId: "commerceRareSeasonings"},
{ kind: "drink", containerId: "commerceRareDrinks"},
];

kinds.forEach(function (def) {
const container = document.getElementById(def.containerId);
if (!container) return;

container.replaceChildren();

getCommerceEntries(def.kind).forEach(function (entry) {
container.appendChild(buildCommerceRow(entry));
});
});

// 装飾品の購入欄（decorations.js が描く）
if (typeof renderDecorationCommerceList === "function") {
renderDecorationCommerceList();
}

// ④「重要な情報を買う」の購入欄（region-events.js が描く）
if (typeof renderRegionEventCommerceList === "function") {
renderRegionEventCommerceList();
}
}

// リストの購入ボタンから買う（結果を商会の結果欄に出し、リストと所持金を更新する）
function purchaseCommerceItemFromList(entryId) {
if (phase!== "commerce") return;

const message = buyCommerceItem(entryId);

const resultBox = document.getElementById("commerceResult");
if (resultBox) {
resultBox.textContent = message;
resultBox.hidden = false;
}

renderCommerceLists();
updateStatus();
}
