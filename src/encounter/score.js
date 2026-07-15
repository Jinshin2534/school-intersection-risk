// 遭遇スコアの JS 移植（encounter_model/{geo,matching,nudge,scoring}.py の忠実な再現）。
// バックエンドを持たず、ブラウザで登録した実経路をライブ採点するために使う。
// 設定は encounters.json の config を単一ソースとして受け取る。

const LAT_M = 110540.0;
const LON_M = 111320.0;

export function makeProjector(lat0, lon0) {
  const k = Math.cos((lat0 * Math.PI) / 180);
  return (lat, lon) => [(lon - lon0) * LON_M * k, (lat - lat0) * LAT_M];
}

export const clip01 = (x) => Math.min(1, Math.max(0, x));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function pointSegDistance(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const seg2 = dx * dx + dy * dy;
  if (seg2 < 1e-12) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / seg2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

export function pointPolylineDistance(p, pts) {
  if (pts.length === 1) return dist(p, pts[0]);
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i += 1) {
    best = Math.min(best, pointSegDistance(p, pts[i], pts[i + 1]));
  }
  return best;
}

export function arcDistanceToPoint(pts, target) {
  let bestD = Infinity;
  let bestArc = 0;
  let acc = 0;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const segLen = Math.hypot(dx, dy);
    const seg2 = dx * dx + dy * dy;
    let t = 0;
    let c = a;
    if (seg2 >= 1e-12) {
      t = Math.max(0, Math.min(1, ((target[0] - a[0]) * dx + (target[1] - a[1]) * dy) / seg2));
      c = [a[0] + t * dx, a[1] + t * dy];
    }
    const d = Math.hypot(target[0] - c[0], target[1] - c[1]);
    if (d < bestD) {
      bestD = d;
      bestArc = acc + t * segLen;
    }
    acc += segLen;
  }
  return bestArc;
}

export const hhmmToMin = (s) => {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
};
export const minToHhmm = (t) => {
  const v = Math.round(((t % 1440) + 1440) % 1440);
  return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
};

// ---- compat（緩いフィルタ + vibe） -----------------------------------------
const ageIndex = (band) => {
  const n = parseInt(String(band).split('-')[0], 10);
  return Number.isFinite(n) ? Math.floor(n / 5) : 5;
};
const seeks = (seeker, other) => {
  const s = seeker.seeking || 'any';
  return s === 'any' || s === other.gender ? 1 : 0;
};

export function compatScore(a, b, cfg) {
  const m = cfg.match;
  const floor = m.compat_floor;
  const dirA = seeks(a, b);
  const dirB = seeks(b, a);
  const seeking = 0.3 * ((dirA + dirB) / 2) + 0.7 * (dirA * dirB);
  const dAge = Math.abs(ageIndex(a.age_band) - ageIndex(b.age_band));
  const ageOk = dAge <= m.age_band_slack ? 1 : Math.max(0, 1 - 0.35 * (dAge - m.age_band_slack));
  const romance = a.romance === 'yes' && b.romance === 'yes' ? 1 : 0.25;
  const rawF = seeking * ageOk * romance;
  const f = floor + (1 - floor) * rawF;
  const ta = new Set(a.vibe_tags || []);
  const tb = new Set(b.vibe_tags || []);
  const uni = new Set([...ta, ...tb]);
  const inter = [...ta].filter((t) => tb.has(t)).length;
  const vibe = uni.size ? inter / uni.size : 0;
  const compat = f * ((1 - m.vibe_weight) + m.vibe_weight * vibe);
  return clip01(compat);
}

// ---- 候補角 / ナッジ / enc --------------------------------------------------
function candidateCorners(myPts, otherPts, cornersXY, cfg, myMeta, otherMeta) {
  const buf = cfg.match.overlap_buffer_m;
  const out = [];
  for (const c of cornersXY) {
    const da = pointPolylineDistance(c.xy, myPts);
    if (da > buf) continue;
    const db = pointPolylineDistance(c.xy, otherPts);
    if (db > buf) continue;
    out.push({
      corner: c,
      dist_a: da,
      dist_b: db,
      arr_a: myMeta.start + arcDistanceToPoint(myPts, c.xy) / myMeta.speed,
      arr_b: otherMeta.start + arcDistanceToPoint(otherPts, c.xy) / otherMeta.speed,
    });
  }
  return out;
}

