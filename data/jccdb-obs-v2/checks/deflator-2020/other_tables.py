#!/usr/bin/env python3
"""4 章の、ほかの表の和。着工統計 24 ファイル、施工パッケージ、建築物リフォーム・リニューアル調査。
 着工統計(第6表-1、第7表-1): 総計 = 構造別(用途別)の和、全国計 = 47 都道府県の和、全国計 = 市部の計 + 郡部の計。整数なので許しは 0.5。
 施工パッケージ: 機械、労務、材料、市場単価の構成比の和 = 100。小数 2 桁なので許しは 0.005。
 リフォーム調査: 見出しで決まる和だけ。許しは合計のセルの表示の桁の半分。
usage: python3 other_tables.py FOLDER      FOLDER は fetch.py が原本を置いた所"""
import os
import re
import sys
import openpyxl
import packages
from xls import read_xls


def colname(i):
    s = ''
    i += 1
    while i:
        i, r = divmod(i - 1, 26)
        s = chr(65 + r) + s
    return s


def isnum(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def starts(path):
    sheets = read_xls(path)
    name, cells, fmts = sheets[0]
    R = max(r for r, c in cells) + 1
    C = max(c for r, c in cells) + 1
    heads = [r for r in range(R) if isinstance(cells.get((r, 1)), str) and cells[(r, 1)] in ('全国計', '全国市部計', '全国郡部計')]
    ncat = (C - 3) // 3
    res = dict(file=os.path.basename(path), sheet=name, blocks=len(heads), ncat=ncat, checks={}, bad=[], skipped=0)

    def chk(kind, addr, exp, act, tol=0.5):
        d = res['checks'].setdefault(kind, [0, 0])
        d[0] += 1
        if abs(exp - act) <= tol:
            d[1] += 1
        else:
            res['bad'].append(dict(kind=kind, addr=addr, expected=exp, actual=act, diff=act - exp))
    for h in heads:
        rows = [h] + list(range(h + 1, h + 48))
        assert all(isinstance(cells.get((r, 1)), str) for r in rows), (path, h)
        # 横
        for r in rows:
            for m in range(3):
                tot = cells.get((r, 3 + m))
                parts = [cells.get((r, 3 + 3 * k + m)) for k in range(1, ncat)]
                if not isnum(tot) or not all(isnum(x) for x in parts):
                    res['skipped'] += 1
                    continue
                chk('row', f'{colname(3 + m)}{r + 1}', sum(parts), tot)
        # 縦
        for c in range(3, 3 + 3 * ncat):
            tot = cells.get((h, c))
            parts = [cells.get((r, c)) for r in rows[1:]]
            if not isnum(tot) or not all(isnum(x) for x in parts):
                res['skipped'] += 1
                continue
            chk('col', f'{colname(c)}{h + 1}', sum(parts), tot)
    if len(heads) == 3:
        a, b, g = heads
        for k in range(48):
            for c in range(3, 3 + 3 * ncat):
                x, y, z = cells.get((a + k, c)), cells.get((b + k, c)), cells.get((g + k, c))
                if not (isnum(x) and isnum(y) and isnum(z)):
                    res['skipped'] += 1
                    continue
                chk('shibu+gunbu', f'{colname(c)}{a + k + 1}', y + z, x)
    res['n_checks'] = sum(v[0] for v in res['checks'].values())
    res['n_ok'] = sum(v[1] for v in res['checks'].values())
    return res


def decimals(fmt):
    if not fmt or fmt == 'General':
        return None
    m = re.search(r'0\.(0+)', fmt)
    return len(m.group(1)) if m else 0


def reform(path):
    wb = openpyxl.load_workbook(path, data_only=True)
    out = dict(file=os.path.basename(path), checks={}, bad=[], sheets_checked=[], sheets_not_checked=[])
    # 注: g の行番号は 0 始まり、vmerge の値も 0 始まりの最後の行

    def chk(kind, ws, cell_tot, exp):
        tot = cell_tot.value
        d = decimals(cell_tot.number_format)
        tol = 0.5 * 10 ** (-(d if d is not None else 0))
        c = out['checks'].setdefault(kind, [0, 0])
        c[0] += 1
        if abs(tot - exp) <= tol + 1e-9:
            c[1] += 1
        else:
            out['bad'].append(dict(kind=kind, addr=f'{ws.title}!{cell_tot.coordinate}', expected=exp, actual=tot, diff=tot - exp, fmt=cell_tot.number_format, tol=tol))
    for ws in wb.worksheets[1:]:
        g = [[c for c in row] for row in ws.iter_rows()]
        vmerge = {}
        for m in ws.merged_cells.ranges:
            if m.max_row > m.min_row and m.min_col == m.max_col:
                vmerge[ws.cell(m.min_row, m.min_col).coordinate] = m.max_row - 1
        hit = False
        # (a) 計 = 住宅 + 非住宅建築物: 見出しの行で 3 つが並び、副見出し(受注高など)が同じ列の組
        for hr in range(min(8, len(g))):
            labs = {}
            for c in g[hr]:
                if isinstance(c.value, str):
                    v = c.value.strip()
                    if v in ('計', '住宅', '非住宅建築物') and v not in labs:
                        labs[v] = c.column - 1
            if len(labs) == 3:
                width = labs['住宅'] - labs['計']
                if width > 0 and labs['非住宅建築物'] - labs['住宅'] == width:
                    sub = g[hr + 1] if hr + 1 < len(g) else []
                    for off in range(width):
                        sv = [sub[labs[k] + off].value if labs[k] + off < len(sub) else None for k in ('計', '住宅', '非住宅建築物')]
                        if not (isinstance(sv[0], str) and sv[0] == sv[1] == sv[2]) or '比' in sv[0]:
                            continue
                        for r in range(hr + 2, len(g)):
                            a, b, c = (g[r][labs[k] + off] for k in ('計', '住宅', '非住宅建築物'))
                            if isnum(a.value) and isnum(b.value) and isnum(c.value):
                                # 縦に結合された升は、結合の行の全部を足す(結合の無い側は各行の値を足す)
                                r2 = vmerge.get(a.coordinate, r)
                                def span(col):
                                    cell = g[r][col]
                                    if cell.coordinate in vmerge:
                                        return cell.value
                                    return sum(g[k][col].value for k in range(r, r2 + 1) if isnum(g[k][col].value))
                                exp = span(labs['住宅'] + off) + span(labs['非住宅建築物'] + off)
                                chk('計=住宅+非住宅' + ('(結合の升)' if r2 != r else ''), ws, a, exp)
                                hit = True
        # (b) 年度 = 4 つの四半期(年表2-1-1 の形: 見出しに「受注分」と 4～6月 ... 1～3月)
        for hr in range(min(8, len(g))):
            vals = [(c.column - 1, c.value.replace(' ', '').replace('　', '')) for c in g[hr] if isinstance(c.value, str)]
            qs = [i for i, v in vals if v in ('4～6月', '7～9月', '10～12月', '1～3月')]
            ys = [i for i, v in vals if '年度' in v and '受注分' in v]
            if len(qs) == 4 and ys:
                for r in range(hr + 2, len(g)):
                    a = g[r][ys[0]]
                    ps = [g[r][q].value for q in qs]
                    if isnum(a.value) and all(isnum(x) for x in ps):
                        chk('年度=四半期の和', ws, a, sum(ps))
                        hit = True
        # (c) 年表1-1: 上半期 = 2 つの四半期、年度計 = 上半期 + 下半期(D 列の見出し)
        if ws.title == '年表1-1':
            # 行の形: C 列に 上半期/下半期、D 列に 四半期、年度の計は A 列か C 列に「年度」
            for r in range(len(g)):
                lab = g[r][2].value
                if isinstance(lab, str) and lab.strip() in ('上半期', '下半期'):
                    for col in range(4, len(g[r])):
                        a = g[r][col]
                        if r + 2 < len(g) and isnum(a.value) and isnum(g[r + 1][col].value) and isnum(g[r + 2][col].value):
                            sub_h = g[4][col].value if len(g) > 4 else None
                            if isinstance(sub_h, str) and '比' in sub_h:
                                continue
                            chk('半期=2つの四半期', ws, a, g[r + 1][col].value + g[r + 2][col].value)
                            hit = True
        (out['sheets_checked'] if hit else out['sheets_not_checked']).append(ws.title)
    out['n_checks'] = sum(v[0] for v in out['checks'].values())
    out['n_ok'] = sum(v[1] for v in out['checks'].values())
    return out


if __name__ == "__main__":
    folder = sys.argv[1]
    files = sorted(os.listdir(folder))
    n = ok = k = 0
    for f in files:
        if re.fullmatch(r"estat-chakko-t[67]-1-.*\.xls", f):
            r = starts(os.path.join(folder, f))
            print("%s: 和 %d のうち %d が成り立つ(空のセルがあって見なかった和 %d)" % (f, r["n_checks"], r["n_ok"], r["skipped"]))
            n, ok, k = n + r["n_checks"], ok + r["n_ok"], k + 1
    print("着工統計 %d ファイル: 和 %d のうち %d\n" % (k, n, ok))
    T = packages.tables(os.path.join(folder, "mlit-sekou-package-r8-04.xlsx"))
    print("施工パッケージ: %d 行のうち、和が 100 でない行 %d" % (sum(map(len, T)), sum(len(packages.not_100(t)) for t in T)))
    r = reform(os.path.join(folder, "mlit-reform-fy2025.xlsx"))
    print("リフォーム調査: 和 %d のうち %d(%s)" % (r["n_checks"], r["n_ok"], "、".join("%s %d" % (a, b[0]) for a, b in r["checks"].items())))
