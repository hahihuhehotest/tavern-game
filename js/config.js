// ===== このファイルについて =====
// ゲームの「仕組みの設定」をまとめたファイル。
// 項目の値の一覧、画面に出す言葉、セリフなどが入っている。
// 数字だけの設定（最初の所持金など）は、data/settings.json で変えられる。
// （ここに書いてある数字は、settings.json がないときの標準値）

const GAME_VERSION = "0.32";

// セーブデータの形式のバージョン（形式を変えたときに上げる）
// 2：能力の判明を2段階（段階名→正確な数字）にした（2026-12-11）。
//    旧セーブ（1）の能力の判明段階は、読み込み時に
//    旧2（狭めた範囲）→新1（段階名）、旧3（正確値）→新2 に読み替える
const STATE_VERSION = 2;

// セーブデータの保存先
const SAVE_STORAGE_KEY = "tavernGame_save_v1";

// ===== data/settings.json で変えられる数字（標準値） =====
let INITIAL_MONEY = 1000;
let INITIAL_REPUTATION = 0;

// 朝の行動を選んだときの、仮の効果
let MORNING_BONUS_MONEY = 100;
let MORNING_BONUS_REPUTATION = 1;

// ===== 増築 =====
// 増築は4段階。評判がしきい値以上で、費用を払えば増築できる。
// 効果は2つ：メニュー料理・出せる飲み物の種類数と、一般客の収容上限（キャパ）。
// 数字はすべて【仮置き】（料理の品数は2026-12-16のメニュー方式で
// 初期2品→最終5品に変更。あとで調整する）。
// 段階0が初期状態で、段階が1つ上がるごとに次の行の内容になる。
//   dishSlots：営業準備で選べるメニュー料理（冒険者・一般客共通）の種類数
//   drinkSlots：営業準備で選んで出せる飲み物の種類数
//   capacity：一般客の収容上限
//   requiredReputation / cost：その段階へ増築するのに必要な評判と費用
//     （段階0は初期状態なので、どちらも0）
// 飲み物枠は2026-12-16の飲み物再設計で初期2枠→最終4枠に変更【仮置き】
// 増築の評判条件は2026-12-17に2倍へ引き上げ【仮置き】
// （依頼斡旋フェイズ分離で評判の伸びが速くなったため。費用は据え置き。
//   周回引き継ぎで開始評判や伸びを上げる設計とセットの想定）
const EXPANSION_STAGES = [
  { dishSlots: 2, drinkSlots: 2, capacity: 30, requiredReputation: 0, cost: 0 },
  { dishSlots: 2, drinkSlots: 3, capacity: 45, requiredReputation: 200, cost: 2000 },
  { dishSlots: 3, drinkSlots: 3, capacity: 70, requiredReputation: 500, cost: 5000 },
  { dishSlots: 4, drinkSlots: 4, capacity: 100, requiredReputation: 900, cost: 12000 },
  { dishSlots: 5, drinkSlots: 4, capacity: 100, requiredReputation: 1400, cost: 25000 },
];

// 一般客の収容上限（キャパ）の一覧（増築の段階と対応させて、EXPANSION_STAGES から作る）
// 係数の目安：評判が平均+4/ターンで伸びると、キャパに届くのは
// 評判240・360・560・800（約60・86・133・186ターン目）のあたり
const GENERAL_CUSTOMER_CAPACITY_LEVELS = EXPANSION_STAGES.map(function (stage) {
  return stage.capacity;
});

// 一般客の最低人数：評判が低くても、毎日0〜この人数の範囲で最低限は来る（序盤の賑わい用）
const GENERAL_CUSTOMER_MIN_FLOOR = 3;

// ===== 冒険者の来店解禁 =====
// 評判がしきい値に達すると、そのランク帯の冒険者が来店・広場の候補・
// 広場の噂話の対象に加わる（2026-12-12 ユーザー決定）。
// E・F・G は最初から対象。固定コア3人（マスターの冒険者）は
// ランクによらず最初から対象（adventurer.js の isAdventurerUnlocked）。
// ランク判定はマスターの初期ランクで行う（ランクアップで対象から
// 外れることはない）。一度解禁したランク帯は、評判が下がっても
// 解禁のまま（state.unlockedRanks に記録する）。
// 解禁の通知（テロップ・ログ）は出さない（2026-12-12 ユーザー指示）。
// しきい値は2026-12-17に2倍へ引き上げ【仮置き】
const RANK_UNLOCK_REPUTATION = { D: 40, C: 100, B: 200 };

// ランク帯の来店解禁に必要な評判を返す
// E以下は0（最初から）。A・Sは生成されずランクアップ到達枠なので、
// Bと同じ扱いにする
function requiredReputationForRank(rank) {
  if (Object.prototype.hasOwnProperty.call(RANK_UNLOCK_REPUTATION, rank)) {
    return RANK_UNLOCK_REPUTATION[rank];
  }
  if (rank === "A" || rank === "S") return RANK_UNLOCK_REPUTATION.B;
  return 0;
}

// 評判から導出される解禁済みランク帯の一覧を返す
function computeUnlockedRanks(rep) {
  return ["B", "C", "D", "E", "F", "G"].filter(function (rank) {
    return rep >= requiredReputationForRank(rank);
  });
}

// 最初から持っている料理（"all" で全部、または ID の一覧）
let INITIAL_OWNED_DISHES = "all";

// 食材・調味料・飲み物の入手経路（2026-12-12 ユーザー決定でマスター増量）
// 各マスター品は acquisition を持ち、route で入手経路が決まる：
//   initial ：最初から持っている（肉・魚・穀物・野菜 各1、調味料2、飲み物3の計9種）
//   market  ：市場の買い物で入手。area と minInfo がある品は、その地方の
//             情報度が minInfo 以上になると市場の品揃えに加わる（地域連動）
//   commerce：商会で買う（価格・解放条件は data/commerce.json。条件なし＝基本品、
//             条件あり＝地域連動品）
//   event   ：地域限定イベント（と商会④）でのみ入手（data/region-events.json）
//   backAlley：裏路地でのみ購入（10の倍数日の朝。怪しい香辛料と飲み物）
//   derivative：派生飲み物。元の飲み物（acquisition.baseId）を一定杯数
//             提供すると商会で買えるようになる（2026-12-16 飲み物100種化）
// 旧 commerceOnly / eventOnly の印は、読み込み時に route から導出する
// （data-loader.js の normalizeAcquisition）

// 旧・商会の「食材を仕入れる」のレア度の範囲（その仕組みは廃止した。
// 商会のレア食材は data/commerce.json の候補リスト＋解放条件に移行。2026-12-07）
// settings.json 側に同名の設定が残っているので、定数自体は残してある
let PURCHASE_MIN_RARITY = 2;
let PURCHASE_MAX_RARITY = 4;

// メニュー料理・出せる飲み物の種類数は、増築の段階で決まる（上の EXPANSION_STAGES）。
// 今の段階で出せる種類数は、tavern.js の
// getDishServeSlots() / getDrinkServeSlots() で引く。

// 料理（または飲み物）の各項目の評価点の平均が、これ以上なら注文する（料理と飲み物は別々に判定）
let ORDER_AVERAGE = 2.5;

// 料理（または飲み物）の平均がこれ以上なら、「好物」と判定する
let FAVORITE_AVERAGE = 3.5;

// 注文した料理（または飲み物）1つにつき、会話で情報が1項目進む。
// 進む段階の数は、普通なら NORMAL、好物なら FAVORITE
// （能力は2段階目で正確な数字まで判明する。性格は1回で確定する）
let STAGE_ADVANCE_NORMAL = 1;
let STAGE_ADVANCE_FAVORITE = 2;

// 能力の判明は2段階（2026-12-11）
//   段階0：未判明（表示「？」）
//   段階1：低／中／高 が判明
//   段階2：正確な数字が判明
const ABILITY_KNOWLEDGE_MAX_STAGE = 2;

// 能力値の段階表示（段階1のときに、数値範囲ではなくこの段階名で見せる）
// 判明文では「中（4〜6）とわかった」のように、段階名と範囲を併記する
const ABILITY_TIERS = [
  { label: "低", min: 1, max: 3 },
  { label: "中", min: 4, max: 6 },
  { label: "高", min: 7, max: 10 }
];

// 冒険者が来店したとき、好みを何項目ぶん話してくれるか（料理か飲み物のどちらかを、合計でこの数だけ）
let HINT_COUNT = 1;

// 好みの会話・能力の会話で、その日の機嫌が「良（good）」の冒険者は、
// 通常の開示に加えて判明がこの数だけ余分に進む【仮置き】
// （進む段階は STAGE_ADVANCE_NORMAL ぶん。好みの会話では判明項目数に換算する）
const TALK_GOOD_MOOD_EXTRA_ADVANCES = 1;

// ===== 冒険者データのファイル =====
// 冒険者のマスターデータは2ファイルに分けてある：
//   adventurers.json      ：本番用マスター（最終的には50人ほどまで増やす）
//   adventurers_test.json ：テスト用の3人（今の冒険者）
// 当面はテスト用がデフォルト。本番ロスターを使うときは、
// この値を "adventurers.json" に変える。
let ADVENTURERS_DATA_FILE = "adventurers_test.json";

// ===== 食材・調味料のファイルの設定 =====
// 食材：ファイル名と、そのファイルの食材が決める「食材の種類」
const INGREDIENT_FILES = [
  { file: "meat", main: "肉" },
  { file: "fish", main: "魚" },
  { file: "grain", main: "穀物" },
  { file: "vegetable", main: "野菜" }
];

