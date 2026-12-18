// IndexedDB 永続化。作品メタデータ（docs）と追記専用の操作ログ（events）を分けて持つ。
// events は [docId, seq] をキーに1件ずつ追記するので、描いた直後にブラウザが落ちても失われない。
// pictures は開くのを速くするための控え（レイヤーごとの描き上がった絵）。操作ログからいつでも作り直せる。
'use strict';
window.TL = window.TL || {};

TL.storage = (() => {
  const DB_NAME = 'timelapse-sketch';
  let dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('docs')) db.createObjectStore('docs', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('events')) db.createObjectStore('events', { keyPath: ['docId', 'seq'] });
        if (!db.objectStoreNames.contains('pictures')) db.createObjectStore('pictures', { keyPath: 'docId' });
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => db.close(); // 新しい版のページが開いたら道を譲る（古いタブが残っていても固まらない）
        resolve(db);
      };
      req.onerror = () => reject(req.error);
    });
    return dbp;
  }

  function wrap(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function tx(stores, mode, fn) {
    const db = await open();
    const t = db.transaction(stores, mode);
    const result = fn(t);
    await new Promise((resolve, reject) => {
      t.oncomplete = resolve;
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('transaction aborted'));
    });
    return result instanceof Promise ? result : result;
  }

  async function listDocs() {
    const db = await open();
    const docs = await wrap(db.transaction('docs').objectStore('docs').getAll());
    return docs.sort((a, b) => b.updated - a.updated);
  }

  async function getDoc(id) {
    const db = await open();
    return wrap(db.transaction('docs').objectStore('docs').get(id));
  }

  function putDoc(doc) {
    return tx(['docs'], 'readwrite', (t) => { t.objectStore('docs').put(doc); });
  }

  function appendEvents(docId, startSeq, events) {
    return tx(['events'], 'readwrite', (t) => {
      const s = t.objectStore('events');
      events.forEach((ev, i) => s.put({ docId, seq: startSeq + i, ev }));
    });
  }

  async function loadEvents(docId) {
    const db = await open();
    const range = IDBKeyRange.bound([docId, 0], [docId, Infinity]);
    const rows = await wrap(db.transaction('events').objectStore('events').getAll(range));
    return rows.sort((a, b) => a.seq - b.seq).map((r) => r.ev);
  }

  function deleteDoc(docId) {
    return tx(['docs', 'events', 'pictures'], 'readwrite', (t) => {
      t.objectStore('docs').delete(docId);
      t.objectStore('events').delete(IDBKeyRange.bound([docId, 0], [docId, Infinity]));
      t.objectStore('pictures').delete(docId);
    });
  }

  // 作品を丸ごと複製する（制作過程の記録と絵の控えも）。1つのトランザクションで書くので、途中で止まっても半端なコピーは残らない
  async function copyDoc(srcId, meta) {
    const [events, pic] = await Promise.all([loadEvents(srcId), getPicture(srcId)]);
    await tx(['docs', 'events', 'pictures'], 'readwrite', (t) => {
      t.objectStore('docs').put(meta);
      const s = t.objectStore('events');
      events.forEach((ev, i) => s.put({ docId: meta.id, seq: i, ev }));
      if (pic) t.objectStore('pictures').put({ ...pic, docId: meta.id });
    });
    return meta;
  }

  // 描き上がった絵の控え { docId, marks（絵に関わる操作の数）, width, height, layers: { レイヤー id: PNG } }
  function putPicture(pic) {
    return tx(['pictures'], 'readwrite', (t) => { t.objectStore('pictures').put(pic); });
  }

  async function getPicture(docId) {
    const db = await open();
    return wrap(db.transaction('pictures').objectStore('pictures').get(docId));
  }

  // 書き込みを直列化するキュー（seq の順序を保証する）
  function writer(docId, firstSeq) {
    let seq = firstSeq;
    let chain = Promise.resolve();
    let failed = null;
    return {
      append(ev) {
        const s = seq++;
        chain = chain.then(() => appendEvents(docId, s, [ev])).catch((e) => { failed = e; console.error(e); });
        return chain;
      },
      flush() { return chain; },
      get error() { return failed; },
      get nextSeq() { return seq; },
    };
  }

  return { open, listDocs, getDoc, putDoc, appendEvents, loadEvents, deleteDoc, copyDoc, putPicture, getPicture, writer };
})();
