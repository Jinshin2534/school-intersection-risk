"""経路ナッジ: ある角 C で自然にすれ違わせるための『小さな』誘導を計算する.

- 迂回(detour): C が経路からわずかに外れている分だけ寄り道する（往復 ≒ 2×最短距離）。
  detour_cap_m を超える寄り道は仕込まない（＝不自然になるので採用しない）。
- 時刻(timing): 両者の到達時刻差を二人で分担してズラす。各人 nudge_time_cap_min まで。
- ライブ通知は一切出さない。ナッジは事前に経路/出発時刻へ織り込むだけで、当人は偶然に感じる。
"""
from __future__ import annotations

from . import geo


def plan_nudge(cand: dict, cfg: dict) -> dict:
    """候補角 cand に対する両者のナッジ案。feasible と残差時間差を含む。"""
    n = cfg["nudge"]
    cap_m = n["detour_cap_m"]
    cap_t = n["nudge_time_cap_min"]

    # 迂回距離: 経路から外れている分の往復。角が経路上なら ≒0。
    detour_a = 2.0 * cand["dist_a"]
    detour_b = 2.0 * cand["dist_b"]
    detour_ok = detour_a <= cap_m and detour_b <= cap_m

    # 時刻差を二人で分担（各人 cap_t まで）
    gap = cand["arr_a"] - cand["arr_b"]          # a が遅いと正
    half = gap / 2.0
    shift_a = max(-cap_t, min(cap_t, -half))       # a を早める/遅らせる
    shift_b = max(-cap_t, min(cap_t, half))
    residual = abs((cand["arr_a"] + shift_a) - (cand["arr_b"] + shift_b))

    feasible = detour_ok and residual <= cfg["match"]["time_window_min"]

    return {
        "feasible": feasible,
        "detour_a_m": round(detour_a, 1),
        "detour_b_m": round(detour_b, 1),
        "shift_a_min": round(shift_a, 2),
        "shift_b_min": round(shift_b, 2),
        "residual_gap_min": round(residual, 2),
        "meet_min": round((cand["arr_a"] + shift_a + cand["arr_b"] + shift_b) / 2.0, 1),
    }
