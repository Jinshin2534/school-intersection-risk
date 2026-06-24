"""スコアリング層.

生特徴量 → 0–1正規化（高い=危険）→ 3柱サブスコア → 重み付き和
→ 非線形archetype加点 + veto → 0–100 と reason code / worst方向 / 信頼度。

設計方針は plan の §4 準拠。説明性を最優先し、加点は「名前の付いた少数ルール」に限定。
"""
from __future__ import annotations

import numpy as np
import pandas as pd

_TYPE_RISK = {"through": 0.0, "cross": 0.45, "cross_skew": 0.70,
              "T": 0.60, "T_skew": 0.80, "Y": 0.70, "multi": 0.95}
_TYPE_JP = {"through": "直線", "cross": "十字路", "cross_skew": "斜め十字",
            "T": "T字路", "T_skew": "変形T字", "Y": "Y字路", "multi": "多枝交差点"}


def _clip01(x):
    return float(min(1.0, max(0.0, x)))


def _normalize(row, cfg):
    """生特徴量 → 正規化特徴量 dict（すべて 0–1, 高い=危険）。"""
    t = cfg["thresholds"]
    n = {}
    # 視距遮蔽は物理上限(sight_cap)で正規化し、見通し軸の弁別力を引き上げる
    n["sight_obstruction"] = _clip01(row["sight_obstruction"] / t["sight_cap"])
    # セットバック: 近いほど危険。建物情報が無ければ0(寄与なし)。
    if row["has_building_info"]:
        n["corner_setback"] = _clip01((t["setback_full"] - row["corner_setback"]) /
                                      (t["setback_full"] - t["setback_safe"]))
    else:
        n["corner_setback"] = 0.0
    n["builtup_density"] = _clip01(row["builtup_density"] / t["density_cap"])
    n["approach_curvature"] = _clip01(max((row["approach_sinu"] - 1.0) / t["sinu_span"],
                                          row["approach_bend"] / t["turn_cap"]))
    n["type_risk"] = _TYPE_RISK.get(row["type"], 0.5)
    # skew は cross_dev（交差角の直交ズレ）を使う: 正常なT字・十字で≈0、本当に斜めなときだけ立つ
    n["skew"] = _clip01(row["cross_dev"] / t["skew_cap"])
    n["min_angle"] = _clip01((t["angle_safe"] - row["min_angle"]) /
                             (t["angle_safe"] - t["angle_full"]))
    n["width_difference"] = _clip01(row["width_diff"] / t["width_diff_cap"])
    n["control_absence"] = float(row["control_absence"])
    n["ped_crossing"] = _clip01(row["ped_count"] / t["ped_cap"])
    n["school_proximity"] = _clip01((t["school_range"] - row["school_dist"]) / t["school_range"])
    n["conflict_points"] = _clip01((row["conflict_points"] - 9) / (t["conflict_cap"] - 9))
    n["cycle_mixing"] = float(row["cycle_mixing"])
    return n


def _reason_text(feat, row):
    """正規化に効いた特徴量を人間語の reason code に。"""
    f = {
        "sight_obstruction": f"視距三角形 {row['sight_obstruction']*100:.0f}%遮蔽({row['worst_from']}側進入)",
        "corner_setback": f"角に建物が近接(最短{row['corner_setback']:.1f}m)",
        "builtup_density": f"沿道が密集(建蔽率≈{row['builtup_density']*100:.0f}%)",
        "approach_curvature": f"進入路が湾曲(曲がり{row['approach_bend']:.0f}°)",
        "type_risk": f"{_TYPE_JP.get(row['type'], row['type'])}",
        "skew": f"斜め交差(直交から{row['cross_dev']:.0f}°)",
        "min_angle": f"鋭角な脚(最小{row['min_angle']:.0f}°)",
        "width_difference": f"幅員差{row['width_diff']:.1f}m(最小{row['min_width']:.1f}m)",
        "control_absence": "信号・一時停止なし",
        "ped_crossing": f"横断歩道{row['ped_count']}か所",
        "school_proximity": f"対象校まで{row['school_dist']:.0f}m",
        "conflict_points": f"交錯点≈{int(row['conflict_points'])}",
        "cycle_mixing": "自転車が車道混在",
    }
    return f.get(feat, feat)


