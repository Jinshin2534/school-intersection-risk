import React, { useEffect, useMemo, useState } from 'react';
import {
  Footprints, Sparkles, MessageCircle, Plus, ChevronLeft, Send, RotateCcw, MapPin,
} from 'lucide-react';
import {
  loadUser, saveProfile, loadAnchors, saveAnchor, loadRoutes, upsertRoute,
  getConnections, connectWith, sendMessage, resetAll,
} from '../lib/store.js';
import {
  ProfileForm, AnchorForm, ProgressSteps, Avatar,
} from './ProductionApp.jsx';
import RouteBuilder from './RouteBuilder.jsx';
import { computeCrossings } from '../encounter/score.js';
import encounters from '../../outputs_oin/encounters.json';

const profById = Object.fromEntries(encounters.profiles.map((p) => [p.id, p]));
const cornerById = Object.fromEntries(encounters.corners.map((c) => [c.node_id, c]));

function encColor(e) {
  if (e >= 60) return '#b4472c';
  if (e >= 30) return '#de6b4c';
  return '#caa230';
}
function minHHMM(t) {
  const v = Math.round(((t % 1440) + 1440) % 1440);
  return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
}
function Brand({ onReset }) {
  return (
    <header className="app-header">
      <div className="brand">
        <Footprints size={24} />
        <div><h1>まちで、すれ違う</h1><p>街で交差した人と、つながる</p></div>
      </div>
      {onReset && <button className="icon-button" type="button" onClick={onReset} title="最初から"><RotateCcw size={18} /></button>}
    </header>
  );
}

// すれ違った相手の詳細＝リビール（顔＋プロフ）→ つながる
function RevealModal({ match, connected, onConnect, onClose }) {
  const p = match.profile;
  const corner = cornerById[match.best.node_id];
  return (
    <div className="reveal-overlay" onClick={onClose} role="presentation">
      <div className="reveal-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <p className="reveal-kicker"><Sparkles size={15} /> さっき、{corner.type}の角で。</p>
        <div className="reveal-person solo">
          <Avatar photo={p.photo} name={p.display_name} color={p.color} size={96} />
          <strong>{p.display_name}</strong>
          <small>{p.age_band}</small>
          <p>{p.bio}</p>
          <div className="reveal-tags">{p.vibe_tags.map((t) => <span key={t}>{t}</span>)}</div>
          <div className="reveal-meta">相性 {(match.compat * 100).toFixed(0)}% ・ 交差 {minHHMM(match.best.nudge.meet_min)} ・ 角の質 {corner.quality_score.toFixed(0)}</div>
        </div>
        {connected ? (
          <div className="reveal-connected"><h2>つながっています</h2></div>
        ) : (
          <button type="button" className="reveal-connect" onClick={() => onConnect(match)}>つながる</button>
        )}
        <button type="button" className="reveal-close" onClick={onClose}>閉じる</button>
      </div>
    </div>
  );
}

// チャット（最小）
function Thread({ otherId, conn, onBack, onSend }) {
  const [text, setText] = useState('');
  const p = profById[otherId];
  const corner = conn.corner ? cornerById[conn.corner] : null;
  function submit(e) {
    e.preventDefault();
    if (!text.trim()) return;
    onSend(otherId, text.trim());
    setText('');
  }
  return (
    <div className="thread">
      <div className="thread-head">
        <button type="button" className="icon-button" onClick={onBack}><ChevronLeft size={18} /></button>
        <Avatar photo={p.photo} name={p.display_name} color={p.color} size={36} />
        <div><strong>{p.display_name}</strong><small>{corner ? `${corner.type}の角で交差` : '街で交差'}</small></div>
      </div>
      <div className="thread-body">
        <div className="thread-note">{corner ? `${corner.type}の角` : '街'}ですれ違った縁です。</div>
        {conn.messages.length === 0 && <div className="thread-empty">最初の一言を送ってみて。</div>}
        {conn.messages.map((m, i) => (
          <div key={i} className={`bubble ${m.from === 'me' ? 'me' : 'them'}`}>{m.text}</div>
        ))}
      </div>
      <form className="thread-input" onSubmit={submit}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="メッセージ" />
        <button type="submit" className="thread-send"><Send size={16} /></button>
      </form>
    </div>
  );
}