// 調味料：ファイル名と、確定させる料理の項目（field）、
// 調味料データの value と料理の値の対応表
const SEASONING_FILES = [
  {
    file: "taste",
    field: "richness",
    label: "濃さ",
    values: {
      heavy: "こってり",
      strong: "濃いめ",
      normal: "普通",
      light: "あっさり"
    }
  },
  {
    file: "cooking",
    field: "cooking",
    label: "調理法",
    values: {
      grill: "焼き物",
      soup: "汁物",
      stew: "煮込み",
      raw: "生"
    }
  },
  {
    file: "style",
    field: "style",
    label: "スタンス",
    values: {
      bold: "豪快",
      refined: "精緻",
      simple: "素朴",
      avant_garde: "前衛的"
    }
  }
];

// 料理名の最後につける、調理法の表記
// 例：大マグロの濃厚醤油焼き ／ 鶏肉の〇〇仕立て
const COOKING_NAME_SUFFIX = {
  "焼き物": "焼き",
  "汁物": "汁",
  "煮込み": "煮込み",
  "生": "仕立て"
};

// ===== 朝の行動の設定 =====
// type：cook（酒場で仕込み）、market（市場）、commerce（商会）、
// plaza（広場）、backAlley（裏路地）、normal（それ以外）
// 毎日選べる行動（不要なものは、その行を消す）
// 「開拓本部に行く」は中身のない行き先だったので削除した（2026-12-09 ユーザー指示）
const MORNING_ACTIONS = [
  { label: "酒場で仕込みをする", type: "cook" },
  { label: "市場に行く", type: "market" },
  { label: "商会に行く", type: "commerce" },
  { label: "広場に行く", type: "plaza" }
];

// 日数が10の倍数の日だけ追加される行動（10日目・20日目・30日目…）
const TEN_DAY_MORNING_ACTIONS = [
  { label: "裏路地に行く", type: "backAlley" }
];

// 裏路地で選べる行動（物の購入のみ。2026-12-12 ユーザー決定）
// 品物は acquisition.route が "backAlley" の香辛料5種・飲み物4種で、
// レア度3〜4の怪しい品だけが並ぶ
const BACK_ALLEY_OPTIONS = [
  {
    id: "seasonings",
    label: "怪しい食材を買う",
    description: "裏路地限定の、癖の強い香辛料を買う"
  },
  {
    id: "drinks",
    label: "怪しい飲み物を買う",
    description: "裏路地限定の、癖の強い飲み物を買う"
  }
];

// 裏路地の価格（レア度ごと）【仮置き】
// 商会の同レア度（r3=500G・r4=900G）より高く設定する
const BACK_ALLEY_PRICE_BY_RARITY = {
  3: 1000,
  4: 2000
};

// 市場で選べる行動
// 「店の宣伝をする」は、お金を払うと数日間、一般客が来やすくなる
// （2026-12-09 ユーザー決定で効果を実装。数値は下の宣伝の設定）
// 「噂話を聞く」は、少しレアな食材・飲み物の入手条件のヒントが聞ける
// （2026-12-09 の朝の再編で広場に置いたものを、同日のユーザー訂正で
//   市場に戻した。冒険者の噂話の方は広場の担当）
const MARKET_OPTIONS = [
  {
    id: "shopping",
    label: "買い物をする",
    description: "食材・調味料・飲み物の新しい種類を1つ入手する"
  },
  {
    id: "rumor",
    label: "噂話を聞く",
    description: "少しレアな食材・飲み物や、地域限定の品の手がかりが聞ける"
  },
  {
    id: "advertise",
    label: "店の宣伝をする",
    description: "お金を払って店を宣伝する（数日間、一般客が来やすくなる）"
  }
];

// ===== 宣伝の設定（数値はすべて仮置き） =====
// 市場の宣伝：お金を払うと、一定期間、一般客が来やすくなる
// （2026-12-09 ユーザー決定。「お金で評判を買う」方式ではなく、
//   一時的に客足を増やす方式にした）
const MARKET_ADVERTISE_COST = 300; // 【仮置き】費用（G）
const MARKET_ADVERTISE_DAYS = 3; // 【仮置き】効果の期間（日。宣伝した当日を含む）
const MARKET_ADVERTISE_MULTIPLIER = 1.5; // 【仮置き】一般客数の倍率（店のキャパ上限は従来どおり効く）

// 広場の宣伝：店のコンセプト（料理の主材）を広めると、その主材が
// 好きな冒険者が来店しやすくなる（2026-12-09 ユーザー案）
const PLAZA_ADVERTISE_COST = 300; // 【仮置き】費用（G。市場の宣伝とは別枠）
const PLAZA_ADVERTISE_DAYS = 5; // 【仮置き】効果の期間（ターン。宣伝した当日を含む）
const PLAZA_ADVERTISE_WEIGHT = 3; // 【仮置き】来客抽選での重み（通常の冒険者は1）
const PLAZA_ADVERTISE_MIN_RATING = 4; // 【仮置き】「その主材が好き」とみなす、主材への好み評価の下限

// 広場で宣伝できるコンセプト（料理の主材の値から1つ選ぶ）
const ADVERTISE_CONCEPTS = ["肉", "魚", "野菜", "穀物"];

// ===== 店の装飾品の設定（数値はすべて仮置き。2026-12-09 ユーザー決定） =====
// 装飾品は店の情報の「装飾品」タブで設置する。マスタは data/decorations.json。
// スロットは5つ。店内②は増築段階2以上、店内③は段階4で解放される。
// アイテムには置ける場所（placeType）があるが、効果は場所に紐づかない
// （調理場の品だけは調理系の効果を持つ）。
// 同じ効果は重ねがけなし：装備中の全装飾品の中で最大のものだけが効く
// （能力+は能力ごとに最大）。
const DECORATION_SLOTS = [
  { key: "entrance", label: "玄関", placeType: "entrance", requiredStage: 0 },
  { key: "interior1", label: "店内①", placeType: "interior", requiredStage: 0 },
  { key: "interior2", label: "店内②", placeType: "interior", requiredStage: 2 },
  { key: "interior3", label: "店内③", placeType: "interior", requiredStage: 4 },
  { key: "kitchen", label: "調理場", placeType: "kitchen", requiredStage: 0 },
];

// 置ける場所の表示名
const DECORATION_PLACE_LABELS = { entrance: "玄関", interior: "店内", kitchen: "調理場" };

// 装飾品の効果の種類（data/decorations.json の effect.kind の候補）
//   visitorConcept   : その主材が好きな冒険者の来客抽選の重み ×value（広場の宣伝とは別枠で乗算）
//   softenBad        : ペアイベントが険悪になったとき value の確率で「普通」に緩和する
//   pairExtraBonus   : ペアイベント良イベントの追加イベント発生率 +value（確率に加算）
//   generalBonus     : 一般客 +value 人（宣伝倍率の前に加算し、最後にキャパで切る）
//   abilityBoost     : 依頼の「解決判定」でのみ、指定能力 +value（受諾判定・表示には効かない）
//   evalBonus        : 料理と飲み物の好み評価の平均に +value
//   talkExtra        : 好みの会話・能力の会話の判明 +value（上機嫌の追加分とは別枠で重なる）
//   infoRegionBonus  : 指定した地方の情報交換の情報量 +value
//   infoBonus        : 情報交換の情報量 +value
//   questRewardBonus : 依頼報酬 +value（割合。解決時の支払いに乗算）
//   moodSave         : 料理・飲み物どちらも注文しなかった冒険者が value の確率で不機嫌にならない
//                      （その日の機嫌判定で1回だけ抽選し、結果はその日中一貫させる）
//   tagChanceBonus   : （調理場）料理生成時の特殊タグ付与率 +value ポイント
//   dishProfitBonus  : （調理場）料理生成時に、その料理の利益 +value（割合。生成時に焼き込む）
const DECORATION_EFFECT_KINDS = [
  "visitorConcept", "softenBad", "pairExtraBonus", "generalBonus",
  "abilityBoost", "evalBonus", "talkExtra", "infoRegionBonus",
  "infoBonus", "questRewardBonus", "moodSave",
  "tagChanceBonus", "dishProfitBonus",
];

// visitorConcept が効く「その主材が好き」の下限（主材への好み評価）【仮置き】
const DECORATION_CONCEPT_MIN_RATING = 4;

// 特殊タグ付与率の上限（装飾品の tagChanceBonus が付いているとき）【仮置き】
// （通常の上限は付けた材料のレア度の積で最大25％。装備時は30％まで引き上げる）
const DECORATION_TAG_CHANCE_CAP = 30;

// fixedTag を持つ調味料（裏路地の怪しい香辛料など）で料理を作ったときの、
// 特殊タグ付与率への加算と上限【仮置き】
// （装飾品の tagChanceBonus とも重なるが、上限はこの値まで）
const SEASONING_FIXED_TAG_CHANCE_BONUS = 10;
const SEASONING_FIXED_TAG_CHANCE_CAP = 40;

// 冒険者の手土産：依頼の達成時（成功・大成功）、友好度×この割合の確率で
// gift 区分の未所持品を1つもらえる【仮置き】
const DECORATION_GIFT_CHANCE_PER_FRIENDSHIP = 0.0015; // 友好度100で15％
const DECORATION_GIFT_CHANCE_MAX = 0.15; // 確率の上限【仮置き】

