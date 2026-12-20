// プロジェクトファイル（.skebu = gzip した JSON）の読み書きと、ダウンロード補助。
// 中の format は、名前を決める前の仮の名前 timelapse-sketch のまま（変えると読み書きの互換が崩れるため）
'use strict';
window.TL = window.TL || {};

TL.fileio = (() => {
  function b64FromBytes(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function bytesFromB64(b64) {
    const s = atob(b64), out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  // 貼り付け（paste）は、貼った線を items に入れて持つので、その中も同じように直す
  function encodeEvent(ev) {
    const o = { ...ev };
    for (const k of ['pts', 'tris', 'poly']) {
      if (o[k] instanceof Float32Array) o[k] = { f32: b64FromBytes(new Uint8Array(o[k].buffer, o[k].byteOffset, o[k].byteLength)) };
    }
    if (Array.isArray(o.items)) o.items = o.items.map(encodeEvent);
    return o;
  }
  function decodeEvent(o) {
    const ev = { ...o };
    for (const k of ['pts', 'tris', 'poly']) {
      if (ev[k] && ev[k].f32 !== undefined) {
        const b = bytesFromB64(ev[k].f32);
        ev[k] = new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
      }
    }
    if (Array.isArray(ev.items)) ev.items = ev.items.map(decodeEvent);
    return ev;
  }

  async function gzip(text) {
    const cs = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Response(cs).blob();
  }
  async function gunzip(blob) {
    const ds = blob.stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(ds).text();
  }

  async function exportProject(doc, events) {
    const json = JSON.stringify({
      format: 'timelapse-sketch', version: 1,
      doc: { name: doc.name, width: doc.width, height: doc.height, created: doc.created, updated: doc.updated },
      events: events.map(encodeEvent),
    });
    return gzip(json);
  }

  async function importProject(file) {
    const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
    const text = head[0] === 0x1f && head[1] === 0x8b ? await gunzip(file) : await file.text();
    const data = JSON.parse(text);
    if (data.format !== 'timelapse-sketch') throw new Error('このファイルは「俺のスケブ」の作品ファイルではありません。');
    return { doc: data.doc, events: data.events.map(decodeEvent) };
  }

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  function safeName(s) {
    return (s || '無題').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
  }

  return { exportProject, importProject, download, safeName, encodeEvent, decodeEvent };
})();