def _archetypes(row, cfg):
    """非線形の複合危険類型。判定は物理単位の生値で行う。発火したら (加点, ラベル)。"""
    out = []
    a = cfg["archetypes"]
    sight = row["sight_obstruction"]      # 生の遮蔽率 0–~0.7
    # 盲T字路: T/Y系 × 視距遮蔽 × 狭幅員（ユーザー指定の「T字路×カーブ×狭幅員」類型）
    if row["type"] in ("T", "T_skew", "Y") and sight > a["blind_T_sight"] \
            and row["min_width"] < a["blind_T_width"]:
        out.append((a["blind_T_pts"] * _clip01(sight / 0.6), "盲T字路(遮蔽×狭幅員)"))
    # 巻き込みコーナー: 横断歩道 × 角の建物近接（左折巻き込みproxy）
    if row["ped_count"] >= 1 and row["has_building_info"] \
            and row["corner_setback"] < a["wrap_setback_m"]:
        out.append((a["wrap_pts"], "巻き込みコーナー(横断×角に建物)"))
    # 斜め出会い頭: 斜め交差 × 無制御 × 視距遮蔽
    if row["cross_dev"] > a["skew_headon_dev"] and row["control_absence"] == 1.0 \
            and sight > a["skew_headon_sight"]:
        out.append((a["skew_headon_pts"], "斜め出会い頭(斜め×無制御×遮蔽)"))
    # 変形/多枝
    if row["type"] in ("multi", "cross_skew") or row["degree"] >= 5:
        out.append((a["irregular_pts"], "変形/多枝交差点"))
    return out


def score_dataframe(gdf, cfg):
    """gdf にスコア列を付与して返す。"""
    pillars = cfg["pillars"]
    rows_out = []
    for _, row in gdf.iterrows():
        n = _normalize(row, cfg)
        # 3柱
        sub = {}
        contrib = {}  # 特徴量→S_baseへの寄与(0-100)
        for pk, pdef in pillars.items():
            s = 0.0
            for fk, fw in pdef["features"].items():
                s += fw * n[fk]
                contrib[fk] = pdef["weight"] * fw * n[fk] * 100.0
            sub[pk] = s
        s_base = 100.0 * sum(pillars[pk]["weight"] * sub[pk] for pk in pillars)

        arche = _archetypes(row, cfg)
        bonus = sum(p for p, _ in arche)
        score = s_base + bonus

        # veto: 無制御＋ほぼ全遮蔽は底上げ
        v = cfg["archetypes"]
        labels = [lab for _, lab in arche]
        if row["sight_obstruction"] > v["veto_sight"] and row["control_absence"] == 1.0:
            score = max(score, v["veto_floor"])
            labels.append("無制御＋ほぼ全遮蔽")
        score = _clip01(score / 100.0) * 100.0

        # reason code: 寄与上位 + 発火archetype
        top = sorted(contrib.items(), key=lambda kv: kv[1], reverse=True)
        reasons = [_reason_text(fk, row) for fk, c in top if c > cfg["reason_min_contrib"]][:4]

        # 信頼度: 欠損補完が多いほど低い
        conf = 1.0
        if not row["has_building_info"]:
            conf -= 0.30
        if row["width_defaulted"]:
            conf -= 0.15
        if not row["school_found"]:
            conf -= 0.10
        conf = max(0.2, conf)
        conf_label = "高" if conf >= 0.85 else ("中" if conf >= 0.6 else "低")

        rows_out.append({
            "risk_score": round(score, 1),
            "S_vis": round(sub["vis"] * 100, 1),
            "S_geom": round(sub["geom"] * 100, 1),
            "S_conf": round(sub["conf"] * 100, 1),
            "worst_approach": f"{row['worst_from']}側",
            "archetypes": " / ".join(dict.fromkeys(labels)) if labels else "—",
            "reason_codes": " ; ".join(reasons),
            "confidence": conf_label,
        })
    out = gdf.copy()
    extra = pd.DataFrame(rows_out, index=gdf.index)
    for c in extra.columns:
        out[c] = extra[c]
    return out.sort_values("risk_score", ascending=False)