// 商会で選べる行動（金額を説明に出すので、設定を読み込んだあとに作る）
// 商会の役割（2026-12-07 のユーザー決定）：
//   ① 少しレアな食材が手に入る（候補リスト＋解放条件。data/commerce.json、commerce.js）
//   ② 少しレアな飲み物が手に入る（食材と同じ形）
//   ③ 情報を買える（市場の噂話の上位版）
//   ④ 重要な情報を買える（地域限定イベントの発生条件を満たしていれば、
//      その報酬を直接入手できる。data/region-events.json、region-events.js）
// ①②④は商会画面のリストから買うので、ここの選択肢は③だけ。
// 旧「食材を仕入れる」（ランダムに1つ、市場の役割と重なる）は撤去した。
// 飲み物の仕入れと融資も廃止済み（2026-12-07 の簡素化）。
function getCommerceOptions() {
  return [
    {
      id: "buyInfo",
      label: "情報を買う",
      description: "地方の情報・調査が進む（" + REGION_INFO_BUY_COST + " G）"
    }
  ];
}

// ===== 市場の噂話のセリフ =====
// 市場の噂話：商会の少しレアな食材・飲み物（commerceOnly）の入手条件の
// ヒントを、会話調のセリフで聞ける。条件の種類（data/commerce.json の
// condition.type）ごとにテンプレートを用意し、数値そのものは言わず、
// 「よく知ると」「調べつくすと」「開拓が進むと」のような言い回しにする。
// {name}：品物の名前、{area}：地方名、{place}：場所名
const MARKET_RUMOR_TEXTS = {
  // その地方の情報度を上げる条件
  areaInfo: [
    "{name}って、{area}のことをよく知るようになると、手に入るらしいぞ。",
    "{name}は、{area}の情報通になれば手に入るらしいぞ。"
  ],
  // その地方の場所の調査度を上げる条件
  placeSurvey: [
    "{name}って、{area}の方の{place}で手に入るらしいぞ。",
    "{name}は、{area}の{place}を調べつくすと手に入るらしいぞ。"
  ],
  // 食材は「取れる」言い方にする
  placeSurveyIngredient: [
    "{name}って、{area}の方の{place}で取れるらしいぞ。",
    "{name}は、{area}の{place}を調べつくせば取れるらしいぞ。"
  ],
  // その地方の開拓度を上げる条件
  development: [
    "{name}って、{area}の開拓が進むと、手に入るらしいぞ。",
    "{name}は、{area}の開拓が進んだ先で手に入るらしいぞ。"
  ]
};

// 市場の噂話で、地域限定イベント（data/region-events.json）のヒントが出る確率【仮置き】
// 商会レア品のヒント候補と限定イベントのヒント候補の両方があるときだけ使う
// （片方しか候補が無ければ、そちらが出る）
const MARKET_RUMOR_REGION_EVENT_CHANCE = 0.5;

// 市場の噂話：地域限定イベントのヒント文（マスターに rumorText が無いときの汎用文）
// 地域・場所だけを言い、発生条件の数字は出さない
// {name}：報酬の名前、{area}：地方名、{place}：場所名
const MARKET_RUMOR_REGION_EVENT_TEXTS = {
  place: [
    "{area}の{place}あたりで、{name}が手に入るらしいぞ。あの辺りをよく知るようになると、見つけられるかもな。",
    "{name}は、{area}の{place}の方で見つかるらしいぞ。"
  ],
  area: [
    "{area}の方で、{name}が手に入るらしいぞ。あの地方をよく知るようになると、見つけられるかもな。",
    "{name}は、{area}のどこかで見つかるらしいぞ。"
  ]
};

// ===== 広場の噂話（冒険者の噂）のセリフ =====
// 広場の噂話：ランダムな冒険者の、まだ分かっていない情報が1つ分かる。
// かつて市場の「世間話」だったものを、2026-12-09 の朝の再編で一度
// 廃止し、同日のユーザー訂正で広場の選択肢として復活させた。
// {n}：冒険者の名前、{t}：話題（例：あっさりした料理）
// 好みの評価ごとに、言い回しを複数用意して、ランダムに選ぶ
const GOSSIP_PREFERENCE_TEXTS = {
  love: [
    "{n}は{t}が大好物らしいぜ。",
    "{n}は{t}に目がないと聞いたぞ。"
  ],
  like: [
    "{n}は{t}が好きと聞いたぞ。",
    "{n}は{t}が好みらしいな。"
  ],
  neutral: [
    "{n}は{t}には、こだわりがないらしい。"
  ],
  dislike: [
    "{n}は{t}があまり好きじゃないらしいぜ。"
  ],
  hate: [
    "{n}は{t}が大の苦手だと聞いたぞ。",
    "{n}の前で{t}の話はしないほうがいいぜ。"
  ]
};

// 噂話の話題の言い方（ここにない値は、値の名前をそのまま使う）
const GOSSIP_TOPIC_TEXTS = {
  dish: {
    richness: {
      "こってり": "こってりした料理",
      "濃いめ": "濃いめの味の料理",
      "普通": "普通の濃さの料理",
      "あっさり": "あっさりした料理"
    },
    cooking: {
      "焼き物": "焼き物",
      "汁物": "汁物",
      "煮込み": "煮込み料理",
      "生": "生の料理"
    },
    style: {
      "豪快": "豪快な料理",
      "精緻": "精緻な料理",
      "素朴": "素朴な料理",
      "前衛的": "前衛的な料理"
    }
  },
  drink: {
    type: {
      "麦": "麦の飲み物",
      "米": "米の飲み物",
      "果実": "果実の飲み物",
      "その他": "変わり種の飲み物"
    },
    alcohol: {
      1: "アルコールの入っていない飲み物",
      2: "軽い飲み物",
      3: "ほどほどの強さの飲み物",
      4: "強い飲み物",
      5: "とても強い飲み物"
    },
    smell: {
      1: "香りの軽い飲み物",
      2: "香りの控えめな飲み物",
      3: "香りのしっかりした飲み物",
      4: "香りの濃い飲み物"
    },
    mouthfeel: {
      1: "口当たりの軽い飲み物",
      2: "口当たりのやわらかい飲み物",
      3: "口当たりのしっかりした飲み物",
      4: "口当たりの重い飲み物"
    }
  }
};

// 噂話で、能力が分かるときのセリフ（値が高い high、ふつう mid、低い low）
const GOSSIP_ABILITY_TEXTS = {
  stamina: {
    high: "{n}は、なかなかへこたれないタフな奴だぜ。",
    mid: "{n}の体力は、人並みってところだな。",
    low: "{n}は、すぐに息が上がっちまうらしい。"
  },
  magic: {
    high: "{n}は、物覚えが早いと評判だぞ。",
    mid: "{n}の洞察は、人並みだな。",
    low: "{n}は、難しい話は苦手らしいぜ。"
  },
  speed: {
    high: "{n}の動きは俊敏だったぞ。",
    mid: "{n}の足は、普通ってところだな。",
    low: "{n}は、動きがのんびりしてるな。"
  },
  experience: {
    high: "{n}は、場数を踏んだ手練れだぜ。",
    mid: "{n}は、そこそこ経験を積んでるな。",
    low: "{n}は、まだまだこれからの奴だな。"
  }
};

// 噂話で、性格が分かるときのセリフ
const GOSSIP_PERSONALITY_TEXTS = {
  bravery: {
    brave: "{n}は、怖いもの知らずの勇敢な奴だ。",
    normal: "{n}は、勇敢でも臆病でもない、普通の奴だな。",
    cautious: "{n}は、石橋を叩いて渡る慎重派だぜ。"
  },
  judgment: {
    intuition: "{n}は、直感でパッと決めるタイプだな。",
    normal: "{n}の判断は、普通ってところだ。",
    deliberation: "{n}は、じっくり考え込んでから動くタイプだぜ。"
  }
};

// ===== 好みの評価の設定 =====
// 評価点（冒険者データ adventurers.json には、この数字を書く）
// 大好き5、好き4、普通3、嫌い-1、大嫌い-2
// 0 は飲み物の数値項目（度数・香り・口当たり）で理想値から3以上離れたときの評価
const VALID_RATINGS = [5, 4, 3, 0, -1, -2];

const RATING_LABELS = {
  "5": "大好き",
  "4": "好き",
  "3": "普通",
  "0": "普通",
  "-1": "嫌い",
  "-2": "大嫌い"
};

// セリフの種類を分けるための区分
const RATING_TIERS = {
  "5": "love",
  "4": "like",
  "3": "neutral",
  "0": "neutral",
  "-1": "dislike",
  "-2": "hate"
};

// 好みに関するセリフ（各区分に複数用意して、ランダムに選ぶ）
// {s}：話題にする項目（食材は食材の名前、それ以外は「この濃さ」のような言い方）
// {eat}：料理なら「食べる」、飲み物なら「飲む」
// ate：その料理（飲み物）を注文した場合 ／ skip：注文しなかった場合
const HINT_TEXTS = {
  ate: {
    love: [
      "{s}は大好きなんだ。",
      "{s}は大のお気に入りなんだ。"
    ],
    like: [
      "{s}は好きなんだよ。",
      "{s}は好みだな。"
    ],
    neutral: [
      "{s}は、まあ普通かな。",
      "{s}に特にこだわりはないな。"
    ],
    dislike: [
      "{eat}けど、{s}はあまり好みじゃないな。"
    ],
    hate: [
      "{eat}けど、{s}は大の苦手なんだ…。"
    ]
  },
  skip: {
    love: [
      "{s}は大好きなんだが…今回はやめておく。"
    ],
    like: [
      "{s}は好きなんだが…今回はやめておく。"
    ],
    neutral: [
      "{s}は悪くないんだが…今回はやめておく。"
    ],
    dislike: [
      "{s}は苦手だ。今回はやめておく。"
    ],
    hate: [
      "{s}は大嫌いだ。今回はやめておく。",
      "{s}だけは勘弁してくれ。今回はやめておく。"
    ]
  }
};

