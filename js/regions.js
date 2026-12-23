// ===== このファイルについて =====
// 地方・情報度・調査度・開拓度。
//
// 地方（3×3 の9地方）ごとに、次の値を 0〜100 で持つ（state.regionProgress）：
//   info  ：情報度（その地方全体の理解度）
//   road  ：調査度（街道）
//   places：調査度合計（場所ごと。data/regions.json の場所の並びと同じ順）
//   placeAreas：場所ごとの4エリア（A〜D）の調査度（各0〜25）。
//     places[i] は placeAreas[i] の合計と常に一致させる（合計で判定する
//     場所解放条件・地域イベント条件・商会条件・開拓度は従来どおり）
//   large ：調査度（大型モンスター）
//   dragon：調査度（竜）
// 開拓度 ＝（info ＋ road ＋ places の合計 ＋ large ＋ dragon）÷（要素数 × 100）× 100％
// （要素数は places の数から自動で決まる。今のデータでは
//   要素数 13＝情報度1＋街道1＋場所9＋大型1＋竜1 なので、最大は 1300）
//
// 場所の段階解放：各地方の場所は9か所で、後半の場所には解放条件がある
// （A〜C は地方解放時から、D は A の調査度70、E は B の80、
//   F は C と D の70、G は E の70、H は F の70、I は G と H の70【仮置き】）
// （data/regions.json の unlock。同じ地方の他の場所の調査度が一定以上で解放）。
// 解放は調査度から導出する（isPlaceUnlocked）ので、未解放の場所には
// 情報交換・情報を買う・派遣などで調査度が付かず、世界の情報では
// 「未発見」と表示される。新しい場所が見つかったら、地方の解放と
// 同じ方式で1回だけ知らせる（checkPlaceUnlocks）。
//
// 値が増える出どころは3つ：
//   ① 派遣調査（dispatch.js から呼ばれる。場所の調査度が主で、
//      情報度・街道・大型・竜も連動して進む）
//   ② 酒場での会話の選択肢「情報を交換する」（冒険者ごと1日1回）
//   ③ 朝の行動（市場の買い物の噂話／商会の「情報を買う」）
// 時間経過による低下はなし。
//
// 地方の解放：開始時は南東だけが解放されていて、解放済みの地方に
// 隣り合う地方は、その地方の開拓度が一定以上になると解放される
// （isAreaUnlocked。閾値は config の REGION_UNLOCK_DEVELOPMENT_RATE）。
// 解放は進み具合から導出するので、旧セーブで進捗のある地方は
// そのまま解放済みになる。未解放の地方には派遣できず、
// 情報交換・情報を買う・市場の噂話の対象にもならない。
// 表示は「世界の情報」ビュー（地域情報の表）。

// ===== 地方のマスターデータ（data/regions.json）=====

// その地方のマスターデータを返す（なければ null）
function getRegionData(area) {
  if (!Array.isArray(regionsData)) return null;

  return (
    regionsData.find(function (region) {
      return region.area === area;
    }) || null
  );
}

// 地方の一覧を返す（マスターの並び順。読み込めていないときは既定の地方一覧で代用）
function getRegionAreas() {
  if (Array.isArray(regionsData) && regionsData.length > 0) {
    return regionsData.map(function (region) {
      return region.area;
    });
  }

  return ["東", "西", "南", "北", "中央"];
}

// その地方の場所の数を返す（マスターが無ければ 3）
function getRegionPlaceCount(area) {
  const region = getRegionData(area);
  return region ? region.places.length : 3;
}

// その地方の場所のデータを返す（{ name, unlock }。無ければ null）
// unlock は解放条件の一覧（[{ place, min }, ...]。空なら最初から探索できる）
function getRegionPlace(area, placeIndex) {
  const region = getRegionData(area);
  if (!region) return null;

  const place = region.places[placeIndex];
  if (!place) return null;

  // 読み込み時に { name, unlock } へそろえてあるが、文字列のままの
  // データでも扱えるようにしておく
  if (typeof place === "string") return { name: place, unlock: [] };
  return place;
}

// その地方の場所の名前を返す（番号は 0 から。無ければ「場所」）
function getRegionPlaceName(area, placeIndex) {
  const place = getRegionPlace(area, placeIndex);
  if (place && typeof place.name === "string") {
    return place.name;
  }
  return "場所" + (placeIndex + 1);
}

