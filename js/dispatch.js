// ===== このファイルについて =====
// 派遣調査システム（2026-12-23、旧・依頼システムの抜本置き換え）。
//
// 旧仕様（毎日5件提示・自動受注・依頼傾向）は廃止し、プレイヤーが
// その日の来店者に場所を指定して調査派遣を頼む形にした。
// 設定上、開拓本部が調査活動に金を出し、斡旋した酒場には
// 礼金（基礎報酬＋新規に進んだ調査度に応じた額）が出る。
// プレイヤーが冒険者に払うことはない。
//
// 流れ：
//   営業後（全員の対応終了後）に派遣フェイズが開く。
//   来店者ごとに派遣先（解放済み地域の発見済み場所）を選ぶか
//   「派遣しない」を選ぶ。不機嫌な冒険者と、スタミナが受諾ラインまで
//   回復していない冒険者は受けない。
//   確定した夜は出発までで、結果は出さない。判定（進行・イベント抽選）は
//   派遣時に内部で確定して state.pendingDispatchReports に保持し、
//   翌朝、朝の行動の前に「派遣の報告」ステップで表示・反映する
//   （礼金・評判・調査度・獲得物・ランクアップはその時点で加算。
//     リロードしても結果は変わらない）。
//   派遣した冒険者は到達した深さで1〜6ターン来店しない【仮置き】。
//   不在が明ければスタミナ未回復でも来店するが、受諾ライン
//   （志向2軸で決まる50〜100％【仮置き】）まで回復していない間は
//   派遣の依頼を断る。料理のスタミナ回復で届かせることもできる。
//
// 調査の進み方（2026-12-24、4エリア制に変更）：
//   場所は4つのエリア（A〜D）に分かれ、各エリアに調査度0〜25がある。
//   場所の調査度合計（0〜100）は4エリアの合計で、場所解放条件・
//   地域イベント条件・開拓度・礼金・評判マイルストーンは合計で判定する。
//   エリア通過のスタミナ消費は、そのエリアの調査度で決まる
//   （調査度0で60、25で下限15、間は比例【仮置き】）。
//   1回の派遣でエリアを通過すると、そのエリアの調査度が+5進む
//   （5回通過で完全調査、6回目から下限コスト）。途中で撤退した
//   エリアは、進んだ割合に応じて+5未満だけ進む。1回でAが
//   完全調査にはならない。撤退ラインは行動志向×判断志向で
//   決まり（普通×普通30％、勇敢・直感は各-10％、慎重・熟考は各+10％で
//   10〜50％【仮置き】）、残りがそこまで減ったら撤退して帰還する。
//   スタミナ0で帰還すると休養が長引く（不在+1、最大6ターン）。
//   エリアの境目にはチェックポイント（固定イベント）があり、
//   境界に到達した派遣で判定し、失敗するとそこで帰還する。
//   突破したら次回以降は素通り。
//   道中イベントでスタミナ増減・調査度追加・地域限定の品の獲得がある。
//
// スタミナは能力「力」とは独立のパラメータ。
// 上限は adventurer.expeditionStamina（生成時にランクごとの範囲で決まる）、
// 現在値は adventurerProgress.currentStamina に保持する。
// 派遣で消費した分が残り、1ターンごとに回復する（不在中も回復）。
// 回復量は残量が多いほど増える【仮置き】ので、温存して戻る
// 冒険者は回転が速く、深く行く冒険者は回復が遅い。
// 来店して料理を食べると追加で回復する（お気に入りは多め。tavern.js）。
// 能力の会話・噂話で判明する（段階1：上限の帯 低／中／高、
// 段階2：現在値／上限の正確な数字）。未判明の間は派遣画面でも
// 現在値と到達見込みを出さない。
//
// ランクアップは、獲得した調査度の加算式で判定する
// （今のランクで稼いだ新規調査度の累計が閾値を超えたら上がる。
//   余りは持ち越し。閾値は config の DISPATCH_RANK_UP_SURVEY【仮置き】）。
//
// 保存するもの：
//   state.dispatchCheckpoints：突破済みチェックポイントのキー一覧
//     （"地方:場所番号:境目" の文字列）
//   state.lastDispatchByAdventurer：冒険者ごとの前回の派遣先
//     （「前回と同じ」を繰り返す導線用）
//   state.dispatchHistory：派遣の記録（新しい順、保持件数は上限あり）
//   state.pendingDispatchReports：報告待ちの派遣結果（翌朝に反映・表示）
//   state.adventurerProgress[id]：rank（ランクアップ後のランク）、
//     totalSurvey（累計獲得調査度）、surveySinceRankUp（今のランクで
//     稼いだ調査度）、totalDispatches（派遣回数）、awayUntilDay
//     （この日までは派遣の都合で来店しない）、currentStamina
//     （スタミナの現在値。null は満タン）

// ===== ランク・実績 =====

// 冒険者ランクの並び（強い順）
const ADVENTURER_RANKS = ["S", "A", "B", "C", "D", "E", "F", "G"];

// 旧名（pair-events.js 等が参照していた名前）の互換
const QUEST_RANKS = ADVENTURER_RANKS;

// 冒険者の実績を返す（なければ初期値で作る）
function getAdventurerProgress(adventurerId) {
  if (!state) return null;

  if (!isPlainObject(state.adventurerProgress)) {
    state.adventurerProgress = {};
  }

  if (!isPlainObject(state.adventurerProgress[adventurerId])) {
    state.adventurerProgress[adventurerId] = {
      rank: null,
      totalSurvey: 0,
      surveySinceRankUp: 0,
      totalDispatches: 0,
      awayUntilDay: 0,
      currentStamina: null,
    };
  }

  return state.adventurerProgress[adventurerId];
}

// 冒険者の今のランクを返す
// ランクアップで実績にランクが入っていればそちら、なければマスターデータの rank
function getAdventurerRank(adventurer) {
  if (!adventurer) return "G";

  if (state && isPlainObject(state.adventurerProgress)) {
    const progress = state.adventurerProgress[adventurer.id];
    if (
      progress &&
      typeof progress.rank === "string" &&
      ADVENTURER_RANKS.includes(progress.rank)
    ) {
      return progress.rank;
    }
  }

  return adventurer.rank;
}

// 次のランクへ上がるのに必要な、今のランクで稼ぐ調査度（最高ランクなら null）
function getRankUpSurveyNeeded(adventurer) {
  const rank = getAdventurerRank(adventurer);
  const needed = DISPATCH_RANK_UP_SURVEY[rank];
  return typeof needed === "number" ? needed : null;
}