// 口調ごとの好みのセリフ（HINT_TEXTS と同じ形・同じプレースホルダ）
// 性格の口調（豪快／冷静／穏やか）で言い回しを変える。
// ここに無い区分（モード×評価）は、HINT_TEXTS の標準セリフを使う。
// {fp}：冒険者の一人称
const HINT_TEXTS_BY_TONE = {
  "豪快": {
    ate: {
      love: [
        "{s}は大好きなんだ！こういうのがたまらん！",
        "{s}は{fp}のドストライクだ！文句なしだ！"
      ],
      like: [
        "{s}は好きだな！{fp}の好みに合う！",
        "{s}はいいな。{fp}はこういうのが好きなんだ。"
      ],
      hate: [
        "{eat}けど、{s}は{fp}の苦手なんだ…勘弁してくれ。"
      ]
    },
    skip: {
      love: [
        "{s}は大好きなんだが…今回はやめておく。{fp}にも事情があるんだ。"
      ],
      hate: [
        "{s}は大嫌いだ。{fp}はパスだ。今回はやめておく。"
      ]
    }
  },
  "冷静": {
    ate: {
      love: [
        "{s}は大好きです。{fp}の好みに、よく合っています。",
        "{s}は好みです。静かに味わいたいくらいには。"
      ],
      like: [
        "{s}は好きです。落ち着いて楽しめます。",
        "{s}は好みですね。{fp}には合っています。"
      ],
      hate: [
        "{eat}けれど、{s}は苦手です。{fp}には合いません。"
      ]
    },
    skip: {
      love: [
        "{s}は大好きですが…今回は控えておきます。"
      ],
      hate: [
        "{s}は大嫌いです。今回はやめておきます。{fp}の口には合いません。"
      ]
    }
  },
  "穏やか": {
    ate: {
      love: [
        "{s}は大好きなんだ。{fp}、こういうの大好きでね。",
        "{s}は大のお気に入りだよ。うれしいな。"
      ],
      like: [
        "{s}は好きだよ。{fp}の好みに合うな。",
        "{s}は好みだな。おいしいね。"
      ],
      hate: [
        "{eat}けど、{s}は{fp}の苦手なんだ…ごめんね。"
      ]
    },
    skip: {
      love: [
        "{s}は大好きなんだけど…今回はやめておくね。"
      ],
      hate: [
        "{s}は大嫌いなんだ。今回はやめておくね。"
      ]
    }
  }
};

// 特殊な好み（特殊タグ）が判明するときのセリフ
// {tag}：特殊タグ、{fp}：冒険者の一人称
// 口調ごとの言い回しが無い場合は、標準の言い回しを使う
const SPECIAL_REVEAL_TEXTS = {
  love: "「{tag}」な味は大好きなんだ。",
  hate: "「{tag}」な味は苦手なんだ…。"
};

const SPECIAL_REVEAL_TEXTS_BY_TONE = {
  "豪快": {
    love: ["「{tag}」な味は{fp}の大好物だ！最高だな！"],
    hate: ["「{tag}」な味は{fp}の苦手なんだ…勘弁してくれ。"]
  },
  "冷静": {
    love: ["「{tag}」な味は好みです。{fp}にはよく合います。"],
    hate: ["「{tag}」な味は苦手です。{fp}には合いません。"]
  },
  "穏やか": {
    love: ["「{tag}」な味は{fp}の大好きなんだ。うれしいな。"],
    hate: ["「{tag}」な味は{fp}の苦手なんだ…ごめんね。"]
  }
};

// 雑談のセリフ（口調ごと）。{fp}：冒険者の一人称
// 関係の状態に依存する言い回し（初対面・久しぶり等）は入れない
const CHAT_TEXTS_BY_TONE = {
  "豪快": [
    "いい夜だな！{fp}はこういう日に、うまいものを食ってぐっすり寝るのが一番だと思うんだ！",
    "最近、街道沿いの木に変な鳥が巣を作っててな。通るたびに威嚇してくるんだよ、あれがまた面白くてさ！",
    "旅の途中で見た夕日が忘れられなくてな。ああいう景色を見ると、また歩きたくなるんだ！"
  ],
  "冷静": [
    "この店は落ち着きますね。{fp}は、静かに考えごとができる場所が好きなんです。",
    "地図を眺めていると、まだ行ったことのない場所がたくさんあることに気づきます。少しずつ回っていきたいですね。",
    "装備の手入れは欠かせません。道具を大事にすると、旅先でも落ち着いていられます。"
  ],
  "穏やか": [
    "今日はいい天気だったね。{fp}は、のんびり歩きながら景色を見るのが好きなんだ。",
    "道端に小さな花が咲いていてね。つい足を止めて眺めてしまったよ。",
    "温かい飲み物をゆっくり飲む時間って、なんだかほっとするね。"
  ]
};

// 来店時の反応文のうち、好物だったときの言い回し（口調ごと）
// dishFavorite は料理を食べている様子、favorite は締めの一言。
// ここに無い口調では、標準の言い回し（adventurer.js 側）を使う
const REACTION_TONE_TEXTS = {
  dishFavorite: {
    "豪快": "料理を豪快にかき込んでいる",
    "冷静": "料理を静かに味わっている",
    "穏やか": "料理をおいしそうに頬張っている"
  },
  favorite: {
    "豪快": "大のお気に入りのようだ",
    "冷静": "かなり気に入ったようだ",
    "穏やか": "大のお気に入りのようだ"
  }
};

// {s} に入れる言葉。食材（main）は、出した食材の名前をそのまま言う
const HINT_SUBJECTS = {
  dish: {
    richness: "この濃さ",
    cooking: "この調理法",
    style: "この料理のスタンス"
  },
  drink: {
    type: "この原料の飲み物",
    alcohol: "この度数",
    smell: "この香りの濃さ",
    mouthfeel: "この口当たりの重さ"
  }
};

// 飲み物の度数が「嫌い」「大嫌い」のときだけ使うセリフ
// 好みの値より強すぎる（over）か、物足りない（under）かで言い方が変わる
// （香りと口当たりは強弱の順番がないので、他の項目と同じ言い方をする）
const DRINK_DIRECTION_TEXTS = {
  alcohol: {
    over: {
      ate: {
        dislike: ["{eat}けど、この飲み物は強すぎるな。"],
        hate: ["{eat}けど、こんなに強い飲み物は受け付けないな。"]
      },
      skip: {
        dislike: ["この飲み物は強すぎる。今回はやめておく。"],
        hate: ["こんなに強い飲み物はごめんだ。今回はやめておく。"]
      }
    },
    under: {
      ate: {
        dislike: ["{eat}けど、この飲み物は少し物足りないな。"],
        hate: ["{eat}けど、こんなに薄いんじゃ飲みごたえがないな。"]
      },
      skip: {
        dislike: ["この飲み物は物足りないな。今回はやめておく。"],
        hate: ["こんなに薄い飲み物では話にならない。今回はやめておく。"]
      }
    }
  }
};

// 飲み物の度数は1〜5の数値（2026-12-16 再設計）。「強すぎる／物足りない」は
// 理想値との差で判定する（adventurer.js の getDrinkDirection）

// ===== 冒険者の項目 =====
// 能力の項目
// key は冒険者データ（adventurers.json）の名前、label は画面に出す名前
// （「洞察」の key は、データを変えなくて済むよう、以前のまま magic にしてある）
const abilityFields = [
  { key: "stamina", label: "体力" },
  { key: "magic", label: "洞察" },
  { key: "speed", label: "速さ" },
  { key: "experience", label: "経験" }
];

const personalityFields = [
  {
    key: "bravery",
    label: "勇敢さ",
    values: {
      brave: "勇敢",
      normal: "普通",
      cautious: "慎重"
    }
  },
  {
    key: "judgment",
    label: "判断傾向",
    values: {
      intuition: "直感",
      normal: "普通",
      deliberation: "熟考"
    }
  }
];

const validRanks = ["S", "A", "B", "C", "D", "E", "F", "G"];
const validBravery = ["brave", "normal", "cautious"];
const validJudgment = ["intuition", "normal", "deliberation"];

// ===== 料理・飲み物の項目と値 =====
// 料理の値の一覧
// main：食材、richness：濃さ、cooking：調理法、style：スタンス
const validDishValues = {
  main: ["肉", "魚", "穀物", "野菜"],
  richness: ["こってり", "濃いめ", "普通", "あっさり"],
  cooking: ["焼き物", "汁物", "煮込み", "生"],
  style: ["豪快", "精緻", "素朴", "前衛的"]
};

const dishFieldLabels = {
  main: "食材",
  richness: "濃さ",
  cooking: "調理法",
  style: "スタンス"
};

// 料理の新パラメータ（2026-12-15 追加、2026-12-16から足切り判定に使用。料理側の固定値で、
// 冒険者の好みではない。生成時にランダムで決まる）
// どれも1〜3：quantity（量。3が一番多い）／temperature（温度。1が冷たい、3が熱々）／
// popularity（大衆向け度。3が一番大衆向け）／
// priceBand（価格帯。1が安い、3が高い。2026-12-16に提供スピードと置き換え。
//   レアリティ・利益とは相関させず、ランダムに決める）
const DISH_PARAM_KEYS = ["quantity", "temperature", "popularity", "priceBand"];

const dishParamLabels = {
  quantity: "量",
  temperature: "温度",
  popularity: "大衆向け度",
  priceBand: "価格帯"
};

// 大衆向け度の抽選の重み【仮置き】
// 値段（レアリティ由来）と反比例の傾向にする：レアリティが高いほど
// 大衆向け度が低くなりやすい（完全固定ではなく傾向）。
// 行はレアリティ1〜5、列は大衆向け度1・2・3の重み
const POPULARITY_WEIGHTS_BY_RARITY = {
  1: [1, 3, 6],
  2: [2, 4, 4],
  3: [3, 4, 3],
  4: [5, 3, 2],
  5: [7, 2, 1]
};

