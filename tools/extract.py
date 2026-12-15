"""Chrome Canvas の IndexedDB から作品のストロークを抽出して JSON にする。

使い方:
  python3 -I tools/extract.py <IndexedDBのblobファイル> out/strokes.json
"""
import sys, os, json, base64, uuid, datetime
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from idbval import unwrap, get_field
from pbdump import try_parse


def fields(b):
    return try_parse(b) or []


def fdict(b):
    return {f: v for f, wt, v in fields(b)}


def uuid_ms(s):
    u = uuid.UUID(s)
    return (u.time - 0x01B21DD213814000) / 10000.0  # UNIX epoch ミリ秒


def main(src, dst):
    v = unwrap(open(src, 'rb').read())
    snap = get_field(v, 'snapshot')
    top = fields(snap)
    page = fdict(next(x for f, wt, x in top if f == 1))
    bounds = fdict(page[3])
    out = {
        'updateTime': get_field(v, 'updateTime'),
        'bounds': {k: bounds.get(i, 0.0) for i, k in ((1, 'left'), (2, 'right'), (3, 'bottom'), (4, 'top'))},
        'layers': [],
        'strokes': [],
    }
    z = 0
    for f, wt, el in top:
        if f != 2:
            continue
        e = fdict(el)
        uid = e[1].decode()
        parent = e.get(5, b'').decode()
        tr = fdict(e.get(3, b''))
        body = fdict(e.get(2, b''))
        rec = {
            'uuid': uid, 'time': uuid_ms(uid), 'z': z, 'parent': parent,
            'transform': {str(k): tr[k] for k in tr},
        }
        z += 1
        mesh = None
        if 6 in body:
            m6 = fdict(body[6])
            m3 = fdict(m6.get(3, b''))
            mesh = m3.get(3)
        if mesh is None:
            rec['props'] = {str(k): (val.hex() if isinstance(val, bytes) else val) for k, val in body.items()}
            out['layers'].append(rec)
            continue
        brush = {}
        if 13 in body:
            b13 = fdict(body[13])
            brush['rgba'] = b13.get(2)
            if 3 in b13:
                brush['size'] = fdict(b13[3])
            if 5 in b13:
                b5 = fdict(b13[5])
                brush['kind'] = b5.get(1)
                if 3 in b5:
                    t = fdict(b5[3])
                    brush['texture'] = t.get(1, b'').decode()
                    brush['texture_scale'] = t.get(4)
        i = mesh.find(b'inkbrush:')
        rec['texture'] = mesh[i:mesh.find(b'.png', i) + 4].decode() if i >= 0 else None
        rec['brush'] = brush
        rec['draco'] = base64.b64encode(mesh).decode()
        out['strokes'].append(rec)
    os.makedirs(os.path.dirname(dst) or '.', exist_ok=True)
    json.dump(out, open(dst, 'w'))
    ts = sorted(s['time'] for s in out['strokes'])
    fmt = lambda ms: datetime.datetime.fromtimestamp(ms / 1000).strftime('%Y-%m-%d %H:%M:%S')
    print(f"strokes={len(out['strokes'])} layers={len(out['layers'])} bounds={out['bounds']}")
    print(f"range {fmt(ts[0])} .. {fmt(ts[-1])}")


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