// 獲得した調査度を実績に加算し、ランクアップを判定する
// 戻り値：上がったランクの一覧（例 ["E", "D"]。上がらなければ空）
function addSurveyToProgress(adventurer, gained) {
  const progress = getAdventurerProgress(adventurer.id);
  const rankUps = [];
  if (!progress || gained <= 0) return rankUps;

  progress.totalSurvey += gained;
  progress.surveySinceRankUp += gained;

  // 余りを持ち越して、複数段上がることもある
  let currentRank = getAdventurerRank(adventurer);
  while (true) {
    const needed = DISPATCH_RANK_UP_SURVEY[currentRank];
    if (typeof needed !== "number") break;
    if (progress.surveySinceRankUp < needed) break;

    const rankIndex = ADVENTURER_RANKS.indexOf(currentRank);
    if (rankIndex <= 0) break;

    progress.surveySinceRankUp -= needed;
    currentRank = ADVENTURER_RANKS[rankIndex - 1];
    progress.rank = currentRank;
    rankUps.push(currentRank);
  }

  return rankUps;
}

// ===== スタミナ =====

// ランクに応じたスタミナを1つ抽選する
function rollExpeditionStamina(rank) {
  const range =
    DISPATCH_STAMINA_BY_RANK[rank] || DISPATCH_STAMINA_BY_RANK.G;
  return range[0] + Math.floor(Math.random() * (range[1] - range[0] + 1));
}

// 冒険者にスタミナが無ければ付与する（旧セーブ・固定コア用）
function ensureExpeditionStamina(adventurer) {
  if (!adventurer) return 0;
  if (
    !Number.isInteger(adventurer.expeditionStamina) ||
    adventurer.expeditionStamina <= 0
  ) {
    adventurer.expeditionStamina = rollExpeditionStamina(adventurer.rank);
  }
  return adventurer.expeditionStamina;
}

// スタミナの判明段階の帯（低／中／高）を返す
function getExpeditionStaminaTier(value) {
  for (let i = 0; i < DISPATCH_STAMINA_TIERS.length; i++) {
    if (value <= DISPATCH_STAMINA_TIERS[i].max) {
      return DISPATCH_STAMINA_TIERS[i];
    }
  }
  return DISPATCH_STAMINA_TIERS[DISPATCH_STAMINA_TIERS.length - 1];
}

// スタミナの上限（生成時に決まる値）
function getMaxExpeditionStamina(adventurer) {
  return ensureExpeditionStamina(adventurer);
}

// スタミナの現在値（記録が無ければ満タン。0〜上限に収める）
function getCurrentExpeditionStamina(adventurer) {
  const max = getMaxExpeditionStamina(adventurer);
  const progress =
    state && isPlainObject(state.adventurerProgress)
      ? state.adventurerProgress[adventurer.id]
      : null;
  if (!progress || !Number.isInteger(progress.currentStamina)) {
    return max;
  }
  return Math.min(max, Math.max(0, progress.currentStamina));
}

// スタミナの現在値を記録する（0〜上限に収める）
function setCurrentExpeditionStamina(adventurer, value) {
  const max = getMaxExpeditionStamina(adventurer);
  const progress = getAdventurerProgress(adventurer.id);
  const clamped = Math.min(max, Math.max(0, Math.floor(value)));
  if (progress) progress.currentStamina = clamped;
  return clamped;
}

// スタミナを回復する。戻り値：実際に回復した量（上限で頭打ち）
function recoverExpeditionStamina(adventurer, amount) {
  const before = getCurrentExpeditionStamina(adventurer);
  const after = setCurrentExpeditionStamina(adventurer, before + amount);
  return after - before;
}

// 1ターンのスタミナ回復量【仮置き】
// 基礎＋割合分×（現在／上限）。残量が多いほど回復量も増える
// （残り80％で34、20％で16）。上限で頭打ちになるのは回復側の処理
function getExpeditionStaminaRecoveryPerTurn(adventurer) {
  const max = getMaxExpeditionStamina(adventurer);
  const current = getCurrentExpeditionStamina(adventurer);
  if (max <= 0) return DISPATCH_STAMINA_RECOVERY_BASE;
  return Math.round(
    DISPATCH_STAMINA_RECOVERY_BASE +
      DISPATCH_STAMINA_RECOVERY_RATE * (current / max),
  );
}

// 料理を食べたときのスタミナ回復量【仮置き】
// 固定値ではなくスタミナ上限への割合（通常10％、お気に入り20％）。
// 上限60で通常+6／お気に入り+12、上限140で+14／+28
function getDishStaminaRecovery(adventurer, isFavorite) {
  const max = getMaxExpeditionStamina(adventurer);
  const rate = isFavorite
    ? DISPATCH_STAMINA_RECOVERY_DISH_FAVORITE_RATE
    : DISPATCH_STAMINA_RECOVERY_DISH_RATE;
  return Math.round(max * rate);
}

// 1ターンぶんのスタミナ回復（日付が進むときに全員へ。不在中も回復する）
function recoverAllExpeditionStamina() {
  if (!Array.isArray(adventurers)) return;
  adventurers.forEach(function (adventurer) {
    recoverExpeditionStamina(
      adventurer,
      getExpeditionStaminaRecoveryPerTurn(adventurer),
    );
  });
}

// 撤退ラインの割合（行動志向×判断志向で決まる）【仮置き】
// 基準は普通×普通＝30％。勇敢・直感は各-10％、慎重・熟考は各+10％で、
// 勇敢×直感＝10％から慎重×熟考＝50％までの範囲になる。
// 志向が不明なデータは、その軸を普通扱いにする
function getDispatchRetreatRateFor(bravery, judgment) {
  const braveryOffset = DISPATCH_RETREAT_BRAVERY_OFFSET[bravery];
  const judgmentOffset = DISPATCH_RETREAT_JUDGMENT_OFFSET[judgment];
  const rate =
    DISPATCH_RETREAT_STAMINA_BASE_RATE +
    (typeof braveryOffset === "number" ? braveryOffset : 0) +
    (typeof judgmentOffset === "number" ? judgmentOffset : 0);
  // 浮動小数点の誤差を落として、10〜50％の範囲に収める
  return Math.min(0.5, Math.max(0.1, Math.round(rate * 100) / 100));
}

function getDispatchRetreatRate(adventurer) {
  const personality =
    adventurer && adventurer.personality ? adventurer.personality : {};
  return getDispatchRetreatRateFor(personality.bravery, personality.judgment);
}

// 撤退ラインのスタミナ値（残りがここまで減ったら撤退する）
function getDispatchRetreatStamina(adventurer) {
  return Math.ceil(
    getMaxExpeditionStamina(adventurer) *
      getDispatchRetreatRate(adventurer),
  );
}

// 志向が正確に判明しているか（段階3で確定）
// 撤退ラインの表示は、判明している軸だけを反映し、
// 未判明の軸は可能な範囲の幅として出す（真の値を漏らさない）
function isPersonalityAxisKnown(adventurer, axis) {
  const entry = knowledge[adventurer.id];
  return !!entry && (entry[axis] || 0) >= 3;
}

