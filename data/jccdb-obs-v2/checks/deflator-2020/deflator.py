#!/usr/bin/env python3
"""論文「公表された統計表の列ずれを利用者の側から見つける」の 3 章の数を、国土交通省の原本から数え直す。
usage: python3 deflator.py        source/ の xlsx だけを読む。要る部品は openpyxl。"""
import os
from decimal import Decimal as Dc
import openpyxl

HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "source")
TOL = Dc("0.1")
FIRST = "地方道路公社等"                       # 範囲の左の端の系列。右の端は表の右の端(75 番目)


def number(v):
    return Dc(str(v)) if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def book(name):
    return openpyxl.load_workbook(os.path.join(HERE, name), data_only=True)


def table(ws, col, key):
    """見出し(3 行目から 10 行目)と、{時点: 75 系列の値}。key は A 列の年と B 列の文字から時点を作る。"""
    heads, rows, year = [tuple(ws.cell(r, c).value for r in range(3, 11)) for c in range(col, col + 75)], {}, None
    for r in range(11, ws.max_row + 1):
        a = str(ws.cell(r, 1).value or "")
        year = int(a[:4]) if a[:4].isdigit() else year
        k = key(year, a, ws.cell(r, 2).value)
        if k:
            rows[k] = [number(ws.cell(r, c).value) for c in range(col, col + 75)]
    return heads, rows


def monthly(name):
    """1 つの月次ファイルの、月別の表と四半期別の表。"""
    b = book(name)
    ms = next(w for w in b if "月別" in w.title)
    qs = next(w for w in b if "四半期" in w.title)
    h, m = table(ms, 3, lambda y, a, x: (y, int(str(x).strip("月"))) if str(x).strip("月").isdigit() else None)
    g, q = table(qs, 3, lambda y, a, x: (y, int(x.split("-")[0])) if isinstance(x, str) and "月" in x and "-" in x else None)
    assert h == g, "見出しが 2 つの表で違う"
    return h, {k: v for k, v in m.items() if any(x is not None for x in v)}, q


def yearly(name):
    return table(book(name).worksheets[0], 2, lambda y, a, x: y if a[:4].isdigit() else None)


def months_of(k):
    if isinstance(k, tuple):
        return [(k[0], k[1] + j) for j in range(3)]
    return [(k, j) for j in range(4, 13)] + [(k + 1, j) for j in (1, 2, 3)]


def late(k):
    return k >= (2020, 4) if isinstance(k, tuple) else k >= 2021


def judge(rows, m, tol=TOL):
    """範囲の中と外で: 升の数、見出しの系列の平均と合う数、左隣の系列の平均と合う数。"""
    out = {True: [0, 0, 0], False: [0, 0, 0]}
    miss = []
    for k, row in rows.items():
        ks = months_of(k)
        if not all(x in m for x in ks):
            continue
        mean = [None if None in v else sum(v) / len(v) for v in zip(*(m[x] for x in ks))]
        for i, v in enumerate(row):
            if v is None or mean[i] is None:
                continue
            inside = late(k) and LO <= i
            own, left = abs(v - mean[i]) <= tol, i > 0 and mean[i - 1] is not None and abs(v - mean[i - 1]) <= tol
            for j, x in enumerate((1, own, left)):
                out[inside][j] += int(x)
            if not inside and not own:
                miss.append((k, NAMES[i], str(v), str(round(mean[i], 2))))
    return out, miss


T = {e: monthly("%s-deflator-tsuki-%s.xlsx" % ("estat" if e in ("2604", "2605") else "mlit", e)) for e in ("2604", "2605", "2606", "2607", "2608", "2608-v2")}
Y = {e: yearly("mlit-deflator-nendo-%s.xlsx" % e) for e in ("260630", "261030", "261113")}
NAMES = [h[-1] for h in T["2608"][0]]
LO = NAMES.index(FIRST)
at = NAMES.index

