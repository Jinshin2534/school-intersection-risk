"""遭遇（縁）スコア: 説明可能な重み付き積.

enc = 100 * space^ws * time^wt * quality^wq * compat^wc
  space   … 両者が角にどれだけ近いか（0–1）
  time    … ナッジ後の到達時刻がどれだけ揃うか（0–1）
  quality … 良いぶつかり角か（0–1, corner_quality）
  compat  … 相性（0–1）
積にする理由: どれか一つでも欠ければ ≈0。良い角でも時間が合わなければ縁は起きない。
"""
from __future__ import annotations

from . import geo, nudge


def encounter_factors(cand: dict, compat: float, cfg: dict) -> dict:
    """候補角 cand ＋ compat から 4 因子・ナッジ・enc を計算。"""
    buf = cfg["match"]["overlap_buffer_m"]
    win = cfg["match"]["time_window_min"]
    w = cfg["score"]

    nud = nudge.plan_nudge(cand, cfg)

    space = 1.0 - geo.clip01((cand["dist_a"] + cand["dist_b"]) / (2.0 * buf))
    time = 1.0 - geo.clip01(nud["residual_gap_min"] / win)
    quality = cand["corner"]["quality"]

    enc = 100.0 * (space ** w["w_space"]) * (time ** w["w_time"]) \
        * (quality ** w["w_quality"]) * (compat ** w["w_compat"])
    if not nud["feasible"]:
        enc = 0.0

    return {
        "node_id": cand["node_id"],
        "enc": round(enc, 1),
        "factors": {
            "space": round(space, 3),
            "time": round(time, 3),
            "quality": round(quality, 3),
            "compat": round(compat, 3),
        },
        "nudge": nud,
        "corner_quality_score": cand["corner"]["quality_score"],
        "corner_reasons": cand["corner"]["quality_reasons"],
    }


def best_encounter(cands: list, compat: float, cfg: dict) -> dict | None:
    """候補角の中で enc 最大のものを返す（該当なしは None）。"""
    scored = [encounter_factors(c, compat, cfg) for c in cands]
    scored = [s for s in scored if s["enc"] > 0.0]
    if not scored:
        return None
    return max(scored, key=lambda s: s["enc"])


def personal_probability(pair_encs: list) -> float:
    """あるユーザーの『今日の遭遇確率』= 1 - Π(1 - enc/100)。0–100。"""
    p_none = 1.0
    for enc in pair_encs:
        p_none *= (1.0 - geo.clip01(enc / 100.0))
    return round(100.0 * (1.0 - p_none), 1)


def corner_potential(corner: dict) -> float:
    """相手不在でも成り立つ、角の質だけの"縁の起きやすさ"（0–100）。"""
    return round(corner["quality"] * 100.0, 1)


def route_potential(corner_qualities: list, cfg: dict) -> float:
    """経路が通る良い角だけから出す"縁ポテンシャル"（0–100・相手不在で成立）。

    上位K個の角の質の平均＝「この道のぶつかり角がどれだけ良いか」。まだ誰もいない街でも
    出せて、経路ごとに差が出る（コールドスタート対策）。
    """
    k = cfg["score"].get("potential_top_k", 5)
    top = sorted((geo.clip01(q) for q in corner_qualities), reverse=True)[:k]
    if not top:
        return 0.0
    return round(100.0 * sum(top) / len(top), 1)


def corner_heatmap(pairs: list) -> dict:
    """各角の遭遇密度 = その角を最良角とするペアの enc 合計。node_id→heat。"""
    heat: dict[str, float] = {}
    for p in pairs:
        best = p.get("best")
        if not best:
            continue
        heat[best["node_id"]] = heat.get(best["node_id"], 0.0) + best["enc"]
    return {k: round(v, 1) for k, v in heat.items()}