// 飲み物の値の一覧（2026-12-16 再設計）
// type：原料（カテゴリ好み）、alcohol：度数1〜5、
// smell：香りの濃さ1〜4、mouthfeel：口当たりの重さ1〜4（数値項目は
// 冒険者の理想値からの距離で評価する。adventurer.js 参照）
// マスター固定は原料・度数・レア度・大衆向け度。香り・口当たり・温度は
// 入手時にランダムで決まり、所持飲み物ごとに保存される（state.js）
const validDrinkValues = {
  type: ["麦", "米", "果実", "その他"],
  alcohol: [1, 2, 3, 4, 5],
  smell: [1, 2, 3, 4],
  mouthfeel: [1, 2, 3, 4]
};

const drinkFieldLabels = {
  type: "原料",
  alcohol: "度数",
  smell: "香り",
  mouthfeel: "口当たり"
};

// 飲み物の数値好み項目（理想値を持つ項目）と、その理想値の抽選の重み【仮置き】
// 度数は供給分布に寄せ、ノンアル派（理想1）が不利にならないようにする
// （試算メモ drink-rework-sim-2026-12-16.md）
const DRINK_NUMERIC_PREF_KEYS = ["alcohol", "smell", "mouthfeel"];
const DRINK_IDEAL_WEIGHTS = {
  alcohol: [10, 25, 30, 20, 15],
  smell: [25, 25, 25, 25],
  mouthfeel: [25, 25, 25, 25]
};

// 数値項目の距離→評価点【仮置き】（差0／1／2／3以上。和らげた数値）
const DRINK_DISTANCE_RATINGS = [5, 4, 3, 0];

// 飲み物の入手時ランダム項目の範囲（香り・口当たりは1〜4、温度は1〜3）
const DRINK_INSTANCE_PARAM_RANGES = {
  smell: [1, 4],
  mouthfeel: [1, 4],
  temperature: [1, 3]
};

const drinkParamLabels = {
  alcohol: "度数",
  temperature: "温度",
  rarity: "レア度",
  popularity: "大衆向け度"
};

// 好みの対象（料理と飲み物）
// storeKey：調査状況を保存する名前、heading：冒険者の情報の見出し、prefix：判明メッセージの前につける言葉
// tableLabels：好みの表の行の名前（スマホの幅に収まるよう短くしてある）
const PREF_CATEGORIES = {
  dish: {
    storeKey: "foodPref",
    values: validDishValues,
    labels: dishFieldLabels,
    tableLabels: {
      main: "食材",
      richness: "濃さ",
      cooking: "調理法",
      style: "スタンス"
    },
    heading: "料理の好み",
    prefix: ""
  },
  drink: {
    storeKey: "drinkPref",
    values: validDrinkValues,
    labels: drinkFieldLabels,
    tableLabels: {
      type: "原料",
      alcohol: "度数",
      smell: "香り",
      mouthfeel: "口当たり"
    },
    heading: "飲み物の好み",
    prefix: "飲み物の"
  }
};

const PREF_CATEGORY_NAMES = ["dish", "drink"];

// ===== 依頼の設定 =====
// 計算式（ランク算出・報酬）は「酒場ゲーム8」で決まったもの。
// まだ決まっていなかった数値（その日の依頼の件数、竜の出現条件など）は仮置きで、
// あとから調整する前提。

// その日に提示される依頼の件数【仮置き】
// 依頼の在庫管理は廃止し、毎日この件数が新しく届く（2026-12-17 ユーザー決定）。
// 受け手がいなかった依頼は翌日に消え、新しい依頼に入れ替わる。
const QUEST_DAILY_COUNT = 5;

// 低ランクの依頼の保証【仮置き】
// その日の依頼の中に、次のランクの依頼を最低1件ずつ混ぜる。
// 届く依頼のランクが偏ると、ランクの低い冒険者が受けられる依頼が無くなるため。
const QUEST_GUARANTEED_RANKS = ["F", "G"];

// 保証用の依頼を作るときの、作り直しの上限回数【仮置き】
const QUEST_GUARANTEED_RANK_RETRIES = 50;

// 竜を対象にする依頼の出現条件は、評判ではなく「その地方の情報度」で
// 縛ることにした（2026-12-05 のユーザー決定）。
// QUEST_DRAGON_MIN_REPUTATION は旧仕様の名残として経緯を残すだけで、もう使わない。
const QUEST_DRAGON_MIN_REPUTATION = 10;

// 竜を対象にする依頼は、その地方の情報度がこれ以上でないと出現しない【仮置き】
const DRAGON_QUEST_MIN_AREA_INFO = 50;

// 届く依頼のランク上限【仮置き】
// 上限は「評判による上限」と「その地方の開拓度による上限」の低い方で決まる。
// 評判が高くても、その地域の調査が進んでいなければ危険な依頼は来ないし、
// 地域の調査が進んでいても、評判が低い店に格の高い依頼は頼まれない。
// 評判側のしきい値は2026-12-17に2倍へ引き上げ【仮置き】（開拓度側は据え置き）
const QUEST_RANK_CAP_BY_REPUTATION = [
  { min: 0, rank: "F" },
  { min: 30, rank: "E" },
  { min: 80, rank: "D" },
  { min: 160, rank: "C" },
  { min: 280, rank: "B" },
  { min: 440, rank: "A" },
  { min: 700, rank: "S" },
];
const QUEST_RANK_CAP_BY_DEVELOPMENT = [
  { min: 0, rank: "F" },
  { min: 10, rank: "E" },
  { min: 25, rank: "D" },
  { min: 40, rank: "C" },
  { min: 60, rank: "B" },
  { min: 80, rank: "A" },
  { min: 95, rank: "S" },
];

// 上限を超えた依頼を作り直す回数の上限【仮置き】
// 超えた分は捨てて作り直し、上限まで繰り返しても上限以下にならなければ
// 安全な低ランク依頼（ランクF）で代える。
const QUEST_RANK_CAP_RETRIES = 50;

// 依頼の分類と出現割合（rate の合計が 100 になるようにする）
const QUEST_CATEGORY_RATES = [
  { category: "討伐", rate: 20 },
  { category: "採取", rate: 30 },
  { category: "調査", rate: 30 },
  { category: "研究", rate: 20 }
];

// 依頼人の補正（報酬計算の α に加える値）
const QUEST_CLIENT_BONUS = {
  "村人": 0,
  "村長": 5,
  "有力者": 5,
  "商人": 10,
  "大商人": 15,
  "領主": 20,
  "国": 20
};

// 依頼ランクの係数（報酬計算に使う）
const QUEST_RANK_COEFFICIENTS = {
  G: 1,
  F: 2,
  E: 3,
  D: 4,
  C: 5,
  B: 6,
  A: 7,
  S: 8
};

// ===== 依頼の紹介・受諾判定の設定（「⑭ 依頼の紹介・受諾判定」）=====
// 受諾ラインと判定の配点は「⑭」で決まったもの。
// Notion で決まっていなかった数値（能力値→ランクの換算、調査度の段階分け）は
// 仮置きで、あとから調整する前提。

// 冒険者の能力値（1〜10）を、能力ランク（S〜G）に直す目安【仮置き】
// 冒険者データの能力値は 1〜8（多くは 2〜7）に集まっているので、
// 7 を C、6 を D とし、上は B・A・S、下は E・F・G に振る。
// min 以上の値なら、その行のランクになる（上から順に見る）
const ABILITY_RANK_THRESHOLDS = [
  { min: 10, rank: "S" },
  { min: 9, rank: "A" },
  { min: 8, rank: "B" },
  { min: 7, rank: "C" },
  { min: 6, rank: "D" },
  { min: 5, rank: "E" },
  { min: 4, rank: "F" },
  { min: 1, rank: "G" }
];

// 依頼の行き先の調査度（0〜100）を、受諾判定で使う4段階に分ける境目【仮置き】
// 高：high 以上／普通：normal 以上／低：low 以上／無：それ未満（= 0）
// （報酬計算では調査度を 0〜10 に直して使うが、受諾判定ではこの4段階で見る）
const QUEST_SURVEY_BANDS = { high: 70, normal: 40, low: 1 };

// 1人の冒険者に、依頼斡旋フェイズで紹介できる回数の上限
// （断られた回数だけを数える。回数を使い切ったら、その日の紹介は終わり）
// 斡旋は対応とは別枠で、全員の対応の後にまとめて行う（2026-12-17）。
const QUEST_INTRO_MAX_ATTEMPTS = 1;

// 受諾ライン（その日の機嫌ごと）。合計ポイントがこれ以上なら受ける
// good：ご機嫌（料理と飲み物の両方が好物）／normal：普通／bad：不機嫌（両方とも注文せず）
const QUEST_ACCEPTANCE_LINES = { good: 3, normal: 4, bad: 5 };

// ===== 依頼の進行（冒険）の設定 =====
// 進行の流れ自体（期間、中間イベントは偶数ターン・最大3回、最終ターンの結果判定、
// 未達成時は道中評価ぶんだけ支払う）は「⑬ 依頼の進行」で決まったもの。
// 成功率の計算式そのものは Notion に無かったので、以下の成功率まわりは【仮置き】で、
// あとから調整する前提。

// 中間イベントが、判定のあるターンに発生する確率【仮置き】
const QUEST_EVENT_CHANCE = 0.5;

// 中間イベントの上限回数（1つの依頼につき）
const QUEST_EVENT_MAX = 3;