// 判明している志向だけからあり得る撤退ラインの範囲
// 両軸とも判明していれば min＝max、片方だけならその軸を固定した幅、
// 両方未判明なら10〜50％の全体の幅になる
function getDispatchRetreatRateRange(adventurer) {
  const personality =
    adventurer && adventurer.personality ? adventurer.personality : {};
  const braveryKnown = isPersonalityAxisKnown(adventurer, "bravery");
  const judgmentKnown = isPersonalityAxisKnown(adventurer, "judgment");
  const braveryValues = braveryKnown
    ? [personality.bravery]
    : Object.keys(DISPATCH_RETREAT_BRAVERY_OFFSET);
  const judgmentValues = judgmentKnown
    ? [personality.judgment]
    : Object.keys(DISPATCH_RETREAT_JUDGMENT_OFFSET);
  const rates = [];
  braveryValues.forEach(function (bravery) {
    judgmentValues.forEach(function (judgment) {
      rates.push(getDispatchRetreatRateFor(bravery, judgment));
    });
  });
  return {
    min: Math.min.apply(null, rates),
    max: Math.max.apply(null, rates),
    braveryKnown: braveryKnown,
    judgmentKnown: judgmentKnown
  };
}

// 受諾ラインの割合（行動志向×判断志向で決まる）【仮置き】
// 基準は普通×普通＝75％。慎重+15％・熟考+10％、勇敢-15％・直感-10％で、
// 勇敢×直感＝50％から慎重×熟考＝100％までの範囲になる。
// スタミナが上限のこの割合まで回復していない冒険者は派遣を断る
// （来店・会話・料理は通常どおり。料理回復で届かせることもできる）。
// 志向が不明なデータは、その軸を普通扱いにする
function getDispatchAcceptRateFor(bravery, judgment) {
  const braveryOffset = DISPATCH_ACCEPT_BRAVERY_OFFSET[bravery];
  const judgmentOffset = DISPATCH_ACCEPT_JUDGMENT_OFFSET[judgment];
  const rate =
    DISPATCH_ACCEPT_STAMINA_BASE_RATE +
    (typeof braveryOffset === "number" ? braveryOffset : 0) +
    (typeof judgmentOffset === "number" ? judgmentOffset : 0);
  // 浮動小数点の誤差を落として、50〜100％の範囲に収める
  return Math.min(1, Math.max(0.5, Math.round(rate * 100) / 100));
}

function getDispatchAcceptRate(adventurer) {
  const personality =
    adventurer && adventurer.personality ? adventurer.personality : {};
  return getDispatchAcceptRateFor(personality.bravery, personality.judgment);
}

// 受諾ラインのスタミナ値（現在値がここ以上なら派遣を受ける）
function getDispatchAcceptStamina(adventurer) {
  return Math.ceil(
    getMaxExpeditionStamina(adventurer) *
      getDispatchAcceptRate(adventurer),
  );
}

// 今この冒険者が派遣を受けられるか（スタミナが受諾ライン以上か）
function canAcceptDispatch(adventurer) {
  return (
    getCurrentExpeditionStamina(adventurer) >=
    getDispatchAcceptStamina(adventurer)
  );
}

// 判明している志向だけからあり得る受諾ラインの範囲
// （撤退ラインの範囲と同じ考え方で、未判明の軸は幅で出す）
function getDispatchAcceptRateRange(adventurer) {
  const personality =
    adventurer && adventurer.personality ? adventurer.personality : {};
  const braveryKnown = isPersonalityAxisKnown(adventurer, "bravery");
  const judgmentKnown = isPersonalityAxisKnown(adventurer, "judgment");
  const braveryValues = braveryKnown
    ? [personality.bravery]
    : Object.keys(DISPATCH_ACCEPT_BRAVERY_OFFSET);
  const judgmentValues = judgmentKnown
    ? [personality.judgment]
    : Object.keys(DISPATCH_ACCEPT_JUDGMENT_OFFSET);
  const rates = [];
  braveryValues.forEach(function (bravery) {
    judgmentValues.forEach(function (judgment) {
      rates.push(getDispatchAcceptRateFor(bravery, judgment));
    });
  });
  return {
    min: Math.min.apply(null, rates),
    max: Math.max.apply(null, rates),
    braveryKnown: braveryKnown,
    judgmentKnown: judgmentKnown
  };
}

// スタミナの判明段階（0：未判明／1：上限の帯／2：正確な数字）
function getExpeditionStaminaKnowledgeStage(adventurer) {
  const entry = knowledge[adventurer.id];
  return entry ? entry.expeditionStamina || 0 : 0;
}

// スタミナの表示（判明段階に応じて「？」／上限の帯名／現在値／上限）
function getExpeditionStaminaDisplay(adventurer) {
  const stage = getExpeditionStaminaKnowledgeStage(adventurer);
  if (stage === 0) return "？";

  const max = getMaxExpeditionStamina(adventurer);
  if (stage >= ABILITY_KNOWLEDGE_MAX_STAGE) {
    return getCurrentExpeditionStamina(adventurer) + "／" + max;
  }
  return getExpeditionStaminaTier(max).label;
}

// エリア1つを通過するスタミナ消費【仮置き】
// そのエリアの調査度0で60、25（完全調査）で下限15、間は比例する
// （調査度5→51、10→42、15→33、20→24）
function getDispatchAreaPassCost(areaSurvey) {
  const rate =
    clampPlaceAreaValue(areaSurvey) / DISPATCH_SEGMENT_SIZE;
  return (
    DISPATCH_STAMINA_COST_AREA_MAX -
    (DISPATCH_STAMINA_COST_AREA_MAX - DISPATCH_STAMINA_COST_AREA_MIN) *
      rate
  );
}

// 途中で撤退したエリアの調査度の進み【仮置き】
// 進んだ割合（通過コストに対する使ったスタミナの割合）に応じて、
// 通過時の+5未満だけ進む（四捨五入。各エリア25で頭打ち）
function getDispatchPartialAreaGain(areaSurvey, fraction) {
  const gain = Math.round(
    DISPATCH_AREA_SURVEY_GAIN_PER_PASS *
      Math.min(1, Math.max(0, fraction)),
  );
  return Math.min(
    DISPATCH_SEGMENT_SIZE - clampPlaceAreaValue(areaSurvey),
    gain,
  );
}

// 残りスタミナでその場所の調査度合計がどこまで進むかの見込み
// チェックポイント判定と道中イベントは含めない、素の進行だけの計算。
// initialAreas は現在のエリア調査度 [A, B, C, D]
// （報告待ちの分を含む見込み値でもよい。合計の数字でも受け付ける）
// retreatStamina は撤退ラインで、使えるのは残りからそれを引いた分だけ
function estimateDispatchReachSurvey(stamina, initialAreas, retreatStamina) {
  const areas = Array.isArray(initialAreas)
    ? normalizePlaceAreas(initialAreas, 0)
    : distributePlaceSurveyToAreas(initialAreas || 0);
  let remaining = Math.max(0, stamina - (retreatStamina || 0));

  for (let i = 0; i < DISPATCH_AREA_COUNT && remaining > 0; i++) {
    const cost = getDispatchAreaPassCost(areas[i]);
    if (remaining < cost) {
      // 途中で撤退するエリアは、進んだ割合ぶんだけ進む
      areas[i] += getDispatchPartialAreaGain(areas[i], remaining / cost);
      break;
    }
    remaining -= cost;
    areas[i] = Math.min(
      DISPATCH_SEGMENT_SIZE,
      areas[i] + DISPATCH_AREA_SURVEY_GAIN_PER_PASS,
    );
  }

  return sumPlaceAreas(areas);
}

