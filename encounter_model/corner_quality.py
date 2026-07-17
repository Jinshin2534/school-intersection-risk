"""良い『ぶつかり角』スコア（説明可能・依存フリー）.

risk_model/score.py と同じ設計思想（生値→0–1正規化→重み付き和→reason code）を踏襲。
ただし目的が逆で、risk 側が良しとする「見通しの悪さ・無制御」をここでは減点し、
「互いに見える／自然な人通り／安全／分かりやすい」角を高く評価する。

入力は既に計算済みの outputs_oin/risk_ranking.csv（166角）。OSM 再抽出は不要。
"""
from __future__ import annotations

import csv
import os

from .geo import clip01

_NUMERIC = (
    "lat", "lon", "risk_score", "S_conf", "sight_obstruction", "corner_setback",
    "cross_dev", "min_width", "width_diff", "control_absence", "ped_count",
    "school_dist", "builtup_density", "degree",
)

_FACTOR_JP = {
    "blindness": "見通しが悪い(曲がり角で気づかず出会う)",
    "corner_wall": "角に壁・建物(回り込んでぶつかる)",
    "calm": "車で危なくない静かな道",
    "presence": "ほどよい人の気配",
}


def load_corners(csv_path: str) -> list[dict]:
    """risk_ranking.csv を角カタログ（dictのリスト）として読む。BOM/欠損に頑健。"""
    with open(csv_path, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    out = []
    for r in rows:
        if not r.get("node_id") or not r.get("lat") or not r.get("lon"):
            continue
        rec = dict(r)
        rec["node_id"] = str(r["node_id"])
        for k in _NUMERIC:
            try:
                rec[k] = float(r.get(k, "") or 0.0)
            except ValueError:
                rec[k] = 0.0
        out.append(rec)
    return out


def corner_factors(row: dict, cfg: dict) -> dict:
    """角の 0–1 品質因子（高い=良いぶつかり角＝漫画の曲がり角）。"""
    c = cfg["corner"]
    # 見通しの悪さ＝サプライズの源。遮蔽率が高いほど「気づかずぶつかる」＝良い。
    blindness = clip01(row["sight_obstruction"] / c["sight_cap"])
    # 曲がり角の"壁": 角に建物が近い(setback小)ほど、回り込んで出会う。建物情報なしは中立。
    sb = row.get("corner_setback", 0.0)
    corner_wall = (1.0 - clip01(sb / c["setback_cap"])) if sb and sb > 0 else 0.5
    # 車で危なくない: 狭い住宅路(min_width小)＋車両交錯が少ない。歩行者同士のぶつかりであって
    # 車の出会い頭ではない、を担保する（＝危険な大通りを外す）。
    narrow = 1.0 - clip01(row.get("min_width", c["width_cap"]) / c["width_cap"])
    low_conflict = 1.0 - clip01(row.get("S_conf", 0.0) / c["conflict_cap"])
    calm = 0.5 * narrow + 0.5 * low_conflict
    # ほどよい人の気配: 無人の路地は"偶然"でなく怖い。人の目＝安全も兼ねる。
    presence = 0.6 * clip01(row["ped_count"] / c["ped_cap"]) \
        + 0.4 * clip01(row["builtup_density"] / c["density_cap"])
    return {
        "blindness": blindness,
        "corner_wall": corner_wall,
        "calm": calm,
        "presence": presence,
    }


def corner_quality(row: dict, cfg: dict) -> tuple[float, dict, list]:
    """(品質 0–1, 因子dict, reason list) を返す。"""
    w = cfg["corner"]["weights"]
    factors = corner_factors(row, cfg)
    q = sum(w[k] * factors[k] for k in w)
    # reason: 重み×因子 の寄与が大きい順（説明可能性）
    contrib = sorted(((w[k] * factors[k], k) for k in w), reverse=True)
    reasons = [_FACTOR_JP[k] for c, k in contrib if c >= cfg["corner"]["reason_min"]][:3]
    return clip01(q), factors, reasons


def score_corners(corners: list[dict], cfg: dict) -> list[dict]:
    """各角に quality(0–1)/quality_score(0–100)/factors/quality_reasons を付与。"""
    for row in corners:
        q, factors, reasons = corner_quality(row, cfg)
        row["quality"] = q
        row["quality_score"] = round(q * 100, 1)
        row["quality_factors"] = factors
        row["quality_reasons"] = " ; ".join(reasons)
    return corners


def write_corner_quality_csv(corners: list[dict], path: str) -> str:
    """角×品質を CSV 出力（UI ヒートマップ／確認用）。"""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    cols = ["node_id", "lat", "lon", "type", "degree", "quality_score",
            "blind", "wall", "calm", "presence", "quality_reasons"]
    ranked = sorted(corners, key=lambda r: r["quality_score"], reverse=True)
    with open(path, "w", encoding="utf-8-sig", newline="") as f:
        wr = csv.writer(f)
        wr.writerow(cols)
        for r in ranked:
            fac = r["quality_factors"]
            wr.writerow([
                r["node_id"], f"{r['lat']:.7f}", f"{r['lon']:.7f}",
                r.get("type", ""), int(r["degree"]), r["quality_score"],
                round(fac["blindness"] * 100, 1), round(fac["corner_wall"] * 100, 1),
                round(fac["calm"] * 100, 1), round(fac["presence"] * 100, 1),
                r["quality_reasons"],
            ])
    return path
