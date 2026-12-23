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
//   「派遣しない」を選ぶ。不機嫌な冒険者は受けない（それ以外は必ず受ける）。
//   確定するとその場で結果が判明し、礼金・評判・調査度が加算される。
//   派遣した冒険者は2〜4ターン来店しない。
//
// 調査の進み方：
//   場所の調査度は25％ごとの4区画。未踏区画の踏破にはスタミナ60、
//   調査済み区画の通過には15かかる【仮置き】。区画の途中でも
//   進んだ分だけ調査度が加算される。スタミナが切れたら帰還する。
//   区画の境目にはチェックポイント（固定イベント）があり、
//   判定に失敗するとそこで帰還する。突破したら次回以降は素通り。
//   道中イベントでスタミナ増減・調査度追加・地域限定の品の獲得がある。
//
// スタミナは能力「力」とは独立のパラメータ（adventurer.expeditionStamina）。
// 生成時にランクごとの範囲で決まり、能力の会話・噂話で判明する
// （段階1：低／中／高、段階2：正確な数字）。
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
//   state.adventurerProgress[id]：rank（ランクアップ後のランク）、
//     totalSurvey（累計獲得調査度）、surveySinceRankUp（今のランクで
//     稼いだ調査度）、totalDispatches（派遣回数）、awayUntilDay
//     （この日までは派遣の都合で来店しない）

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