// ===== 機嫌・不在 =====

// その日の、その冒険者の機嫌を返す（"good"／"normal"／"bad"）
// 来店時の評価（todaysDrinkOrders に保存してある evaluateMenu の結果）から決める：
//   両方とも好物 → "good"（ご機嫌）
//   両方とも注文しなかった → "bad"（不機嫌。派遣を受けない）
//   それ以外 → "normal"
// 装飾品の moodSave：両方とも注文しなかった場合でも、確率で不機嫌にならず
// "normal" 扱いになる【仮置き】。抽選はその日1回だけ行い、結果を
// 来店時の記録（stored.moodSaved）に保存して使い回す
function getTodaysMood(adventurerIndex) {
  if (typeof todaysDrinkOrders === "undefined") return "normal";

  const stored = todaysDrinkOrders[adventurerIndex];
  if (!stored || !stored.evaluation) return "normal";

  const evaluation = stored.evaluation;

  if (evaluation.dishFavorite && evaluation.drinkFavorite) return "good";
  if (!evaluation.dishOrdered && !evaluation.drinkOrdered) {
    const saveChance =
      typeof getDecorationEffectValue === "function"
        ? getDecorationEffectValue("moodSave")
        : 0;

    if (saveChance > 0) {
      if (typeof stored.moodSaved !== "boolean") {
        stored.moodSaved = Math.random() < saveChance;
      }
      if (stored.moodSaved) return "normal";
    }

    return "bad";
  }
  return "normal";
}

// 機嫌の表示名
function getMoodLabel(mood) {
  if (mood === "good") return "ご機嫌";
  if (mood === "bad") return "不機嫌";
  return "普通";
}

// 冒険者が今日は来店しない状態か（派遣の都合で不在）
// 実績の記録は作らない（読むだけ）
function isAdventurerAway(adventurerId) {
  if (!state || !isPlainObject(state.adventurerProgress)) return false;

  const progress = state.adventurerProgress[adventurerId];
  return !!(
    progress &&
    typeof progress.awayUntilDay === "number" &&
    progress.awayUntilDay >= day
  );
}

// 派遣後の不在期間（ターン）。到達した深さ（0〜100）で決まる【仮置き】
// 0〜19％で1ターン、以後20％ごとに+1、踏破（100％）で6ターン。
// スタミナ0帰還は+1ターンするが、最大6ターンの範囲に収める
function getDispatchAbsenceTurns(reachedDepth, exhausted) {
  const depth = Math.min(100, Math.max(0, reachedDepth || 0));
  let turns =
    DISPATCH_ABSENCE_MIN_TURNS +
    Math.floor(depth / DISPATCH_ABSENCE_DEPTH_PER_TURN);
  if (exhausted) turns += DISPATCH_EXHAUSTED_EXTRA_ABSENCE_TURNS;
  return Math.min(DISPATCH_ABSENCE_MAX_TURNS, turns);
}

// ===== 派遣先とチェックポイント =====

// 報告待ちの派遣結果の一覧（翌朝の報告で反映・表示する）
function getPendingDispatchReports() {
  if (!state || !Array.isArray(state.pendingDispatchReports)) return [];
  return state.pendingDispatchReports;
}

// 報告待ちの分まで含めた、その場所のエリア調査度の見込み値
// （同じ夜に複数人を同じ場所へ派遣しても、進行が二重にならないように）
function getProjectedPlaceAreas(area, placeIndex) {
  const progress = getRegionProgress(area);
  const areas = normalizePlaceAreas(
    progress.placeAreas[placeIndex],
    progress.places[placeIndex],
  );

  getPendingDispatchReports().forEach(function (report) {
    if (report.area !== area || report.placeIndex !== placeIndex) return;

    if (Array.isArray(report.finalAreas)) {
      // 報告待ちで確定しているエリア調査度まで進んだものとして扱う
      for (let i = 0; i < DISPATCH_AREA_COUNT; i++) {
        areas[i] = Math.max(
          areas[i],
          clampPlaceAreaValue(report.finalAreas[i]),
        );
      }
    } else if (report.gained > 0) {
      // エリア内訳の無い旧形式の報告待ちは、反映時と同じく
      // Aから順に空きへ配分した見込みにする
      let remaining = report.gained;
      for (let i = 0; i < DISPATCH_AREA_COUNT && remaining > 0; i++) {
        const gain = Math.min(DISPATCH_SEGMENT_SIZE - areas[i], remaining);
        areas[i] += gain;
        remaining -= gain;
      }
    }
  });

  return areas;
}

// 報告待ちの分まで含めた、その場所の調査度合計の見込み値
function getProjectedPlaceSurvey(area, placeIndex) {
  return sumPlaceAreas(getProjectedPlaceAreas(area, placeIndex));
}

// 報告待ちで突破が確定しているチェックポイントか
function isCheckpointPendingCleared(area, placeIndex, boundary) {
  return getPendingDispatchReports().some(function (report) {
    return (
      report.area === area &&
      report.placeIndex === placeIndex &&
      Array.isArray(report.clearedCheckpoints) &&
      report.clearedCheckpoints.some(function (cp) {
        return cp.boundary === boundary;
      })
    );
  });
}

// 派遣できる場所の一覧（解放済み地域の、発見済み場所）
// survey / areas は現在の調査度合計とエリア別、
// projectedSurvey / projectedAreas は報告待ち分を含む見込み値
// 戻り値：[{ area, placeIndex, placeName, survey, areas,
//             projectedSurvey, projectedAreas, checkpoints }]
function getDispatchDestinations() {
  const destinations = [];

  getUnlockedAreas().forEach(function (area) {
    getUnlockedPlaceIndexes(area).forEach(function (placeIndex) {
      const progress = getRegionProgress(area);
      const projectedAreas = getProjectedPlaceAreas(area, placeIndex);
      destinations.push({
        area: area,
        placeIndex: placeIndex,
        placeName: getRegionPlaceName(area, placeIndex),
        survey: progress.places[placeIndex] || 0,
        areas: normalizePlaceAreas(
          progress.placeAreas[placeIndex],
          progress.places[placeIndex],
        ),
        projectedSurvey: sumPlaceAreas(projectedAreas),
        projectedAreas: projectedAreas,
        checkpoints: getPlaceCheckpoints(area, placeIndex),
      });
    });
  });

  return destinations;
}

