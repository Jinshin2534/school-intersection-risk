"""encounter_model の決定的単体テスト（外部データ非依存・標準ライブラリのみ）。

到達時刻・空間重なり・迂回/時刻ナッジ・相性フィルタ・縁スコア積の要点を検証する。
実行: python3 tests/test_matching.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from encounter_model import geo, matching, nudge, scoring  # noqa: E402


def approx(a, b, tol=1e-6):
    return abs(a - b) <= tol


CFG = {
    "match": {"overlap_buffer_m": 45, "time_window_min": 8,
              "age_band_slack": 1, "vibe_weight": 0.5, "compat_floor": 0.15},
    "nudge": {"detour_cap_m": 160, "nudge_time_cap_min": 3},
    "score": {"w_space": 1.0, "w_time": 1.0, "w_quality": 0.8, "w_compat": 0.8},
}


# ---- geo ------------------------------------------------------------------

def test_polyline_length():
    pts = [(0, 0), (30, 0), (30, 40)]
    assert approx(geo.polyline_length(pts), 70.0)


def test_point_seg_distance():
    # 線分 (0,0)-(10,0) から点 (5,4) → 4
    assert approx(geo.point_seg_distance((5, 4), (0, 0), (10, 0)), 4.0)
    # 端点の外側 (−3,0) → 3（端点までの距離）
    assert approx(geo.point_seg_distance((-3, 0), (0, 0), (10, 0)), 3.0)


def test_arc_distance_and_interpolate():
    pts = [(0, 0), (100, 0), (100, 100)]
    # (100,0) の角へは弧長100
    assert approx(geo.arc_distance_to_point(pts, (100, 0)), 100.0)
    # 弧長150 → (100,50)
    x, y = geo.interpolate(pts, 150.0)
    assert approx(x, 100.0) and approx(y, 50.0)


def test_hhmm_roundtrip():
    assert geo.hhmm_to_min("08:15") == 495
    assert geo.min_to_hhmm(495) == "08:15"


# ---- matching: arrival & candidates --------------------------------------

def _rr(uid, points, start, speed):
    return {"user_id": uid, "label": "", "node_path": [str(i) for i in range(len(points))],
            "points": points, "latlon": [[0, 0]] * len(points),
            "length_m": geo.polyline_length(points), "speed_mpm": speed,
            "start_min": geo.hhmm_to_min(start), "end_min": geo.hhmm_to_min(start) + 30,
            "days": ["mon"]}


def test_arrival_min():
    rr = _rr("a", [(0, 0), (150, 0)], "08:00", 75)  # 150m / 75mpm = 2分
    assert approx(matching.arrival_min(rr, (150, 0)), geo.hhmm_to_min("08:02"))


def test_candidate_corners_within_buffer():
    rr_a = _rr("a", [(0, 0), (100, 0)], "08:00", 75)
    rr_b = _rr("b", [(50, -60), (50, 60)], "08:00", 75)  # x=50で交差
    corners = [
        {"node_id": "hit", "xy": (50, 0), "quality": 0.8, "quality_score": 80.0,
         "quality_reasons": "r"},
        {"node_id": "far", "xy": (50, 200), "quality": 0.8, "quality_score": 80.0,
         "quality_reasons": "r"},
    ]
    cands = matching.candidate_corners(rr_a, rr_b, corners, CFG)
    ids = [c["node_id"] for c in cands]
    assert "hit" in ids and "far" not in ids


# ---- compat: loose filter -------------------------------------------------

def _p(uid, gender, seeking, age="25-29", romance="yes", tags=None):
    return {"id": uid, "gender": gender, "seeking": seeking, "age_band": age,
            "romance": romance, "vibe_tags": tags or []}


def test_compat_hetero_match_high():
    a = _p("a", "male", "female", tags=["cafe", "book"])
    b = _p("b", "female", "male", tags=["cafe", "book"])
    c, _ = matching.compat_score(a, b, CFG)
    assert c > 0.9  # 相互希望一致 + vibe完全一致


def test_compat_mismatch_floored_not_zero():
    # 相互希望が食い違う（男が男を希望、相手は女性希望）→ 低いが floor は残る
    a = _p("a", "male", "male")
    b = _p("b", "male", "female")
    c, _ = matching.compat_score(a, b, CFG)
    assert 0.0 < c < 0.35


def test_compat_vibe_raises_within_filter():
    a = _p("a", "male", "female", tags=["cafe"])
    b1 = _p("b1", "female", "male", tags=["cafe"])       # vibe 1.0
    b2 = _p("b2", "female", "male", tags=["ramen"])      # vibe 0.0
    c1, _ = matching.compat_score(a, b1, CFG)
    c2, _ = matching.compat_score(a, b2, CFG)
    assert c1 > c2


# ---- nudge ----------------------------------------------------------------

def test_nudge_timing_split_and_feasible():
    cand = {"node_id": "x", "dist_a": 0.0, "dist_b": 0.0,
            "arr_a": 100.0, "arr_b": 104.0}  # 4分差
    n = nudge.plan_nudge(cand, CFG)
    assert n["feasible"]
    # 4分差を二人で分担 → 各2分（cap3以内）→ 残差0
    assert approx(n["shift_a_min"], 2.0) and approx(n["shift_b_min"], -2.0)
    assert approx(n["residual_gap_min"], 0.0)


def test_nudge_detour_cap_blocks():
    # 経路から遠い角（往復 > cap160m）→ 不成立
    cand = {"node_id": "x", "dist_a": 90.0, "dist_b": 5.0,
            "arr_a": 100.0, "arr_b": 100.0}
    n = nudge.plan_nudge(cand, CFG)
    assert not n["feasible"]


def test_nudge_time_gap_too_big():
    cand = {"node_id": "x", "dist_a": 0.0, "dist_b": 0.0,
            "arr_a": 100.0, "arr_b": 700.0}  # 10時間差
    n = nudge.plan_nudge(cand, CFG)
    assert not n["feasible"]


# ---- scoring: weighted product -------------------------------------------

def _cand(dist_a, dist_b, arr_a, arr_b, q):
    return {"node_id": "x", "dist_a": dist_a, "dist_b": dist_b,
            "arr_a": arr_a, "arr_b": arr_b,
            "corner": {"quality": q, "quality_score": q * 100,
                       "quality_reasons": "r"}}


def test_enc_zero_when_time_infeasible():
    f = scoring.encounter_factors(_cand(0, 0, 100, 700, 0.9), 0.9, CFG)
    assert f["enc"] == 0.0


def test_enc_positive_when_all_align():
    f = scoring.encounter_factors(_cand(0, 0, 100, 100, 0.9), 0.9, CFG)
    assert f["enc"] > 0.0
    assert approx(f["factors"]["space"], 1.0) and approx(f["factors"]["time"], 1.0)


def test_best_encounter_picks_max():
    cands = [_cand(0, 0, 100, 100, 0.5), _cand(0, 0, 100, 100, 0.95)]
    best = scoring.best_encounter(cands, 0.9, CFG)
    assert approx(best["factors"]["quality"], 0.95)


def test_personal_probability_combines():
    # 2件 50 → 1-(0.5*0.5)=0.75
    assert approx(scoring.personal_probability([50, 50]), 75.0)
    assert approx(scoring.personal_probability([]), 0.0)


def run():
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    failed = 0
    for fn in fns:
        try:
            fn()
            print(f"PASS {fn.__name__}")
        except AssertionError as e:
            failed += 1
            print(f"FAIL {fn.__name__}: {e!r}")
        except Exception as e:
            failed += 1
            print(f"ERROR {fn.__name__}: {type(e).__name__}: {e}")
    print(f"\n{len(fns) - failed}/{len(fns)} passed")
    return failed


if __name__ == "__main__":
    sys.exit(1 if run() else 0)
