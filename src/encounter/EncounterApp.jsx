import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Footprints, Sparkles, Play, MapPin, Clock } from 'lucide-react';
import encounters from '../../outputs_oin/encounters.json';

const CENTER = [encounters.area.lat, encounters.area.lon];

// ---- lookups --------------------------------------------------------------
const profById = Object.fromEntries(encounters.profiles.map((p) => [p.id, p]));
const routeByUser = Object.fromEntries(encounters.routes.map((r) => [r.user_id, r]));
const cornerById = Object.fromEntries(encounters.corners.map((c) => [c.node_id, c]));

// ---- helpers --------------------------------------------------------------
function qualityColor(q) {
  if (q >= 80) return '#1f9d55';
  if (q >= 65) return '#57b17a';
  if (q >= 50) return '#caa230';
  return '#aeb7c2';
}

function name(uid) {
  return profById[uid]?.display_name ?? uid;
}

// path = [[lat,lon],...]; return position at fraction f in [0,1] by arc length
function interpolateLatLng(path, f) {
  if (path.length === 1) return path[0];
  const segs = [];
  let total = 0;
  for (let i = 0; i < path.length - 1; i += 1) {
    const d = Math.hypot(path[i + 1][0] - path[i][0], path[i + 1][1] - path[i][1]);
    segs.push(d);
    total += d;
  }
  if (total < 1e-12) return path[0];
  let target = Math.max(0, Math.min(1, f)) * total;
  for (let i = 0; i < segs.length; i += 1) {
    if (target <= segs[i]) {
      const t = segs[i] < 1e-12 ? 0 : target / segs[i];
      return [
        path[i][0] + t * (path[i + 1][0] - path[i][0]),
        path[i][1] + t * (path[i + 1][1] - path[i][1]),
      ];
    }
    target -= segs[i];
  }
  return path[path.length - 1];
}

// sub-path of a route from start up to the vertex nearest the meeting corner,
// then the exact corner point (so the avatar walks to the bump corner).
function pathToCorner(route, corner) {
  const pts = route.latlon;
  const target = [corner.lat, corner.lon];
  let bestI = 0;
  let bestD = Infinity;
  pts.forEach((p, i) => {
    const d = Math.hypot(p[0] - target[0], p[1] - target[1]);
    if (d < bestD) {
      bestD = d;
      bestI = i;
    }
  });
  return [...pts.slice(0, bestI + 1), target];
}

function avatarIcon(prof, dim = 30) {
  return L.divIcon({
    className: 'enc-avatar',
    html: `<span style="--ring:${prof.color}">${prof.emoji}</span>`,
    iconSize: [dim, dim],
    iconAnchor: [dim / 2, dim / 2],
  });
}

// ---- map ------------------------------------------------------------------
function EncounterMap({ pair, progress }) {
  const el = useRef(null);
  const map = useRef(null);
  const cornerLayer = useRef(null);
  const pairLayer = useRef(null);
  const avatarLayer = useRef(null);
  const avatarsRef = useRef(null);

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { zoomControl: false, preferCanvas: true }).setView(CENTER, 16);
    L.control.zoom({ position: 'bottomright' }).addTo(m);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 20,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(m);

    cornerLayer.current = L.layerGroup().addTo(m);
    pairLayer.current = L.layerGroup().addTo(m);
    avatarLayer.current = L.layerGroup().addTo(m);

    // base: all corners colored by "good bump corner" quality; heat corners glow
    encounters.corners.forEach((c) => {
      const heat = encounters.heatmap[c.node_id];
      L.circleMarker([c.lat, c.lon], {
        radius: heat ? 8 + Math.min(14, heat / 8) : 4 + c.quality_score / 40,
        color: heat ? '#b8860b' : qualityColor(c.quality_score),
        fillColor: qualityColor(c.quality_score),
        fillOpacity: heat ? 0.9 : 0.5,
        weight: heat ? 2.5 : 1,
      })
        .bindPopup(
          `<div class="map-popup"><strong>角の質 ${c.quality_score.toFixed(0)}</strong>`
            + `<span>${c.type} / 次数${c.degree}</span>`
            + `<span>${c.reasons}</span>`
            + (heat ? `<span>この角の縁の起きやすさ ${heat.toFixed(0)}</span>` : '')
            + '</div>',
        )
        .addTo(cornerLayer.current);
    });

    map.current = m;
    return () => {
      m.remove();
      map.current = null;
    };
  }, []);

  // draw selected pair routes + meeting corner
  useEffect(() => {
    const layer = pairLayer.current;
    if (!layer) return;
    layer.clearLayers();
    avatarLayer.current.clearLayers();
    avatarsRef.current = null;
    if (!pair || !pair.best) return;

    const ra = routeByUser[pair.a];
    const rb = routeByUser[pair.b];
    const pa = profById[pair.a];
    const pb = profById[pair.b];
    const corner = cornerById[pair.best.node_id];

    L.polyline(ra.latlon, { color: pa.color, weight: 4, opacity: 0.75 }).addTo(layer);
    L.polyline(rb.latlon, { color: pb.color, weight: 4, opacity: 0.75 }).addTo(layer);

    L.circleMarker([corner.lat, corner.lon], {
      radius: 13,
      color: '#b8860b',
      fillColor: '#f4c430',
      fillOpacity: 0.85,
      weight: 3,
    })
      .bindTooltip(`ぶつかる角（品質${corner.quality_score.toFixed(0)}）`, { direction: 'top' })
      .addTo(layer);

    map.current.flyToBounds(
      L.latLngBounds([...ra.latlon, ...rb.latlon]).pad(0.35),
      { duration: 0.5 },
    );

    // prepare avatars at route starts
    const aMark = L.marker(ra.latlon[0], { icon: avatarIcon(pa) }).addTo(avatarLayer.current);
    const bMark = L.marker(rb.latlon[0], { icon: avatarIcon(pb) }).addTo(avatarLayer.current);
    avatarsRef.current = {
      a: aMark,
      b: bMark,
      pathA: pathToCorner(ra, corner),
      pathB: pathToCorner(rb, corner),
    };
  }, [pair]);

  // move avatars along their path by progress
  useEffect(() => {
    const av = avatarsRef.current;
    if (!av) return;
    av.a.setLatLng(interpolateLatLng(av.pathA, progress));
    av.b.setLatLng(interpolateLatLng(av.pathB, progress));
  }, [progress]);

  return <div className="map" ref={el} aria-label="縁マップ" />;
}