// その場所の解放条件の一覧を返す（条件が無ければ空の一覧＝最初から探索できる）
function getPlaceUnlockConditions(area, placeIndex) {
  const place = getRegionPlace(area, placeIndex);
  if (!place || !Array.isArray(place.unlock)) return [];
  return place.unlock;
}

// その場所に解放条件があるかを返す
function hasPlaceUnlockConditions(area, placeIndex) {
  return getPlaceUnlockConditions(area, placeIndex).length > 0;
}

// ===== 進み具合の作成・整形 =====

// 値1つを、0〜100 の整数に収める（数字でなければ 0）
function clampRegionValue(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.floor(value)));
}

// エリア調査度1つを、0〜25 の整数に収める（数字でなければ 0）
function clampPlaceAreaValue(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.min(
    DISPATCH_SEGMENT_SIZE,
    Math.max(0, Math.floor(value)),
  );
}

// 場所の調査度合計を、Aから順に25ずつ配分してエリア調査度にする
// （旧セーブ移行用。例：合計40 → A25・B15・C0・D0）
function distributePlaceSurveyToAreas(total) {
  let remaining = clampRegionValue(total);
  const areas = [];
  for (let i = 0; i < DISPATCH_AREA_COUNT; i++) {
    const value = Math.min(DISPATCH_SEGMENT_SIZE, remaining);
    areas.push(value);
    remaining -= value;
  }
  return areas;
}

// 保存データのエリア調査度を整える。
// 配列として保存されていればそれを正とし、無ければ合計から配分する
// （旧セーブ移行。合計と食い違う場合はエリア側を優先する）
function normalizePlaceAreas(savedAreas, total) {
  if (!Array.isArray(savedAreas)) {
    return distributePlaceSurveyToAreas(total);
  }
  const areas = [];
  for (let i = 0; i < DISPATCH_AREA_COUNT; i++) {
    areas.push(clampPlaceAreaValue(savedAreas[i]));
  }
  return areas;
}

// エリア調査度の合計（場所の調査度合計）
function sumPlaceAreas(areas) {
  return (areas || []).reduce(function (total, value) {
    return total + clampPlaceAreaValue(value);
  }, 0);
}

// エリア別の進み具合の表示（例："A5・B1・C0・D0"）
function formatPlaceAreaSurveys(areas) {
  const normalized = normalizePlaceAreas(areas, 0);
  return normalized
    .map(function (value, index) {
      return DISPATCH_AREA_LABELS[index] + value;
    })
    .join("・");
}

// 地方1つぶんの進み具合に placeAreas が無ければ補い、
// places（合計）をエリア合計に合わせる
function ensurePlaceAreas(progress, area) {
  const placeCount = getRegionPlaceCount(area);
  if (!Array.isArray(progress.places)) progress.places = [];
  if (!Array.isArray(progress.placeAreas)) progress.placeAreas = [];

  for (let i = 0; i < placeCount; i++) {
    progress.placeAreas[i] = normalizePlaceAreas(
      progress.placeAreas[i],
      progress.places[i],
    );
    progress.places[i] = sumPlaceAreas(progress.placeAreas[i]);
  }
  progress.places.length = placeCount;
  progress.placeAreas.length = placeCount;
  return progress;
}

// 地方1つぶんの、最初の進み具合を作る
function createDefaultRegionProgress(area) {
  const places = [];
  const placeAreas = [];
  for (let i = 0; i < getRegionPlaceCount(area); i++) {
    places.push(0);
    placeAreas.push([0, 0, 0, 0]);
  }

  return {
    info: 0,
    road: 0,
    places: places,
    placeAreas: placeAreas,
    large: 0,
    dragon: 0,
  };
}

// 全地方ぶんの、最初の進み具合を作る
function createAllRegionProgress() {
  const result = {};

  getRegionAreas().forEach(function (area) {
    result[area] = createDefaultRegionProgress(area);
  });

  return result;
}

