"""幾何コア（純関数・標準ライブラリのみ）.

この環境には shapely/pandas が入っていないため、risk_model/geometry.py の考え方
（投影メートル系で純関数として幾何を扱う）を踏襲しつつ、依存フリーで再実装する。

緯度経度は「対象エリア中心」を基準にした局所平面（equirectangular近似）で
メートルに落とす。半径600m程度の狭い評価範囲なので歪みは無視できる。
"""
from __future__ import annotations

import math
from typing import Iterable, Sequence

# WGS84 の 1度あたりの概算メートル
_LAT_M_PER_DEG = 110540.0
_LON_M_PER_DEG = 111320.0


def make_projector(lat0: float, lon0: float):
    """(lat,lon) → (x東[m], y北[m]) の局所投影関数を返す。lat0を基準緯度に使う。"""
    k = math.cos(math.radians(lat0))

    def project(lat: float, lon: float) -> tuple[float, float]:
        x = (lon - lon0) * _LON_M_PER_DEG * k
        y = (lat - lat0) * _LAT_M_PER_DEG
        return (x, y)

    return project


def dist(a: Sequence[float], b: Sequence[float]) -> float:
    """2点間ユークリッド距離[m]（投影座標）。"""
    return math.hypot(a[0] - b[0], a[1] - b[1])


def point_seg_distance(p: Sequence[float], a: Sequence[float], b: Sequence[float]) -> float:
    """点 p と線分 ab の最短距離[m]。"""
    ax, ay = a
    bx, by = b
    px, py = p
    dx, dy = bx - ax, by - ay
    seg2 = dx * dx + dy * dy
    if seg2 < 1e-12:
        return math.hypot(px - ax, py - ay)
    t = ((px - ax) * dx + (py - ay) * dy) / seg2
    t = max(0.0, min(1.0, t))
    cx, cy = ax + t * dx, ay + t * dy
    return math.hypot(px - cx, py - cy)


def polyline_length(pts: Sequence[Sequence[float]]) -> float:
    """折れ線の総弧長[m]。"""
    return sum(dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1))


def point_polyline_distance(p: Sequence[float], pts: Sequence[Sequence[float]]) -> float:
    """点 p と折れ線の最短距離[m]。"""
    if len(pts) == 1:
        return dist(p, pts[0])
    return min(point_seg_distance(p, pts[i], pts[i + 1]) for i in range(len(pts) - 1))


def arc_distance_to_point(pts: Sequence[Sequence[float]], target: Sequence[float]) -> float:
    """折れ線の始点から、target に最も近い折れ線上の点までの弧長[m]。

    経路上のある角への「到達距離」を求めるのに使う（→到達時刻の算出）。
    """
    best_d = float("inf")
    best_arc = 0.0
    acc = 0.0
    for i in range(len(pts) - 1):
        a, b = pts[i], pts[i + 1]
        ax, ay = a
        bx, by = b
        dx, dy = bx - ax, by - ay
        seg_len = math.hypot(dx, dy)
        seg2 = dx * dx + dy * dy
        if seg2 < 1e-12:
            t = 0.0
            cx, cy = ax, ay
        else:
            t = ((target[0] - ax) * dx + (target[1] - ay) * dy) / seg2
            t = max(0.0, min(1.0, t))
            cx, cy = ax + t * dx, ay + t * dy
        d = math.hypot(target[0] - cx, target[1] - cy)
        if d < best_d:
            best_d = d
            best_arc = acc + t * seg_len
        acc += seg_len
    return best_arc


def interpolate(pts: Sequence[Sequence[float]], arc: float) -> tuple[float, float]:
    """折れ線の始点から弧長 arc[m] 進んだ点。範囲外はクランプ。"""
    if arc <= 0:
        return (pts[0][0], pts[0][1])
    acc = 0.0
    for i in range(len(pts) - 1):
        a, b = pts[i], pts[i + 1]
        seg = dist(a, b)
        if acc + seg >= arc:
            t = 0.0 if seg < 1e-9 else (arc - acc) / seg
            return (a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]))
        acc += seg
    return (pts[-1][0], pts[-1][1])


def clip01(x: float) -> float:
    return float(min(1.0, max(0.0, x)))


def hhmm_to_min(hhmm: str) -> int:
    """'08:15' → 495（分）。"""
    h, m = hhmm.split(":")
    return int(h) * 60 + int(m)


def min_to_hhmm(total: float) -> str:
    """495 → '08:15'（分→時刻表記、負や24h超は丸めてクランプ）。"""
    t = int(round(total)) % (24 * 60)
    return f"{t // 60:02d}:{t % 60:02d}"


def nearest_index(pts: Sequence[Sequence[float]], target: Sequence[float]) -> int:
    """折れ線頂点の中で target に最も近い頂点のインデックス。"""
    best_i, best_d = 0, float("inf")
    for i, q in enumerate(pts):
        d = dist(q, target)
        if d < best_d:
            best_i, best_d = i, d
    return best_i