function ScoreBar({ label, value, color }) {
  return (
    <div className="score-bar">
      <div className="score-bar__header">
        <span>{label}</span>
        <strong>{Math.round(value * 100)}</strong>
      </div>
      <div className="score-bar__track">
        <span style={{ width: `${Math.max(4, Math.min(100, value * 100))}%`, background: color }} />
      </div>
    </div>
  );
}

function RevealModal({ pair, onClose }) {
  const [connected, setConnected] = useState(false);
  const pa = profById[pair.a];
  const pb = profById[pair.b];
  const corner = cornerById[pair.best.node_id];

  return (
    <div className="reveal-overlay" onClick={onClose} role="presentation">
      <div className="reveal-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <p className="reveal-kicker">
          <Sparkles size={15} /> さっき、{corner.type}の角で。
        </p>
        {connected ? (
          <div className="reveal-connected">
            <h2>つながりました</h2>
            <p>ここから先は、二人のペースで。</p>
          </div>
        ) : (
          <>
            <div className="reveal-people">
              {[pa, pb].map((p) => (
                <div className="reveal-person" key={p.id}>
                  <span className="reveal-face" style={{ '--ring': p.color }}>{p.emoji}</span>
                  <strong>{p.display_name}</strong>
                  <small>{p.age_band}</small>
                  <p>{p.bio}</p>
                  <div className="reveal-tags">
                    {p.vibe_tags.map((t) => <span key={t}>{t}</span>)}
                  </div>
                </div>
              ))}
            </div>
            <button type="button" className="reveal-connect" onClick={() => setConnected(true)}>
              つながる
            </button>
          </>
        )}
        <button type="button" className="reveal-close" onClick={onClose}>閉じる</button>
      </div>
    </div>
  );
}

