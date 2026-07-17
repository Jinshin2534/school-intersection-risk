"""マッチング: 緩い相性フィルタ ＋ 経路の時空間重なりから候補ペア/候補角を出す.

思想:
- フィルタ（性別希望・年齢帯・恋愛可否）は *緩く* 効かせる。near-miss は除外せず
  compat（相性 0–1）を下げるだけ。compat_floor で床を敷き、完全不一致でも 0 にしない。
- 「誰と誰を、どの角でぶつけるか」の候補までを担い、点数化は scoring.py に渡す。
"""
from __future__ import annotations

from . import geo


# ---------------------------------------------------------------------------
# 相性（緩いフィルタ ＋ 行動 vibe）
# ---------------------------------------------------------------------------

def _age_index(band: str) -> int:
    """'25-29' → 5（先頭年齢/5）。パース不能は 5(=25) 扱い。"""
    try:
        return int(band.split("-")[0]) // 5
    except (ValueError, AttributeError):
        return 5


def _seeks(seeker: dict, other: dict) -> int:
    """seeker の希望性別が other の性別に合うか（'any' は常に可）。"""
    s = seeker.get("seeking", "any")
    return 1 if s == "any" or s == other.get("gender") else 0


def compat_score(a: dict, b: dict, cfg: dict) -> tuple[float, dict]:
    """2プロフィールの相性 0–1 と内訳を返す（緩い判定）。"""
    m = cfg["match"]
    floor = m["compat_floor"]
    slack = m["age_band_slack"]

    # 性別希望: 相互性を重視（片方向だけ満たしても弱い）
    dir_a, dir_b = _seeks(a, b), _seeks(b, a)
    seeking = 0.3 * (dir_a + dir_b) / 2.0 + 0.7 * (dir_a * dir_b)

    # 年齢帯: slack 内は満点、外れるほど緩やかに減衰
    d_age = abs(_age_index(a["age_band"]) - _age_index(b["age_band"]))
    age_ok = 1.0 if d_age <= slack else max(0.0, 1.0 - 0.35 * (d_age - slack))

    # 恋愛可否: 双方 yes で満点、片方でも no なら弱く
    romance = 1.0 if a.get("romance") == "yes" and b.get("romance") == "yes" else 0.25

    raw_f = seeking * age_ok * romance
    f = floor + (1.0 - floor) * raw_f  # 緩い床: 完全不一致でも floor は残す

    # 行動 vibe: タグの Jaccard
    ta, tb = set(a.get("vibe_tags", [])), set(b.get("vibe_tags", []))
    vibe = len(ta & tb) / len(ta | tb) if (ta | tb) else 0.0

    vw = m["vibe_weight"]
    compat = f * ((1.0 - vw) + vw * vibe)
    breakdown = {
        "seeking": round(seeking, 3), "age_ok": round(age_ok, 3),
        "romance": romance, "filter": round(f, 3), "vibe": round(vibe, 3),
    }
    return geo.clip01(compat), breakdown


# ---------------------------------------------------------------------------
# 経路の解決（node_path → 投影ポリライン・到達時刻）
# ---------------------------------------------------------------------------

def resolve_route(route: dict, corners_by_id: dict, proj) -> dict:
    """route の node_path を投影ポリラインへ。到達距離・時刻計算に必要な情報を付ける。"""
    pts, latlon, missing = [], [], []
    for nid in route["node_path"]:
        c = corners_by_id.get(str(nid))
        if c is None:
            missing.append(str(nid))
            continue
        pts.append(c["xy"])
        latlon.append([c["lat"], c["lon"]])
    if missing:
        raise ValueError(f"route {route.get('user_id')}: 未知のnode_id {missing}")
    tw = route["time_window"]
    return {
        "user_id": route["user_id"],
        "label": route.get("label", ""),
        "node_path": [str(n) for n in route["node_path"]],
        "points": pts,
        "latlon": latlon,
        "length_m": geo.polyline_length(pts),
        "speed_mpm": float(route["speed_mpm"]),
        "start_min": geo.hhmm_to_min(tw["start"]),
        "end_min": geo.hhmm_to_min(tw["end"]),
        "days": tw.get("days", []),
    }


def arrival_min(rr: dict, corner_xy) -> float:
    """経路 rr が corner に最接近する点への到達時刻[分]（開始時刻＋弧長/速度）。"""
    arc = geo.arc_distance_to_point(rr["points"], corner_xy)
    return rr["start_min"] + arc / rr["speed_mpm"]


def days_overlap(a: dict, b: dict) -> bool:
    return bool(set(a["days"]) & set(b["days"]))


# ---------------------------------------------------------------------------
# 候補角（両経路が buffer 内を通る角）
# ---------------------------------------------------------------------------

def candidate_corners(rr_a: dict, rr_b: dict, corners: list, cfg: dict) -> list:
    """両経路が overlap_buffer_m 以内を通る角を候補として返す（到達情報付き）。"""
    buf = cfg["match"]["overlap_buffer_m"]
    out = []
    for c in corners:
        da = geo.point_polyline_distance(c["xy"], rr_a["points"])
        if da > buf:
            continue
        db = geo.point_polyline_distance(c["xy"], rr_b["points"])
        if db > buf:
            continue
        out.append({
            "node_id": c["node_id"],
            "corner": c,
            "dist_a": da,
            "dist_b": db,
            "arr_a": arrival_min(rr_a, c["xy"]),
            "arr_b": arrival_min(rr_b, c["xy"]),
        })
    return out
