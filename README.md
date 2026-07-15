# 学校付近・見通しベース 交差点リスクスコア (PoC)

道路形状・交差点構造から「見通しの悪さ」由来の潜在リスクを 0–100 で**説明可能に**スコア化する。
事故件数は使わず、OpenStreetMap の形状だけで計算するルール型 scorecard（v0）。

## クイックスタート

```bash
# 依存は .venv (Python 3.13) に導入済み
.venv/bin/python run.py                       # デフォルト(桜蔭中学校・高等学校周辺)で試作
.venv/bin/python run.py --lat 35.71 --lon 139.80 --dist 700   # 対象エリアを差し替え
.venv/bin/python tests/test_geometry.py       # 幾何コアの単体テスト
```

## マップアプリ

```bash
npm install
npm run dev
```

ブラウザで `http://127.0.0.1:5173/` を開くと、`outputs_oin/risk_ranking.csv` を読み込んだ地図アプリを表示できる。
左側でリスク帯・検索・ランキング選択、右側で Leaflet 地図と選択交差点の詳細を確認できる。

**対象エリアの変更**＝`config.yaml` の `area.lat/lon` と `dist`（対象校中心からの評価半径[m]）を書き換えるだけ。
`school_dist` はこの `area.lat/lon` を対象校中心として計算するため、周辺の別学校ではなく指定した学校への近接性を見られる。
重み・閾値・視距(d1/d2)もすべて `config.yaml` に外出ししてあり、コードを触らず感度分析できる。

## まちで、すれ違う（縁マッチング MVP）

「角の質」スコアを転用した**"演出された偶然"で出会うデーティング MVP**。
登録経路の時空間の重なりと角の質から、相性の良い二人が**良い角で自然に交差**するよう
小さくナッジし、事後にリビール＆接続する。設計思想は `docs`（プラン）参照。

```bash
python3 run_encounter.py     # シード経路×角品質 → outputs_oin/encounters.json + corner_quality.csv
npm run dev                  # http://127.0.0.1:5173/ 上部トグル「まちで、すれ違う」
```

- **角品質**は risk 側の「見通しの悪さ・無制御」を反転して評価（互いに見える／人通り／安全／分かりやすさ）。
- **遭遇スコア** `enc = 100·space^ws·time^wt·quality^wq·compat^wc`（重み付き積＝どれか欠けたら≈0）。
- 相性フィルタ（年齢帯/性別希望/恋愛可否）は**緩め**＝near-miss でも除外せず compat を下げるだけ。
- 調整値は `encounter_model/config.json`、シードは `seeds/profiles.json` / `seeds/routes.json`。
- 依存フリー（標準ライブラリのみ）。単体テスト: `python3 tests/test_matching.py`。
- この環境は `.venv`/`yaml`/`pandas` が無いため、事前計算済み `outputs_oin/risk_ranking.csv` を角カタログとして使う。

## 出力（`outputs/`）

| ファイル | 内容 |
|---|---|
| `risk_map.html` | スコアで色分けした folium 地図。各点に reason code・最悪進入方向・類型・信頼度のポップアップ |
| `risk_ranking.csv` | 全交差点のランキング＋生特徴量（Excelで開ける UTF-8-SIG）。`school_dist` は対象校中心からの距離[m] |
| `intersections.gpkg` | QGIS等で使える GeoPackage（EPSG:4326） |

## 仕組み（パイプライン）

```
run.py → risk_model/pipeline.py
  extract.py  OSM drive網→投影→交差点統合 / 建物・塀・植栽の障害物union / 学校・横断・制御POI
  geometry.py 方位・交差角・視距三角形・曲率（純関数, テスト対象）
  features.py 交差点ごとに構造/見通し/交錯の生特徴量（approach非対称は最悪脚で集約）
  score.py    0–1正規化→3柱(見通し/構造/交錯)重み付き和→非線形archetype加点→reason code
  viz.py      地図 / CSV / GeoPackage
```

### スコア構造
- **3本柱**: 見通し `S_vis`(重み0.45) / 構造 `S_geom`(0.35) / 交錯 `S_conf`(0.20)。
- **非線形archetype**（生値判定の複合条件・人間語ラベル）:
  - 盲T字路 = T/Y × 視距遮蔽>0.45 × 最小幅員<4.5m
  - 巻き込みコーナー = 横断歩道 × 角の建物<3m（左折巻き込みproxy, 左側通行前提）
  - 斜め出会い頭 = 交差角ズレ>25° × 無制御 × 視距遮蔽>0.40
  - 変形/多枝 = 多枝 or 次数≥5
  - veto: 無制御 × ほぼ全遮蔽 → スコア底上げ
- 各交差点に **reason code / 最悪進入方向 / 信頼度**（OSM欠損の補完率で高中低）。

## 実装済み特徴量
- curvature: 進入路 sinuosity・正味方位変化（持続的な曲がりのみ拾う）
- type: 次数・T/Y/十字/斜め十字/多枝の分類
- angle: 最小脚角・**交差角の直交ズレ(cross_dev)**（正常なT字/十字で≈0）
- visibility: **視距三角形の遮蔽率（脚別→最悪脚）**・角の建物セットバック・沿道建蔽率（塀/植栽も障害物に算入）
- conflict: 近傍横断歩道数・対象校距離・交錯点数・自転車混在
- approach: 視距が最も悪い進入方向を worst_approach として出力

## 検証で見つけて直したバグ（記録）
1. **T字路の偽skew**: 等間隔ズレ(spacing_skew)をskewに使い、正常なT字が一律60°の「斜め」と誤判定 → `cross_dev`(直交ズレ)へ。
2. **曲率の過敏**: 方位変化の総和でデジタイズノイズを拾い屈曲267°等 → 正味方位変化へ。
3. **幅員NaN**: OSM欠損タグが pandas で NaN になり `float(str(nan))=nan`、`min_width<4.5` が常にFalseで「盲T字路」が一度も発火せず → `pd.isna` で欠損正規化。

## ML化ロードマップ
- **v0(現状)** ルール型 scorecard。
- **v1** 事故/ヒヤリハット/専門家ペア比較を弱ラベルに、単調制約付きGBM・learning-to-rank で重み較正（説明性維持）。
- **v2** ストリート画像/点群CVで「実測視距」を作り、地図proxy(視距三角形等)を置換・補強。
- 検証: 上位交差点のストリートビュー目視、事故点との順位相関(Spearman/AUC)。

## 未実装（将来の追加候補）
屈曲度密度/クランク・食い違い(オフセット)交差検出・縦断勾配(DEM接続)・進入方向ごとの完全な左折movementモデル・歩道延長による曝露・自治体GIS幅員の取り込み。