// 保存データの regionProgress を整える（state.js の normalizeState から呼ばれる）
// 無い地方は初期値で作り、値は 0〜100 に収め、場所の数はマスターに合わせる
function normalizeRegionProgress(raw) {
  const result = {};
  const savedAll = isPlainObject(raw) ? raw : {};

  getRegionAreas().forEach(function (area) {
    const progress = createDefaultRegionProgress(area);
    const saved = isPlainObject(savedAll[area]) ? savedAll[area] : null;

    if (saved) {
      progress.info = clampRegionValue(saved.info);
      progress.road = clampRegionValue(saved.road);
      progress.large = clampRegionValue(saved.large);
      progress.dragon = clampRegionValue(saved.dragon);

      if (Array.isArray(saved.places)) {
        for (let i = 0; i < progress.places.length; i++) {
          progress.places[i] = clampRegionValue(saved.places[i]);
        }
      }

      // エリア調査度（旧セーブに無ければ合計をAから順に配分する移行。
      // 保存されていればエリア側を正として合計を合わせ直す）
      const savedAreas = Array.isArray(saved.placeAreas)
        ? saved.placeAreas
        : [];
      for (let i = 0; i < progress.places.length; i++) {
        progress.placeAreas[i] = normalizePlaceAreas(
          savedAreas[i],
          progress.places[i],
        );
        progress.places[i] = sumPlaceAreas(progress.placeAreas[i]);
      }
    }

    result[area] = progress;
  });

  return result;
}

// ===== 進み具合の読み書き =====

// その地方の進み具合を返す（state に無ければ初期値で作って入れる）
function getRegionProgress(area) {
  if (!state) return createDefaultRegionProgress(area);

  if (!isPlainObject(state.regionProgress)) {
    state.regionProgress = {};
  }

  if (!isPlainObject(state.regionProgress[area])) {
    state.regionProgress[area] = createDefaultRegionProgress(area);
  }

  return ensurePlaceAreas(state.regionProgress[area], area);
}

// その地方の情報・調査を増やす
// gains：{ info, road, place, placeAreas, placeIndex, large, dragon }
// （無い項目は 0）
// placeAreas は派遣調査用で、エリアごとの増加分 [A, B, C, D] を
// そのまま加える。place は合計への加算（情報交換・朝の行動用）で、
// Aから順に空きへ配分する。どちらも合計 places を合わせ直す。
// place / placeAreas は、placeIndex の指定があればその場所に、無ければ
// 「探索できる場所のうちランダムな1つ」に加わる
// （まだ見つかっていない場所には加わらない）
// 戻り値：{ placeIndex, placeName }（place を加えた場所。加えなければ placeIndex は -1）
function addRegionInfo(area, gains) {
  const result = { placeIndex: -1, placeName: null };
  if (!gains) return result;

  const progress = getRegionProgress(area);

  progress.info = clampRegionValue(progress.info + (gains.info || 0));
  progress.road = clampRegionValue(progress.road + (gains.road || 0));
  progress.large = clampRegionValue(progress.large + (gains.large || 0));
  progress.dragon = clampRegionValue(progress.dragon + (gains.dragon || 0));

  if (gains.place || Array.isArray(gains.placeAreas)) {
    const unlockedIndexes = getUnlockedPlaceIndexes(area);

    if (unlockedIndexes.length > 0) {
      const placeIndex =
        Number.isInteger(gains.placeIndex) &&
        unlockedIndexes.includes(gains.placeIndex)
          ? gains.placeIndex
          : pickRandom(unlockedIndexes);
      const areas = progress.placeAreas[placeIndex];

      if (Array.isArray(gains.placeAreas)) {
        // 派遣調査：エリアごとの増加分をそのまま加える（各25で頭打ち）
        for (let i = 0; i < DISPATCH_AREA_COUNT; i++) {
          const gain = gains.placeAreas[i];
          if (typeof gain === "number" && gain > 0) {
            areas[i] = clampPlaceAreaValue(areas[i] + gain);
          }
        }
      } else {
        // 合計への加算（情報交換など）：Aから順に空きへ配分する
        let remaining = Math.max(0, Math.floor(gains.place));
        for (let i = 0; i < DISPATCH_AREA_COUNT && remaining > 0; i++) {
          const gain = Math.min(
            DISPATCH_SEGMENT_SIZE - areas[i],
            remaining,
          );
          areas[i] += gain;
          remaining -= gain;
        }
      }
      progress.places[placeIndex] = sumPlaceAreas(areas);
      result.placeIndex = placeIndex;
      result.placeName = getRegionPlaceName(area, placeIndex);
    }
  }

  // 開拓が進んだことで新しい地方が解放されたら、ここで知らせる
  checkRegionUnlocks();

  // 調査が進んだことで新しい場所が見つかったら、ここで知らせる
  checkPlaceUnlocks();

  if (typeof saveGame === "function") saveGame();

  return result;
}