// 地域限定イベント（data/region-events.json）の抽選の重み【仮置き】
// 中間イベントが発生したとき、通常イベント（重み NORMAL）に対して、
// 条件を満たした限定イベント1件ごとに重み EVENT で抽選する。
// 限定1件なら 10/(1+10) ≒ 91％で限定イベントになる（通常の10倍の重み）。
// 確実にはしない（運が悪いと遭遇できないことがあり、商会④の救済に意味が残る）
const REGION_EVENT_NORMAL_WEIGHT = 1;
const REGION_EVENT_WEIGHT = 10;

// 商会④「重要な情報を買う」の既定価格【仮置き】（G）
// イベントマスターに price がある場合はそちらを使う
const REGION_EVENT_DEFAULT_PRICE = 1000;

// 中間イベントの結果と、そのときの道中評価（情報値も同じだけ増える）
// rate は割合（合計が 100 になるようにする）
const QUEST_EVENT_OUTCOMES = [
  { result: "great", label: "大成功", points: 2, rate: 20 },
  { result: "success", label: "成功", points: 1, rate: 50 },
  { result: "none", label: "成果なし", points: 0, rate: 30 }
];

// 最終結果の成功率（％）【仮置き】
//   基本値 ＋（冒険者ランクが依頼ランクより上の段数 × PER_RANK_STEP）
//         ＋（推奨能力と1段差以内だった項目数 × PER_ABILITY_MATCH）
// を、MIN〜MAX の範囲に収める
const QUEST_SUCCESS_BASE_CHANCE = 60;
const QUEST_SUCCESS_PER_RANK_STEP = 10;
const QUEST_SUCCESS_PER_ABILITY_MATCH = 5;
const QUEST_SUCCESS_MIN_CHANCE = 5;
const QUEST_SUCCESS_MAX_CHANCE = 95;

// 大成功になるのは、成功判定の乱数が「成功率 × この割合」未満のとき【仮置き】
const QUEST_GREAT_CHANCE_RATIO = 0.25;

// 道中評価型の依頼は、成功したうえで道中評価がこれ以上なら大成功に格上げする【仮置き】
const QUEST_ROAD_GREAT_THRESHOLD = 4;

// 道中評価 1 点あたりの追加報酬（G）。Notion でも「仮に1点=100G」とされていた値
const QUEST_ROAD_POINT_GOLD = 100;

// 冒険者ランクの上昇：今のランクと同じランクの依頼を、この回数成功すると1段上がる
// （「冒険者」の決定事項。ランクダウンはなし）
const QUEST_RANK_UP_SUCCESSES = 3;

// クエスト達成で上がる店の評判（依頼ランクごと）【仮置き】
// 成功でこの値、大成功で QUEST_GREAT_REPUTATION_MULTIPLIER 倍（端数切り上げ）。
// 未達成では評判は変わらない
const QUEST_REPUTATION_BY_RANK = {
  G: 1,
  F: 2,
  E: 3,
  D: 4,
  C: 5,
  B: 6,
  A: 7,
  S: 8
};

// 大成功時の評判上昇の倍率【仮置き】（端数は切り上げ）
const QUEST_GREAT_REPUTATION_MULTIPLIER = 1.5;

// ===== 料理のレア度と特殊タグの設定 =====

// 冒険者ランクごとに、その冒険者が食べる料理のレア度の下限
// 今のランク（ランクアップ後を含む。getAdventurerRank で見る）で判定する。
// 0 は制限なし。E・F・G は制限なし、C・D はレア度2以上、A・B は3以上、S は4以上。
// 飲み物には適用しない。一般客にも適用しない。
const DISH_MIN_RARITY_BY_RANK = {
  S: 4,
  A: 3,
  B: 3,
  C: 2,
  D: 2,
  E: 0,
  F: 0,
  G: 0
};

// 料理につく特殊タグの一覧（マスター的にここで管理する）
// 特殊タグは料理の4項目（主食・味付け・調理法・雰囲気）では表せない軸とする。
// 作った料理には、食材レア度×調味料レア度（％）の確率で、タグが1つ付く。
// fixedTag を持つ調味料を使うと付与率が上がる（上の設定）。
// タグが付くとき、食材に fixedTag があればそれを優先し、なければ
// 調味料の fixedTag、それもなければランダムに1つ選ぶ。
// 冒険者には特殊な好み（大好き／苦手なタグ）があり、一致すると判定に強く効く。
const SPECIAL_TAGS = [
  "激辛",
  "珍味",
  "スパイシー",
  "酸味",
  "甘み",
  "香草",
  "焦げ",
  "山盛",
  "滋養",
  "天然物"
];

// ===== 店主への依頼の設定 =====
// 斡旋する依頼（quests.js）とは別枠で、店主（プレイヤー）に
// 「〇〇という料理を作ってほしい」と頼まれる依頼。仕組みは requests.js。
// 毎ターン、所持している高レアの食材・調味料の中からランダムに1つ選んで、
// 「その品を使った料理」を求める依頼が確率で届く（新しい食材を使う動機づけ）。
// 条件に合う料理がメニューとして出された日、または冒険者が食べて
// くれた日に、依頼達成になる（出した料理そのものは消費されない）。
// 数値はどれも【仮置き】で、あとから調整する前提。

// 同時に抱えられる店主への依頼の上限【仮置き】
const REQUEST_MAX_ACTIVE = 3;

// 依頼の期限（届いてから何日ぶん残るか）【仮置き】
const REQUEST_DEADLINE_DAYS = 5;

// 依頼が発生する確率（1日に1回だけ、営業準備へ進むときに判定）【仮置き】
const REQUEST_CHANCE = 0.15;

// 依頼の対象になる品のレア度の下限（所持している食材・調味料から選ぶ）【仮置き】
const REQUEST_TARGET_MIN_RARITY = 3;

// 条件に付く指定項目の数（評判が高いほど増える）【仮置き】
// 評判が minReputation 以上なら count 項目（上から順に判定する）
// しきい値は2026-12-17に2倍へ引き上げ【仮置き】
const REQUEST_FIELD_COUNT_BY_REPUTATION = [
  { minReputation: 300, count: 3 },
  { minReputation: 100, count: 2 },
  { minReputation: 0, count: 1 }
];

// 報酬【仮置き】：基本 ＋（対象品のレア度 × PER_RARITY）
//                  ＋（指定項目の数 × PER_FIELD）
// 達成すると、評判も REPUTATION だけ上がる。
const REQUEST_REWARD_BASE = 100;
const REQUEST_REWARD_PER_RARITY = 50;
const REQUEST_REWARD_PER_FIELD = 50;
const REQUEST_REWARD_REPUTATION = 1;

// 依頼人の名前の候補【仮置き】
const REQUEST_NPC_NAMES = [
  "村の長老",
  "町のお針子",
  "旅の商人",
  "領主の使い",
  "宿屋の主人",
  "市場のおばさん"
];

// ===== 来店の抽選と、冒険者同士の出来事の設定 =====
// 来店は1日 VISITORS_PER_DAY 人までの抽選（来られる冒険者が少ない日は全員来る）。
// 冒険者同士の出来事（pair-events.js）：その日の来店者から2人を抽選し、
// 2人の「16項目」（種族・ランク・能力4種・志向2種・料理の好み4種・飲み物の好み4種）
// から PAIR_DRAW_COUNT 項目を抽選して、一致度と機嫌で友好か険悪かを判定する。
// 数値はどれも【仮置き】で、あとから調整する前提。

// 1日に来店する冒険者の人数（抽選の上限）【仮置き】
const VISITORS_PER_DAY = 3;

// 料理・飲み物の好みの項目で「大好き同士」とみなす評価点の下限【仮置き】
// （2人とも、その項目で一番好きな値が同じで、評価点がこれ以上なら一致）
const PAIR_FAVORITE_MIN_RATING = 4;

// 判定に使う比較項目の抽選数【仮置き】
// （2026-12-08：5項目では険悪（合計1点以下）が高確率で出たため、6項目に増やした。
//   さらに同日、分布調整のためユーザー決定で「候補A」を採用：
//   機嫌補正は「どちらか一方でも機嫌が良ければ +1、それ以外は 0」（マイナス補正なし）、
//   区分は合計4点以上＝良イベント、2〜3点＝普通（挨拶のみ）、1点以下＝険悪。
//   シミュレーション（2万ペア、機嫌等確率）：良23.7%／普通56.7%／険悪19.7%）
const PAIR_DRAW_COUNT = 6;

// 一般客が料理・飲み物を注文する確率【仮置き】
// 料理・飲み物それぞれ独立に、この確率で注文する（注文しなければ売れない）
const GENERAL_CUSTOMER_ORDER_CHANCE = 0.7;

// 冒険者同士の出来事で雰囲気が悪い日（合計1点以下）は、
// 一般客の注文確率がここまで下がる【仮置き】
const GENERAL_CUSTOMER_ORDER_CHANCE_DOWN = 0.5;

// 良イベントで「一般客の売上増加」に相当する効果が選ばれた日は、金額の倍率ではなく、
// 一般客が料理・飲み物それぞれを2回判定する（各回 GENERAL_CUSTOMER_ORDER_CHANCE。
// 2回とも当たれば2つ注文する）。以前の金額倍率（×0.5／×1.5）は廃止した。
// ただし料理はメニュー料理ごとに判定し、
// 複数通っても売り上げの高い1品だけを採用する（2品は食べない）。

// 一般客がメニュー料理を注文する確率【仮置き】
// 料理の大衆向け度（popularity 1〜3）で決まる。2のときが従来の70％。
// 険悪な日は GENERAL_CUSTOMER_ORDER_CHANCE_DOWN が上限になる
const GENERAL_CUSTOMER_DISH_CHANCE_BY_POPULARITY = {
  1: 0.5,
  2: 0.7,
  3: 0.85
};