export default function MatchingApp() {
  const [step, setStep] = useState('loading');
  const [user, setUser] = useState(null);
  const [anchors, setAnchors] = useState([]);
  const [routes, setRoutes] = useState([]);
  const [conns, setConns] = useState({});
  const [tab, setTab] = useState('encounters'); // encounters | messages
  const [reveal, setReveal] = useState(null);
  const [thread, setThread] = useState(null);
  const [editing, setEditing] = useState(null);

  useEffect(() => {
    (async () => {
      const u = await loadUser();
      setUser(u);
      setAnchors(await loadAnchors());
      setRoutes(await loadRoutes());
      setConns(await getConnections());
      setStep(u?.profile ? 'home' : 'profile');
    })();
  }, []);

  async function onProfile(profile) {
    const u = await saveProfile(profile);
    setUser(u);
    setStep(anchors.length ? 'home' : 'anchors');
  }
  async function onSaveAnchor(a) { setAnchors(await saveAnchor(a)); }
  async function onSaveRoute(r) { await upsertRoute(r); setRoutes(await loadRoutes()); setEditing(null); }
  async function onConnect(match) {
    setConns(await connectWith(match.user_id, { corner: match.best.node_id }));
  }
  async function onSend(id, text) {
    const c = await sendMessage(id, 'me', text);
    // 軽い自動返信（デモ）
    setTimeout(async () => setConns(await sendMessage(id, 'them', 'こちらこそ、あの角びっくりしました。')), 700);
    setConns(c);
  }
  async function onReset() {
    await resetAll();
    setUser(null); setAnchors([]); setRoutes([]); setConns({}); setStep('profile');
  }

  const activeRoutes = useMemo(() => routes.filter((r) => r.active && r.polyline?.length >= 2), [routes]);
  const matches = useMemo(() => {
    if (!user?.profile || !activeRoutes.length) return [];
    const prof = {
      gender: user.profile.gender, seeking: user.profile.seeking,
      age_band: user.profile.ageBand, romance: user.profile.romance || 'yes',
      vibe_tags: user.profile.vibeTags,
    };
    const byUser = new Map();
    for (const r of activeRoutes) {
      const { results } = computeCrossings({ latlon: r.polyline, start: r.timeWindow.start, speed_mpm: r.speedMpm, profile: prof }, encounters);
      for (const res of results) {
        if (!res.best) continue;
        const prev = byUser.get(res.user_id);
        if (!prev || res.best.enc > prev.best.enc) byUser.set(res.user_id, res);
      }
    }
    return [...byUser.values()].sort((a, b) => b.best.enc - a.best.enc);
  }, [user, activeRoutes]);

  const connIds = Object.keys(conns);

  if (step === 'loading') return <div className="app-loading">読み込み中…</div>;
  if (step === 'profile') {
    return <div className="onboarding"><div className="ob-brand"><Footprints size={26} /><div><h1>まちで、すれ違う</h1><p>街で交差した人と、つながる</p></div></div><ProgressSteps current="profile" /><ProfileForm initial={user?.profile} onDone={onProfile} /></div>;
  }
  if (step === 'anchors') {
    return <div className="onboarding"><div className="ob-brand"><Footprints size={26} /><div><h1>まちで、すれ違う</h1><p>街で交差した人と、つながる</p></div></div><ProgressSteps current="anchors" /><AnchorForm anchors={anchors} onSaveAnchor={onSaveAnchor} onDone={() => setStep('home')} /></div>;
  }

  const p = user.profile;
  return (
    <main className="prod-shell">
      <aside className="sidebar">
        <Brand onReset={onReset} />
        <div className="prof-card">
          <Avatar photo={p.photo} name={p.displayName} color={p.color} size={52} />
          <div>
            <strong>{p.displayName}</strong>
            <small>{p.ageBand}・{p.gender === 'female' ? '女性' : '男性'} → {p.seeking === 'any' ? '不問' : (p.seeking === 'male' ? '男性' : '女性')}</small>
            <div className="prof-tags">{p.vibeTags.slice(0, 4).map((t) => <span key={t}>{t}</span>)}</div>
          </div>
        </div>

        <div className="match-tabs">
          <button type="button" className={tab === 'encounters' ? 'is-active' : ''} onClick={() => { setTab('encounters'); setThread(null); }}>
            <Sparkles size={15} /> 今日の縁 {matches.length ? `(${matches.length})` : ''}
          </button>
          <button type="button" className={tab === 'messages' ? 'is-active' : ''} onClick={() => { setTab('messages'); setThread(null); }}>
            <MessageCircle size={15} /> メッセージ {connIds.length ? `(${connIds.length})` : ''}
          </button>
        </div>

        <div className="match-routes">
          <span>{activeRoutes.length}本の経路で街に載っています</span>
          <button type="button" onClick={() => setEditing('new')}><Plus size={14} /> 経路</button>
        </div>
      </aside>

      <section className="workspace match-workspace">
        {editing ? (
          <RouteBuilder anchors={anchors} initial={null} onSave={onSaveRoute} onCancel={() => setEditing(null)} />
        ) : thread ? (
          <Thread otherId={thread} conn={conns[thread]} onBack={() => setThread(null)} onSend={onSend} />
        ) : tab === 'encounters' ? (
          <div className="match-list-wrap">
            <div className="match-list-head">
              <h2>今日、街ですれ違う人</h2>
              <p>あなたの経路と交差する相性の良い人。事前に相手は決めていません——街で自然に。</p>
            </div>
            {matches.length === 0 ? (
              <div className="match-empty">
                {activeRoutes.length === 0 ? '経路を登録すると、街で交差する人が現れます。' : '今の経路・時間帯では、まだ縁になる相手がいません。経路や時間を変えてみて。'}
              </div>
            ) : (
              <div className="match-grid">
                {matches.map((m) => {
                  const prof = m.profile;
                  const corner = cornerById[m.best.node_id];
                  const isConn = !!conns[m.user_id];
                  return (
                    <div className="match-card" key={m.user_id}>
                      <button type="button" className="match-card__main" onClick={() => setReveal(m)}>
                        <Avatar photo={prof.photo} name={prof.display_name} color={prof.color} size={64} />
                        <div className="match-card__body">
                          <strong>{prof.display_name} <span>{prof.age_band}</span></strong>
                          <small><MapPin size={11} /> {corner.type}の角で交差・{minHHMM(m.best.nudge.meet_min)}</small>
                          <div className="match-card__tags">{prof.vibe_tags.slice(0, 3).map((t) => <span key={t}>{t}</span>)}</div>
                        </div>
                        <span className="match-card__enc" style={{ color: encColor(m.best.enc) }}>{Math.round(m.best.enc)}</span>
                      </button>
                      {isConn ? (
                        <button type="button" className="match-card__cta is-conn" onClick={() => { setTab('messages'); setThread(m.user_id); }}>メッセージ</button>
                      ) : (
                        <button type="button" className="match-card__cta" onClick={() => setReveal(m)}>つながる</button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="match-list-wrap">
            <div className="match-list-head"><h2>メッセージ</h2><p>街で交差してつながった人。</p></div>
            {connIds.length === 0 ? (
              <div className="match-empty">まだつながりがありません。「今日の縁」から気になる人とつながってみて。</div>
            ) : (
              <div className="conn-list">
                {connIds.map((id) => {
                  const prof = profById[id];
                  const c = conns[id];
                  const last = c.messages[c.messages.length - 1];
                  return (
                    <button type="button" key={id} className="conn-row" onClick={() => setThread(id)}>
                      <Avatar photo={prof.photo} name={prof.display_name} color={prof.color} size={46} />
                      <div>
                        <strong>{prof.display_name}</strong>
                        <small>{last ? `${last.from === 'me' ? 'あなた: ' : ''}${last.text}` : `${c.corner ? cornerById[c.corner].type + 'の角' : '街'}でつながりました`}</small>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {reveal && (
        <RevealModal
          match={reveal}
          connected={!!conns[reveal.user_id]}
          onConnect={(m) => { onConnect(m); }}
          onClose={() => setReveal(null)}
        />
      )}
    </main>
  );
}
