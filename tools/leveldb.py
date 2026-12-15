"""LevelDB の .log / .ldb を標準ライブラリだけで読む（上書き済みの古い値も含めて全部列挙する）"""
import struct, os, glob
from idbval import varint, snappy_decompress


def _log_records(data):
    BS = 32768; pos = 0; buf = b''
    while pos + 7 <= len(data):
        left = BS - (pos % BS)
        if left < 7:
            pos += left; continue
        crc, ln, typ = struct.unpack('<IHB', data[pos:pos + 7])
        if typ == 0 and ln == 0:
            pos += left; continue
        payload = data[pos + 7:pos + 7 + ln]; pos += 7 + ln
        if typ == 1: yield payload
        elif typ == 2: buf = payload
        elif typ == 3: buf += payload
        elif typ == 4: buf += payload; yield buf; buf = b''


def read_log(path):
    """(seq, key, value or None) を書き込み順に返す"""
    for rec in _log_records(open(path, 'rb').read()):
        seq, cnt = struct.unpack('<QI', rec[:12]); i = 12
        for n in range(cnt):
            t = rec[i]; i += 1
            kl, i = varint(rec, i); k = rec[i:i + kl]; i += kl
            v = None
            if t == 1:
                vl, i = varint(rec, i); v = rec[i:i + vl]; i += vl
            yield seq + n, k, v


def _block(data, off, size):
    raw = data[off:off + size]
    ctype = data[off + size]
    if ctype == 1:
        raw = snappy_decompress(raw)
    return raw


def _block_entries(b):
    nrest = struct.unpack('<I', b[-4:])[0]
    end = len(b) - 4 - 4 * nrest
    i = 0; key = b''
    while i < end:
        shared, i = varint(b, i); nons, i = varint(b, i); vl, i = varint(b, i)
        key = key[:shared] + b[i:i + nons]; i += nons
        v = b[i:i + vl]; i += vl
        yield key, v


def read_table(path):
    """(seq, user_key, value or None) を返す"""
    data = open(path, 'rb').read()
    foot = data[-48:]
    _, p = varint(foot, 0); _, p = varint(foot, p)
    ioff, p = varint(foot, p); isz, p = varint(foot, p)
    for _, handle in _block_entries(_block(data, ioff, isz)):
        off, q = varint(handle, 0); sz, q = varint(handle, q)
        for ikey, v in _block_entries(_block(data, off, sz)):
            tag = struct.unpack('<Q', ikey[-8:])[0]
            yield tag >> 8, ikey[:-8], (v if tag & 0xff == 1 else None)


def read_all(dbdir):
    out = []
    for f in sorted(glob.glob(os.path.join(dbdir, '*.ldb'))):
        out += [(s, k, v, os.path.basename(f)) for s, k, v in read_table(f)]
    for f in sorted(glob.glob(os.path.join(dbdir, '*.log'))):
        out += [(s, k, v, os.path.basename(f)) for s, k, v in read_log(f)]
    out.sort(key=lambda x: x[0])
    return out
