#!/usr/bin/env python3
"""4 章の、施工パッケージの 15 の列の試験。原本の工種の表を 1 つ選び、ある列から右、ある行から下を 1 列右へずらす。
同じ 2,000 回を、2 つの検査で見る: 和が 100 になるか。それに「内訳の和は元の構成比を超えない」を足したもの。
usage: python3 packages.py FILE.xlsx [N]      FILE は SOURCES.csv の mlit-sekou-package-r8-04"""
import random
import re
import sys
import openpyxl

SUB = {0: (1, 2, 3), 4: (5, 6, 7, 8), 9: (10, 11, 12, 13)}          # K と K1-K3、R と R1-R4、Z と Z1-Z4。14 番目が S(市場単価)


def tables(path):
    out = []
    for ws in openpyxl.load_workbook(path, data_only=True, read_only=True).worksheets:
        if not re.fullmatch(r"\d{3}", ws.title):
            continue
        rows = [list(r) for r in ws.iter_rows(values_only=True)]
        if len(rows) < 6 or "標準単価" not in rows[2]:
            continue
        price, k, s = rows[2].index("標準単価"), rows[3].index("K"), rows[3].index("S")
        assert s - k == 14, ws.title
        num = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool)
        data = [[float(v) if num(v) else 0.0 for v in r[k:s + 1]] for r in rows[5:] if num(r[price])]
        if data:
            out.append(data)
    return out


def not_100(t):
    return {i for i, r in enumerate(t) if abs(r[0] + r[4] + r[9] + r[14] - 100) > 0.005 + 1e-9}


def over(t):
    return {(i, g) for i, r in enumerate(t) for g, js in SUB.items() if sum(r[j] for j in js) > r[g] + 0.005 * (len(js) + 1) + 1e-9}


if __name__ == "__main__":
    T, n = tables(sys.argv[1]), int(sys.argv[2]) if len(sys.argv) > 2 else 2000
    print("工種の表 %d、行 %d、和が 100 でない行 %d、内訳が構成比を超える行 %d" % (len(T), sum(map(len, T)), sum(len(not_100(t)) for t in T), sum(len(over(t)) for t in T)))
    rng, tried, a, b, same = random.Random(20261230), 0, 0, 0, 0
    while tried < n:
        t = rng.choice(T)
        j, i = rng.randrange(1, 15), rng.randrange(len(t))
        u = [r if k < i else r[:j] + r[j - 1:14] for k, r in enumerate(t)]
        if u == t:
            same += 1
            continue
        tried += 1
        seen = bool(not_100(u) - not_100(t))
        a, b = a + seen, b + (seen or bool(over(u) - over(t)))
    print("列ずれ %d 回: 和が 100 の検査で %d 回、内訳の不等式も足すと %d 回見つかる(値の変わらなかった %d 回は数えない)" % (tried, a, b, same))