// 文字列から決定的なハッシュ値を作る（チェックポイント配置用）
function dispatchHash(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  }
  return hash;
}

// その場所のチェックポイント一覧を返す（場所ごとに1〜2個、決定的に決まる）
// 戻り値：[{ boundary, kind, label, ability, difficulty, cleared }]
function getPlaceCheckpoints(area, placeIndex) {
  const hash = dispatchHash(area + ":" + placeIndex);
  const boundaries = [25, 50, 75];

  // 個数は1〜2個。位置はハッシュで選ぶ（2個のときは重ならない2か所）
  const count = 1 + (hash % 2);
  const firstIndex = Math.floor(hash / 2) % boundaries.length;
  const chosen = [boundaries[firstIndex]];
  if (count === 2) {
    const secondIndex =
      (firstIndex + 1 + (Math.floor(hash / 6) % (boundaries.length - 1))) %
      boundaries.length;
    chosen.push(boundaries[secondIndex]);
  }
  chosen.sort(function (a, b) {
    return a - b;
  });

  return chosen.map(function (boundary, index) {
    const type =
      DISPATCH_CHECKPOINT_TYPES[
        Math.floor(hash / (18 + index * 7)) % DISPATCH_CHECKPOINT_TYPES.length
      ];
    const difficulty =
      (DISPATCH_CHECKPOINT_DIFFICULTY_BY_BOUNDARY[boundary] || 5) +
      (Math.floor(hash / (54 + index * 13)) % 3);
    return {
      boundary: boundary,
      kind: type.kind,
      label: type.label,
      ability: type.ability,
      experienceBonus: !!type.experienceBonus,
      difficulty: difficulty,
      cleared: isCheckpointCleared(area, placeIndex, boundary),
    };
  });
}

// チェックポイントの保存キー
function checkpointKey(area, placeIndex, boundary) {
  return area + ":" + placeIndex + ":" + boundary;
}

// そのチェックポイントを突破済みか
function isCheckpointCleared(area, placeIndex, boundary) {
  if (
    state &&
    Array.isArray(state.dispatchCheckpoints) &&
    state.dispatchCheckpoints.includes(
      checkpointKey(area, placeIndex, boundary),
    )
  ) {
    return true;
  }
  // 報告待ちの派遣で突破が確定している分も、突破済みとして扱う
  // （同じ夜の次の派遣や、報告前の表示で二重に判定しないため）
  return isCheckpointPendingCleared(area, placeIndex, boundary);
}

// チェックポイントを突破済みとして記録する
function markCheckpointCleared(area, placeIndex, boundary) {
  if (!Array.isArray(state.dispatchCheckpoints)) {
    state.dispatchCheckpoints = [];
  }
  const key = checkpointKey(area, placeIndex, boundary);
  if (!state.dispatchCheckpoints.includes(key)) {
    state.dispatchCheckpoints.push(key);
  }
}

// チェックポイント判定。戻り値：{ success, score, difficulty, abilityLabel }
function rollCheckpoint(adventurer, checkpoint) {
  const abilityValue =
    adventurer.abilities && typeof adventurer.abilities[checkpoint.ability] === "number"
      ? adventurer.abilities[checkpoint.ability]
      : 0;
  const decorationBoost =
    typeof getDecorationAbilityBoost === "function"
      ? getDecorationAbilityBoost(checkpoint.ability)
      : 0;
  const experienceBonus = checkpoint.experienceBonus
    ? Math.floor(
        (adventurer.abilities.experience || 0) /
          DISPATCH_CHECKPOINT_EXPERIENCE_DIVISOR,
      )
    : 0;
  const roll = Math.floor(Math.random() * 5) - 2;
  const score = abilityValue + decorationBoost + experienceBonus + roll;

  const field = abilityFields.find(function (f) {
    return f.key === checkpoint.ability;
  });

  return {
    success: score >= checkpoint.difficulty,
    score: score,
    difficulty: checkpoint.difficulty,
    abilityLabel: field ? field.label : checkpoint.ability,
  };
}

// ===== 派遣の実行（夜に確定し、翌朝の報告で反映する）=====