// 増えた内容を、短い文章にする（0 の項目は出さない）
// 例：「情報度+2、街道+3、場所「朝露の森」+4、大型「大岩熊」+5」
function formatRegionGainParts(area, gains, placeName) {
  if (!gains) return "";

  const region = getRegionData(area);
  const parts = [];

  if (gains.info) parts.push("情報度+" + gains.info);
  if (gains.road) parts.push("街道+" + gains.road);
  if (gains.place) {
    parts.push(
      "場所" + (placeName ? "「" + placeName + "」" : "") + "+" + gains.place,
    );
  }
  if (gains.large) {
    parts.push(
      "大型" + (region ? "「" + region.largeMonster + "」" : "") + "+" + gains.large,
    );
  }
  if (gains.dragon) {
    parts.push(
      "竜" + (region ? "「" + region.dragon + "」" : "") + "+" + gains.dragon,
    );
  }

  return parts.join("、");
}

// 進み具合そのものから開拓度（％）を計算する
// （情報度＋調査度の合計）÷（要素数×100）×100 を四捨五入する
function developmentRateFromProgress(progress) {
  const values = [progress.info, progress.road]
    .concat(progress.places)
    .concat([progress.large, progress.dragon]);

  const sum = values.reduce(function (total, value) {
    return total + value;
  }, 0);

  return Math.round((sum / (values.length * 100)) * 100);
}

// その地方の開拓度（％）を返す
function getDevelopmentRate(area) {
  return developmentRateFromProgress(getRegionProgress(area));
}

// ===== 地方の解放（開拓の広がり）=====
// 3×3 の地図で、上下左右に隣り合う地方どうしの対応表。
// 地図の並び（上が北）：
//   北西／北／北東
//   西／中央／東
//   南西／南／南東
const REGION_ADJACENCY = {
  北西: ["北", "西"],
  北: ["北西", "北東", "中央"],
  北東: ["北", "東"],
  西: ["北西", "中央", "南西"],
  中央: ["北", "西", "東", "南"],
  東: ["北東", "中央", "南東"],
  南西: ["西", "南"],
  南: ["南西", "中央", "南東"],
  南東: ["東", "南"],
};

// 進み具合のマップ（state.regionProgress）から、解放済みの地方の一覧を導出する
// 解放済みになるのは、次のいずれかを満たす地方：
//   ・開始地方（REGION_START_AREA）
//   ・すでに何らかの進捗（情報度・調査度のいずれか > 0）がある地方
//     （旧セーブで進んでいた地方が、解放ルールのせいで締め出されないように）
//   ・隣り合う解放済み地方のいずれかの開拓度が
//     REGION_UNLOCK_DEVELOPMENT_RATE ％以上になった地方
// 開拓度は下がらないので、導出した解放状態が後戻りすることはない
// 進み具合のマップ（state.regionProgress）から、その地方の進み具合を
// 欠けている項目は 0 で補って返す（解放の導出用。state を直接見ない）
function snapshotRegionProgress(progressMap, area) {
  const saved =
    isPlainObject(progressMap) && isPlainObject(progressMap[area])
      ? progressMap[area]
      : {};

  const places = [];
  const placeCount = getRegionPlaceCount(area);
  for (let i = 0; i < placeCount; i++) {
    // 合計が保存されていればそれ、無ければエリア調査度の合計
    // （エリア側だけあるデータでも解放判定がずれないように）
    if (Array.isArray(saved.places) && typeof saved.places[i] === "number") {
      places.push(saved.places[i]);
    } else if (
      Array.isArray(saved.placeAreas) &&
      Array.isArray(saved.placeAreas[i])
    ) {
      places.push(sumPlaceAreas(saved.placeAreas[i]));
    } else {
      places.push(0);
    }
  }

  return {
    info: typeof saved.info === "number" ? saved.info : 0,
    road: typeof saved.road === "number" ? saved.road : 0,
    places: places,
    large: typeof saved.large === "number" ? saved.large : 0,
    dragon: typeof saved.dragon === "number" ? saved.dragon : 0,
  };
}

