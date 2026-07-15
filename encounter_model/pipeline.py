"""パイプライン: シード読込 → 角品質 → マッチング → 縁スコア → ナッジ → 出力.

出力:
  outputs_oin/encounters.json  … UI が読む一式（プロフィール/経路/角/ペア/個人確率/ヒートマップ）
  outputs_oin/corner_quality.csv … 角×品質（確認/ヒートマップ用）
"""
from __future__ import annotations

import itertools
import json
import os

from . import geo, matching, scoring
from .corner_quality import load_corners, score_corners, write_corner_quality_csv


def load_config(path: str) -> dict:
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def load_json(path: str):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def _corner_public(c: dict) -> dict:
    """UI/JSON 向けに角レコードを間引く。"""
    fac = c["quality_factors"]
    return {
        "node_id": c["node_id"], "lat": c["lat"], "lon": c["lon"],
        "type": c.get("type", ""), "degree": int(c["degree"]),
        "quality": round(c["quality"], 4), "quality_score": c["quality_score"],
        "factors": {k: round(v, 3) for k, v in fac.items()},
        "reasons": c["quality_reasons"],
    }


def run(cfg: dict, csv_path: str, profiles_path: str, routes_path: str,
        out_json: str, out_csv: str) -> dict:
    proj = geo.make_projector(cfg["area"]["lat"], cfg["area"]["lon"])

    corners = score_corners(load_corners(csv_path), cfg)
    for c in corners:
        c["xy"] = proj(c["lat"], c["lon"])
    corners_by_id = {c["node_id"]: c for c in corners}

    profiles = load_json(profiles_path)
    prof_by_id = {p["id"]: p for p in profiles}
    routes = load_json(routes_path)
    rr_by_user = {r["user_id"]: matching.resolve_route(r, corners_by_id, proj)
                  for r in routes}

    pairs = []
    for a_id, b_id in itertools.combinations(sorted(rr_by_user), 2):
        rr_a, rr_b = rr_by_user[a_id], rr_by_user[b_id]
        if not matching.days_overlap(rr_a, rr_b):
            continue
        cands = matching.candidate_corners(rr_a, rr_b, corners, cfg)
        if not cands:
            continue
        compat, cbreak = matching.compat_score(prof_by_id[a_id], prof_by_id[b_id], cfg)
        best = scoring.best_encounter(cands, compat, cfg)
        if best is not None:
            c = corners_by_id[best["node_id"]]
            best["lat"], best["lon"] = c["lat"], c["lon"]
        pairs.append({
            "a": a_id, "b": b_id,
            "compat": round(compat, 3),
            "compat_breakdown": cbreak,
            "candidate_count": len(cands),
            "candidate_nodes": [c["node_id"] for c in cands],
            "best": best,
        })

    # 個人の『今日の遭遇確率』
    personal = {}
    for uid in rr_by_user:
        contrib = []
        for p in pairs:
            if p["best"] is None:
                continue
            if p["a"] == uid or p["b"] == uid:
                other = p["b"] if p["a"] == uid else p["a"]
                contrib.append({"other": other, "enc": p["best"]["enc"],
                                "node_id": p["best"]["node_id"]})
        prob = scoring.personal_probability([c["enc"] for c in contrib])
        personal[uid] = {"probability": prob,
                         "contributing": sorted(contrib, key=lambda x: -x["enc"])}

    heatmap = scoring.corner_heatmap(pairs)

    out = {
        "area": cfg["area"],
        "params": {
            "overlap_buffer_m": cfg["match"]["overlap_buffer_m"],
            "time_window_min": cfg["match"]["time_window_min"],
            "detour_cap_m": cfg["nudge"]["detour_cap_m"],
            "nudge_time_cap_min": cfg["nudge"]["nudge_time_cap_min"],
        },
        # フロント(経路登録)の JS もこの設定でスコアを計算する（単一ソース化）
        "config": {
            "match": cfg["match"], "nudge": cfg["nudge"],
            "score": cfg["score"],
            "corner_weights": cfg["corner"]["weights"],
        },
        "profiles": profiles,
        "routes": [{
            "user_id": rr["user_id"], "label": rr["label"],
            "node_path": rr["node_path"], "latlon": rr["latlon"],
            "start": geo.min_to_hhmm(rr["start_min"]),
            "end": geo.min_to_hhmm(rr["end_min"]),
            "speed_mpm": rr["speed_mpm"],
        } for rr in rr_by_user.values()],
        "corners": [_corner_public(c) for c in corners],
        "pairs": sorted(pairs, key=lambda p: -(p["best"]["enc"] if p["best"] else -1)),
        "personal": personal,
        "heatmap": heatmap,
    }

    os.makedirs(os.path.dirname(out_json), exist_ok=True)
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
    write_corner_quality_csv(corners, out_csv)

    _print_summary(out, prof_by_id, cfg.get("top_n", 8))
    return out


def _name(prof_by_id, uid):
    p = prof_by_id.get(uid, {})
    return f"{p.get('display_name', uid)}({uid})"


def _print_summary(out, prof_by_id, top_n):
    good = [p for p in out["pairs"] if p["best"]]
    print(f"\n=== 縁の起きるペア 上位{min(top_n, len(good))} ===")
    for i, p in enumerate(good[:top_n], 1):
        b = p["best"]
        f = b["factors"]
        n = b["nudge"]
        print(f"\n#{i}  {_name(prof_by_id, p['a'])} × {_name(prof_by_id, p['b'])}"
              f"   遭遇スコア {b['enc']:.0f}")
        print(f"    角 node {b['node_id']} (品質{b['corner_quality_score']:.0f}: {b['corner_reasons']})")
        print(f"    内訳: 空間{f['space']:.2f} 時間{f['time']:.2f} 角質{f['quality']:.2f} 相性{f['compat']:.2f}")
        print(f"    ナッジ: 迂回 A{n['detour_a_m']:.0f}m/B{n['detour_b_m']:.0f}m, "
              f"時刻ズラし A{n['shift_a_min']:+.1f}分/B{n['shift_b_min']:+.1f}分, "
              f"約{geo.min_to_hhmm(n['meet_min'])}に交差")

    weak = [p for p in out["pairs"] if not p["best"]]
    if weak:
        print(f"\n=== 交差はするが縁にならないペア {len(weak)} ===")
        for p in weak:
            print(f"    {_name(prof_by_id, p['a'])} × {_name(prof_by_id, p['b'])}: "
                  f"相性{p['compat']:.2f}, 候補角{p['candidate_count']} "
                  f"→ 時間が合わず不成立")

    print("\n=== 個人の『今日の遭遇確率』 ===")
    for uid, info in sorted(out["personal"].items(),
                            key=lambda kv: -kv[1]["probability"]):
        others = ", ".join(f"{c['other']}:{c['enc']:.0f}" for c in info["contributing"]) or "—"
        print(f"    {_name(prof_by_id, uid):<16} {info['probability']:>5.1f}%   ({others})")