// 派遣1件の判定を確定し、報告待ちとして保持する。
// その夜は出発までで、礼金・評判・調査度・獲得物・ランクアップは
// 翌朝の報告（applyPendingDispatchReports）で反映する。
// スタミナの消費と不在の設定だけは派遣時に確定する
// （翌朝の回復・来店判定に使うため）。
// 不機嫌な冒険者と、スタミナが受諾ラインまで回復していない
// 冒険者は受けない（不在が明ければ来店自体はする）。
// adventurerIndex は来店者としての添字（機嫌判定用。省略時は機嫌を問わない）
// 戻り値：報告待ち結果オブジェクト。受けなかった場合は { accepted: false, reason }
function planDispatch(adventurer, area, placeIndex, adventurerIndex) {
  const placeName = getRegionPlaceName(area, placeIndex);

  // 不機嫌な冒険者は受けない
  if (
    typeof adventurerIndex === "number" &&
    getTodaysMood(adventurerIndex) === "bad"
  ) {
    return {
      accepted: false,
      adventurerId: adventurer.id,
      adventurerName: adventurer.name,
      area: area,
      placeIndex: placeIndex,
      placeName: placeName,
      reason: "不機嫌で受けなかった",
      lines: [
        adventurer.name + "は機嫌が悪く、調査の依頼を受けなかった。",
      ],
    };
  }

  // スタミナが受諾ラインまで回復していない冒険者は受けない
  // （来店・会話・料理はできる。料理回復で届けば受けられる）
  if (!canAcceptDispatch(adventurer)) {
    return {
      accepted: false,
      adventurerId: adventurer.id,
      adventurerName: adventurer.name,
      area: area,
      placeIndex: placeIndex,
      placeName: placeName,
      reason: "まだ回復していない",
      lines: [
        adventurer.name +
          "はまだ回復していないので、調査の依頼を受けなかった。",
      ],
    };
  }

  // 報告待ちの分まで含めたエリア調査度から進む
  // （同じ夜に複数人を同じ場所へ派遣しても二重に進まない）
  const initialAreas = getProjectedPlaceAreas(area, placeIndex);
  const initialSurvey = sumPlaceAreas(initialAreas);
  const areas = initialAreas.slice();
  const areaGains = [0, 0, 0, 0];
  const checkpoints = getPlaceCheckpoints(area, placeIndex);

  const staminaBefore = getCurrentExpeditionStamina(adventurer);
  let stamina = staminaBefore;
  // 撤退ライン（行動志向×判断志向で決まる）。残りがここまで減ったら撤退する
  const retreatStamina = getDispatchRetreatStamina(adventurer);
  // 入口からA→B→C→Dの順に進む。エリア通過の消費はそのエリアの
  // 調査度で決まり（0で60、25で下限15）、通過するとそのエリアの
  // 調査度が+5進む。撤退ラインまで減ったらそこで帰還する。
  // depth は到達した深さ（0〜100。不在期間の判定に使う）
  let depth = 0;
  const lines = [];
  const clearedNow = [];
  let stoppedAtCheckpoint = null;
  let eventCount = 0;

  for (let i = 0; i < DISPATCH_AREA_COUNT; i++) {
    if (stamina <= retreatStamina) break;

    const cost = getDispatchAreaPassCost(areas[i]);
    const usable = stamina - retreatStamina;

    if (usable < cost) {
      // エリアの途中で撤退する。進んだ割合ぶんだけ調査度が進む
      const fraction = usable / cost;
      const gain = getDispatchPartialAreaGain(areas[i], fraction);
      areas[i] += gain;
      areaGains[i] += gain;
      depth = i * DISPATCH_SEGMENT_SIZE + DISPATCH_SEGMENT_SIZE * fraction;
      stamina = retreatStamina;
      break;
    }

    // エリアを通過した
    stamina -= cost;
    depth = (i + 1) * DISPATCH_SEGMENT_SIZE;
    const gain = Math.min(
      DISPATCH_AREA_SURVEY_GAIN_PER_PASS,
      DISPATCH_SEGMENT_SIZE - areas[i],
    );
    areas[i] += gain;
    areaGains[i] += gain;

    // チェックポイント（エリアの境目にあり、未突破のもの）は
    // 境界に到達したこの派遣で判定する。失敗したらそこで帰還
    // （通過したエリアの調査度は進んだまま）
    const checkpoint = checkpoints.find(function (cp) {
      return cp.boundary === depth && !cp.cleared;
    });
    if (checkpoint) {
      const result = rollCheckpoint(adventurer, checkpoint);
      if (result.success) {
        checkpoint.cleared = true;
        clearedNow.push(checkpoint);
        lines.push(
          checkpoint.label +
            "を突破した（" +
            result.abilityLabel +
            "判定 " +
            result.score +
            "／難易度" +
            result.difficulty +
            "）。次回からは素通りできる。",
        );
      } else {
        stoppedAtCheckpoint = checkpoint;
        lines.push(
          checkpoint.label +
            "に阻まれて引き返した（" +
            result.abilityLabel +
            "判定 " +
            result.score +
            "／難易度" +
            result.difficulty +
            "）。",
        );
        break;
      }
    }

    // 道中イベント（エリアの境目を越えるたびに抽選）
    if (
      depth < 100 &&
      eventCount < DISPATCH_EVENT_MAX_PER_DISPATCH &&
      Math.random() < DISPATCH_EVENT_CHANCE
    ) {
      eventCount++;
      const outcome = rollDispatchEventOutcome();
      if (outcome.stamina) {
        stamina = Math.max(0, stamina + outcome.stamina);
        lines.push(
          outcome.label +
            "（スタミナ" +
            (outcome.stamina > 0 ? "+" : "") +
            outcome.stamina +
            "）。",
        );
      }
      if (outcome.survey) {
        // 近道などの調査度の追加進行は、次に入るエリアの調査度に加わる
        // （各エリア25で頭打ち。未突破チェックポイントの先のエリアには
        //   境界を越えてからでないと加わらない）
        const nextIndex = i + 1;
        const eventGain = Math.min(
          outcome.survey,
          DISPATCH_SEGMENT_SIZE - areas[nextIndex],
        );
        areas[nextIndex] += eventGain;
        areaGains[nextIndex] += eventGain;
        lines.push(
          outcome.label + "（調査度+" + eventGain + "％）。",
        );
      }
    }
  }

  // 撤退ラインまで減って帰還した場合の報告文
  // （スタミナ0の場合は、後段の休養ペナルティの文に寄せる）
  if (
    depth < 100 &&
    !stoppedAtCheckpoint &&
    stamina > 0 &&
    stamina <= retreatStamina
  ) {
    lines.push(
      depth === 0 && staminaBefore <= retreatStamina
        ? "出発時点でスタミナが少なく、無理をせずすぐに引き返した。"
        : "スタミナの残りが少なくなったので、無理をせず撤退した。",
    );
  }

  // 調査度合計は4エリアの合計。後退はしない
  const reachedSurvey = Math.min(100, Math.floor(depth));
  const finalSurvey = sumPlaceAreas(areas);
  const gained = Math.max(0, finalSurvey - initialSurvey);
  const completed = initialSurvey < 100 && finalSurvey >= 100;

  // 評判マイルストーン（合計調査度が新規に越えた25／50／75／100の数）
  let segmentsReached = 0;
  [25, 50, 75, 100].forEach(function (boundary) {
    if (initialSurvey < boundary && finalSurvey >= boundary) {
      segmentsReached++;
    }
  });

  // 地域連動（情報度・街道・大型・竜）の加算量。反映は翌朝の報告で
  let largeGain = 0;
  clearedNow.forEach(function (checkpoint) {
    if (checkpoint.kind === "large") {
      largeGain += DISPATCH_LARGE_SURVEY_GAIN;
    }
  });
  const dragonGain = completed ? DISPATCH_DRAGON_SURVEY_GAIN : 0;
  const infoGain =
    gained > 0 ? Math.ceil(gained * DISPATCH_REGION_INFO_RATE) : 0;
  const roadGain =
    gained > 0 ? Math.ceil(gained * DISPATCH_REGION_ROAD_RATE) : 0;

  // 地域限定の品の獲得抽選（入手の反映は翌朝の報告で。
  // 報告待ちで予約済みのイベントは候補から外す）
  let itemEvent = null;
  if (
    typeof getEligibleRegionEventsForDispatch === "function" &&
    Math.random() < DISPATCH_ITEM_EVENT_CHANCE
  ) {
    const reservedIds = getPendingDispatchReports()
      .map(function (report) {
        return report.itemEventId;
      })
      .filter(Boolean);
    const eligible = getEligibleRegionEventsForDispatch(
      area,
      placeIndex,
    ).filter(function (event) {
      return !reservedIds.includes(event.id);
    });
    if (eligible.length > 0) {
      itemEvent = pickRandom(eligible);
      lines.push(itemEvent.text || formatRegionEventRewardText(itemEvent));
    }
  }

  // 礼金（開拓本部から。装飾品の割合補正が乗る）
  const rewardBonusRate =
    typeof getDecorationEffectValue === "function"
      ? getDecorationEffectValue("questRewardBonus")
      : 0;
  const reward = Math.round(
    (DISPATCH_REWARD_BASE + gained * DISPATCH_REWARD_PER_SURVEY) *
      (1 + rewardBonusRate),
  );

  // 評判（合計マイルストーン・踏破・チェックポイント初突破）
  const reputationGain =
    segmentsReached * DISPATCH_REPUTATION_SEGMENT +
    (completed ? DISPATCH_REPUTATION_COMPLETE : 0) +
    clearedNow.length * DISPATCH_REPUTATION_CHECKPOINT;

  // 友好度（完了で+5、踏破・突破で追加）
  const friendshipGain =
    FRIENDSHIP_GAIN_DISPATCH +
    (completed || clearedNow.length > 0
      ? FRIENDSHIP_GAIN_DISPATCH_BONUS
      : 0);

  // スタミナ0で帰還したら、休養が長引く【仮置き。不在+1、最大6ターン】
  // （本格的な行方不明・負傷は未実装で、まずは休養が長引く程度に留める）
  const exhausted = stamina <= 0;
  const extraAbsenceTurns = exhausted
    ? DISPATCH_EXHAUSTED_EXTRA_ABSENCE_TURNS
    : 0;
  if (exhausted) {
    lines.push(
      "スタミナを使い果たして帰還した。しばらく休養が必要だ（不在+" +
        extraAbsenceTurns +
        "ターン）。",
    );
  }

  // 不在（到達した深さで1〜6ターン＋スタミナ0の追加分、最大6）。
  // 来店判定に使うので派遣時に確定する
  const absenceTurns = getDispatchAbsenceTurns(reachedSurvey, exhausted);
  const advProgress = getAdventurerProgress(adventurer.id);
  advProgress.awayUntilDay = day + absenceTurns;

  // スタミナの消費を確定する（残りは持続し、ターンごとに回復する。
  // 道中イベントで増えた分も上限を超えない）
  const staminaAfter = setCurrentExpeditionStamina(adventurer, stamina);

  // 前回の派遣先として記録（繰り返し導線用）
  if (!isPlainObject(state.lastDispatchByAdventurer)) {
    state.lastDispatchByAdventurer = {};
  }
  state.lastDispatchByAdventurer[adventurer.id] = {
    area: area,
    placeIndex: placeIndex,
  };

  const report = {
    accepted: true,
    dispatchDay: day,
    reportDay: day + 1,
    adventurerId: adventurer.id,
    adventurerName: adventurer.name,
    area: area,
    placeIndex: placeIndex,
    placeName: placeName,
    initialSurvey: initialSurvey,
    finalSurvey: finalSurvey,
    initialAreas: initialAreas,
    finalAreas: areas,
    areaGains: areaGains,
    reachedDepth: reachedSurvey,
    gained: gained,
    completed: completed,
    segmentsReached: segmentsReached,
    clearedCheckpoints: clearedNow.map(function (cp) {
      return { boundary: cp.boundary, kind: cp.kind, label: cp.label };
    }),
    stoppedCheckpointLabel: stoppedAtCheckpoint
      ? stoppedAtCheckpoint.label
      : null,
    itemEventId: itemEvent ? itemEvent.id : null,
    reward: reward,
    reputationGain: reputationGain,
    friendshipGain: friendshipGain,
    absenceTurns: absenceTurns,
    exhausted: exhausted,
    extraAbsenceTurns: extraAbsenceTurns,
    retreatStamina: retreatStamina,
    staminaBefore: staminaBefore,
    staminaAfter: staminaAfter,
    regionGains: {
      info: infoGain,
      road: roadGain,
      large: largeGain,
      dragon: dragonGain,
    },
    lines: lines,
  };

  if (!Array.isArray(state.pendingDispatchReports)) {
    state.pendingDispatchReports = [];
  }
  state.pendingDispatchReports.push(report);
  saveGame();
  return report;
}