function computeUnlockedAreas(progressMap) {
  const areas = getRegionAreas();

  const progressOf = function (area) {
    return snapshotRegionProgress(progressMap, area);
  };

  const unlocked = new Set();

  areas.forEach(function (area) {
    if (area === REGION_START_AREA) {
      unlocked.add(area);
      return;
    }

    const progress = progressOf(area);
    const hasProgress =
      progress.info > 0 ||
      progress.road > 0 ||
      progress.large > 0 ||
      progress.dragon > 0 ||
      progress.places.some(function (value) {
        return value > 0;
      });

    if (hasProgress) unlocked.add(area);
  });

  // 隣接ルールで広がるぶんを、広がらなくなるまで繰り返し判定する
  let changed = true;
  while (changed) {
    changed = false;

    areas.forEach(function (area) {
      if (unlocked.has(area)) return;

      const neighbors = REGION_ADJACENCY[area] || [];
      const opened = neighbors.some(function (neighbor) {
        return (
          unlocked.has(neighbor) &&
          developmentRateFromProgress(progressOf(neighbor)) >=
            REGION_UNLOCK_DEVELOPMENT_RATE
        );
      });

      if (opened) {
        unlocked.add(area);
        changed = true;
      }
    });
  }

  return areas.filter(function (area) {
    return unlocked.has(area);
  });
}

// その地方が解放済みかを返す
function isAreaUnlocked(area) {
  return getUnlockedAreas().includes(area);
}

// 解放済みの地方の一覧を返す（マスターの並び順＝地図の表示順）
function getUnlockedAreas() {
  return computeUnlockedAreas(state ? state.regionProgress : null);
}

// 解放済みの地方からランダムに1つ選ぶ（解放済みが無ければ全地方から選ぶ）
function pickRandomUnlockedArea() {
  const unlocked = getUnlockedAreas();
  return pickRandom(unlocked.length > 0 ? unlocked : getRegionAreas());
}

// 新しく解放された地方があれば、テロップと記録で知らせる
// 「把握している解放済み地方」（state.knownUnlockedAreas）と導出結果を比べ、
// 増えたぶんだけを1回だけ知らせる。進み具合が増えるたび
// （addRegionInfo の最後）に呼ばれる。
function checkRegionUnlocks() {
  if (!state) return [];

  const current = getUnlockedAreas();

  // 把握リストが無い（想定外の経路で作られた state など）ときは、
  // 通知せずに現在の一覧で初期化するだけにする
  if (!Array.isArray(state.knownUnlockedAreas)) {
    state.knownUnlockedAreas = current;
    return [];
  }

  const known = state.knownUnlockedAreas;
  const newly = current.filter(function (area) {
    return !known.includes(area);
  });

  if (newly.length === 0) return [];

  newly.forEach(function (area) {
    addLog(day + "日目：" + area + "の地方への道が開けた。");

    if (typeof pushTelop === "function") {
      pushTelop(area + "の地方への道が開けた");
    }
  });

  state.knownUnlockedAreas = current;

  if (typeof saveGame === "function") saveGame();

  return newly;
}

// ===== 場所の段階解放 =====
// 解放条件のある場所について、進み具合から解放状態を導出する。
// 調査度は下がらないので、導出した解放状態が後戻りすることはない。
// 把握リスト（state.knownUnlockedPlaces）では、場所を
// 「地方:番号」（例 "東:3"）の文字列で表す。

// 場所の把握用キーを作る
function placeUnlockKey(area, placeIndex) {
  return area + ":" + placeIndex;
}

// 進み具合のマップから、解放済みの「条件つき場所」のキー一覧を導出する
// （条件のない場所は対象外。地方が未解放なら、その地方の場所は出てこない）
function computeUnlockedPlaces(progressMap) {
  const unlockedAreas = computeUnlockedAreas(progressMap);
  const keys = [];

  unlockedAreas.forEach(function (area) {
    const progress = snapshotRegionProgress(progressMap, area);
    const placeCount = getRegionPlaceCount(area);

    for (let placeIndex = 0; placeIndex < placeCount; placeIndex++) {
      const conditions = getPlaceUnlockConditions(area, placeIndex);
      if (conditions.length === 0) continue;

      const opened = conditions.every(function (condition) {
        return (progress.places[condition.place] || 0) >= condition.min;
      });

      if (opened) keys.push(placeUnlockKey(area, placeIndex));
    }
  });

  return keys;
}

