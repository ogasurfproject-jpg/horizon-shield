# 建設工事費デフレーター(2020年度基準)の列ずれを、表の中の計算だけで見つける

国土交通省の建設工事費デフレーター(2020年度基準)の四半期別と年度別の表では、「地方道路公社等」から右端までの 33 系列の値が、見出しより 1 列右に入っていました。国土交通省は 2026年11月13日にこれを訂正しています([新旧情報](https://www.mlit.go.jp/statistics/details/t-other-2_tk_000253.html))。月別の表に誤りはありません。

ここには、このずれを同じファイルの月別の値から見つけ直す台本と、その原本を置きます。論文(投稿の原稿)の 3 章と 4 章の数は、全部ここから出ます。

いま使う値は、国土交通省の訂正版です。`source/` の古い版は、確かめ直すために残した物です。

## 回し方

Python 3 と openpyxl、numpy が要ります。

    python3 deflator.py                    # 3 章と表-1。source/ だけを読む
    python3 mistakes.py                    # 表-2。source/ と ../../observations/jp を読む
    python3 fetch.py FOLDER                # 下の 2 つに要る原本を取り、SHA-256 を照らす
    python3 other_tables.py FOLDER         # 4 章の、ほかの表の和
    python3 packages.py FOLDER/mlit-sekou-package-r8-04.xlsx    # 4 章の、15 の列の試験

結果は `RESULT.txt` です。乱数の種は決めてあるので、同じ数が出ます。

## 何を確かめているか

| 論文 | 台本 | 見る所 |
|---|---|---|
| 3章(1)、表-1 | `deflator.py` | 四半期値は 3 か月、年度値は 12 か月の月別値の平均。同じ見出しの平均と合うか、左隣の見出しの平均と合うか(差 0.1 以内) |
| 3章(2) | `deflator.py` | 木造住宅、鉄骨、鉄筋 RC の値が、在来と量産の値の間に入るか |
| 3章(4) | `deflator.py` | 1 列左に戻した値と、訂正版の値 |
| 3章(5) | `deflator.py` | 年度値の差と、価格を直した例 |
| 4章、表-2 | `mistakes.py` | 正しい表に誤りを 1 つ入れて、恒等式が新しく破れるか。種類ごとに 2,000 回 |
| 4章 | `packages.py` | 施工パッケージの 15 の列での列ずれ。2 つの検査を、同じ 2,000 回で比べる |
| 4章 | `other_tables.py` | 着工統計 24 ファイル、施工パッケージ、リフォーム調査の和 |

着工統計の第7表-1(2025年計)には空のセルがあり、それを含む 261 の和は見ていません。

2026年9月26日と11月9日に公開した、1 列左に戻した値は [`index_mlit_deflator_realigned.csv`](https://github.com/ogasurfproject-jpg/horizon-shield/commits/main/data/jccdb-obs-v2/observations/jp/index_mlit_deflator_realigned.csv) の履歴にあります。1 行ごとに、原本のセルの番地と、戻した理由が書いてあります。

## 原本

`SOURCES.csv` に、35 のファイルの出典、取った日、SHA-256 があります。`source/` の 9 つは中身を変えずに置いた写しです。出典: 国土交通省「建設工事費デフレーター」([PDL1.0](https://www.digital.go.jp/resources/open_data/public_data_license_v1.0))、うち 2 つは政府統計の総合窓口(e-Stat)から取りました。計算と表は筆者が作った物で、国土交通省が作った物ではありません。

---

**In English.** In the quarterly and fiscal-year tables of Japan's construction cost deflator (fiscal 2020 base), the values of 33 series stood one column to the right of their headings until the ministry corrected them on 13 November 2026. The scripts here find the range again from the monthly values of the same workbooks, compare the values moved back with the corrected tables (960 of 960), and put mistakes into correct tables to see which ones such checks notice. `source/` keeps the old editions only so that this can be done again. For any use, take the ministry's corrected files.