export default function EncounterApp() {
  const pairs = encounters.pairs;
  const [selectedIdx, setSelectedIdx] = useState(pairs.findIndex((p) => p.best) || 0);
  const [userFilter, setUserFilter] = useState(null);
  const [progress, setProgress] = useState(0);
  const [revealPair, setRevealPair] = useState(null);
  const raf = useRef(null);

  const pair = pairs[selectedIdx];
  const personalSorted = useMemo(
    () => Object.entries(encounters.personal).sort((a, b) => b[1].probability - a[1].probability),
    [],
  );
  const visiblePairs = useMemo(
    () => pairs.filter((p) => !userFilter || p.a === userFilter || p.b === userFilter),
    [userFilter, pairs],
  );

  function runToday() {
    if (!pair?.best) return;
    setRevealPair(null);
    setProgress(0);
    const start = performance.now();
    const dur = 2400;
    cancelAnimationFrame(raf.current);
    const step = (now) => {
      const t = Math.min(1, (now - start) / dur);
      setProgress(t);
      if (t < 1) {
        raf.current = requestAnimationFrame(step);
      } else {
        setRevealPair(pair);
      }
    };
    raf.current = requestAnimationFrame(step);
  }

  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  useEffect(() => { setProgress(0); setRevealPair(null); }, [selectedIdx]);

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <header className="app-header">
          <div className="brand">
            <Footprints size={24} />
            <div>
              <h1>まちで、すれ違う</h1>
              <p>同じ街を使う人と、自然に交差する</p>
            </div>
          </div>
        </header>

        <section className="filter-section">
          <div className="section-title"><Sparkles size={16} /><span>今日の遭遇確率</span></div>
          <div className="prob-list">
            {personalSorted.map(([uid, info]) => (
              <button
                type="button"
                key={uid}
                className={`prob-chip ${userFilter === uid ? 'is-active' : ''}`}
                onClick={() => setUserFilter(userFilter === uid ? null : uid)}
                title={name(uid)}
              >
                <span className="prob-emoji" style={{ '--ring': profById[uid].color }}>
                  {profById[uid].emoji}
                </span>
                <span className="prob-meta">
                  <strong>{name(uid)}</strong>
                  <small>{info.probability.toFixed(0)}%</small>
                </span>
                <span className="prob-bar">
                  <i style={{ width: `${info.probability}%` }} />
                </span>
              </button>
            ))}
          </div>
        </section>

        <div className="section-title"><MapPin size={16} /><span>すれ違いの候補</span></div>
        <div className="rank-list" role="list">
          {visiblePairs.map((p) => {
            const idx = pairs.indexOf(p);
            const enc = p.best ? Math.round(p.best.enc) : null;
            return (
              <button
                type="button"
                key={`${p.a}-${p.b}`}
                className={`rank-row ${selectedIdx === idx ? 'is-selected' : ''}`}
                onClick={() => setSelectedIdx(idx)}
              >
                <span className="rank-row__score" style={{ color: enc ? qualityColor(enc) : '#aeb7c2' }}>
                  {enc ?? '—'}
                </span>
                <span className="rank-row__body">
                  <strong>{name(p.a)} × {name(p.b)}</strong>
                  <span>
                    {p.best
                      ? `${cornerById[p.best.node_id].type}の角・品質${p.best.corner_quality_score.toFixed(0)}`
                      : `候補角${p.candidate_count}・時間が合わず`}
                  </span>
                  <small>相性 {(p.compat * 100).toFixed(0)}%</small>
                </span>
              </button>
            );
          })}
        </div>
      </aside>

      <section className="workspace">
        <div className="map-toolbar">
          <div>
            <span>すれ違い候補 {visiblePairs.length}件{userFilter ? `（${name(userFilter)}）` : ''}</span>
            <strong>{pair ? `${name(pair.a)} × ${name(pair.b)}` : '未選択'}</strong>
          </div>
          <button
            type="button"
            className="export-button run-btn"
            onClick={runToday}
            disabled={!pair?.best}
          >
            <Play size={16} /> 今日を実行
          </button>
        </div>

        <EncounterMap pair={pair} progress={progress} />

        {pair?.best ? (
          <section className="detail">
            <div className="detail__main">
              <div>
                <p className="label">この二人がぶつかる角</p>
                <h2>遭遇スコア {pair.best.enc.toFixed(0)} <span>node {pair.best.node_id}</span></h2>
                <p className="detail__meta">
                  {cornerById[pair.best.node_id].type}の角・品質{pair.best.corner_quality_score.toFixed(0)}／{pair.best.corner_reasons}
                </p>
              </div>
              <div className="detail__distance">
                <span><Clock size={12} /> 交差予定</span>
                <strong>{encMeetTime(pair.best)}</strong>
              </div>
            </div>

            <div className="detail__scores four">
              <ScoreBar label="空間" value={pair.best.factors.space} color="#2f6f9f" />
              <ScoreBar label="時間" value={pair.best.factors.time} color="#3f8f6f" />
              <ScoreBar label="角の質" value={pair.best.factors.quality} color="#caa230" />
              <ScoreBar label="相性" value={pair.best.factors.compat} color="#ec4899" />
            </div>

            <p className="reasons">
              ナッジ: 迂回 {pair.best.nudge.detour_a_m.toFixed(0)}m / {pair.best.nudge.detour_b_m.toFixed(0)}m、
              時刻ズラし {fmtShift(pair.best.nudge.shift_a_min)} / {fmtShift(pair.best.nudge.shift_b_min)}。
              当人には通知しない——ただ、たまたま交差する。
            </p>
          </section>
        ) : (
          <section className="detail empty-state">
            <Footprints size={18} />
            <span>
              {pair
                ? `${name(pair.a)} × ${name(pair.b)}：行動圏は重なるが時間が合わず、今日は縁になりません。`
                : '候補を選ぶと、二人がどの角でぶつかるかを表示します。'}
            </span>
          </section>
        )}
      </section>

      {revealPair && <RevealModal pair={revealPair} onClose={() => setRevealPair(null)} />}
    </main>
  );
}

function fmtShift(v) {
  const s = v >= 0 ? '+' : '';
  return `${s}${v.toFixed(1)}分`;
}

function encMeetTime(best) {
  const m = Math.round(best.nudge.meet_min);
  const hh = String(Math.floor(m / 60)).padStart(2, '0');
  const mm = String(m % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}
