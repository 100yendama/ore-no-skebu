"""スキーマなし protobuf ダンプ（構造の把握用）"""
import sys, struct

def varint(b, i):
    r = s = 0
    while True:
        c = b[i]; i += 1
        r |= (c & 0x7f) << s; s += 7
        if c < 0x80: return r, i

def try_parse(b):
    i = 0; out = []
    try:
        while i < len(b):
            key, i = varint(b, i)
            f, wt = key >> 3, key & 7
            if f == 0: return None
            if wt == 0: v, i = varint(b, i)
            elif wt == 1: v = struct.unpack('<d', b[i:i+8])[0]; i += 8
            elif wt == 5: v = struct.unpack('<f', b[i:i+4])[0]; i += 4
            elif wt == 2:
                ln, i = varint(b, i)
                if i + ln > len(b): return None
                v = b[i:i+ln]; i += ln
            else: return None
            out.append((f, wt, v))
        return out
    except Exception:
        return None

def dump(b, depth=0, maxdepth=8, maxrep=4):
    fields = try_parse(b)
    counts = {}
    for f, wt, v in fields:
        counts[f] = counts.get(f, 0) + 1
        if counts[f] > maxrep:
            if counts[f] == maxrep + 1: print('  ' * depth + f'{f}: ... (more)')
            continue
        pad = '  ' * depth
        if wt == 2:
            sub = try_parse(v) if depth < maxdepth and v else None
            if sub and all(32 <= c < 127 for c in v) and len(v) < 80:
                print(f'{pad}{f}: "{v.decode()}"')
            elif sub:
                print(f'{pad}{f}: {{ ({len(v)}B)'); dump(v, depth+1, maxdepth, maxrep); print(f'{pad}}}')
            else:
                s = v[:60]
                print(f'{pad}{f}: bytes[{len(v)}] {s!r}')
        else:
            print(f'{pad}{f}: {v}')
    tot = {k: c for k, c in counts.items() if c > maxrep}
    if tot: print('  ' * depth + f'# repeated counts: {tot}')

if __name__ == "__main__": dump(open(sys.argv[1], "rb").read())