// その場所が探索できる（解放済み）かを返す
// 地方が未解放なら、その地方の場所はすべて未解放
function isPlaceUnlocked(area, placeIndex) {
  if (!isAreaUnlocked(area)) return false;

  const conditions = getPlaceUnlockConditions(area, placeIndex);
  if (conditions.length === 0) return true;

  const progress = getRegionProgress(area);

  return conditions.every(function (condition) {
    return (progress.places[condition.place] || 0) >= condition.min;
  });
}

// その地方で探索できる場所の番号の一覧を返す
function getUnlockedPlaceIndexes(area) {
  const indexes = [];
  const placeCount = getRegionPlaceCount(area);

  for (let placeIndex = 0; placeIndex < placeCount; placeIndex++) {
    if (isPlaceUnlocked(area, placeIndex)) indexes.push(placeIndex);
  }

  return indexes;
}

// 新しく見つかった場所があれば、テロップと記録で知らせる
// 地方の解放（checkRegionUnlocks）と同じ方式で、「把握している
// 見つけた場所」（state.knownUnlockedPlaces）と導出結果を比べ、
// 増えたぶんだけを1回だけ知らせる。進み具合が増えるたび
// （addRegionInfo の最後）に呼ばれる。
function checkPlaceUnlocks() {
  if (!state) return [];

  const current = computeUnlockedPlaces(state.regionProgress);

  // 把握リストが無いときは、通知せずに現在の一覧で初期化するだけにする
  if (!Array.isArray(state.knownUnlockedPlaces)) {
    state.knownUnlockedPlaces = current;
    return [];
  }

  const known = state.knownUnlockedPlaces;
  const newly = current.filter(function (key) {
    return !known.includes(key);
  });

  if (newly.length === 0) return [];

  newly.forEach(function (key) {
    const separator = key.lastIndexOf(":");
    const area = key.slice(0, separator);
    const placeIndex = Number(key.slice(separator + 1));
    const placeName = getRegionPlaceName(area, placeIndex);
    const message =
      area + "で新しい探索場所『" + placeName + "』が見つかった";

    addLog(day + "日目：" + message + "。");

    if (typeof pushTelop === "function") {
      pushTelop(message);
    }
  });

  state.knownUnlockedPlaces = current;

  if (typeof saveGame === "function") saveGame();

  return newly;
}

// ===== 出どころ①：派遣調査（dispatch.js から呼ばれる）=====
// 場所の調査度と、連動する情報度・街道・大型・竜は、
// dispatch.js が翌朝の報告（applyPendingDispatchReports）で addRegionInfo により加算する。

// ===== 出どころ②：酒場での情報交換 =====
// 冒険者ごとに1日1回まで（その日だけの記録。保存しない）。
// 対応4種の1つで、1日1つの対応の消費に吸収されている
// （tavern.js の todaysActionsUsed。"exchange" として消費する）。

var todaysInfoExchanges = {};

function resetTodaysInfoExchanges() {
  todaysInfoExchanges = {};
}

