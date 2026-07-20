import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Footprints, Plus, Pencil, Trash2, Home, Building2, Sparkles,
  ChevronRight, Power, Camera, RotateCcw, Navigation, ShieldCheck, RefreshCw,
} from 'lucide-react';
import PlaceSearch from './PlaceSearch.jsx';
import MiniMap from './MiniMap.jsx';
import RouteBuilder from './RouteBuilder.jsx';
import {
  loadUser, saveProfile, loadAnchors, saveAnchor,
  loadRoutes, upsertRoute, removeRoute, setRouteActive, resetAll,
  getLocationConsent, setLocationConsent,
  VIBE_OPTIONS, DAYS,
} from '../lib/store.js';
import { computeCrossings, routePotential } from '../encounter/score.js';
import encounters from '../../outputs_oin/encounters.json';

export const COLORS = ['#DE6B4C', '#E4B363', '#7C9A8E', '#C97B84', '#6C8EBF', '#B07BAC', '#4C9A8E', '#D98E5B'];
const ONB_STEPS = [{ id: 'profile', label: 'プロフィール' }, { id: 'anchors', label: '自宅・職場' }];

// 画像をアップロードしたら 320px に縮小して dataURL 化（localStorage を膨らませない）。
export function readImageDownscaled(file, max = 320) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// アバター表示（写真 or 頭文字グラデーション）。
export function Avatar({ photo, name, color, size = 56 }) {
  const style = { width: size, height: size, '--ring': color };
  if (photo) return <span className="avatar" style={style}><img src={photo} alt="" /></span>;
  const initial = (name || '?').trim().charAt(0) || '?';
  return (
    <span className="avatar avatar--initial" style={{ ...style, background: `linear-gradient(135deg, ${color}, ${color}bb)`, fontSize: size * 0.42 }}>
      {initial}
    </span>
  );
}

export function ProgressSteps({ current }) {
  const idx = ONB_STEPS.findIndex((s) => s.id === current);
  return (
    <div className="onb-progress">
      {ONB_STEPS.map((s, i) => (
        <div key={s.id} className={`onb-step ${i <= idx ? 'done' : ''}`}>
          <span className="onb-step__bar" />
          <span className="onb-step__label">{i + 1}. {s.label}</span>
        </div>
      ))}
    </div>
  );
}

function daysLabel(ds) {
  if (ds.length === 5 && ['mon', 'tue', 'wed', 'thu', 'fri'].every((d) => ds.includes(d))) return '平日';
  if (ds.length === 7) return '毎日';
  return DAYS.filter((d) => ds.includes(d.id)).map((d) => d.label).join('');
}