if __name__ == "__main__":
    for e, t in list(T.items()) + list(Y.items()):
        assert [h[-1] for h in t[0]] == NAMES, e
    print("3章(1) 範囲は %d 番目から %d 番目までの %d 系列(%s から %s)" % (LO + 1, len(NAMES), len(NAMES) - LO, NAMES[LO], NAMES[-1]))
    print("表-1    範囲のセル  見出しと合う  左隣と合う  範囲の外で合う")
    for label, rows, m in [("四半期 %s月分%s" % (int(e[2:4]), "(訂正)" if "v2" in e else ""), t[2], t[1]) for e, t in T.items()] + \
            [("年度 6月公表", Y["260630"][1], T["2604"][1]), ("年度 10月公表", Y["261030"][1], T["2608"][1]), ("年度 11月(訂正)", Y["261113"][1], T["2608-v2"][1])]:
        r, miss = judge(rows, m)
        print("%s\t%d\t%d\t%d\t%d/%d" % (label, *r[True], r[False][1], r[False][0]))
    print("範囲の外で合わない升:", miss or judge(T["2608-v2"][2], T["2608-v2"][1])[1])
    for y, e in (("260630", "2607"), ("260630", "2608"), ("261030", "2604"), ("261030", "2606")):
        r, _ = judge(Y[y][1], T[e][1])
        print("年度 %s を %s の月別と組む: 範囲の外 %d のうち合わない %d" % (y, e, r[False][0], r[False][0] - r[False][1]))
    r, _ = judge(T["2608-v2"][2], T["2608-v2"][1], Dc("0.05"))
    print("許しを 0.05 にすると、訂正版の範囲の外で合わない升 %d" % (r[False][0] - r[False][1]))

    print("\n3章(2) 合成の系列が、在来と量産の間に入る数")
    m, q, q2 = T["2608"][1], T["2608"][2], T["2608-v2"][2]
    for c, a, b in (("木造住宅W", "W在来住宅", "W量産住宅"), ("鉄骨S", "S在来住宅", "S量産住宅"), ("鉄筋RC", "RC在来住宅", "RC量産住宅")):
        c = next(i for i, x in enumerate(NAMES) if x == c)
        a, b = at(a), at(b)
        ok = lambda v: min(v[a], v[b]) <= v[c] <= max(v[a], v[b])
        off = [(k, str(max(min(v[a], v[b]) - v[c], v[c] - max(v[a], v[b])))) for k, v in m.items() if not ok(v)]
        print("%s: 月別 %d/%d  四半期 %d/%d(訂正版 %d)  年度 %d/5(訂正版 %d)  月別の外れ %s" % (
            NAMES[c], sum(map(ok, m.values())), len(m), sum(ok(v) for k, v in q.items() if late(k)), sum(map(late, q)), sum(ok(v) for k, v in q2.items() if late(k)),
            sum(ok(v) for k, v in Y["261030"][1].items() if late(k)), sum(ok(v) for k, v in Y["261113"][1].items() if late(k)), off))

    print("\n3章(4) 1 列左に戻した値と、訂正版")
    for what, old, new in (("四半期 8月分", q, q2), ("年度 10月公表", Y["261030"][1], Y["261113"][1]), ("四半期 6月分", T["2606"][2], q2), ("年度 6月公表", Y["260630"][1], Y["261113"][1])):
        d = [abs(old[k][i + 1] - new[k][i]) for k in old if late(k) for i in range(LO, 74)]
        print("%s: %d のうち %d が同じ、差は最大 %s" % (what, len(d), d.count(0), max(d)))
    a, b = T["2606"][2], q
    print("6月分と 8月分で値の違う升: 範囲の外 %d" % sum(a[k][i] != b[k][i] for k in a for i in range(75) if not (late(k) and i >= LO)))

    print("\n3章(5) 年度値の差(10月公表と訂正版)")
    ya, yb = Y["261030"][1], Y["261113"][1]
    d = sorted(((abs(ya[k][i] - yb[k][i]), k, NAMES[i]) for k in ya if late(k) for i in range(LO, 75)), reverse=True)
    print("%d 個の平均 %.1f、最大 %s(%s %d年度)" % (len(d), sum(x for x, _, _ in d) / len(d), d[0][0], d[0][2], d[0][1]))
    for n in ("W在来住宅", "RC在来住宅", "木造住宅W", "鉄筋RC"):
        print("%s: %s" % (n, "  ".join("%d年度 %s → %s" % (k, ya[k][at(n)], yb[k][at(n)]) for k in (2021, 2022, 2025))))
    for yen, n in ((2000, "W在来住宅"), (3000, "RC在来住宅")):
        i = at(n)
        print("%s 2021年度 %d万円 → 2025年度: 訂正後 %.0f万円、訂正前 %.0f万円" % (n, yen, yen * yb[2025][i] / yb[2021][i], yen * ya[2025][i] / ya[2021][i]))