function planNudge(cand, cfg) {
  const capM = cfg.nudge.detour_cap_m;
  const capT = cfg.nudge.nudge_time_cap_min;
  const detourA = 2 * cand.dist_a;
  const detourB = 2 * cand.dist_b;
  const gap = cand.arr_a - cand.arr_b;
  const half = gap / 2;
  const shiftA = Math.max(-capT, Math.min(capT, -half));
  const shiftB = Math.max(-capT, Math.min(capT, half));
  const residual = Math.abs(cand.arr_a + shiftA - (cand.arr_b + shiftB));
  const feasible = detourA <= capM && detourB <= capM && residual <= cfg.match.time_window_min;
  return {
    feasible,
    detour_a_m: detourA,
    detour_b_m: detourB,
    shift_a_min: shiftA,
    shift_b_min: shiftB,
    residual_gap_min: residual,
    meet_min: (cand.arr_a + shiftA + cand.arr_b + shiftB) / 2,
  };
}

function encounterFactors(cand, compat, cfg) {
  const buf = cfg.match.overlap_buffer_m;
  const win = cfg.match.time_window_min;
  const w = cfg.score;
  const nud = planNudge(cand, cfg);
  const space = 1 - clip01((cand.dist_a + cand.dist_b) / (2 * buf));
  const time = 1 - clip01(nud.residual_gap_min / win);
  const quality = cand.corner.quality;
  let enc = 100 * space ** w.w_space * time ** w.w_time * quality ** w.w_quality * compat ** w.w_compat;
  if (!nud.feasible) enc = 0;
  return {
    node_id: cand.corner.node_id,
    enc,
    factors: { space, time, quality, compat },
    nudge: nud,
    corner: cand.corner,
  };
}

// ---- 相手不在でも出る"縁ポテンシャル"（角の質だけ）--------------------------
// myRoute が通る良い角だけから、まだ誰もいない街でも成り立つスコアを出す。
export function routePotential(myRoute, enc) {
  const cfg = enc.config;
  const proj = makeProjector(enc.area.lat, enc.area.lon);
  const myPts = myRoute.latlon.map(([la, lo]) => proj(la, lo));
  const buf = cfg.match.overlap_buffer_m;
  const near = [];
  for (const c of enc.corners) {
    const d = pointPolylineDistance(proj(c.lat, c.lon), myPts);
    if (d <= buf) {
      near.push({ node_id: c.node_id, lat: c.lat, lon: c.lon, q: c.quality, quality_score: c.quality_score, dist: d });
    }
  }
  near.sort((a, b) => b.q - a.q);
  const k = cfg.score.potential_top_k || 5;
  const top = near.slice(0, k);
  // 上位K角の質の平均＝「あなたの経路のぶつかり角がどれだけ良いか」（経路ごとに差が出る）
  const potential = top.length ? (100 * top.reduce((s, c) => s + clip01(c.q), 0)) / top.length : 0;
  return { potential, corners: near, best: near[0] || null };
}

// ---- 公開 API ---------------------------------------------------------------
// myRoute: { latlon:[[lat,lon]..], start:"HH:MM", speed_mpm, profile:{gender,seeking,age_band,romance,vibe_tags} }
// enc: encounters.json
export function computeCrossings(myRoute, enc) {
  const cfg = enc.config;
  const proj = makeProjector(enc.area.lat, enc.area.lon);
  const myPts = myRoute.latlon.map(([la, lo]) => proj(la, lo));
  const myMeta = { start: hhmmToMin(myRoute.start), speed: myRoute.speed_mpm };
  const cornersXY = enc.corners.map((c) => ({ ...c, xy: proj(c.lat, c.lon) }));
  const profById = Object.fromEntries(enc.profiles.map((p) => [p.id, p]));

  const results = [];
  for (const r of enc.routes) {
    const otherPts = r.latlon.map(([la, lo]) => proj(la, lo));
    const otherMeta = { start: hhmmToMin(r.start), speed: r.speed_mpm };
    const cands = candidateCorners(myPts, otherPts, cornersXY, cfg, myMeta, otherMeta);
    if (!cands.length) continue;
    const compat = compatScore(myRoute.profile, profById[r.user_id], cfg);
    const scored = cands
      .map((c) => encounterFactors(c, compat, cfg))
      .filter((s) => s.enc > 0);
    const best = scored.length ? scored.reduce((a, b) => (b.enc > a.enc ? b : a)) : null;
    results.push({
      user_id: r.user_id,
      profile: profById[r.user_id],
      route: r,
      compat,
      candidate_count: cands.length,
      best,
    });
  }
  results.sort((a, b) => (b.best?.enc ?? -1) - (a.best?.enc ?? -1));
  const pNone = results
    .filter((x) => x.best)
    .reduce((acc, x) => acc * (1 - clip01(x.best.enc / 100)), 1);
  const personalProbability = 100 * (1 - pNone);
  return { results, personalProbability };
}