// ---- onboarding: profile --------------------------------------------------
export function ProfileForm({ initial, onDone }) {
  const [p, setP] = useState(initial || {
    displayName: '', photo: null, intro: '', color: COLORS[0], ageBand: '25-29',
    gender: 'female', seeking: 'male', romance: 'yes', vibeTags: ['cafe', 'bookstore'],
  });
  const fileRef = useRef(null);
  function toggleVibe(t) {
    setP((s) => ({ ...s, vibeTags: s.vibeTags.includes(t) ? s.vibeTags.filter((x) => x !== t) : [...s.vibeTags, t] }));
  }
  async function onPhoto(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await readImageDownscaled(file);
      setP((s) => ({ ...s, photo: dataUrl }));
    } catch {
      /* ignore */
    }
  }
  const ok = p.displayName.trim().length > 0;
  return (
    <div className="ob-card">
      <div className="ob-title">
        <h2>あなたのこと</h2>
        <p className="ob-sub">写真とひとことは相手に見えます。恋愛かどうかは明示しません。</p>
      </div>

      <div className="ob-avatar-row">
        <button type="button" className="ob-avatar" onClick={() => fileRef.current?.click()} style={{ '--ring': p.color }}>
          <Avatar photo={p.photo} name={p.displayName} color={p.color} size={92} />
          <span className="ob-avatar__badge"><Camera size={15} /></span>
        </button>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={onPhoto} />
        <div className="ob-avatar-side">
          <button type="button" className="ob-photo-btn" onClick={() => fileRef.current?.click()}>
            {p.photo ? '写真を変更' : '写真を追加'}
          </button>
          {p.photo && <button type="button" className="ob-photo-clear" onClick={() => setP({ ...p, photo: null })}>削除</button>}
          <div className="ob-swatches">
            {COLORS.map((c) => (
              <button type="button" key={c} className={p.color === c ? 'is-active' : ''} style={{ background: c }} onClick={() => setP({ ...p, color: c })} aria-label="色" />
            ))}
          </div>
        </div>
      </div>

      <label className="ob-field">表示名
        <input value={p.displayName} onChange={(e) => setP({ ...p, displayName: e.target.value })} placeholder="ニックネーム" maxLength={20} />
      </label>

      <label className="ob-field">ひとこと
        <textarea value={p.intro} onChange={(e) => setP({ ...p, intro: e.target.value })}
          placeholder="例: 朝はだいたい本屋に寄ってから出社します" rows={2} maxLength={80} />
      </label>

      <div className="ob-row3">
        <label>年齢帯
          <select value={p.ageBand} onChange={(e) => setP({ ...p, ageBand: e.target.value })}>
            {['20-24', '25-29', '30-34', '35-39', '40-44'].map((a) => <option key={a}>{a}</option>)}
          </select>
        </label>
        <label>性別
          <select value={p.gender} onChange={(e) => setP({ ...p, gender: e.target.value })}>
            <option value="female">女性</option><option value="male">男性</option>
          </select>
        </label>
        <label>希望
          <select value={p.seeking} onChange={(e) => setP({ ...p, seeking: e.target.value })}>
            <option value="male">男性</option><option value="female">女性</option><option value="any">こだわらない</option>
          </select>
        </label>
      </div>

      <div className="ob-field"><span>興味・立ち寄り先</span>
        <div className="ob-vibes">
          {VIBE_OPTIONS.map((t) => (
            <button type="button" key={t} className={p.vibeTags.includes(t) ? 'is-active' : ''} onClick={() => toggleVibe(t)}>{t}</button>
          ))}
        </div>
      </div>

      <button type="button" className="ob-next" disabled={!ok} onClick={() => onDone(p)}>次へ<ChevronRight size={16} /></button>
    </div>
  );
}

// ---- onboarding: anchors --------------------------------------------------
export function AnchorForm({ anchors, onSaveAnchor, onDone }) {
  const [type, setType] = useState('home');
  const cur = anchors.find((a) => a.type === type);
  return (
    <div className="ob-card">
      <h2>自宅・職場（非公開アンカー）</h2>
      <p className="ob-sub">相手には<strong>絶対に出しません</strong>。経路の端点をここに繋ぎ、周辺はぼかして粒度を落とします。</p>
      <div className="ob-anchor-tabs">
        <button type="button" className={type === 'home' ? 'is-active' : ''} onClick={() => setType('home')}><Home size={15} /> 自宅 {anchors.some((a) => a.type === 'home') ? '✓' : ''}</button>
        <button type="button" className={type === 'work' ? 'is-active' : ''} onClick={() => setType('work')}><Building2 size={15} /> 職場 {anchors.some((a) => a.type === 'work') ? '✓' : ''}</button>
      </div>
      <PlaceSearch
        value={cur}
        onSelect={(place) => onSaveAnchor({ type, label: place.label, lat: place.lat, lon: place.lon })}
        placeholder={type === 'home' ? '自宅の最寄り駅・住所' : '職場の最寄り駅・住所'}
      />
      <MiniMap
        markers={anchors.map((a) => ({ latlon: [a.lat, a.lon], label: a.type === 'home' ? '自宅' : '職場', color: a.type === 'home' ? '#2e8b57' : '#6366f1' }))}
        onMapClick={([lat, lon]) => onSaveAnchor({ type, label: type === 'home' ? '自宅（地図指定）' : '職場（地図指定）', lat, lon })}
        height={220}
      />
      <p className="ob-hint">地図をタップして直接指定もできます。</p>
      <button type="button" className="ob-next" onClick={onDone}>
        {anchors.length ? '完了して始める' : 'スキップして始める'}<ChevronRight size={16} />
      </button>
    </div>
  );
}