// ===== 冒険者の足切り判定（2026-12-16 メニュー方式）=====
// 冒険者はメニュー料理の中から食べるものを自分で選ぶが、その前に
// 料理の新パラメータ（量・温度・大衆向け度・価格帯）による足切りがある。
// 足切り項目は冒険者ごとにランダムで選び、量・温度・大衆向け度の条件は
// 「その項目が DISH_CUTOFF_MIN_VALUE 以上」。価格帯だけ向きがあり、
// 「安く済ませたい」は価格帯 DISH_CUTOFF_MIN_VALUE 以下、
// 「奮発したい」は価格帯 DISH_CUTOFF_MIN_VALUE 以上。
// 足切りをすべて通った料理の中から、好み評価平均が一番高いものを選ぶ
// （平均の判定は従来どおり）。
// 足切り項目数は評判で段階的に増える【仮置き】
// （minReputation 以上で、その行の count 項目。準備期間として
//   評判200までは足切りなし。しきい値は2026-12-17に2倍へ引き上げ）
const DISH_CUTOFF_COUNT_BY_REPUTATION = [
  { minReputation: 500, count: 2 },
  { minReputation: 200, count: 1 },
  { minReputation: 0, count: 0 }
];

// 足切りの条件値（量・温度・大衆向け度はこの値以上、
// 価格帯は向きに応じてこの値以下／以上の料理だけが候補になる）【仮置き】
const DISH_CUTOFF_MIN_VALUE = 2;

// 価格帯の足切りが「安く済ませたい」（価格帯2以下）になる確率【仮置き】
// ランクで寄せる：低ランクは安い方寄り、高ランクは奮発したい方寄り、
// 中間（D）は半々。キーは冒険者のランク
const DISH_PRICE_CUTOFF_CHEAP_CHANCE_BY_RANK = {
  G: 0.8,
  F: 0.8,
  E: 0.8,
  D: 0.5,
  C: 0.2,
  B: 0.2,
  A: 0.2,
  S: 0.2
};

// 飲み物の足切り（2026-12-16 飲み物再設計）
// 項目は度数・温度・レア度・大衆向け度の4つ。条件は
//   度数：向きあり（「強いのがいい」は3以上、「弱いのがいい」は2以下）
//   温度・大衆向け度：2以上、レア度：3以上
// 項目数は料理より1段階遅らせる【仮置き】（日次評判①が落ちすぎないため）
//   評判500未満0項目、500〜899で1項目、900以上で2項目
//   （しきい値は2026-12-17に2倍へ引き上げ）
const DRINK_CUTOFF_COUNT_BY_REPUTATION = [
  { minReputation: 900, count: 2 },
  { minReputation: 500, count: 1 },
  { minReputation: 0, count: 0 }
];

const DRINK_CUTOFF_PARAM_KEYS = ["alcohol", "temperature", "rarity", "popularity"];

// 度数の足切りが「弱いのがいい」（度数2以下）になる確率【仮置き】
// 理想度数が低い冒険者ほど弱い方を望む形にする（理想1→0.9、理想5→0.1）
const DRINK_ALCOHOL_CUTOFF_WEAK_CHANCE_BY_IDEAL = {
  1: 0.9,
  2: 0.75,
  3: 0.5,
  4: 0.25,
  5: 0.1
};

// 派生飲み物（2026-12-16 飲み物100種化）
// 元の飲み物を一定杯数提供すると商会で買えるようになる。
// しきい値は元のレア度別【仮置き】、価格は派生のレア度別【仮置き】
const DRINK_DERIVATIVE_SERVE_THRESHOLD_BY_BASE_RARITY = {
  1: 300,
  2: 250,
  3: 200,
  4: 150,
  5: 150
};
const DRINK_DERIVATIVE_PRICE_BY_RARITY = {
  2: 600,
  3: 900,
  4: 1500,
  5: 2500
};

// ===== 日次評判（2026-12-15）=====
// 営業終了時の精算で、次の3条件をそれぞれ満たしたら評判+1（1日最大+3）。
// 険悪な日の半減などはしない（一般客の注文減として②に反映されるため）。
// 既存の評判源（クエスト達成・店主依頼・ペアイベント主効果等）とは別枠。
//
// ① 来店した冒険者の満足度：冒険者ごとに（料理の評価平均＋飲み物の評価平均）÷2 を求め、
//    来店者全員で平均した値がこのしきい値以上【仮置き】
//    （足切りで料理を食べなかった冒険者は料理分0、飲み物を出していない場合は飲み物分0）
const DAILY_REPUTATION_SATISFACTION_THRESHOLD = 3.5;

// ② 一般客の注文件数（料理＋飲み物の品目数）が、一般客の来客数のこの倍率を超えた【仮置き】
const DAILY_REPUTATION_ORDER_RATIO = 1.5;

// ③ 冒険者同士イベントが良イベント（合計4以上）だった
//    （装飾品で険悪→通常に和らいだ日は不成立）

// 追加イベントの発生率：合計点が基準から1点離れるごとに、この割合だけ上がる【仮置き】
//   良イベント側：発生率 ＝（合計点 − 3）× この割合（4点→25%、7点→100%）
//     （2026-12-08 候補Aで良イベントの閾値が4点に上がったため、起点を −2 から −3 に変更）
//   悪いイベント側：発生率 ＝（2 − 合計点）× この割合（1点→25%、−2点→100%）
//   合計の最大は7点（項目6＋機嫌+1）。発生率は100%でキャップする（pair-events.js 側）
const PAIR_ADDITIONAL_CHANCE_PER_POINT = 0.25;

// 追加イベントの金額【仮置き】
//   体力の一致（腕自慢大会）：一般客も巻き込んで、この金額が直接入る
//   料理・飲み物の好みの一致（大盤振る舞い）：奢ってもらって、この金額が入る
//   物を壊されたときの損害：この金額を失う（所持金がこれ未満なら、所持金まで）
const PAIR_STAMINA_EVENT_GOLD = 100;
const PAIR_PREF_EVENT_GOLD = 150;
const PAIR_BREAKAGE_GOLD = 100;

// 店主と冒険者の友好度（state.adventurerFriendship に保存する）は、
// 冒険者ごとに 0〜100（FRIENDSHIP_MAX）で数える。冒険者同士の友好度は管理しない。
// 上がり方は「店主と冒険者の友好度の設定」の節を見ること。

// ===== 店主と冒険者の友好度の設定 =====
// 友好度は、店主（プレイヤー）と冒険者それぞれの間の関係を表す数（0〜100）。
// 料理・飲み物が好物だったとき、会話したとき、依頼を成功させたときに上がる。
// 下がることはない。
// もう1つの軸「好みの判明率」（その冒険者の好みがどれだけ判明しているか、
// 0〜100％）との平均が「関係性」で、情報交換のボーナスに使う
// （getRelationshipScore。requests.js）。

// 友好度の上限
const FRIENDSHIP_MAX = 100;

// 来店時に、好物の料理を出せたときの上昇【仮置き】
const FRIENDSHIP_GAIN_DISH_FAVORITE = 3;

// 来店時に、好物の飲み物を出せたときの上昇【仮置き】
const FRIENDSHIP_GAIN_DRINK_FAVORITE = 3;

// 雑談1回ごとの上昇【仮置き】
// 好みの会話・能力の会話・情報交換では友好度は上がらない
// （料理・飲み物が好物だった分と、雑談の分だけ。2026-12-17 ユーザー決定）
const FRIENDSHIP_GAIN_CHAT = 3;

// 斡旋した依頼の結果ごとの上昇【仮置き】（未達成では上がらない）
const FRIENDSHIP_GAIN_QUEST_SUCCESS = 5;
const FRIENDSHIP_GAIN_QUEST_GREAT = 8;

// 冒険者同士の良イベントで、店主との友好度が上がるときの上昇【仮置き】
const PAIR_FRIENDSHIP_GAIN = 2;

// ===== 地方・情報度・調査度・開拓度の設定（第4段階）=====
// 地方（3×3 の9地方）ごとに、情報度（地方全体の理解度）と
// 調査度（街道・場所6つ・大型モンスター・竜の理解度）を 0〜100 で持ち、
// 開拓度 ＝（情報度＋調査度の合計）÷（要素数×100）×100％ とする。
// 地方の名前（街道・場所・大型モンスター・竜）は data/regions.json がマスター。
// 場所の後半には解放条件がある（同じ地方の他の場所の調査度が一定以上で
// 探索できるようになる）。条件の数値は regions.json 側の unlock に持つ。
// 仕組みは regions.js。数値はどれも【仮置き】で、あとから調整する前提。
// 時間経過による低下はなし。

// 地方の解放（開拓の広がり）【仮置き】
// ゲーム開始時は REGION_START_AREA だけが解放されていて、
// 解放済みの地方に隣り合う（上下左右）地方は、その解放済み地方の
// 開拓度が REGION_UNLOCK_DEVELOPMENT_RATE ％以上になると解放される。
// 解放の判定は regions.js の isAreaUnlocked が、進み具合から導出する。
const REGION_START_AREA = "南東";
const REGION_UNLOCK_DEVELOPMENT_RATE = 50;

// 依頼の解決で、その地方に得られる情報・調査【仮置き】
// （場所は、その地方の探索できる場所のうちランダムな1つに加わる）
const REGION_GAIN_QUEST_GREAT = { info: 3, road: 4, place: 6 };
const REGION_GAIN_QUEST_SUCCESS = { info: 2, road: 3, place: 4 };
const REGION_GAIN_QUEST_FAILED = { info: 1, road: 1, place: 2 };

// 対象が大型モンスター／竜の依頼で、対象ぶんに得られる調査【仮置き】
// 成功・大成功のとき／未達成のとき
const REGION_GAIN_TARGET_SUCCESS = 5;
const REGION_GAIN_TARGET_FAILED = 2;