// 報告待ちのうち、報告日を迎えたものを反映する（翌朝の報告ステップで呼ぶ）
// 戻り値：反映した報告の一覧（rankUps を付けたもの）。無ければ空
function applyPendingDispatchReports() {
  const pending = getPendingDispatchReports();
  const due = pending.filter(function (report) {
    return report.reportDay <= day;
  });
  if (due.length === 0) return [];

  // 先に一覧から外してから反映する（反映中の保存で二重にならないように）
  state.pendingDispatchReports = pending.filter(function (report) {
    return report.reportDay > day;
  });

  const applied = [];
  due.forEach(function (report) {
    const adventurer = adventurers.find(function (a) {
      return a.id === report.adventurerId;
    });

    // 調査度と地域連動を反映する
    // エリア内訳のある報告はエリアごとに、無い旧形式の報告は
    // 合計をAから順に配分して反映する
    const gains = report.regionGains || {};
    addRegionInfo(report.area, {
      info: gains.info || 0,
      road: gains.road || 0,
      place: Array.isArray(report.areaGains) ? 0 : report.gained,
      placeAreas: Array.isArray(report.areaGains)
        ? report.areaGains
        : null,
      placeIndex: report.placeIndex,
      large: gains.large || 0,
      dragon: gains.dragon || 0,
    });

    // チェックポイント突破を記録する
    (report.clearedCheckpoints || []).forEach(function (cp) {
      markCheckpointCleared(report.area, report.placeIndex, cp.boundary);
    });

    // 地域限定の品の入手
    if (report.itemEventId && typeof getRegionEvents === "function") {
      const event = getRegionEvents().find(function (e) {
        return e.id === report.itemEventId;
      });
      if (event) grantRegionEventReward(event);
    }

    // 礼金と評判
    money += report.reward || 0;
    reputation += report.reputationGain || 0;

    // 友好度・実績・ランクアップ
    let rankUps = [];
    if (adventurer) {
      if (typeof addFriendship === "function") {
        addFriendship(adventurer.id, report.friendshipGain || 0);
      }
      const advProgress = getAdventurerProgress(adventurer.id);
      advProgress.totalDispatches++;
      rankUps = addSurveyToProgress(adventurer, report.gained);

      // 手土産（友好度に応じた確率。装飾品の gift 区分）
      if (typeof maybeGiveDecorationGift === "function") {
        maybeGiveDecorationGift(adventurer);
      }
    }

    const result = Object.assign({}, report, { rankUps: rankUps });
    applied.push(result);

    // 記録とログ
    recordDispatchHistory(result);
    addLog(
      day + "日目：派遣の報告。" + formatDispatchResultText(result),
    );
    if (report.reputationGain > 0 && typeof pushTelop === "function") {
      pushTelop(
        report.area +
          "「" +
          report.placeName +
          "」の調査が進み、評判が上がった",
      );
    }
    rankUps.forEach(function (rank) {
      addLog(
        day +
          "日目：" +
          report.adventurerName +
          "のランクが" +
          rank +
          "に上がった。",
      );
      if (typeof pushTelop === "function") {
        pushTelop(report.adventurerName + "のランクが" + rank + "に上がった");
      }
    });
  });

  saveGame();
  updateStatus();
  return applied;
}

// 報告日を迎えた報告待ちがあるか
function hasDueDispatchReports() {
  return getPendingDispatchReports().some(function (report) {
    return report.reportDay <= day;
  });
}