// 情報交換の中身（酒場の営業中と、朝の広場で共用する）
// ランダムな地方について、冒険者のランクと店主との関係性（友好度と
// 好みの判明率の平均）に応じた量の
// 情報度・場所・大型モンスターの情報が増える（竜と街道は増えない）。
// 結果を { dialogue, logText } で返す。dialogue は画面表示用で、
// 好み・能力の会話と同じく冒険者の切り出しセリフ1行＋要約行の
// 短い形（見出し・店主のセリフなし。2026-12-18）。
// 内訳（基本／関係性ボーナス／装飾品）は要約行に残す。
// logText はログ用の従来文。1日1回などの回数制限や、対応の消費は、
// 呼び出し側（営業中は todaysInfoExchanges と todaysActionsUsed、
// 広場は広場の訪問状態）で管理する。
function performInfoExchange(adventurer) {
  const rank = getAdventurerRank(adventurer);
  const base = REGION_INFO_EXCHANGE_BY_RANK[rank] || 1;

  const relationship = getRelationshipScore(adventurer);
  let bonus = 0;
  if (relationship >= REGION_INFO_EXCHANGE_RELATIONSHIP_MIN_3) {
    bonus = REGION_INFO_EXCHANGE_RELATIONSHIP_BONUS_3;
  } else if (relationship >= REGION_INFO_EXCHANGE_RELATIONSHIP_MIN_2) {
    bonus = REGION_INFO_EXCHANGE_RELATIONSHIP_BONUS_2;
  } else if (relationship >= REGION_INFO_EXCHANGE_RELATIONSHIP_MIN_1) {
    bonus = REGION_INFO_EXCHANGE_RELATIONSHIP_BONUS_1;
  }

  const total = base + bonus;
  const area = pickRandomUnlockedArea();

  // 装飾品の効果：情報量そのものへの加算【仮置き】
  // infoBonus（全体）と、選ばれた地方が対象の infoRegionBonus（地方土産系）を足す
  const decorationBonus =
    (typeof getDecorationEffectValue === "function"
      ? getDecorationEffectValue("infoBonus")
      : 0) +
    (typeof getDecorationRegionInfoBonus === "function"
      ? getDecorationRegionInfoBonus(area)
      : 0);
  const effectiveTotal = total + decorationBonus;

  const gains = {
    info: effectiveTotal,
    place: effectiveTotal,
    large: Math.ceil(effectiveTotal / 2),
  };

  const applied = addRegionInfo(area, gains);
  const parts = formatRegionGainParts(area, gains, applied.placeName);

  const breakdown =
    "基本" +
    base +
    "（ランク" +
    rank +
    "）" +
    (bonus > 0 ? "＋関係性ボーナス" + bonus : "") +
    (decorationBonus > 0 ? "＋装飾品の効果" + decorationBonus : "");

  const summary =
    area + "の情報が集まった（" + parts + "）。" + breakdown;

  return {
    dialogue:
      adventurer.name +
      "「" +
      buildInfoExchangeLine(adventurer, area) +
      "」\n（→" +
      summary +
      "）",
    logText:
      adventurer.name +
      "と情報を交換した。" +
      area +
      "の情報が集まった（" +
      parts +
      "）。（" +
      breakdown +
      "）",
  };
}

// 「情報交換」ボタンの処理
// 中身は performInfoExchange（朝の広場と共用）。
// 情報交換はその日のその冒険者への対応1つぶんになる
// （交換したら、好みの会話・能力の会話・雑談はできない。
//   友好度は上がらない。派遣は後のフェイズで別枠）。
function exchangeInfoWithAdventurer(index) {
  if (phase !== "tavern") return;
  if (index !== currentAdventurerIndex) return;

  const adventurer = adventurers[index];
  if (!adventurer) return;

  // 今日の対応は1つだけ（他の対応を済ませた相手とは交換できない）
  if (
    typeof hasUsedTodaysAction === "function" &&
    hasUsedTodaysAction(adventurer.id)
  ) {
    return;
  }

  // 機嫌が悪い冒険者とは、情報を交換できない
  if (typeof isTodaysMoodBad === "function" && isTodaysMoodBad(index)) {
    return;
  }

  const resultBox = document.getElementById("dialogue" + index);
  if (!resultBox) return;

  const showResult = function (text) {
    resultBox.textContent = text;
    resultBox.hidden = false;
  };

  if (todaysInfoExchanges[adventurer.id]) {
    showResult(adventurer.name + "とは、今日はもう情報を交換しました。");
    return;
  }

  todaysInfoExchanges[adventurer.id] = true;

  const result = performInfoExchange(adventurer);

  showResult(result.dialogue);
  addLog(day + "日目：" + result.logText);

  // 今日の対応を消費する（他の対応はできなくなり、
  // まだなら対応済みになって「次へ」ボタンが出る）
  if (typeof consumeAdventurerAction === "function") {
    consumeAdventurerAction(index, "exchange");
  }
}

// ===== 出どころ③：朝の行動（morning.js から呼ばれる）=====