// 「調査」分類の依頼は、情報度が追加で得られる【仮置き】
const REGION_GAIN_SURVEY_INFO_BONUS = 2;

// 依頼の中間イベントで、その地方に得られる調査【仮置き】
// 街道は中間イベントの道中評価（成果なし0／成功1／大成功2）と同じだけ。
// 場所は成功・大成功のときだけ。対象（大型・竜）は大成功のときだけ。
const REGION_GAIN_EVENT_PLACE = 1;
const REGION_GAIN_EVENT_TARGET = 1;

// 酒場での「情報を交換する」で得られる情報の基本量【仮置き】
// 冒険者の今のランク（ランクアップ後を含む）で決まる。
// 増えるのは情報度・場所（ランダムな1つ）・大型モンスターだけで、
// 竜と街道は増えない。大型モンスターは基本量の半分（切り上げ）。
const REGION_INFO_EXCHANGE_BY_RANK = {
  S: 8,
  A: 6,
  B: 5,
  C: 4,
  D: 3,
  E: 2,
  F: 1,
  G: 1
};

// 情報交換の関係性ボーナス【仮置き】
// 関係性（友好度と好みの判明率の平均。getRelationshipScore）が
// MIN_1 以上で BONUS_1、MIN_2 以上で BONUS_2、MIN_3 以上で BONUS_3 が、
// 基本量に加わる
const REGION_INFO_EXCHANGE_RELATIONSHIP_MIN_1 = 25;
const REGION_INFO_EXCHANGE_RELATIONSHIP_BONUS_1 = 1;
const REGION_INFO_EXCHANGE_RELATIONSHIP_MIN_2 = 50;
const REGION_INFO_EXCHANGE_RELATIONSHIP_BONUS_2 = 2;
const REGION_INFO_EXCHANGE_RELATIONSHIP_MIN_3 = 75;
const REGION_INFO_EXCHANGE_RELATIONSHIP_BONUS_3 = 3;

// 市場の「買い物をする」で聞ける噂話で得られる情報【仮置き】（少なめ）
const REGION_MARKET_RUMOR_GAINS = { info: 1, place: 1 };

// 商会の「情報を買う」【仮置き】
// お金を払って、ランダムな地方の情報・調査が多めに進む。竜も当たれば進む。
const REGION_INFO_BUY_COST = 200;
const REGION_INFO_BUY_GAINS = { info: 4, road: 3, place: 4, large: 3 };
const REGION_INFO_BUY_DRAGON_GAIN = 3;
const REGION_INFO_BUY_DRAGON_CHANCE = 0.4;

// ===== 冒険者の生成の設定 =====
// 新しい周回を始めるときに、その周回用の冒険者名簿を生成する（generation.js）。
// 名簿は「固定コア（今のマスターの冒険者）＋生成 GENERATED_COUNT 人」で、
// セーブ側（state.rosterAdventurers）に持つ。マスターには書き戻さない。
// 数値はどれも【仮置き】で、あとから調整する前提。

// 生成する冒険者の人数【仮置き】
const GENERATED_COUNT = 50;

// 生成する冒険者のランクの内訳（合計が GENERATED_COUNT になるようにする）
// A・S は生成しない（ランクアップで到達する枠）
const GENERATED_RANK_COUNTS = { B: 2, C: 5, D: 10, E: 12, F: 12, G: 9 };

// 生成する冒険者の種族の重み（weight の比率で抽選する）【仮置き】
// もとは 人間44／エルフ28／ドワーフ28。獣人・竜人を加え、
// 竜人は珍しい種族として少なめにしてある
const GENERATED_RACE_WEIGHTS = [
  { race: "人間", weight: 40 },
  { race: "エルフ", weight: 22 },
  { race: "ドワーフ", weight: 22 },
  { race: "獣人", weight: 10 },
  { race: "竜人", weight: 6 }
];

// 能力の生成：まず4能力をそれぞれ ABILITY_BASE_MIN〜ABILITY_BASE_MAX で振り、
// 得意な能力を1つ +2（上限10）、苦手な能力を1つ −2（下限1）する。
// そのあと、合計がランクごとの帯（ABILITY_SUM_BANDS）に収まるよう、
// 一番高い／低い能力を ±1 ずつ調整する
const GENERATED_ABILITY_BASE_MIN = 3;
const GENERATED_ABILITY_BASE_MAX = 8;
const GENERATED_ABILITY_SUM_BANDS = {
  G: { min: 14, max: 18 },
  F: { min: 15, max: 19 },
  E: { min: 16, max: 20 },
  D: { min: 17, max: 21 },
  C: { min: 18, max: 22 },
  B: { min: 19, max: 24 }
};

// 種族の傾向（弱いバイアス）：得意な能力の抽選で、この能力の重みを2倍にする
const GENERATED_RACE_FORTE_ABILITY = {
  "ドワーフ": "stamina",
  "エルフ": "magic"
};

// 生成プール全体の点検：4能力それぞれについて、
// 「POOL_ABILITY_THRESHOLD 以上を持つ生成冒険者が POOL_ABILITY_MIN_COUNT 人以上」
// いるようにする。足りない能力は、その能力がプール内で一番高い冒険者を
// POOL_ABILITY_THRESHOLD まで引き上げて補う（合計の帯より点検を優先する）
const GENERATED_POOL_ABILITY_THRESHOLD = 7;
const GENERATED_POOL_ABILITY_MIN_COUNT = 3;

// 特殊な好み：大好きなタグは SPECIAL_TAGS から必ず1つ。
// 苦手なタグは、この確率で1つ付く（大好きなタグとは別のタグ）
const GENERATED_SPECIAL_HATE_CHANCE = 0.4;

// 一人称の表（種族×性別×口調）
// 値が配列のセルは、その中からランダムに1つ選ぶ
const GENERATED_FIRST_PERSON_TABLE = {
  "人間|male|豪快": "俺",
  "人間|male|冷静": "僕",
  "人間|male|穏やか": ["俺", "僕"],
  "人間|female|豪快": "私",
  "人間|female|冷静": "私",
  "人間|female|穏やか": ["私", "あたし"],
  "エルフ|male|豪快": "僕",
  "エルフ|male|冷静": "私",
  "エルフ|male|穏やか": "僕",
  "エルフ|female|豪快": "私",
  "エルフ|female|冷静": "わたくし",
  "エルフ|female|穏やか": "私",
  "ドワーフ|male|豪快": "おれ",
  "ドワーフ|male|冷静": "わし",
  "ドワーフ|male|穏やか": "わし",
  "ドワーフ|female|豪快": "あたし",
  "ドワーフ|female|冷静": "わし",
  "ドワーフ|female|穏やか": "あたし",
  "獣人|male|豪快": "俺",
  "獣人|male|冷静": "僕",
  "獣人|male|穏やか": ["俺", "僕"],
  "獣人|female|豪快": "あたし",
  "獣人|female|冷静": "私",
  "獣人|female|穏やか": ["私", "あたし"],
  "竜人|male|豪快": "俺",
  "竜人|male|冷静": "私",
  "竜人|male|穏やか": "僕",
  "竜人|female|豪快": "私",
  "竜人|female|冷静": "わたくし",
  "竜人|female|穏やか": "私"
};

// 生成冒険者の第一印象（purpose ごと。ここに無い purpose は default を使う）
const GENERATED_IMPRESSION_TEMPLATES = {
  "討伐依頼": "討伐の話に興味があるようだ。",
  "採取・植物": "採取や植物の話に詳しそうだ。",
  "酒・装備": "飲み物や装備の話をしたそうだ。",
  "default": "何か依頼を探しているようだ。"
};

// 生成冒険者のセリフ（口調ごと × purpose）
// {name}：冒険者の名前、{fp}：一人称
// purpose に対応する文が無い口調では、その口調の default を使う
const GENERATED_DIALOGUE_TEMPLATES = {
  "豪快": {
    "討伐依頼": "{name}「近頃、街道に魔物が出るらしい。討伐依頼があれば{fp}に任せろ。」",
    "採取・植物": "{name}「森の奥に珍しい薬草があるらしい。採取の依頼なら{fp}が行くぞ。」",
    "酒・装備": "{name}「いい飲み物と頑丈な装備が欲しいんだ。鉱石や材料の話があれば{fp}に聞かせてくれ。」",
    "default": "{name}「何か面白い依頼はないか？あれば{fp}に任せろ。」"
  },
  "冷静": {
    "討伐依頼": "{name}「街道に魔物が出ていると聞きました。討伐の依頼があれば、{fp}にお任せください。」",
    "採取・植物": "{name}「森で珍しい薬草を見つけました。採取の依頼があれば、{fp}に教えてください。」",
    "酒・装備": "{name}「良い装備を探しています。材料になる鉱石の話があれば、{fp}に教えてください。」",
    "default": "{name}「何か依頼があれば、{fp}に聞かせてください。」"
  },
  "穏やか": {
    "討伐依頼": "{name}「街道に魔物が出ているんだって。討伐の依頼があれば、{fp}も力になりたいな。」",
    "採取・植物": "{name}「森の奥で珍しい薬草を見つけたの。採取の依頼があれば、ぜひ{fp}に教えてほしいな。」",
    "酒・装備": "{name}「いい飲み物と頑丈な装備が欲しいな。材料になる鉱石の話も、{fp}は歓迎だよ。」",
    "default": "{name}「何か面白い話があれば、{fp}に聞かせてほしいな。」"
  }
};

// ===== 共通の小さな関数 =====

// 配列からランダムに1つ選ぶ
function pickRandom(list) {
  return list[Math.floor(Math.random() * list.length)];
}

// 評価点から評価の名前（大好き など）を返す
function getRatingLabel(rating) {
  return RATING_LABELS[String(rating)];
}