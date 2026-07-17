import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapPin, Flag, Route, Sparkles, RotateCcw, Loader } from 'lucide-react';
import encounters from '../../outputs_oin/encounters.json';
import { computeCrossings } from './score.js';

const CENTER = [encounters.area.lat, encounters.area.lon];
const profById = Object.fromEntries(encounters.profiles.map((p) => [p.id, p]));
const cornerById = Object.fromEntries(encounters.corners.map((c) => [c.node_id, c]));

const VIBE_OPTIONS = ['cafe', 'bookstore', 'coffee', 'gallery', 'music', 'bakery', 'running', 'camera'];

function qualityColor(q) {
  if (q >= 80) return '#1f9d55';
  if (q >= 65) return '#57b17a';
  if (q >= 50) return '#caa230';
  return '#aeb7c2';
}

// OSRM 公開デモ（driving プロファイル）で実街路の経路ポリラインを取得。
async function fetchOsrmRoute(start, goal) {
  const coords = `${start[1]},${start[0]};${goal[1]},${goal[0]}`;
  const url = `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`OSRM ${res.status}`);
  const data = await res.json();
  if (!data.routes || !data.routes.length) throw new Error('経路が見つかりません');
  const line = data.routes[0].geometry.coordinates.map(([lon, lat]) => [lat, lon]);
  return { latlon: line, distance_m: data.routes[0].distance };
}

function RegisterMap({ start, goal, routeLatlon, best, onPick }) {
  const el = useRef(null);
  const map = useRef(null);
  const overlay = useRef(null);

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { zoomControl: false, preferCanvas: true }).setView(CENTER, 16);
    L.control.zoom({ position: 'bottomright' }).addTo(m);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 20,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(m);
    // 良い角を薄く敷く（どこを通ると縁が起きやすいかの下地）
    const base = L.layerGroup().addTo(m);
    encounters.corners.forEach((c) => {
      L.circleMarker([c.lat, c.lon], {
        radius: 3 + c.quality_score / 45,
        color: qualityColor(c.quality_score),
        fillColor: qualityColor(c.quality_score),
        fillOpacity: 0.4,
        weight: 1,
      }).addTo(base);
    });
    overlay.current = L.layerGroup().addTo(m);
    m.on('click', (e) => onPick([e.latlng.lat, e.latlng.lng]));
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
    };
  }, [onPick]);

  useEffect(() => {
    const layer = overlay.current;
    if (!layer) return;
    layer.clearLayers();
    if (start) {
      L.marker(start, { icon: L.divIcon({ className: 'rr-pin start', html: '出発', iconSize: [40, 22], iconAnchor: [20, 22] }) }).addTo(layer);
    }
    if (goal) {
      L.marker(goal, { icon: L.divIcon({ className: 'rr-pin goal', html: '目的地', iconSize: [46, 22], iconAnchor: [23, 22] }) }).addTo(layer);
    }
    if (routeLatlon) {
      L.polyline(routeLatlon, { color: '#111827', weight: 5, opacity: 0.85 }).addTo(layer);
      map.current.fitBounds(L.latLngBounds(routeLatlon).pad(0.3), { animate: true });
    }
    if (best) {
      const corner = cornerById[best.best.node_id];
      const other = best.route;
      L.polyline(other.latlon, { color: best.profile.color, weight: 4, opacity: 0.7, dashArray: '6 5' }).addTo(layer);
      L.circleMarker([corner.lat, corner.lon], {
        radius: 13, color: '#b8860b', fillColor: '#f4c430', fillOpacity: 0.9, weight: 3,
      }).bindTooltip(`${best.profile.display_name}とぶつかる角（品質${corner.quality_score.toFixed(0)}）`, { direction: 'top' }).addTo(layer);
    }
  }, [start, goal, routeLatlon, best]);

  return <div className="map" ref={el} aria-label="経路登録マップ" />;
}

export default function RouteRegister() {
  const [start, setStart] = useState(null);
  const [goal, setGoal] = useState(null);
  const [routeLatlon, setRouteLatlon] = useState(null);
  const [routeDist, setRouteDist] = useState(null);
  const [status, setStatus] = useState('地図で出発地をクリック');
  const [loading, setLoading] = useState(false);
  const [profile, setProfile] = useState({
    gender: 'female', seeking: 'male', age_band: '25-29', romance: 'yes', vibe_tags: ['cafe', 'bookstore'],
  });
  const [startTime, setStartTime] = useState('08:05');
  const [speed, setSpeed] = useState(78);
  const [outcome, setOutcome] = useState(null);
  const [selected, setSelected] = useState(null);

  function pick(latlng) {
    if (!start || (start && goal)) {
      setStart(latlng); setGoal(null); setRouteLatlon(null); setOutcome(null); setSelected(null);
      setStatus('目的地をクリック');
    } else {
      setGoal(latlng);
      setStatus('経路を取得中…');
    }
  }

  useEffect(() => {
    if (!start || !goal) return;
    let cancelled = false;
    setLoading(true);
    fetchOsrmRoute(start, goal)
      .then((r) => {
        if (cancelled) return;
        setRouteLatlon(r.latlon);
        setRouteDist(r.distance_m);
        setStatus(`実経路 ${(r.distance_m / 1000).toFixed(2)}km を登録（OSRM・車道ベース）`);
      })
      .catch((err) => {
        if (cancelled) return;
        setStatus(`経路取得に失敗: ${err.message}（時間をおくかクリックし直し）`);
        setRouteLatlon(null);
      })
      .finally(() => !cancelled && setLoading(false));
    return () => { cancelled = true; };
  }, [start, goal]);

  const canScore = routeLatlon && routeLatlon.length >= 2;

  function runScore() {
    if (!canScore) return;
    const my = { latlon: routeLatlon, start: startTime, speed_mpm: Number(speed), profile };
    setOutcome(computeCrossings(my, encounters));
  }

  function reset() {
    setStart(null); setGoal(null); setRouteLatlon(null); setOutcome(null); setSelected(null);
    setStatus('地図で出発地をクリック');
  }

  function toggleVibe(tag) {
    setProfile((p) => ({
      ...p,
      vibe_tags: p.vibe_tags.includes(tag) ? p.vibe_tags.filter((t) => t !== tag) : [...p.vibe_tags, tag],
    }));
  }

  const crossings = outcome?.results.filter((r) => r.best) ?? [];
  const best = selected || crossings[0] || null;

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <header className="app-header">
          <div className="brand">
            <Route size={24} />
            <div>
              <h1>経路を登録して試す</h1>
              <p>実経路(OSRM) × 既存の角 = 誰とすれ違うか</p>
            </div>
          </div>
          <button className="icon-button" type="button" onClick={reset} title="リセット">
            <RotateCcw size={18} />
          </button>
        </header>

        <div className="summary-strip">
          <span><MapPin size={12} /> {start ? '出発 ✓' : '出発 —'}</span>
          <span><Flag size={12} /> {goal ? '目的地 ✓' : '目的地 —'}</span>
          <span><strong>{routeDist ? `${(routeDist / 1000).toFixed(2)}` : '—'}</strong>km</span>
        </div>

        <div className="rr-status">{loading ? <Loader size={14} className="spin" /> : null}{status}</div>

        <section className="filter-section">
          <div className="section-title"><Sparkles size={16} /><span>あなたのプロフィール（相性計算用）</span></div>
          <div className="rr-form">
            <label>性別
              <select value={profile.gender} onChange={(e) => setProfile({ ...profile, gender: e.target.value })}>
                <option value="female">女性</option><option value="male">男性</option>
              </select>
            </label>
            <label>希望
              <select value={profile.seeking} onChange={(e) => setProfile({ ...profile, seeking: e.target.value })}>
                <option value="male">男性</option><option value="female">女性</option><option value="any">こだわらない</option>
              </select>
            </label>
            <label>年齢帯
              <select value={profile.age_band} onChange={(e) => setProfile({ ...profile, age_band: e.target.value })}>
                {['20-24', '25-29', '30-34', '35-39'].map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
            </label>
            <label>出発時刻
              <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
            </label>
          </div>
          <div className="rr-vibes">
            {VIBE_OPTIONS.map((t) => (
              <button type="button" key={t} className={profile.vibe_tags.includes(t) ? 'is-active' : ''} onClick={() => toggleVibe(t)}>{t}</button>
            ))}
          </div>
          <button type="button" className="rr-score-btn" onClick={runScore} disabled={!canScore}>
            縁を計算
          </button>
        </section>

        {outcome && (
          <>
            <div className="summary-strip">
              <span><strong>{outcome.personalProbability.toFixed(0)}%</strong>今日の遭遇確率</span>
              <span><strong>{crossings.length}</strong>人とすれ違う</span>
            </div>
            <div className="rank-list" role="list">
              {crossings.map((r) => (
                <button type="button" key={r.user_id}
                  className={`rank-row ${best?.user_id === r.user_id ? 'is-selected' : ''}`}
                  onClick={() => setSelected(r)}>
                  <span className="rank-row__score" style={{ color: qualityColor(r.best.enc) }}>{Math.round(r.best.enc)}</span>
                  <span className="rank-row__body">
                    <strong>{r.profile.emoji} {r.profile.display_name}</strong>
                    <span>{cornerById[r.best.node_id].type}の角・品質{cornerById[r.best.node_id].quality_score.toFixed(0)}</span>
                    <small>相性 {(r.compat * 100).toFixed(0)}%</small>
                  </span>
                </button>
              ))}
              {crossings.length === 0 && <p className="rr-empty">この経路・時刻では、今日ぶつかる相手がいません。経路や出発時刻を変えてみて。</p>}
            </div>
          </>
        )}
      </aside>

      <section className="workspace">
        <div className="map-toolbar">
          <div>
            <span>OSRM公開デモ経路（実在街路・徒歩最適ではない）</span>
            <strong>{best ? `${best.profile.display_name}とぶつかる` : (canScore ? '「縁を計算」を押す' : '出発地と目的地をクリック')}</strong>
          </div>
        </div>
        <RegisterMap start={start} goal={goal} routeLatlon={routeLatlon} best={best} onPick={pick} />
        {best ? (
          <section className="detail">
            <div className="detail__main">
              <div>
                <p className="label">あなたの経路で、ぶつかる相手</p>
                <h2>{best.profile.emoji} {best.profile.display_name} <span>遭遇スコア {best.best.enc.toFixed(0)}</span></h2>
                <p className="detail__meta">{cornerById[best.best.node_id].type}の角(node {best.best.node_id})・品質{cornerById[best.best.node_id].quality_score.toFixed(0)}／{cornerById[best.best.node_id].reasons}</p>
              </div>
              <div className="detail__distance">
                <span>交差予定</span>
                <strong>{minToHhmm(best.best.nudge.meet_min)}</strong>
              </div>
            </div>
            <div className="detail__scores four">
              <Bar label="空間" v={best.best.factors.space} c="#2f6f9f" />
              <Bar label="時間" v={best.best.factors.time} c="#3f8f6f" />
              <Bar label="角の質" v={best.best.factors.quality} c="#caa230" />
              <Bar label="相性" v={best.best.factors.compat} c="#ec4899" />
            </div>
            <p className="reasons">
              ナッジ: 迂回 {best.best.nudge.detour_a_m.toFixed(0)}m / 相手{best.best.nudge.detour_b_m.toFixed(0)}m、
              時刻ズラし {fmt(best.best.nudge.shift_a_min)} / 相手{fmt(best.best.nudge.shift_b_min)}。当人には通知しない。
            </p>
          </section>
        ) : (
          <section className="detail empty-state">
            <Route size={18} />
            <span>地図で出発地→目的地をクリックすると実経路を引き、プロフィールを入れて「縁を計算」すると、その道で誰とすれ違うかが出ます。</span>
          </section>
        )}
      </section>
    </main>
  );
}

function Bar({ label, v, c }) {
  return (
    <div className="score-bar">
      <div className="score-bar__header"><span>{label}</span><strong>{Math.round(v * 100)}</strong></div>
      <div className="score-bar__track"><span style={{ width: `${Math.max(4, Math.min(100, v * 100))}%`, background: c }} /></div>
    </div>
  );
}

function fmt(v) { return `${v >= 0 ? '+' : ''}${v.toFixed(1)}分`; }

function minToHhmm(t) {
  const v = Math.round(((t % 1440) + 1440) % 1440);
  return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
}
