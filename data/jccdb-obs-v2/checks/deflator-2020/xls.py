"""古い形の .xls(BIFF8)を、外の部品なしで読む。
read_xls(path) -> [(シートの名, {(行, 列): 値}, {(行, 列): 表示の書式})]。行と列は 0 から数える。
"""
import struct


def _cfb_streams(data):
    assert data[:8] == b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1', 'not OLE2'
    ssz = 1 << struct.unpack_from('<H', data, 0x1E)[0]
    mssz = 1 << struct.unpack_from('<H', data, 0x20)[0]
    nfat = struct.unpack_from('<I', data, 0x2C)[0]
    dir_start = struct.unpack_from('<I', data, 0x30)[0]
    cutoff = struct.unpack_from('<I', data, 0x38)[0]
    minifat_start, nminifat = struct.unpack_from('<II', data, 0x3C)
    difat_start, ndifat = struct.unpack_from('<II', data, 0x44)
    difat = list(struct.unpack_from('<109I', data, 0x4C))
    s = difat_start
    for _ in range(ndifat):
        off = 512 + s * ssz
        ent = struct.unpack_from('<%dI' % (ssz // 4), data, off)
        difat += ent[:-1]
        s = ent[-1]
    difat = [x for x in difat if x < 0xFFFFFFFA][:nfat]

    def sec(i):
        return data[512 + i * ssz: 512 + (i + 1) * ssz]
    fat = []
    for i in difat:
        fat += struct.unpack('<%dI' % (ssz // 4), sec(i))

    def chain(start):
        out = []
        seen = set()
        while start < 0xFFFFFFFA:
            if start in seen:
                raise ValueError('FAT loop')
            seen.add(start)
            out.append(start)
            start = fat[start]
        return out
    d = b''.join(sec(i) for i in chain(dir_start))
    ents = []
    for k in range(len(d) // 128):
        e = d[k * 128:(k + 1) * 128]
        nl = struct.unpack_from('<H', e, 0x40)[0]
        name = e[:max(nl - 2, 0)].decode('utf-16-le', 'replace')
        typ = e[0x42]
        start, size = struct.unpack_from('<II', e, 0x74)
        ents.append((name, typ, start, size))
    root = ents[0]
    ministream = b''.join(sec(i) for i in chain(root[2])) if root[2] < 0xFFFFFFFA else b''
    minifat = []
    if nminifat:
        for i in chain(minifat_start):
            minifat += struct.unpack('<%dI' % (ssz // 4), sec(i))
    streams = {}
    for name, typ, start, size in ents[1:]:
        if typ != 2:
            continue
        if size < cutoff:
            buf = []
            s = start
            while s < 0xFFFFFFFA:
                buf.append(ministream[s * mssz:(s + 1) * mssz])
                s = minifat[s]
            streams[name] = b''.join(buf)[:size]
        else:
            streams[name] = b''.join(sec(i) for i in chain(start))[:size]
    return streams


def _records(wb):
    p = 0
    n = len(wb)
    while p + 4 <= n:
        rid, ln = struct.unpack_from('<HH', wb, p)
        yield p, rid, wb[p + 4:p + 4 + ln]
        p += 4 + ln


def _rk(v):
    if v & 2:
        x = v >> 2
        if x & (1 << 29):
            x -= 1 << 30
        x = float(x)
    else:
        x = struct.unpack('<d', struct.pack('<Q', (v & 0xFFFFFFFC) << 32))[0]
    if v & 1:
        x /= 100.0
    return x


class _Seg:
    """SST と CONTINUE の切れ目を知る読み手"""
    def __init__(self, segs):
        self.segs = segs
        self.i = 0
        self.p = 0

    def need(self):
        if self.p >= len(self.segs[self.i]):
            self.i += 1
            self.p = 0

    def read(self, n):
        out = b''
        while n:
            self.need()
            s = self.segs[self.i]
            k = min(n, len(s) - self.p)
            out += s[self.p:self.p + k]
            self.p += k
            n -= k
        return out

    def chars(self, cch, high):
        out = []
        while cch:
            self.need()
            s = self.segs[self.i]
            width = 2 if high else 1
            avail = (len(s) - self.p) // width
            k = min(cch, avail)
            raw = s[self.p:self.p + k * width]
            self.p += k * width
            out.append(raw.decode('utf-16-le') if high else raw.decode('latin-1'))
            cch -= k
            if cch:
                self.i += 1
                self.p = 0
                high = self.segs[self.i][0] & 1
                self.p = 1
        return ''.join(out)


def _parse_sst(segs):
    r = _Seg(segs)
    total, uniq = struct.unpack('<II', r.read(8))
    out = []
    for _ in range(uniq):
        cch, = struct.unpack('<H', r.read(2))
        fl = r.read(1)[0]
        nrun = struct.unpack('<H', r.read(2))[0] if fl & 8 else 0
        next_ = struct.unpack('<I', r.read(4))[0] if fl & 4 else 0
        out.append(r.chars(cch, fl & 1))
        if nrun:
            r.read(4 * nrun)
        if next_:
            r.read(next_)
    return out


def _uni(b, p, lenbytes=2):
    cch = struct.unpack_from('<H' if lenbytes == 2 else '<B', b, p)[0]
    p += lenbytes
    fl = b[p]
    p += 1
    if fl & 1:
        return b[p:p + 2 * cch].decode('utf-16-le', 'replace')
    return b[p:p + cch].decode('latin-1')


def read_xls(path):
    data = open(path, 'rb').read()
    st = _cfb_streams(data)
    wb = st.get('Workbook') or st.get('Book')
    if wb is None:
        raise ValueError('no Workbook stream')
    recs = list(_records(wb))
    sst = []
    names = []
    formats = {}
    xfs = []
    i = 0
    # globals
    while i < len(recs):
        p, rid, b = recs[i]
        if rid == 0x00FC:
            segs = [b]
            j = i + 1
            while j < len(recs) and recs[j][1] == 0x003C:
                segs.append(recs[j][2])
                j += 1
            sst = _parse_sst(segs)
            i = j
            continue
        if rid == 0x0085:
            off = struct.unpack_from('<I', b, 0)[0]
            names.append((off, b[5], _uni(b, 6, 1)))
        if rid == 0x041E:
            idx = struct.unpack_from('<H', b, 0)[0]
            formats[idx] = _uni(b, 2, 2)
        if rid == 0x00E0:
            xfs.append(struct.unpack_from('<H', b, 2)[0])
        if rid == 0x000A:
            break
        i += 1
    byoff = {p: k for k, (p, rid, b) in enumerate(recs)}
    sheets = []
    for off, typ, name in names:
        if typ != 0:
            continue
        k = byoff[off]
        cells = {}
        fmts = {}

        def put(r, c, v, xf):
            cells[(r, c)] = v
            fi = xfs[xf] if xf < len(xfs) else 0
            fmts[(r, c)] = formats.get(fi, 'builtin:%d' % fi)
        k += 1
        depth = 0
        while k < len(recs):
            p, rid, b = recs[k]
            if rid == 0x0809:
                depth += 1
            elif rid == 0x000A:
                if depth == 0:
                    break
                depth -= 1
            elif depth == 0:
                if rid == 0x00FD:
                    r, c, xf, si = struct.unpack_from('<HHHI', b, 0)
                    put(r, c, sst[si], xf)
                elif rid == 0x0203:
                    r, c, xf = struct.unpack_from('<HHH', b, 0)
                    put(r, c, struct.unpack_from('<d', b, 6)[0], xf)
                elif rid == 0x027E:
                    r, c, xf, v = struct.unpack_from('<HHHI', b, 0)
                    put(r, c, _rk(v), xf)
                elif rid == 0x00BD:
                    r, c0 = struct.unpack_from('<HH', b, 0)
                    n = (len(b) - 6) // 6
                    for q in range(n):
                        xf, v = struct.unpack_from('<HI', b, 4 + 6 * q)
                        put(r, c0 + q, _rk(v), xf)
                elif rid == 0x0006:
                    r, c, xf = struct.unpack_from('<HHH', b, 0)
                    res = b[6:14]
                    if res[6:8] != b'\xff\xff':
                        put(r, c, struct.unpack('<d', res)[0], xf)
                    elif res[0] == 0 and k + 1 < len(recs) and recs[k + 1][1] == 0x0207:
                        put(r, c, _uni(recs[k + 1][2], 0, 2), xf)
                elif rid == 0x0204:
                    r, c, xf = struct.unpack_from('<HHH', b, 0)
                    put(r, c, _uni(b, 6, 2), xf)
            k += 1
        sheets.append((name, cells, fmts))
    return sheets


if __name__ == '__main__':
    import sys
    for name, cells, fmts in read_xls(sys.argv[1]):
        rows = max((r for r, c in cells), default=-1) + 1
        cols = max((c for r, c in cells), default=-1) + 1
        print('SHEET', name, rows, cols, len(cells))
        lim = int(sys.argv[2]) if len(sys.argv) > 2 else 20
        for r in range(min(rows, lim)):
            print(r + 1, [cells.get((r, c)) for c in range(min(cols, 30))])