// ---- home: route list -----------------------------------------------------
function RouteRow({ route, onToggle, onEdit, onDelete }) {
  return (
    <div className={`route-row ${route.active ? '' : 'is-off'}`}>
      <button type="button" className={`route-row__power ${route.active ? 'on' : ''}`} onClick={() => onToggle(route)} title={route.active ? '有効' : '無効'}>
        <Power size={15} />
      </button>
      <div className="route-row__body">
        <strong>{route.label}</strong>
        <span>{route.from?.label} → {route.to?.label}</span>
        <small>{daysLabel(route.timeWindow.days)}・{route.timeWindow.start}〜{route.timeWindow.end}・{(route.distanceM / 1000).toFixed(1)}km</small>
      </div>
      <div className="route-row__actions">
        <button type="button" onClick={() => onEdit(route)} title="編集"><Pencil size={15} /></button>
        <button type="button" onClick={() => onDelete(route)} title="削除"><Trash2 size={15} /></button>
      </div>
    </div>
  );
}

export default function ProductionApp() {
  const [step, setStep] = useState('loading');
  const [user, setUser] = useState(null);
  const [anchors, setAnchors] = useState([]);
  const [routes, setRoutes] = useState([]);
  const [editing, setEditing] = useState(null); // null | 'new' | route
  const [enmi, setEnmi] = useState(null);
  const [locConsent, setLocConsent] = useState({ state: 'unknown' });

  useEffect(() => {
    (async () => {
      const u = await loadUser();
      setUser(u);
      setAnchors(await loadAnchors());
      setRoutes(await loadRoutes());
      setLocConsent(await getLocationConsent());
      setStep(u?.profile ? 'home' : 'profile');
    })();
  }, []);

  // 位置許可（S-2）: プライミング後に実際のブラウザ許可を求める。拒否時は予測のみへdegrade。
  async function requestLocation() {
    if (!navigator.geolocation) {
      setLocConsent(await setLocationConsent('denied'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async () => setLocConsent(await setLocationConsent('granted')),
      async () => setLocConsent(await setLocationConsent('denied')),
      { enableHighAccuracy: false, timeout: 8000 },
    );
  }
  async function laterLocation() {
    setLocConsent(await setLocationConsent('later'));
  }

  async function onProfile(profile) {
    const u = await saveProfile(profile);
    setUser(u);
    setStep(anchors.length ? 'home' : 'anchors');
  }
  async function onSaveAnchor(a) {
    setAnchors(await saveAnchor(a));
  }
  async function onSaveRoute(r) {
    await upsertRoute(r);
    setRoutes(await loadRoutes());
    setEditing(null);
    setEnmi(null);
  }
  async function onDeleteRoute(r) {
    await removeRoute(r.id);
    setRoutes(await loadRoutes());
    setEnmi(null);
  }
  async function onToggleRoute(r) {
    await setRouteActive(r.id, !r.active);
    setRoutes(await loadRoutes());
    setEnmi(null);
  }
  async function onReset() {
    await resetAll();
    setUser(null); setAnchors([]); setRoutes([]); setEnmi(null); setStep('profile');
  }

  const activeRoutes = useMemo(() => routes.filter((r) => r.active && r.polyline?.length >= 2), [routes]);

  function runEnmi() {
    if (!user?.profile || !activeRoutes.length) return;
    const prof = {
      gender: user.profile.gender, seeking: user.profile.seeking,
      age_band: user.profile.ageBand, romance: user.profile.romance || 'yes',
      vibe_tags: user.profile.vibeTags,
    };
    const byUser = new Map();
    let route0 = null;
    for (const r of activeRoutes) {
      const { results } = computeCrossings(
        { latlon: r.polyline, start: r.timeWindow.start, speed_mpm: r.speedMpm, profile: prof },
        encounters,
      );
      for (const res of results) {
        if (!res.best) continue;
        const prev = byUser.get(res.user_id);
        if (!prev || res.best.enc > prev.best.enc) byUser.set(res.user_id, { ...res, routeLabel: r.label });
      }
      route0 = route0 || r;
    }
    // ① 相手との予測確率（プールが空なら0になりうる）。誰と・どこでかは出さない（ブラインド）。
    const list = [...byUser.values()];
    const pNone = list.reduce((acc, x) => acc * (1 - Math.min(1, x.best.enc / 100)), 1);
    const probability = 100 * (1 - pNone);
    // ② 相手不在でも成り立つ"縁ポテンシャル"（角の質だけ）＋経路上の良い角。
    let potential = 0;
    const cornerMap = new Map();
    for (const r of activeRoutes) {
      const rp = routePotential({ latlon: r.polyline }, encounters);
      potential = Math.max(potential, rp.potential);
      rp.corners.forEach((c) => { if (!cornerMap.has(c.node_id)) cornerMap.set(c.node_id, c); });
    }
    const corners = [...cornerMap.values()].sort((a, b) => b.quality_score - a.quality_score);
    setEnmi({ probability, potential, corners });
  }

  // ホームに来たら自動で試算（H-1: ボタンを押させない）。経路が無ければクリア。
  useEffect(() => {
    if (step === 'home' && user?.profile && activeRoutes.length) runEnmi();
    else if (!activeRoutes.length) setEnmi(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, routes, user]);

  if (step === 'loading') return <div className="app-loading">読み込み中…</div>;

  if (step === 'profile') {
    return (
      <div className="onboarding">
        <Brand />
        <ProgressSteps current="profile" />
        <ProfileForm initial={user?.profile} onDone={onProfile} />
      </div>
    );
  }
  if (step === 'anchors') {
    return (
      <div className="onboarding">
        <Brand />
        <ProgressSteps current="anchors" />
        <AnchorForm anchors={anchors} onSaveAnchor={onSaveAnchor} onDone={() => setStep('home')} />
      </div>
    );
  }

  // home
  const p = user.profile;
  return (
    <main className="prod-shell">
      <aside className="sidebar">
        <header className="app-header">
          <div className="brand">
            <Footprints size={24} />
            <div><h1>まちで、すれ違う</h1><p>あなたの経路が、街に載っています</p></div>
          </div>
          <button className="icon-button" type="button" onClick={onReset} title="最初から"><RotateCcw size={18} /></button>
        </header>

        <div className="prof-card">
          <Avatar photo={p.photo} name={p.displayName} color={p.color} size={52} />
          <div>
            <strong>{p.displayName}</strong>
            <small>{p.ageBand}・{p.gender === 'female' ? '女性' : '男性'} → {p.seeking === 'any' ? '不問' : (p.seeking === 'male' ? '男性' : '女性')}</small>
            <div className="prof-tags">{p.vibeTags.slice(0, 4).map((t) => <span key={t}>{t}</span>)}</div>
          </div>
          <button type="button" className="prof-edit" onClick={() => setStep('profile')} title="編集"><Pencil size={14} /></button>
        </div>

        <div className="anchor-strip">
          <span><Home size={13} /> {anchors.find((a) => a.type === 'home')?.label || '自宅 未設定'}</span>
          <span><Building2 size={13} /> {anchors.find((a) => a.type === 'work')?.label || '職場 未設定'}</span>
          <button type="button" onClick={() => setStep('anchors')}><Pencil size={13} /></button>
        </div>

        <div className="section-title"><Footprints size={16} /><span>登録した経路 {routes.length}</span></div>
        <div className="route-list">
          {routes.map((r) => (
            <RouteRow key={r.id} route={r} onToggle={onToggleRoute} onEdit={setEditing} onDelete={onDeleteRoute} />
          ))}
          {routes.length === 0 && <p className="route-empty">まだ経路がありません。日常の道を登録すると、街での縁が計算されます。</p>}
        </div>
        <button type="button" className="add-route" onClick={() => setEditing('new')}><Plus size={16} /> 経路を登録</button>
      </aside>

      <section className="workspace">
        {editing ? (
          <RouteBuilder
            anchors={anchors}
            initial={editing === 'new' ? null : editing}
            onSave={onSaveRoute}
            onCancel={() => setEditing(null)}
          />
        ) : (
          <div className="enmi-panel">
            {(locConsent.state === 'unknown' || locConsent.state === 'later') && (
              <div className="loc-prime">
                <span className="loc-prime__icon"><Navigation size={18} /></span>
                <div className="loc-prime__body">
                  <strong>すれ違いを"事実"にする</strong>
                  <p>ぶつかる瞬間だけ位置を使い、本当にすれ違えたかを確かめます。常に居場所を追いはしません。相手にあなたの位置は出しません。</p>
                </div>
                <div className="loc-prime__actions">
                  <button type="button" className="loc-prime__allow" onClick={requestLocation}>位置を許可</button>
                  <button type="button" className="loc-prime__later" onClick={laterLocation}>あとで</button>
                </div>
              </div>
            )}
            {locConsent.state === 'granted' && (
              <div className="loc-status ok"><ShieldCheck size={15} /> 位置を確認に使えます（ぶつかる瞬間だけ）</div>
            )}
            {locConsent.state === 'denied' && (
              <div className="loc-status off"><Navigation size={15} /> 位置なし＝予測のみで続けます。<button type="button" onClick={requestLocation}>許可する</button></div>
            )}

            <div className="enmi-head">
              <div>
                <p className="label">あなたの経路で</p>
                <h2>街での縁</h2>
                <p className="enmi-sub">登録した{activeRoutes.length}本の経路から、同じ街を使う人と交差する見込みを表示します（予測ベース）。</p>
              </div>
              <button type="button" className="enmi-refresh" onClick={runEnmi} disabled={!activeRoutes.length} title="更新">
                <RefreshCw size={16} /> 更新
              </button>
            </div>

            {enmi && (
              <div className="enmi-tiles">
                <div className="enmi-prob">
                  <strong>{enmi.potential.toFixed(0)}%</strong>
                  <span>この道の縁ポテンシャル<br />（良い"ぶつかり角"の多さ・相手がいなくても）</span>
                </div>
                <div className="enmi-prob is-subtle">
                  <strong>{enmi.probability.toFixed(0)}%</strong>
                  <span>今日の遭遇確率<br />（実際の相手との予測）</span>
                </div>
              </div>
            )}
            {enmi && (
              <p className="enmi-blind">
                誰と・どこでかは、起きてから。私たちは"ぶつかるところ"まで案内して、その先は街に返します。
              </p>
            )}
            <div className="enmi-empty">
              <MiniMap
                markers={anchors.map((a) => ({ latlon: [a.lat, a.lon], label: a.type === 'home' ? '自宅' : '職場', color: a.type === 'home' ? '#2e8b57' : '#6366f1' }))}
                polyline={activeRoutes[0]?.polyline || null}
                corners={enmi?.corners || []}
                height={320}
              />
            </div>
            {enmi && (
              <p className="enmi-note">※ 縁ポテンシャルは角の質だけで算出（まだ誰もいない街でも出ます）。遭遇確率は予測ベース。本番はサーバ内で計算し、相手も相手の経路も一切表示しません。</p>
            )}
          </div>
        )}
      </section>
    </main>
  );
}

function Brand() {
  return (
    <div className="ob-brand">
      <Footprints size={26} />
      <div><h1>まちで、すれ違う</h1><p>同じ街を使う人と、自然に交差する</p></div>
    </div>
  );
}

function minHHMM(t) {
  const v = Math.round(((t % 1440) + 1440) % 1440);
  return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
}