// 翌朝の「派遣の報告」ステップを表示する（報告が無ければ false）
// 反映はこの時点で済ませ、画面には結果の一覧を出す
function showDispatchReportStep() {
  if (!hasDueDispatchReports()) return false;

  phase = "dispatchReport";
  const applied = applyPendingDispatchReports();
  const list = document.getElementById("dispatchReportList");
  if (list) {
    list.replaceChildren();
    applied.forEach(function (result) {
      const row = document.createElement("div");
      row.className = "brokerage-row";
      const line = document.createElement("p");
      line.textContent = formatDispatchResultText(result);
      row.appendChild(line);
      list.appendChild(row);
    });
  }

  updateStatus();
  scrollToTop();
  return true;
}

// 派遣の報告を終えて、朝の行動へ進む
function finishDispatchReport() {
  if (phase !== "dispatchReport") return;
  phase = "morning";
  updateStatus();
}

// 道中イベントの内容を1つ選ぶ
function rollDispatchEventOutcome() {
  const total = DISPATCH_EVENT_OUTCOMES.reduce(function (sum, entry) {
    return sum + entry.rate;
  }, 0);
  let roll = Math.random() * total;
  for (const entry of DISPATCH_EVENT_OUTCOMES) {
    roll -= entry.rate;
    if (roll < 0) return entry;
  }
  return DISPATCH_EVENT_OUTCOMES[DISPATCH_EVENT_OUTCOMES.length - 1];
}

// 派遣結果の要約文（ログ・記録・報告表示で共用）
function formatDispatchResultText(result) {
  if (!result.accepted) {
    return result.lines.join("");
  }

  const parts = [];
  parts.push(
    result.adventurerName +
      "は" +
      result.area +
      "「" +
      result.placeName +
      "」を調査した（調査度 " +
      result.initialSurvey +
      "％→" +
      result.finalSurvey +
      "％" +
      (Array.isArray(result.finalAreas)
        ? "、" + formatPlaceAreaSurveys(result.finalAreas)
        : "") +
      (result.completed ? "・踏破" : "") +
      "）。",
  );
  (result.lines || []).forEach(function (line) {
    parts.push(line);
  });
  parts.push(
    "開拓本部から礼金" +
      result.reward +
      " G" +
      (result.reputationGain > 0
        ? "、評判+" + result.reputationGain
        : "") +
      "。",
  );
  if (result.rankUps && result.rankUps.length > 0) {
    parts.push(
      "ランクが" + result.rankUps[result.rankUps.length - 1] + "に上がった。",
    );
  }
  return parts.join("");
}

// 派遣の記録に残す（新しい順、上限件数まで）
function recordDispatchHistory(result) {
  if (!Array.isArray(state.dispatchHistory)) {
    state.dispatchHistory = [];
  }
  state.dispatchHistory.unshift({
    day: result.dispatchDay || day,
    adventurerId: result.adventurerId,
    adventurerName: result.adventurerName,
    area: result.area,
    placeName: result.placeName,
    initialSurvey: result.initialSurvey,
    finalSurvey: result.finalSurvey,
    finalAreas: Array.isArray(result.finalAreas)
      ? result.finalAreas.slice()
      : null,
    gained: result.gained,
    completed: result.completed,
    reward: result.reward,
    reputationGain: result.reputationGain,
  });
  state.dispatchHistory = state.dispatchHistory.slice(
    0,
    DISPATCH_HISTORY_MAX,
  );
}

// ===== 調査状況ビューの描画 =====

// 調査進捗タブ：解放済み地域の場所ごとの調査度とチェックポイント、不在者
function renderDispatchStatus(container) {
  if (!container) return;
  container.replaceChildren();

  const destinations = getDispatchDestinations();
  if (destinations.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = "まだ派遣できる場所がありません。";
    container.appendChild(empty);
    return;
  }

  const table = document.createElement("table");
  table.className = "summary-table";

  const addRow = function (cells, isHeader) {
    const tr = document.createElement("tr");
    cells.forEach(function (cell) {
      const el = document.createElement(isHeader ? "th" : "td");
      el.textContent = cell;
      tr.appendChild(el);
    });
    table.appendChild(tr);
  };

  addRow(["地方", "場所", "調査度", "チェックポイント"], true);

  destinations.forEach(function (dest) {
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
    addRow(
      [
        dest.area,
        dest.placeName,
        dest.survey +
          "％（" +
          formatPlaceAreaSurveys(dest.areas) +
          "）" +
          (dest.survey >= 100 ? "（踏破）" : "") +
          (dest.projectedSurvey > dest.survey
            ? "（報告待ちで" +
              dest.projectedSurvey +
              "％：" +
              formatPlaceAreaSurveys(dest.projectedAreas) +
              "）"
            : ""),
        checkpointText,
      ],
      false,
    );
  });
  container.appendChild(table);

  // 派遣で不在の冒険者
  const absent = adventurers.filter(function (adventurer) {
    return isAdventurerAway(adventurer.id);
  });
  const absentLine = document.createElement("p");
  absentLine.textContent =
    absent.length > 0
      ? "派遣で不在：" +
        absent
          .map(function (adventurer) {
            const progress = state.adventurerProgress[adventurer.id];
            const returnIn = progress.awayUntilDay - day + 1;
            return adventurer.name + "（あと" + returnIn + "日で来店）";
          })
          .join("、")
      : "派遣で不在の冒険者はいません。";
  container.appendChild(absentLine);

  // 報告待ちの派遣（翌朝の報告で反映される）
  const pending = getPendingDispatchReports();
  if (pending.length > 0) {
    const pendingLine = document.createElement("p");
    pendingLine.textContent =
      "報告待ちの派遣：" +
      pending
        .map(function (report) {
          return (
            report.adventurerName +
            "（" +
            report.area +
            "・" +
            report.placeName +
            "）"
          );
        })
        .join("、") +
      "。結果は翌朝の報告で分かる。";
    container.appendChild(pendingLine);
  }
}

// 派遣の記録タブ：最近の派遣結果
function renderDispatchHistory(container) {
  if (!container) return;
  container.replaceChildren();

  const history =
    state && Array.isArray(state.dispatchHistory)
      ? state.dispatchHistory
      : [];
  if (history.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = "まだ派遣の記録がありません。";
    container.appendChild(empty);
    return;
  }

  history.forEach(function (entry) {
    const line = document.createElement("p");
    line.textContent =
      entry.day +
      "日目：" +
      entry.adventurerName +
      "が" +
      entry.area +
      "「" +
      entry.placeName +
      "」を調査（" +
      entry.initialSurvey +
      "％→" +
      entry.finalSurvey +
      "％" +
      (Array.isArray(entry.finalAreas)
        ? "、" + formatPlaceAreaSurveys(entry.finalAreas)
        : "") +
      (entry.completed ? "・踏破" : "") +
      "）。礼金" +
      entry.reward +
      " G" +
      (entry.reputationGain > 0
        ? "、評判+" + entry.reputationGain
        : "") +
      "。";
    container.appendChild(line);
  });
}