// 市場の噂話：ランダムな地方の情報が少し集まる
// 市場の「買い物をする」を終えたときに呼ばれる。戻り値は結果の文章。
function applyMarketRumor() {
  const area = pickRandomUnlockedArea();
  const applied = addRegionInfo(area, REGION_MARKET_RUMOR_GAINS);

  return (
    "噂話で" +
    area +
    "の情報が少し集まった（" +
    formatRegionGainParts(area, REGION_MARKET_RUMOR_GAINS, applied.placeName) +
    "）。"
  );
}

// 商会の「情報を買う」：お金を払って、ランダムな地方の情報・調査が多めに進む
// 竜の情報は REGION_INFO_BUY_DRAGON_CHANCE の確率で当たったときだけ増える。
// お金が足りなければ何も消費せず、その旨の文章を返す。
function buyRegionInfo() {
  if (money < REGION_INFO_BUY_COST) {
    return (
      "情報を買うには " +
      REGION_INFO_BUY_COST +
      " G が必要ですが、所持金が " +
      money +
      " G しかありません。"
    );
  }

  money -= REGION_INFO_BUY_COST;

  const area = pickRandomUnlockedArea();

  const gains = {
    info: REGION_INFO_BUY_GAINS.info,
    road: REGION_INFO_BUY_GAINS.road,
    place: REGION_INFO_BUY_GAINS.place,
    large: REGION_INFO_BUY_GAINS.large,
    dragon:
      Math.random() < REGION_INFO_BUY_DRAGON_CHANCE
        ? REGION_INFO_BUY_DRAGON_GAIN
        : 0,
  };

  const applied = addRegionInfo(area, gains);

  updateStatus();

  return (
    "商会で情報を買った（" +
    REGION_INFO_BUY_COST +
    " G）。" +
    area +
    "の情報が集まった（" +
    formatRegionGainParts(area, gains, applied.placeName) +
    "）。"
  );
}

// ===== 地域情報の表示（見たいときだけ）=====

// 地域情報を、表として表示する（地方ごとに1行）
function renderRegionInfo(container) {
  if (!container) return;

  container.replaceChildren();

  const areas = getRegionAreas();

  if (areas.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = "地方データがありません。";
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
      { text: "地方" },
      { text: "情報度", num: true },
      { text: "街道" },
      { text: "場所" },
      { text: "大型" },
      { text: "竜" },
      { text: "開拓度", num: true },
    ],
    true,
  );

  areas.forEach(function (area) {
    // 未解放の地方は、地方名と「未開拓」だけを出す
    // （調査要素の名前や数値は伏せる）
    if (!isAreaUnlocked(area)) {
      addRow(
        [
          { text: area },
          { text: "未開拓" },
          { text: "" },
          { text: "" },
          { text: "" },
          { text: "" },
          { text: "" },
        ],
        false,
      );
      return;
    }

    const region = getRegionData(area);
    const progress = getRegionProgress(area);

    // まだ見つかっていない場所は、名前も調査度も伏せて「未発見」と出す
    const placesText = progress.places
      .map(function (value, placeIndex) {
        if (!isPlaceUnlocked(area, placeIndex)) return "未発見";
        return (
          getRegionPlaceName(area, placeIndex) +
          "：" +
          value +
          "（" +
          formatPlaceAreaSurveys(progress.placeAreas[placeIndex]) +
          "）"
        );
      })
      .join("、");

    addRow(
      [
        { text: area },
        { text: String(progress.info), num: true },
        { text: (region ? region.roadName : "街道") + "：" + progress.road },
        { text: placesText },
        {
          text:
            (region ? region.largeMonster : "大型モンスター") +
            "：" +
            progress.large,
        },
        { text: (region ? region.dragon : "竜") + "：" + progress.dragon },
        { text: getDevelopmentRate(area) + "%", num: true },
      ],
      false,
    );
  });

  container.appendChild(table);
}

// 地域情報の表示／非表示を切り替える（開くたびに最新の内容で作り直す）
function toggleRegionInfo(targetId) {
  const container = document.getElementById(targetId);
  if (!container) return;

  if (container.hidden) {
    renderRegionInfo(container);
    container.hidden = false;
  } else {
    container.hidden = true;
  }
}

// 「世界の情報」のビューの地域情報を、最新の内容で描き直す
function refreshOpenRegionInfos() {
  const el = document.getElementById("regionInfoView");
  if (el) renderRegionInfo(el);
}
