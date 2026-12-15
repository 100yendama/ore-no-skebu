"""IndexedDB 値の Snappy 展開と snapshot 抽出（標準ライブラリのみ）"""
import struct

def varint(b, i):
    r = s = 0
    while True:
        c = b[i]; i += 1
        r |= (c & 0x7f) << s; s += 7
        if c < 0x80: return r, i

def snappy_decompress(b):
    n, i = varint(b, 0)
    out = bytearray()
    while i < len(b):
        t = b[i]; i += 1
        kind = t & 3
        if kind == 0:
            ln = t >> 2
            if ln >= 60:
                nb = ln - 59
                ln = int.from_bytes(b[i:i+nb], 'little'); i += nb
            ln += 1
            out += b[i:i+ln]; i += ln
            continue
        if kind == 1:
            ln = ((t >> 2) & 7) + 4
            off = ((t >> 5) << 8) | b[i]; i += 1
        elif kind == 2:
            ln = (t >> 2) + 1
            off = int.from_bytes(b[i:i+2], 'little'); i += 2
        else:
            ln = (t >> 2) + 1
            off = int.from_bytes(b[i:i+4], 'little'); i += 4
        start = len(out) - off
        for k in range(ln):
            out.append(out[start + k])
    assert len(out) == n, (len(out), n)
    return bytes(out)

def unwrap(v):
    if v[:3] == b'\xff\x11\x02':
        return snappy_decompress(v[3:])
    return v

def get_field(v, name, ):
    key = b'"' + bytes([len(name)]) + name.encode()
    j = v.find(key)
    if j < 0: return None
    j += len(key)
    tag = v[j]
    if tag == ord('B'):
        ln, p = varint(v, j + 1)
        return v[p:p+ln]
    if tag == ord('N'):
        return struct.unpack('<d', v[j+1:j+9])[0]
    if tag == ord('"'):
        ln, p = varint(v, j + 1)
        return v[p:p+ln].decode('latin1')
    return ('tag', chr(tag))