// スタミナの表示（判明段階に応じて「？」／帯名／正確な数字）
function getExpeditionStaminaDisplay(adventurer) {
  const entry = knowledge[adventurer.id];
  const stage = entry ? entry.expeditionStamina || 0 : 0;
  if (stage === 0) return "？";

  const value = ensureExpeditionStamina(adventurer);
  if (stage >= ABILITY_KNOWLEDGE_MAX_STAGE) return String(value);
  return getExpeditionStaminaTier(value).label;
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

// ===== 派遣先とチェックポイント =====

// 派遣できる場所の一覧（解放済み地域の、発見済み場所）
// 戻り値：[{ area, placeIndex, placeName, survey, checkpoints }]
function getDispatchDestinations() {
  const destinations = [];

  getUnlockedAreas().forEach(function (area) {
    getUnlockedPlaceIndexes(area).forEach(function (placeIndex) {
      destinations.push({
        area: area,
        placeIndex: placeIndex,
        placeName: getRegionPlaceName(area, placeIndex),
        survey: getRegionProgress(area).places[placeIndex] || 0,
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
  if (!state || !Array.isArray(state.dispatchCheckpoints)) return false;
  return state.dispatchCheckpoints.includes(
    checkpointKey(area, placeIndex, boundary),
  );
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

// ===== 派遣の実行 =====

// 派遣1件を実行し、結果を返す（礼金・評判・調査度・友好度・不在を反映する）
// adventurerIndex は来店者としての添字（機嫌判定用。省略時は機嫌を問わない）
// 戻り値：結果オブジェクト。受けなかった場合は { accepted: false, reason }
function runDispatch(adventurer, area, placeIndex, adventurerIndex) {
  const placeName = getRegionPlaceName(area, placeIndex);

  // 不機嫌な冒険者は受けない（それ以外は必ず受ける）
  if (
    typeof adventurerIndex === "number" &&
    getTodaysMood(adventurerIndex) === "bad"
  ) {
    return {
      accepted: false,
      adventurer: adventurer,
      area: area,
      placeIndex: placeIndex,
      placeName: placeName,
      reason: "不機嫌で受けなかった",
      lines: [
        adventurer.name + "は機嫌が悪く、調査の依頼を受けなかった。",
      ],
    };
  }

  const progress = getRegionProgress(area);
  const initialSurvey = progress.places[placeIndex] || 0;
  const checkpoints = getPlaceCheckpoints(area, placeIndex);

  let stamina = ensureExpeditionStamina(adventurer);
  // 入口（0％）から進む。調査済み部分は通過コスト15／区画、
  // 未踏部分は60／区画。スタミナが切れたらそこで帰還する
  let survey = 0;
  const lines = [];
  const clearedNow = [];
  let stoppedAtCheckpoint = null;
  let eventCount = 0;

  // 1％進むのに必要なスタミナ（調査済み区画の通過は軽い）
  const costPerPercent = function (position) {
    return position < initialSurvey
      ? DISPATCH_STAMINA_COST_KNOWN_SEGMENT / DISPATCH_SEGMENT_SIZE
      : DISPATCH_STAMINA_COST_NEW_SEGMENT / DISPATCH_SEGMENT_SIZE;
  };

  // 境目（25／50／75／100）を1つずつ越えながら進む
  while (survey < 100 && stamina > 0) {
    // 境目ちょうどで止まっている未突破チェックポイントは、進む前に判定する
    // （前回失敗して境目で帰還した場合や、道中イベントで境目まで進んだ場合）
    const standingCheckpoint = checkpoints.find(function (cp) {
      return cp.boundary === survey && survey > 0 && !cp.cleared;
    });
    if (standingCheckpoint) {
      const result = rollCheckpoint(adventurer, standingCheckpoint);
      if (result.success) {
        markCheckpointCleared(
          area,
          placeIndex,
          standingCheckpoint.boundary,
        );
        standingCheckpoint.cleared = true;
        clearedNow.push(standingCheckpoint);
        lines.push(
          standingCheckpoint.label +
            "を突破した（" +
            result.abilityLabel +
            "判定 " +
            result.score +
            "／難易度" +
            result.difficulty +
            "）。次回からは素通りできる。",
        );
      } else {
        stoppedAtCheckpoint = standingCheckpoint;
        lines.push(
          standingCheckpoint.label +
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

    const nextBoundary =
      Math.min(
        100,
        (Math.floor(survey / DISPATCH_SEGMENT_SIZE) + 1) *
          DISPATCH_SEGMENT_SIZE,
      );

    // 次の境目までのスタミナ消費（調査済み部分と未踏部分で単価が違う）
    const knownPart = Math.max(
      0,
      Math.min(nextBoundary, initialSurvey) - survey,
    );
    const newPart = nextBoundary - survey - knownPart;
    const cost =
      knownPart * costPerPercent(survey) +
      newPart * costPerPercent(initialSurvey);

    if (stamina < cost) {
      // 境目までは届かない。残りスタミナで進める分だけ進んで帰還
      let remaining = stamina;
      if (knownPart > 0) {
        const advanceKnown = Math.min(
          knownPart,
          remaining / costPerPercent(survey),
        );
        survey += advanceKnown;
        remaining -= advanceKnown * costPerPercent(survey);
      }
      if (remaining > 0 && survey >= initialSurvey) {
        survey += remaining / costPerPercent(initialSurvey);
      }
      stamina = 0;
      break;
    }

    stamina -= cost;
    survey = nextBoundary;

    // チェックポイント（境目にあり、未突破のもの）
    const checkpoint = checkpoints.find(function (cp) {
      return cp.boundary === nextBoundary && !cp.cleared;
    });
    if (checkpoint) {
      const result = rollCheckpoint(adventurer, checkpoint);
      if (result.success) {
        markCheckpointCleared(area, placeIndex, checkpoint.boundary);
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

    // 道中イベント（境目を越えるたびに抽選）
    if (
      survey < 100 &&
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
        // 未突破チェックポイントの境目は飛び越えない（境目で止まる）
        const nextCheckpoint = checkpoints.find(function (cp) {
          return !cp.cleared && cp.boundary > survey;
        });
        const cap = nextCheckpoint ? nextCheckpoint.boundary : 100;
        const before = survey;
        survey = Math.min(cap, survey + outcome.survey);
        lines.push(
          outcome.label +
            "（調査度+" +
            Math.floor(survey - before) +
            "％）。",
        );
      }
    }
  }

  const finalSurvey = Math.min(100, Math.floor(survey));
  const gained = Math.max(0, finalSurvey - initialSurvey);
  const completed = initialSurvey < 100 && finalSurvey >= 100;

  // 区画到達（新規に越えた境目）の数
  let segmentsReached = 0;
  [25, 50, 75, 100].forEach(function (boundary) {
    if (initialSurvey < boundary && finalSurvey >= boundary) {
      segmentsReached++;
    }
  });

  // 調査度と地域連動（情報度・街道・大型・竜）を反映する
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

  addRegionInfo(area, {
    info: infoGain,
    road: roadGain,
    place: gained,
    placeIndex: placeIndex,
    large: largeGain,
    dragon: dragonGain,
  });

  // 地域限定の品の獲得（条件を満たした状態で探索したら、確率で入手）
  let itemEvent = null;
  if (
    typeof getEligibleRegionEventsForDispatch === "function" &&
    Math.random() < DISPATCH_ITEM_EVENT_CHANCE
  ) {
    const eligible = getEligibleRegionEventsForDispatch(area, placeIndex);
    if (eligible.length > 0) {
      const event = pickRandom(eligible);
      const master = grantRegionEventReward(event);
      if (master) {
        itemEvent = event;
        lines.push(event.text || formatRegionEventRewardText(event));
      }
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
  money += reward;

  // 評判（区画到達・踏破・チェックポイント初突破）
  const reputationGain =
    segmentsReached * DISPATCH_REPUTATION_SEGMENT +
    (completed ? DISPATCH_REPUTATION_COMPLETE : 0) +
    clearedNow.length * DISPATCH_REPUTATION_CHECKPOINT;
  reputation += reputationGain;

  // 友好度（完了で+5、踏破・突破で追加）
  const friendshipGain =
    FRIENDSHIP_GAIN_DISPATCH +
    (completed || clearedNow.length > 0
      ? FRIENDSHIP_GAIN_DISPATCH_BONUS
      : 0);
  if (typeof addFriendship === "function") {
    addFriendship(adventurer.id, friendshipGain);
  }

  // 実績・ランクアップ・不在
  const advProgress = getAdventurerProgress(adventurer.id);
  advProgress.totalDispatches++;
  const rankUps = addSurveyToProgress(adventurer, gained);

  const absenceTurns = completed
    ? DISPATCH_ABSENCE_TURNS.complete
    : finalSurvey >= DISPATCH_ABSENCE_DEEP_SURVEY
      ? DISPATCH_ABSENCE_TURNS.deep
      : DISPATCH_ABSENCE_TURNS.shallow;
  advProgress.awayUntilDay = day + absenceTurns;

  // 前回の派遣先として記録（繰り返し導線用）
  if (!isPlainObject(state.lastDispatchByAdventurer)) {
    state.lastDispatchByAdventurer = {};
  }
  state.lastDispatchByAdventurer[adventurer.id] = {
    area: area,
    placeIndex: placeIndex,
  };

  // 手土産（友好度に応じた確率。装飾品の gift 区分）
  if (typeof maybeGiveDecorationGift === "function") {
    maybeGiveDecorationGift(adventurer);
  }

  const result = {
    accepted: true,
    adventurer: adventurer,
    area: area,
    placeIndex: placeIndex,
    placeName: placeName,
    initialSurvey: initialSurvey,
    finalSurvey: finalSurvey,
    gained: gained,
    completed: completed,
    segmentsReached: segmentsReached,
    clearedCheckpoints: clearedNow,
    stoppedAtCheckpoint: stoppedAtCheckpoint,
    itemEvent: itemEvent,
    reward: reward,
    reputationGain: reputationGain,
    friendshipGain: friendshipGain,
    rankUps: rankUps,
    absenceTurns: absenceTurns,
    lines: lines,
  };

  // 記録とログ
  recordDispatchHistory(result);
  addLog(day + "日目：" + formatDispatchResultText(result));
  if (reputationGain > 0 && typeof pushTelop === "function") {
    pushTelop(
      area + "「" + placeName + "」の調査が進み、評判が上がった",
    );
  }
  rankUps.forEach(function (rank) {
    addLog(
      day +
        "日目：" +
        adventurer.name +
        "のランクが" +
        rank +
        "に上がった。",
    );
    if (typeof pushTelop === "function") {
      pushTelop(adventurer.name + "のランクが" + rank + "に上がった");
    }
  });

  saveGame();
  updateStatus();
  return result;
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

// 派遣結果の要約文（ログ・記録・結果表示で共用）
function formatDispatchResultText(result) {
  if (!result.accepted) {
    return result.lines.join("");
  }

  const parts = [];
  parts.push(
    result.adventurer.name +
      "は" +
      result.area +
      "「" +
      result.placeName +
      "」を調査した（調査度 " +
      result.initialSurvey +
      "％→" +
      result.finalSurvey +
      "％" +
      (result.completed ? "・踏破" : "") +
      "）。",
  );
  result.lines.forEach(function (line) {
    parts.push(line);
  });
  parts.push(
    "開拓本部から礼金" +
      result.reward +
      " G" +
      (result.reputationGain > 0
        ? "、評判+" + result.reputationGain
        : "") +
      "。次に来店するのは" +
      (result.absenceTurns + 1) +
      "日後。",
  );
  if (result.rankUps.length > 0) {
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
    day: day,
    adventurerId: result.adventurer.id,
    adventurerName: result.adventurer.name,
    area: result.area,
    placeName: result.placeName,
    initialSurvey: result.initialSurvey,
    finalSurvey: result.finalSurvey,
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
        dest.survey + "％" + (dest.survey >= 100 ? "（踏破）" : ""),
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
