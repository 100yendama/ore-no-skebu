// 画面の組み立て：作品一覧・エディタ・タイムラプス
'use strict';

(() => {
  const $ = (sel, root = document) => root.querySelector(sel);
  // 日本語入力の変換中に押したキー（変換を確定する Enter など）。入力欄の決定や取り消しには使わない
  //（Safari は確定の Enter で isComposing が false になるので、keyCode 229 でも見分ける）
  const composing = (e) => e.isComposing || e.keyCode === 229;
  const el = (tag, attrs = {}, children = []) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
    }
    for (const c of [].concat(children)) if (c != null) n.append(c);
    return n;
  };

  // ペンの質感。中身は既存のブラシ（保存形式はそのまま）。マウスでは質感以外の違いがないので、道具は「ペン」1つにまとめている
  const TEXTURES = [
    { id: 'pen', label: 'なめらか', key: '1' },
    { id: 'pencil', label: 'ざらざら', key: '2' },
    { id: 'soft', label: 'ふんわり', key: '3' },
  ];

  const TEX_OF = { pen: 'pen', pencil: 'pencil', soft: 'soft', marker: 'pen', charcoal: 'pencil' }; // 昔のブラシはいまの質感に読み替える

  const PALETTE = [
    '#1d1f22', '#6b7178', '#ffffff', '#8a5a3c', '#f3d9c4',
    '#b3261e', '#e8553e', '#f29a76', '#f5c84c', '#7fae4b',
    '#2e7d5b', '#3f8fc4', '#2f4fa8', '#7b57b5', '#c86b9c',
  ];

  const RECENT_MAX = 24; // 最近使った色を残す数（8色 × 3行）
  const PRESET_MAX = 7;  // よく使う線を覚えておく数（「元」と合わせて横4つ × 2行）

  const ICONS = {
    pencil: '<path d="M5 19l2.2-6.6L16.8 2.8a1.6 1.6 0 0 1 2.3 0l2.1 2.1a1.6 1.6 0 0 1 0 2.3L11.6 16.8z"/><path d="M7.2 12.4l4.4 4.4"/><path d="M5 19l1.6-.5"/>',
    pen: '<path d="M12 21v-4"/><path d="M8 13l4-11 4 11-4 4z"/><circle cx="12" cy="10.5" r="1.2"/>',
    charcoal: '<path d="M6.5 20.5l-3-3L14 7l3 3z"/><path d="M14 7l3.4-3.4a1.4 1.4 0 0 1 2 0l1 1a1.4 1.4 0 0 1 0 2L17 10"/><path d="M4 21c2-.4 3.6-1.2 5-2.6" stroke-dasharray="1.5 2"/>',
    eraser: '<path d="M4.5 15.5l9-9a2 2 0 0 1 2.8 0l3.2 3.2a2 2 0 0 1 0 2.8L13 19H8z"/><path d="M8.8 11.2l4.8 4.8"/><path d="M13 19h7"/>',
    fill: '<path d="M4.5 12.5L12 5l7 7-6.6 6.6a2 2 0 0 1-2.8 0L4.5 13.5a.7.7 0 0 1 0-1z"/><path d="M12 5L9.5 2.5"/><path d="M5 12.5h13.5"/><path d="M20.5 15.5s-1.6 2.2-1.6 3.4a1.6 1.6 0 0 0 3.2 0c0-1.2-1.6-3.4-1.6-3.4z"/>',
    lasso: '<path d="M12 4c4.7 0 8.5 2.4 8.5 5.4s-3.8 5.4-8.5 5.4c-1.3 0-2.5-.2-3.6-.5" stroke-dasharray="2.4 2.2"/><path d="M8.4 14.3C5.3 13.4 3.5 11.5 3.5 9.4 3.5 6.4 7.3 4 12 4"/><path d="M8.4 14.3c-.9 1.2-1 2.7-.2 3.7.9 1.1 2.6 1.1 3.3 0"/><circle cx="8.6" cy="14.3" r="1.3"/>',
    hand: '<path d="M8 12V5.5a1.5 1.5 0 0 1 3 0V11"/><path d="M11 10V4.5a1.5 1.5 0 0 1 3 0V11"/><path d="M14 10.5V6a1.5 1.5 0 0 1 3 0v7.5c0 4-2.5 7-6 7-2.5 0-4-1.2-5.5-3.4L3.8 14a1.5 1.5 0 0 1 2.4-1.8L8 14"/>',
    line: '<path d="M5 19L19 5"/><circle cx="5" cy="19" r="1.4"/><circle cx="19" cy="5" r="1.4"/>',
    ellipse: '<ellipse cx="12" cy="12" rx="8.5" ry="6.5"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
    eyeOff: '<path d="M4 4l16 16"/><path d="M9.9 5.8A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3 3.7M6.2 7.4A16.7 16.7 0 0 0 2.5 12s3.5 6.5 9.5 6.5a9 9 0 0 0 4.3-1.1"/>',
  };
  const icon = (name) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'icon'); s.setAttribute('aria-hidden', 'true');
    s.innerHTML = ICONS[name];
    return s;
  };

  // ---------------------------------------------------------------- 通知
  let toastTimer;
  function notify(msg, ms = 3200) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), ms);
  }

  function fmtDate(ms) {
    const d = new Date(ms);
    return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  // 開いている作品を URL の # に入れておき、再読み込みしたらその作品を開き直す（履歴は増やさない）
  function setOpenDoc(id) {
    const url = location.href.split('#')[0] + (id ? `#${encodeURIComponent(id)}` : '');
    if (url !== location.href) history.replaceState(null, '', url);
  }
  const openDocFromUrl = () => decodeURIComponent(location.hash.slice(1)) || null;

  // ---------------------------------------------------------------- 作品一覧
  const gallery = {
    urls: [],
    async show() {
      setOpenDoc(null);
      $('#editor').hidden = true;
      $('#gallery').hidden = false;
      document.title = '俺のスケブ';
      const grid = $('#gallery-grid');
      this.urls.forEach(URL.revokeObjectURL); this.urls = [];
      const docs = await TL.storage.listDocs();
      grid.replaceChildren();
      const missing = [];
      if (!docs.length) {
        grid.append(el('div', { class: 'empty' }, [
          el('p', { class: 'empty-lead', text: 'まだ絵がありません。' }),
          el('p', { text: '描いた線、消した線、取り消した操作まで全部記録されるので、あとから制作過程をタイムラプス動画にできます。' }),
          el('button', { class: 'primary', text: '新しい絵を描く', onclick: () => newDocDialog() }),
        ]));
        return;
      }
      for (const d of docs) {
        let src = '';
        if (d.thumb) { src = URL.createObjectURL(d.thumb); this.urls.push(src); }
        const card = el('article', { class: 'card' }, [
          el('button', { class: 'card-open', 'aria-label': `${d.name}を開く`, onclick: () => editor.open(d.id) }, [
            el('div', { class: 'card-thumb', style: `aspect-ratio:${d.width}/${d.height};background:${d.bg || '#fff'}` },
              src ? el('img', { src, alt: '' }) : null),
          ]),
          el('div', { class: 'card-meta' }, [
            el('div', { class: 'card-name', text: d.name }),
            el('div', { class: 'card-sub', text: cardSub(d) }),
          ]),
          el('div', { class: 'card-actions' }, [
            el('button', { class: 'quiet', text: 'ファイルに保存', onclick: () => exportProjectFile(d) }),
            el('button', { class: 'quiet', text: 'コピーを作る', title: '制作過程の記録ごと複製します', onclick: async () => {
              const now = Date.now();
              await TL.storage.copyDoc(d.id, { ...d, id: TL.uid(), name: `${d.name}のコピー`, created: now, updated: now });
              notify(`「${d.name}のコピー」を作りました。`);
              gallery.show();
            } }),
            el('button', { class: 'quiet danger', text: '削除', onclick: async () => {
              if (!confirm(`「${d.name}」を削除します。制作過程の記録も消え、元に戻せません。`)) return;
              await TL.storage.deleteDoc(d.id);
              gallery.show();
            } }),
          ]),
        ]);
        grid.append(card);
        if (d.work == null || !d.edited) missing.push([d, card.querySelector('.card-sub')]);
      }
      // 作業時間と、最後に絵を変えた日時を覚えていない（前の版で描いた）作品は、記録から数えて覚えておく。
      // 日時が変わって並び順も変わったら、最後に並べ直す
      const shown = this.shownAt = Date.now();
      let moved = false;
      for (const [d, sub] of missing) {
        if (this.shownAt !== shown || !$('#editor').hidden) return; // 一覧を出し直した・作品を開いたらやめる
        const events = await TL.storage.loadEvents(d.id).catch(() => null);
        if (!events) continue;
        const work = TL.timelapse.workTime(events), updated = editedAt(d, events);
        const cur = await TL.storage.getDoc(d.id);
        if (!cur || (cur.work != null && cur.edited)) continue;
        if (updated !== d.updated) moved = true;
        Object.assign(d, { work, updated, edited: 1 });
        await TL.storage.putDoc({ ...cur, work, updated, edited: 1 });
        sub.textContent = cardSub(d);
      }
      if (moved && this.shownAt === shown && $('#editor').hidden) this.show();
    },
  };
  // 作品一覧に出す日時：最後に絵を変えた時刻。ただし作品を作った（コピーした）時刻より前にはしない
  const editedAt = (doc, events) => Math.max(TL.lastEdit(events), doc.created || 0);
  const cardSub = (d) => `${fmtDate(d.updated)}　${d.strokes ?? 0}本${d.work != null ? `　作業時間 ${TL.timelapse.formatMs(d.work)}` : ''}`;

  async function exportProjectFile(d) {
    const events = await TL.storage.loadEvents(d.id);
    const blob = await TL.fileio.exportProject(d, events);
    TL.fileio.download(blob, `${TL.fileio.safeName(d.name)}.skebu`);
  }

  async function importProjectFile(file) {
    try {
      const { doc, events } = await TL.fileio.importProject(file);
      const id = TL.uid();
      const meta = {
        id, name: doc.name || file.name.replace(/\.[^.]+$/, ''), width: doc.width, height: doc.height,
        bg: events[0]?.bg || '#ffffff', created: doc.created || Date.now(), strokes: 0,
      };
      meta.updated = editedAt(meta, events) || Date.now();
      await TL.storage.putDoc(meta);
      for (let i = 0; i < events.length; i += 500) await TL.storage.appendEvents(id, i, events.slice(i, i + 500));
      await editor.open(id);
      notify(`「${meta.name}」を読み込みました。`);
    } catch (e) {
      console.error(e);
      notify(`読み込めませんでした：${e.message}`, 6000);
    }
  }

  // ---------------------------------------------------------------- 新規作成
  // 編集画面の真ん中（描くところ）の大きさ。一覧を出している間は編集画面が隠れているので、測る間だけ見えない状態で出す
  function stageSize() {
    const ed = $('#editor'), hidden = ed.hidden;
    ed.style.visibility = 'hidden'; ed.hidden = false;
    const s = $('#stage'), m = TL.CanvasView.MARGIN * 2, r = [Math.max(100, s.clientWidth - m), Math.max(100, s.clientHeight - m)];
    ed.hidden = hidden; ed.style.visibility = '';
    return r;
  }
  // 描くところにちょうど収まる縦横比で、細かく描けるよう 2 倍の大きさ（長い辺は 2560 まで）にする
  function stagePaper() {
    const [w, h] = stageSize(), k = Math.min(2, 2560 / Math.max(w, h));
    return [w, h].map((v) => Math.round(v * k / 2) * 2);
  }
  const PRESETS = [
    // 既定（いちばん上）：開いたとき、紙が編集画面の真ん中にぴったり収まる
    { label: '画面にぴったり', show: true, w: () => stagePaper()[0], h: () => stagePaper()[1] },
    { label: '横長 1920 × 1080', w: () => 1920, h: () => 1080 },
    { label: '正方形 2048 × 2048', w: () => 2048, h: () => 2048 },
    { label: '縦長 1440 × 1920', w: () => 1440, h: () => 1920 },
    { label: 'A4 縦 2480 × 3508', w: () => 2480, h: () => 3508 },
  ];
  // 色の上に重ねる印の色（明るい色には濃い印、暗い色には白い印）
  const inkOn = (hex) => {
    const n = parseInt(hex.slice(1), 16), l = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
    return l > 150 ? '#22262a' : '#ffffff';
  };
  const PAPERS = [
    { label: '白', color: '#ffffff' }, { label: 'クリーム', color: '#f6f1e4' },
    { label: 'グレー', color: '#e6e9ec' }, { label: '黒', color: '#1d1f22' },
  ];

  function newDocDialog() {
    const dlg = $('#dlg-new');
    const sizes = $('#new-sizes'), papers = $('#new-papers');
    sizes.replaceChildren(...PRESETS.map((p, i) => el('label', { class: 'choice' }, [
      el('input', { type: 'radio', name: 'size', value: i, checked: i === 0 }), el('span', { text: p.show ? `${p.label} ${p.w()} × ${p.h()}` : p.label }),
    ])));
    papers.replaceChildren(...PAPERS.map((p, i) => el('label', { class: 'choice' }, [
      el('input', { type: 'radio', name: 'paper', value: i, checked: i === 0 }),
      el('span', { class: 'paper-chip', style: `background:${p.color}` }), el('span', { text: p.label }),
    ])));
    $('#new-name').value = '';
    dlg.showModal();
  }

  async function createDoc(name, w, h, bg) {
    const id = TL.uid();
    const now = Date.now();
    const layerId = TL.uid();
    const init = { type: 'init', t: now, width: w, height: h, bg, layer: { id: layerId, name: 'レイヤー 1' } };
    await TL.storage.putDoc({ id, name, width: w, height: h, bg, created: now, updated: now, strokes: 0 });
    await TL.storage.appendEvents(id, 0, [init]);
    return id;
  }

  // ---------------------------------------------------------------- エディタ
  const editor = {
    doc: null, engine: null, writer: null, view: null,
    tool: { id: 'pen', brush: 'pencil', color: '#1d1f22', size: 4, opacity: 0.9, taper: [0, 0] },
    taperUI: { in: 0, out: 0 }, // スライダー値 0–100。消しゴム以外に共通
    stabUI: 50, // 手ぶれ補正のスライダー値 0–100。ペンと消しゴムに共通
    texture: 'pencil',
    // 太さ・濃さはペンの質感をまたいで共通。消しゴムだけ別に覚える
    recent: [],  // 最近使った色 [{ c, t: 最後に使った時刻 }]。並びは追加した順（新しいものが先頭）
    // よく使う線。list は最近使った順（先頭が新しい）。on は今選んでいるもの、orig は選ぶ前の設定（「元」）
    presets: { list: [], on: null, orig: null },
    prefs: { draw: { size: 4, opacity: 0.9 }, eraser: { size: 28 } },
    active: null,
    layersOpen: true,
    layerOnly: false, // 塗りつぶしと選択を、いまのレイヤーの線だけに効かせる（左の欄のチェックボックス）

    init() {
      try {
        const saved = JSON.parse(localStorage.getItem('tl.toolPrefs') || 'null');
        if (saved) { Object.assign(this.prefs.draw, saved.draw); Object.assign(this.prefs.eraser, saved.eraser); }
        else { // 以前のブラシごとの設定から引き継ぐ
          const old = JSON.parse(localStorage.getItem('tl.brushPrefs') || '{}');
          if (old.pencil) Object.assign(this.prefs.draw, old.pencil);
          if (old.eraser) this.prefs.eraser.size = old.eraser.size;
        }
      } catch (_) { /* 既定値のまま */ }
      const tx = localStorage.getItem('tl.texture');
      if (TEXTURES.some((t) => t.id === tx)) this.texture = tx;
      this.tool.color = localStorage.getItem('tl.color') || this.tool.color;
      try { this.recent = JSON.parse(localStorage.getItem('tl.recentColors') || '[]').filter((r) => /^#[0-9a-f]{6}$/.test(r?.c)).slice(0, RECENT_MAX); } catch (_) { /* 空のまま */ }
      try { Object.assign(this.taperUI, JSON.parse(localStorage.getItem('tl.taper') || '{}')); } catch (_) { /* 既定値のまま */ }
      try {
        const p = JSON.parse(localStorage.getItem('tl.presets') || 'null');
        if (p && Array.isArray(p.list)) this.presets = { list: p.list.filter(validPreset).slice(0, PRESET_MAX), on: p.on ?? null, orig: validPreset(p.orig) ? p.orig : null };
      } catch (_) { /* 空のまま */ }
      this.tool.taper = [taperPx(this.taperUI.in), taperPx(this.taperUI.out)];
      this.layerOnly = localStorage.getItem('tl.layerOnly') === '1';
      const stab = localStorage.getItem('tl.stabilizer');
      if (stab !== null && +stab >= 0 && +stab <= 100) this.stabUI = +stab;

      this.view = new TL.CanvasView($('#stage'), {
        tool: () => this.tool,
        smoothing: () => stabSigma(this.stabUI),
        activeLayer: () => this.engine?.layers.get(this.active),
        layerOnly: () => this.layerOnly,
        commit: (ev) => this.commit(ev),
        pickColor: (hex) => this.pickColor(hex),
        notify,
        placeSelectionBar: (sb, out) => this.placeSelectionBar(sb, out),
        onSelection: () => this.syncRail(),
        onZoom: () => { this.syncZoom(); this.drawStrokePreview(); },
        onView: () => this.noteView?.(),
      });
      this.noteUI = throttle(() => this._flushUI(), 120);
      this.noteView = throttle(() => this._flushView(), 100);
      this.buildRail();
      this.buildSelectionBar();
      this.scratch = new TL.Scratch({
        tool: () => this.tool,
        scale: () => this.view.view.s,
        bg: () => this.engine?.bg || '#fff',
        pickColor: (hex) => this.pickColor(hex),
        pressure: (e) => this.view._pressure(e),
        smoothing: () => stabSigma(this.stabUI),
        // 選択の道具のときに開いたら、ペンに持ち替えて試せるようにする（塗りつぶしはそのまま試せる）
        beforeOpen: () => { if (!this.tool.brush && this.tool.id !== 'fill') this.setTool('pen'); },
        record: (data) => this.record('scratch', data),
      });
      const scratchBtn = $('#btn-scratch');
      scratchBtn.onclick = () => this.scratch.toggle(scratchBtn);
      new MutationObserver(() => scratchBtn.setAttribute('aria-expanded', String(this.scratch.isOpen)))
        .observe($('#scratch'), { attributes: true, attributeFilter: ['hidden'] });
      $('#btn-back').onclick = () => this.close();
      $('#btn-undo').onclick = () => this.undo();
      $('#btn-redo').onclick = () => this.redo();
      $('#zoom-label').onclick = () => this.view.fit();
      $('#zoom-fit').onclick = () => this.view.fit();
      $('#zoom-in').onclick = () => this.view.zoomAt(1.25);
      $('#zoom-out').onclick = () => this.view.zoomAt(0.8);
      $('#zoom-slider').addEventListener('input', (e) => {
        const v = this.view, s = zoomFromSlider(+e.target.value) * v.fitScale();
        v.zoomAt(s / v.view.s);
      });
      $('#layers-close').onclick = () => this.toggleLayers();
      $('#layers-strip').onclick = () => this.toggleLayers();
      $('#btn-export-png').onclick = () => this.openPngDialog();
      document.querySelectorAll('.png-bg').forEach((b) => b.addEventListener('click', () => {
        $('#png-thumb-clear').dataset.bg = b.dataset.bg;
        document.querySelectorAll('.png-bg').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      }));
      document.querySelectorAll('#png-scales button').forEach((b) => b.addEventListener('click', () => this.setPngSize(this.engine.width * +b.dataset.k)));
      const pw = $('#png-w'), ph = $('#png-h');
      pw.addEventListener('input', () => this.setPngSize(+pw.value, 'w'));
      ph.addEventListener('input', () => this.setPngSize((+ph.value * this.engine.width) / this.engine.height, 'h'));
      for (const n of [pw, ph]) {
        n.addEventListener('change', () => this.setPngSize(this.pngSize[0]));
        n.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !composing(e)) { e.preventDefault(); n.blur(); } }); // 大きさを決めただけで保存しない
      }
      $('#dlg-png').addEventListener('close', () => {
        const v = $('#dlg-png').returnValue;
        if (v === 'bg' || v === 'clear') this.exportPng(v === 'clear');
      });
      $('#btn-timelapse').onclick = () => timelapse.open();
      $('#doc-title').addEventListener('change', (e) => this.rename(e.target.value));
      // 名前の欄では、変換を確定する Enter で決めたり、新しい絵を作ったりしない（ブラウザによっては決まってしまうため）
      for (const n of [$('#doc-title'), $('#new-name')]) n.addEventListener('keydown', (e) => { if (e.key === 'Enter' && composing(e)) { e.preventDefault(); e.stopPropagation(); } });
      $('#layer-add').onclick = () => this.addLayer();
      $('#layer-del').onclick = () => this.deleteLayer();
      $('#layer-up').onclick = () => this.moveLayer(+1);
      $('#layer-down').onclick = () => this.moveLayer(-1);
      $('#layer-clear').onclick = () => this.clearLayer();
      const op = $('#layer-opacity');
      op.addEventListener('input', () => {
        const L = this.engine.layers.get(this.active);
        if (L) { L.opacity = op.value / 100; this.view.redraw(); this.drawPreview(); }
      });
      // レイヤーにカーソルを乗せている間は、下の縮小図にそのレイヤーだけを出す
      const list = $('#layer-list');
      list.addEventListener('pointerover', (e) => this.peekLayer(e.target.closest('.layer-row')?.dataset.layer || null));
      list.addEventListener('pointerleave', () => this.peekLayer(null));
      op.addEventListener('change', () => this.layerProps(this.active, { opacity: op.value / 100 }));
      window.addEventListener('keydown', (e) => this.onKey(e));
      window.addEventListener('resize', () => { this.syncZoom(); this.drawStrokePreview(); });
    },

    buildRail() {
      const tools = $('#tools');
      tools.replaceChildren();
      tools.append(el('button', { class: 'tool', 'data-tool': 'pen', title: 'ペン（1：なめらか　2：ざらざら　3：ふんわり）\nShift を押しながらカーソルを動かすと、クリックしなくても描けます', 'aria-label': 'ペン', onclick: () => this.setTool('pen') }, [icon('pen'), el('span', { class: 'tool-label', text: 'ペン' })]));
      tools.append(el('button', { class: 'tool', 'data-tool': 'eraser', title: '消しゴム（E）\nShift を押しながらカーソルを動かすと、クリックしなくても消せます', 'aria-label': '消しゴム', onclick: () => this.setTool('eraser') }, [icon('eraser'), el('span', { class: 'tool-label', text: '消しゴム' })]));
      tools.append(el('button', { class: 'tool', 'data-tool': 'fill', title: '塗りつぶし（F）：線で囲まれたところを押すと塗ります\n押したまま左右に動かすと、どのくらいのすき間まで閉じているとみなすかが変わります', 'aria-label': '塗りつぶし', onclick: () => this.setTool('fill') }, [icon('fill'), el('span', { class: 'tool-label', text: '塗りつぶし' })]));
      tools.append(el('button', { class: 'tool', 'data-tool': 'line', title: '直線（L）：押したまま動かして離すか、始まりと終わりをクリックすると、まっすぐな線を引きます\nほぼ横・ほぼ縦の線は、まっすぐ横・縦にそろえます。押したまま動かすとき Shift を押していると 45° ごとにそろえます\nShift を押しながらカーソルを動かすと、クリックしなくても引けます（Shift を押したところから離したところまで）', 'aria-label': '直線', onclick: () => this.setTool('line') }, [icon('line'), el('span', { class: 'tool-label', text: '直線' })]));
      tools.append(el('button', { class: 'tool', 'data-tool': 'ellipse', title: '円（O）：押したまま動かして離すか、2か所をクリックすると、その2点を角とする四角に収まる円を描きます\nほぼ丸いときは、まん丸にそろえます。押したまま動かすとき Shift を押していると必ずまん丸になります\nShift を押しながらカーソルを動かすと、クリックしなくても描けます（Shift を押したところから離したところまで）', 'aria-label': '円', onclick: () => this.setTool('ellipse') }, [icon('ellipse'), el('span', { class: 'tool-label', text: '円' })]));
      tools.append(el('button', { class: 'tool', 'data-tool': 'select', title: '選択（S）：線をクリックするか囲んで選び、移動・拡大縮小・回転・複製・削除\nShift を押しながらカーソルを動かすと、クリックしなくても囲んだり動かしたりできます', 'aria-label': '選択', onclick: () => this.setTool('select') }, [icon('lasso'), el('span', { class: 'tool-label', text: '選択' })]));

      $('#layer-only').addEventListener('change', (e) => {
        this.layerOnly = e.target.checked;
        localStorage.setItem('tl.layerOnly', this.layerOnly ? '1' : '0');
        this.view.sel.hoverId = null;
        this.view.redraw();
        this.syncRail();
      });

      $('#textures').replaceChildren(...TEXTURES.map((t) => el('button', {
        class: 'texture-btn', 'data-texture': t.id, title: `${t.label}（${t.key}）`, text: t.label,
        onclick: () => this.setTexture(t.id),
      })));

      $('#swatches').replaceChildren(...PALETTE.map((c) => this.swatch(c)));
      this.renderRecent();
      const custom = $('#color-custom');
      // 線を選んでいる間は、選んでいる途中の色をその場で見せ、決めたときに1回の操作として記録する
      custom.addEventListener('input', () => { if (this.styling()) this.applyStyle({ color: custom.value }, true); else this.setColor(custom.value); });
      custom.addEventListener('change', () => { this.finishLive(); this.noteColor(custom.value); }); // 選んでいる途中の色は残さず、決めた色だけ残す

      const size = $('#size'), opacity = $('#opacity');
      // 線を選んでいる間は、動かしている間はその場で見せ、離したときに1回の操作として記録する（⌘Z 1回で戻る）
      size.addEventListener('input', () => {
        if (this.styling()) { this.applyStyle({ size: sizeFromSlider(+size.value) }, true); return; }
        this.tool.size = sizeFromSlider(+size.value); this.savePrefs(); this.syncRail();
      });
      opacity.addEventListener('input', () => {
        if (this.styling()) { this.applyStyle({ opacity: opacity.value / 100 }, true); return; }
        this.tool.opacity = opacity.value / 100; this.savePrefs(); this.syncRail();
      });
      size.addEventListener('change', () => this.finishLive());
      opacity.addEventListener('change', () => this.finishLive());
      for (const key of ['in', 'out']) {
        const input = $(`#taper-${key}`);
        input.addEventListener('input', () => {
          if (this.styling()) { // 選んだ線の入り・抜きを変える（もう片方は今の線のまま）
            const ss = this.selStyle(), tp = [...(ss?.taper || [0, 0])];
            tp[key === 'in' ? 0 : 1] = taperPx(+input.value);
            this.applyStyle({ taper: tp }, true);
            return;
          }
          this.taperUI[key] = +input.value;
          this.tool.taper = [taperPx(this.taperUI.in), taperPx(this.taperUI.out)];
          localStorage.setItem('tl.taper', JSON.stringify(this.taperUI));
          this.syncRail();
        });
        input.addEventListener('change', () => this.finishLive());
      }
      $('#preset-add').addEventListener('click', () => this.addPreset());
      const stabInput = $('#stabilizer');
      stabInput.addEventListener('input', () => {
        this.stabUI = +stabInput.value;
        localStorage.setItem('tl.stabilizer', String(this.stabUI));
        this.syncRail();
      });
      this.setTool('pen');
    },

    setTool(id) {
      this.finishLive();
      if (this.tool.id === 'select' && id !== 'select') this.view?.sel.clear();
      if (id === 'select' && this.tool.id !== 'select' && !this._selectHinted) {
        this._selectHinted = true;
        notify('線をクリックすると1本だけ、ぐるっと囲むとまとめて選べます。枠の中をドラッグで移動、つまみで拡大縮小、丸い矢印のつまみで回せます。', 6000);
      }
      if (id === 'fill' && this.tool.id !== 'fill' && !this._fillHinted) {
        this._fillHinted = true;
        notify('塗りたいところを押してください。押したまま左右に動かすと、閉じているとみなすすき間の大きさを変えられます。', 6000);
      }
      this.view?.cancelFill();
      this.view?.cancelShape();
      this.tool.id = id;
      if (drawsLine(id)) {
        this.tool.brush = this.texture;
        this.tool.size = this.prefs.draw.size;
        this.tool.opacity = this.prefs.draw.opacity;
      } else if (id === 'eraser') {
        this.tool.brush = 'eraser';
        this.tool.size = this.prefs.eraser.size;
        this.tool.opacity = 1;
      } else {
        this.tool.brush = null;
        if (id === 'fill' || id === 'select') { this.tool.size = this.prefs.draw.size; this.tool.opacity = this.prefs.draw.opacity; }
      }
      this.syncRail();
      this.view?.redraw();
    },

    // 質感を変えても太さ・濃さ・色はそのまま。消しゴムなどを使っていたらペンに戻す（線を選んでいる間は、選んだ線の質感を変える）
    setTexture(id) {
      if (this.styling()) { this.applyStyle({ brush: id }); return; }
      this.texture = id;
      localStorage.setItem('tl.texture', id);
      this.setTool(drawsLine(this.tool.id) ? this.tool.id : 'pen');
    },

    // ---- 選んだ線の描き方を左で変える ----
    // 選択の道具で線を選んでいる間は、左の質感・色・太さ・濃さに選んだ線の描き方を出し、変えるとその場で選んだ線に当てる。
    // ペンの設定は変えない（選択をやめると、ペンの設定の表示に戻る）。何本も選んで描き方が混ざっているときは変えられない
    styling() { return this.tool.id === 'select' && !!this.view?.sel.active; },

    // 左に出す選んだ線の描き方（混ざっている・選んでいないときは null）
    selStyle() {
      const v = this.styling() ? this.view.sel.selStyle() : null;
      return v && v !== 'mixed' ? v : null;
    },

    // 変えた項目だけを、選んだ線に当てる。live なら記録せずに見せるだけ（スライダーを動かしている間など）。
    // 記録は finishLive で、動かし終えたときの値を1回だけ
    applyStyle(part, live = false) {
      if (!this.styling()) return false;
      const v = this.selStyle();
      if (!v) {
        if (!this._mixedHinted) { this._mixedHinted = true; notify('描き方のちがう線が混ざっているので、まとめては変えられません。同じ描き方の線だけを選んでください。', 5000); }
        this.syncRail();
        return false;
      }
      part = { ...part };
      if (!v.pts) { delete part.brush; delete part.size; delete part.taper; } // 塗りつぶし・取り込んだ線は色と濃さだけ
      this._retract();
      const base = this.selStyle();
      if (!Object.keys(part).length || sameStyle(base, part)) { this.syncRail(); return false; }
      const ev = { type: 'restyle', id: TL.uid(), t: Date.now(), targets: this.view.sel.styleTargets(), style: part };
      if (live) {
        this._live = { ev, redo: [...this.engine.redoStack] };
        this._liveShow(this.engine.apply(ev));
      } else {
        this.commit(ev);
        if (part.color) this.noteColor(part.color);
      }
      this.syncRail();
      return true;
    },

    // 見せているだけの変更をなかったことにする
    _retract() {
      const L = this._live;
      if (!L) return;
      this._live = null;
      const res = this.engine.retract(L.ev);
      this.engine.redoStack.push(...L.redo.filter((id) => !this.engine.redoStack.includes(id)));
      this._liveShow(res);
    },

    // 見せるだけの変更の表示：絵とレイヤーの縮小図だけを描き直す（制作過程のリボンは記録したときに）
    _liveShow(res) {
      this.view.redraw();
      for (const id of res.layers || []) this.updateLayerThumb(id);
      this.drawPreview();
    },

    // 見せていた変更を、1回の操作として記録する
    finishLive() {
      const L = this._live;
      if (!L || !this.engine) return;
      this._retract();
      if (this.styling()) this.applyStyle(L.ev.style);
    },

    // ---- コピー・貼り付け ----
    // コピーは、選んだ線のいまの見た目を控える（あとで元の線を動かしたり消したりしても、控えは変わらない）。
    // 貼り付けは、描く先のレイヤーのいちばん上に少しずつずらして貼り、貼った線を選んだ状態にする（すぐ動かせるように）
    copy() {
      const sel = this.view.sel;
      if (!sel.active || sel.busy) return false;
      const items = sel.clipItems();
      if (!items.length) return false;
      this.clip = { items, n: 0 };
      notify('コピーしました。⌘V で、描く先のレイヤーに貼り付けます。', 3000);
      return true;
    },

    paste(clip = this.clip, layer = this.active) {
      if (!clip || !this.engine || this.view.sel.busy) return false;
      const L = this.engine.layers.get(layer);
      if (!L) return false;
      if (!L.visible) { notify('非表示のレイヤーには貼り付けられません。目のアイコンで表示してから貼り付けてください。'); return false; }
      clip.n++;
      const d = Math.round(((PASTE_STEP * clip.n) / this.view.view.s) * 10) / 10, t = Date.now();
      const items = clip.items.map((v) => shifted(v, d, d, { id: TL.uid(), layer: L.id, t }));
      if (this.tool.id !== 'select') this.setTool('select'); else this.view.sel.clear();
      this.commit({ type: 'paste', id: TL.uid(), t, layer: L.id, items });
      this.view.sel._setIds(items.map((it) => it.id));
      this.view.redraw();
      return true;
    },

    // その場で複製する（コピーの控えは変えない）。選んだ線が1つのレイヤーにあればそのレイヤーに、ばらばらなら描く先に貼る
    duplicate() {
      const sel = this.view.sel;
      if (!sel.active || sel.busy) return false;
      const items = sel.clipItems();
      if (!items.length) return false;
      const here = sel.layers();
      return this.paste({ items, n: 0 }, here.size === 1 ? [...here][0] : this.active);
    },

    // 選択枠の下に出す小さな操作バー
    buildSelectionBar() {
      const keep = el('input', { type: 'checkbox', id: 'sel-keep' });
      keep.checked = localStorage.getItem('tl.keepWidth') !== '0';
      this.view.sel.keepWidth = keep.checked;
      keep.addEventListener('change', () => { this.view.sel.keepWidth = keep.checked; localStorage.setItem('tl.keepWidth', keep.checked ? '1' : '0'); });
      const bar = el('div', { class: 'sel-bar', id: 'sel-bar', hidden: true }, [
        el('label', { class: 'sel-keep', title: 'オン：大きさを変えても線の太さはそのまま　オフ：線の太さも一緒に変わる' }, [keep, el('span', { text: '線の太さを変えない' })]),
        el('button', { class: 'quiet', id: 'sel-dup', text: '複製', title: '選んだ線の写しを、少しずらして作る（⌘D）\n⌘C でコピーして、⌘V で描く先のレイヤーに貼り付けることもできます', onclick: () => this.duplicate() }),
        el('button', { class: 'quiet', id: 'sel-move', text: '別のレイヤーへ', title: '選んだ線を別のレイヤーへ移す', 'aria-haspopup': 'menu', onclick: () => this.toggleMoveMenu() }),
        el('button', { class: 'quiet danger', id: 'sel-remove', text: '消す', title: '選んだ線を消す（Delete）', onclick: () => this.view.sel.remove() }),
        el('button', { class: 'quiet', text: '選択をやめる', onclick: () => this.view.sel.clear() }),
        el('div', { class: 'sel-menu', id: 'sel-menu', role: 'menu', hidden: true }),
      ]);
      bar.addEventListener('pointerdown', (e) => e.stopPropagation());
      $('#stage').append(bar);
      // 一覧の外を押したら閉じる
      document.addEventListener('pointerdown', (e) => { if (!$('#sel-menu').hidden && !e.target.closest('#sel-bar')) this.toggleMoveMenu(false); });
    },

    // 「別のレイヤーへ」の一覧：上のレイヤーから順に、縮小図と名前を並べる。選んだ線があるレイヤーには「いまここ」
    toggleMoveMenu(open = $('#sel-menu').hidden) {
      const menu = $('#sel-menu'), btn = $('#sel-move');
      btn.setAttribute('aria-expanded', String(open));
      if (!open) { menu.hidden = true; return; }
      const e = this.engine, here = this.view.sel.layers();
      const tw = 40, th = Math.max(10, Math.round((tw * e.height) / e.width));
      menu.replaceChildren(...[...e.order].reverse().map((id) => {
        const L = e.layers.get(id), isHere = here.has(id) && here.size === 1;
        const thumb = el('canvas', { width: tw * 2, height: th * 2, style: `width:${tw}px;height:${th}px` });
        const c = thumb.getContext('2d');
        c.fillStyle = e.bg || '#fff'; c.fillRect(0, 0, thumb.width, thumb.height);
        c.imageSmoothingQuality = 'high';
        c.drawImage(L.canvas, 0, 0, thumb.width, thumb.height);
        return el('button', {
          class: 'sel-menu-item', role: 'menuitem', disabled: isHere || null,
          onclick: () => { this.toggleMoveMenu(false); this.view.sel.moveTo(id); },
        }, [thumb, el('span', { class: 'sel-menu-name', text: L.name }), isHere ? el('span', { class: 'sel-menu-here', text: 'いまここ' }) : null].filter(Boolean));
      }));
      menu.hidden = false;
      // 下に入らなければ上に開く
      const st = $('#stage').getBoundingClientRect(), bb = $('#sel-bar').getBoundingClientRect();
      menu.classList.toggle('up', bb.bottom + 4 + menu.offsetHeight > st.bottom - 4 && bb.top - st.top > bb.bottom - st.top - bb.height);
    },

    // sb = 選択の枠、out = 枠と回すつまみを合わせた範囲（つまみに重ねないように、この外へ置く）
    placeSelectionBar(sb, out) {
      const bar = $('#sel-bar');
      if (!bar) return;
      if (!sb) { bar.hidden = true; $('#sel-menu').hidden = true; return; }
      bar.hidden = false;
      const one = this.engine.order.length < 2;
      $('#sel-move').disabled = one;
      $('#sel-move').title = one ? 'レイヤーを追加すると、選んだ線を移せます' : '選んだ線を別のレイヤーへ移す';
      const st = $('#stage'), W = st.clientWidth, H = st.clientHeight;
      const bw = bar.offsetWidth, bh = bar.offsetHeight;
      let left = (sb[0] + sb[2]) / 2 - bw / 2, top = out[3] + 12;
      if (top + bh > H - 8) top = out[1] - bh - 12;      // 下に入らなければ上に
      if (top < 8) top = Math.min(H - bh - 8, sb[3] - bh - 8); // 上にも入らなければ枠の内側下端
      left = Math.max(8, Math.min(W - bw - 8, left));
      bar.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    },

    setColor(c) {
      if (this.styling()) { this.applyStyle({ color: c }); return; } // 線を選んでいる間は、選んだ線の色を変える
      this.tool.color = c;
      localStorage.setItem('tl.color', c);
      if (!drawsLine(this.tool.id) && this.tool.id !== 'fill' && !this.styling()) this.setTool('pen');
      this.syncRail();
    },

    pickColor(hex) {
      this.setColor(hex);
      this.noteColor(hex);
      notify(`色を ${hex} にしました。`);
    },

    swatch(c) {
      return el('button', { class: 'swatch', style: `--c:${c}`, title: c, 'aria-label': `色 ${c}`, 'data-color': c, onclick: () => { this.setColor(c); this.noteColor(c); } });
    },

    // 「最近使った色」に残す（いつもの色にあるものは除く）。
    // すでにある色は場所を動かさない（押すたびに並びが変わると選びにくい）。いっぱいになったら、いちばん長く使っていない色を外す
    noteColor(c) {
      c = c.toLowerCase();
      if (PALETTE.includes(c)) return;
      const r = this.recent.find((x) => x.c === c);
      if (r) r.t = Date.now();
      else {
        if (this.recent.length >= RECENT_MAX) this.recent.splice(this.recent.indexOf(this.recent.reduce((a, b) => (b.t < a.t ? b : a))), 1);
        this.recent.unshift({ c, t: Date.now() });
        this.renderRecent();
      }
      localStorage.setItem('tl.recentColors', JSON.stringify(this.recent));
    },

    renderRecent() {
      $('#recent-block').hidden = !this.recent.length;
      $('#recent-colors').replaceChildren(...this.recent.map((r) => this.swatch(r.c)));
      this.syncRail();
    },

    // ---- よく使う線 ----
    // 質感・色・太さ・濃さ・入り抜きをまとめて覚えておき、押すとその設定に切り替える。
    // 「元」は、よく使う線を選ぶ前の設定。選んでいる線から別の線に替えても「元」はそのまま。
    // 選んでから設定を変えていたら、別の線（や「元」以外）に替えるときに、変えたあとの設定を「元」にする（変えた分を失わないように）
    penSettings() {
      return { tex: this.texture, color: this.tool.color, size: this.prefs.draw.size, opacity: this.prefs.draw.opacity, ti: this.taperUI.in, to: this.taperUI.out };
    },
    // 選んでいる線の描き方（線でないものは色と濃さだけ、残りはペンの設定）。混ざっているときは null
    selSettings() {
      const ss = this.selStyle();
      if (!ss) return null;
      if (!ss.pts) return { ...this.penSettings(), color: ss.color, opacity: ss.opacity };
      const tp = ss.taper || [0, 0];
      return { tex: TEX_OF[ss.brush] || 'pen', color: ss.color, size: ss.size, opacity: ss.opacity, ti: Math.round(sliderFromTaper(tp[0])), to: Math.round(sliderFromTaper(tp[1])) };
    },
    // 「元」のタイルに出す設定
    origSettings() { return this.presets.on != null && this.presets.orig ? this.presets.orig : this.penSettings(); },
    savePresets() { localStorage.setItem('tl.presets', JSON.stringify(this.presets)); },

    addPreset() {
      if (this.styling() && !this.selStyle()) { notify('描き方のちがう線が混ざっているので登録できません。同じ描き方の線だけを選んでください。', 5000); return; }
      const s = (this.styling() && this.selSettings()) || this.penSettings(), P = this.presets;
      const i = P.list.findIndex((p) => samePreset(p, s));
      const item = i >= 0 ? P.list.splice(i, 1)[0] : { id: TL.uid(), ...pickPreset(s) };
      P.list.unshift(item);
      const out = P.list.splice(PRESET_MAX);
      if (out.some((p) => p.id === P.on)) { P.on = null; P.orig = null; }
      this.savePresets();
      this.syncRail();
      if (i < 0 && out.length) notify('いちばん長く使っていない線を外して登録しました。');
    },

    choosePreset(id) {
      const P = this.presets, s = id == null ? this.origSettings() : P.list.find((p) => p.id === id);
      if (!s) return;
      if (id != null) { P.list.splice(P.list.indexOf(s), 1); P.list.unshift(s); }
      // 線を選んでいる間は、選んだ線をその描き方にする（ペンの設定と「元」は変えない）
      if (this.styling()) {
        this.applyStyle({ brush: s.tex, color: s.color, size: s.size, opacity: s.opacity, taper: [taperPx(s.ti), taperPx(s.to)] });
        this.noteColor(s.color);
        this.savePresets();
        this.syncRail();
        return;
      }
      const cur = this.penSettings();
      if (id != null) {
        const on = P.list.find((p) => p.id === P.on);
        if (P.on == null || !on || !samePreset(cur, on)) P.orig = pickPreset(cur);
      }
      P.on = id;
      if (id == null) P.orig = null;
      this.setPenSettings(s);
      this.savePresets();
    },

    deletePreset(id) {
      const P = this.presets;
      P.list = P.list.filter((p) => p.id !== id);
      if (P.on === id) { P.on = null; P.orig = null; } // 今の設定がそのまま「元」になる
      this.savePresets();
      this.syncRail();
    },

    // ペンの設定をまとめて替える。ペンか塗りつぶしを使っていればそのまま、ほかの道具ならペンに持ち替える
    setPenSettings(s) {
      this.texture = s.tex; localStorage.setItem('tl.texture', s.tex);
      this.tool.color = s.color; localStorage.setItem('tl.color', s.color);
      this.prefs.draw = { size: s.size, opacity: s.opacity }; localStorage.setItem('tl.toolPrefs', JSON.stringify(this.prefs));
      this.taperUI = { in: s.ti, out: s.to }; localStorage.setItem('tl.taper', JSON.stringify(this.taperUI));
      this.tool.taper = [taperPx(s.ti), taperPx(s.to)];
      this.noteColor(s.color);
      this.setTool(drawsLine(this.tool.id) || this.tool.id === 'fill' ? this.tool.id : 'pen');
    },

    // タイルに並べるもの：「元」と覚えている線。光らせるのは、今の設定と同じもの
    presetTiles() {
      const P = this.presets;
      if (!P.list.length) return { tiles: [], on: -1 };
      const tiles = [this.origSettings(), ...P.list];
      let on = -1;
      if (this.styling()) { const s = this.selSettings(); if (s) on = P.list.findIndex((p) => samePreset(p, s)) + 1 || -1; }
      else if (P.on == null) on = 0;
      else { const i = P.list.findIndex((p) => p.id === P.on); if (i >= 0 && samePreset(P.list[i], this.penSettings())) on = i + 1; }
      return { tiles, on };
    },

    // 画面全体のタイムラプス用：並んでいるタイル（質感|色|太さ|濃さ|入り|抜き を ; でつなぐ）と、光っているタイル
    presetUI() {
      const { tiles, on } = this.presetTiles();
      return { pz: tiles.map((s) => [s.tex, s.color, Math.round(s.size * 10) / 10, Math.round(s.opacity * 100) / 100, Math.round(s.ti), Math.round(s.to)].join('|')).join(';'), pzOn: on };
    },

    renderPresets() {
      const { tiles, on } = this.presetTiles(), list = $('#preset-list');
      const key = JSON.stringify([tiles.map(pickPreset), this.presets.list.map((p) => p.id), on]);
      if (key === this._presetKey) return;
      this._presetKey = key;
      // 大きさが決まってから描く（左の欄がまだ出ていないうちに並べても、出たときに描く）
      this._presetRO ||= new ResizeObserver((es) => es.forEach((e) => e.target._preset && paintPreset(e.target, e.target._preset, window.devicePixelRatio || 1)));
      this._presetRO.disconnect();
      list.replaceChildren(...tiles.map((s, i) => {
        const orig = i === 0, id = orig ? null : s.id;
        const c = el('canvas');
        const tip = `${orig ? '元の設定に戻す' : 'この線にする'}（${presetDesc(s)}）`;
        const node = el('div', { class: 'preset', 'aria-current': i === on ? 'true' : 'false' }, [
          el('button', { class: 'preset-btn', title: tip, 'aria-label': tip, onclick: () => this.choosePreset(id) }, [c, orig ? el('span', { class: 'preset-tag', text: '元' }) : null]),
          orig ? null : el('button', { class: 'preset-del', title: 'この線を消す', 'aria-label': 'この線を消す', text: '×', onclick: () => this.deletePreset(id) }),
        ]);
        c._preset = s;
        this._presetRO.observe(c);
        return node;
      }));
    },

    savePrefs() {
      if (this.tool.id === 'eraser') this.prefs.eraser.size = this.tool.size;
      else if (drawsLine(this.tool.id) || this.tool.id === 'fill' || this.tool.id === 'select') this.prefs.draw = { size: this.tool.size, opacity: this.tool.opacity };
      else return;
      localStorage.setItem('tl.toolPrefs', JSON.stringify(this.prefs));
    },

    syncRail() {
      document.querySelectorAll('.tool').forEach((b) => b.setAttribute('aria-pressed', b.dataset.tool === this.tool.id));
      $('#layer-only').checked = this.layerOnly;
      $('#layer-only').disabled = this.tool.id !== 'fill' && this.tool.id !== 'select';
      // 線を選んでいる間は、選んだ線の描き方を出す（ss）。描き方が混ざっているときは、質感・太さ・濃さは変えられない
      const ss = this.selStyle(), line = ss?.pts;
      const color = ss ? ss.color : this.tool.color, size = ss ? ss.size : this.tool.size, op = ss ? ss.opacity : this.tool.opacity;
      const tex = ss ? (line ? TEX_OF[ss.brush] || 'pen' : null) : this.texture;
      document.querySelectorAll('.swatch').forEach((b) => b.setAttribute('aria-pressed', b.dataset.color === String(color).toLowerCase()));
      document.querySelectorAll('.texture-btn').forEach((b) => {
        b.setAttribute('aria-pressed', (drawsLine(this.tool.id) || !!ss) && b.dataset.texture === tex);
        b.disabled = ss ? !line : this.tool.id === 'eraser' || (!this.tool.brush && this.tool.id !== 'fill');
      });
      $('#color-custom').value = color;
      const isBrush = !!this.tool.brush, erase = this.tool.id === 'eraser';
      $('#size').disabled = ss ? !line : !isBrush;
      $('#opacity').disabled = ss ? false : (!isBrush || erase) && this.tool.id !== 'fill';
      // 動かしている最中のスライダーは、値を書き戻さない（つまみが指から逃げないように）
      const dragging = (el) => !!this._live && document.activeElement === el;
      if (!dragging($('#size'))) $('#size').value = sliderFromSize(size ?? this.tool.size);
      if (!dragging($('#opacity'))) $('#opacity').value = Math.round(op * 100);
      $('#size-value').textContent = ss && !line ? '—' : sizeLabel(size);
      $('#opacity-value').textContent = erase ? '—' : `${Math.round(op * 100)}%`;
      for (const key of ['in', 'out']) {
        const input = $(`#taper-${key}`);
        const px = ss ? (ss.taper?.[key === 'in' ? 0 : 1] || 0) : taperPx(this.taperUI[key]);
        if (!dragging(input)) input.value = ss ? sliderFromTaper(px) : this.taperUI[key];
        const round = !ss && this.tool.id === 'ellipse'; // 円には始まりと終わりがないので、入り・抜きは付けない
        input.disabled = ss ? !line : !isBrush || erase || round;
        const label = $(`#taper-${key}-value`);
        label.textContent = erase || round || (ss && !line) ? '—' : taperLabel(px);
        label.title = erase ? '消しゴムには効きません' : round ? '円には付きません' : px > 0 ? `絵の上で約${Math.round(px)}px（太さと同じ単位）` : '';
      }
      $('#stabilizer').value = this.stabUI;
      $('#stabilizer').disabled = !isBrush || this.tool.id === 'line' || this.tool.id === 'ellipse'; // 図形は手ぶれしない
      $('#stabilizer-value').textContent = stabLabel(this.stabUI);
      this.drawStrokePreview();
      $('#current-color').style.background = color;
      this.renderPaper();
      this.renderPresets();
      this.noteUI?.();
    },

    // いまの設定（ブラシ・色・太さ・濃さ・入り・抜き）で引いた見本の線。
    // いまの表示倍率で画面に描いたときと同じ大きさ（実物大）で描く。
    // 太すぎて欄に収まらないときも縮めず、はみ出した分は欄で切れる（欄の高さを変えると下のスライダーが動いてしまうため）。
    drawStrokePreview() {
      const c = $('#stroke-preview');
      const box = c.parentElement, dpr = window.devicePixelRatio || 1;
      const W = Math.round(box.clientWidth * dpr), H = Math.round(box.clientHeight * dpr);
      if (!W || !H) return;
      if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
      const ss = this.selStyle(); // 線を選んでいる間は、選んだ線の描き方を見せる
      const tool = !ss ? (this.tool.id === 'ellipse' ? { ...this.tool, taper: [0, 0] } : this.tool) : ss.pts ? { id: 'pen', brush: ss.brush, color: ss.color, size: ss.size, opacity: ss.opacity, taper: ss.taper || [0, 0] }
        : { id: 'fill', color: ss.color, opacity: ss.opacity };
      TL.screen.paintSample(c, tool, this.view?.view.s || 1, this.engine?.bg || '#fff', dpr);
    },

    async open(id) {
      notify('開いています…', 1500);
      const [doc, events, pic] = await Promise.all([
        TL.storage.getDoc(id), TL.storage.loadEvents(id), TL.storage.getPicture(id).catch(() => null),
      ]);
      this.doc = doc;
      clearTimeout(this._picTimer);
      this._picBlobs = new Map(); this._picDirty = new Set(); this._picMarks = -1;
      this.engine = await this._fromPicture(events, pic);
      if (this.engine) { for (const [lid, b] of Object.entries(pic.layers)) this._picBlobs.set(lid, Promise.resolve(b)); this._picMarks = pic.marks; }
      else { // 控えがない・古いときは線から描き、次に速く開けるよう控えを作っておく
        this.engine = TL.Engine.replay(events);
        this.schedulePicture();
      }
      this.engine.keep = true; // これから描く線は、すぐ取り消しても全部描き直さずに済むようにしておく
      this.writer = TL.storage.writer(id, events.length);
      this.active = doc.activeLayer && this.engine.order.includes(doc.activeLayer) ? doc.activeLayer : this.engine.order.at(-1);
      $('#gallery').hidden = true;
      $('#editor').hidden = false;
      $('#doc-title').value = doc.name;
      document.title = `${doc.name} — 俺のスケブ`;
      setOpenDoc(id);
      this._ui = null; this._vw = null; // 開くたびに、そのときの様子を全部記録し直す
      this.view.fitted = false;
      this.view.setEngine(this.engine);
      this.drawStrokePreview();
      this.view.resize();
      this.refresh(true);
      $('#toast').hidden = true;
    },

    // ---- 開くのを速くするための絵の控え ----
    // 線の多い作品は、線から描き直すと開くのに何秒もかかる。描き上がったレイヤーの絵を控えておき、
    // 控えが最新なら（絵に関わる操作の数が同じなら）、線を描かずにその絵を貼る
    async _fromPicture(events, pic) {
      if (!pic || pic.marks !== marksOf(events)) return null;
      try {
        const e = TL.Engine.replay(events, { render: false });
        const Ls = [...e.layers.values()];
        if (e.width !== pic.width || e.height !== pic.height || Ls.some((L) => !pic.layers[L.id])) return null;
        const bitmaps = await Promise.all(Ls.map((L) => createImageBitmap(pic.layers[L.id])));
        e.startRender();
        Ls.forEach((L, i) => { L.canvas.getContext('2d').drawImage(bitmaps[i], 0, 0); bitmaps[i].close(); });
        return e;
      } catch (err) {
        console.warn('控えの絵を使えなかったので、線から描きます', err);
        return null;
      }
    },
    schedulePicture() {
      clearTimeout(this._picTimer);
      this._picTimer = setTimeout(() => this.savePicture(), 2000);
    },
    // 変わったレイヤーだけ PNG にし直して保存する。PNG にする時点の絵が控えになる（呼んだ瞬間の絵を写し取る）
    savePicture() {
      clearTimeout(this._picTimer);
      const e = this.engine, docId = this.doc?.id;
      if (!e || !docId) return this._picSaving;
      if (this._live) { this.schedulePicture(); return this._picSaving; } // スライダーを動かしている途中の仮の見た目は控えにしない
      const Ls = [...e.layers.values()], marks = marksOf(e.events);
      // 紙の色を変えただけ（レイヤーの絵は同じ）でも、操作の数が変わるので控えを保存し直す
      if (!this._picDirty.size && marks === this._picMarks && Ls.every((L) => this._picBlobs.has(L.id))) return this._picSaving;
      for (const L of Ls) {
        if (this._picDirty.has(L.id) || !this._picBlobs.has(L.id)) this._picBlobs.set(L.id, new Promise((r) => L.canvas.toBlob(r, 'image/png')));
      }
      this._picDirty.clear();
      this._picMarks = marks;
      const { width, height } = e;
      const jobs = Ls.map((L) => this._picBlobs.get(L.id).then((b) => [L.id, b]));
      // 前の保存より後に書くよう、順に並べる（古い控えで新しい控えを上書きしない）
      this._picSaving = Promise.resolve(this._picSaving).then(() => Promise.all(jobs)).then((pairs) => {
        if (pairs.some(([, b]) => !b)) throw new Error('レイヤーの絵を PNG にできませんでした');
        return TL.storage.putPicture({ docId, marks, width, height, layers: Object.fromEntries(pairs) });
      }).catch((err) => console.warn('控えの絵を保存できませんでした（次に開くときに線から描きます）', err));
      return this._picSaving;
    },

    async close() {
      this.scratch.close();
      timelapse.close(); // 閉じておかないと、次に開いた作品の上に前の作品のタイムラプスが残る
      if (!this.doc) return gallery.show();
      this.finishLive();
      await this.writer.flush();
      await this.savePicture();
      await this.saveMeta(true);
      this.doc = null; this.engine = null;
      gallery.show();
    },

    // ---- 画面の様子の記録（タイムラプスの「画面全体」用。絵には影響しない） ----
    record(k, data) {
      if (!this.engine || !this.writer || $('#editor').hidden) return;
      const ev = { type: 'screen', t: Date.now(), k, ...data };
      this.engine.apply(ev);
      this.writer.append(ev);
    },

    // 左の欄に見えている値を記録する。線を選んでいる間は選んだ線の描き方
    // （sel: 1 手で引いた線、2 塗りつぶしなど色と濃さだけ変えられるもの、3 描き方が混ざっていて変えられない）
    uiState() {
      const t = this.tool, ss = this.selStyle();
      const sel = !this.styling() ? 0 : !ss ? 3 : ss.pts ? 1 : 2, line = sel === 1;
      const tp = line ? (ss.taper || [0, 0]).map((l) => Math.round(sliderFromTaper(l) * 10) / 10) : null;
      return {
        tool: t.id, sel, tex: line ? TEX_OF[ss.brush] || 'pen' : this.texture, color: ss ? ss.color : t.color,
        size: line ? ss.size : t.size, opacity: Math.round((ss ? ss.opacity : t.opacity) * 100) / 100,
        ti: tp ? tp[0] : this.taperUI.in, to: tp ? tp[1] : this.taperUI.out, stab: this.stabUI, active: this.active, layers: this.layersOpen, lo: this.layerOnly,
        recent: this.recent.map((r) => r.c).join(' '), name: this.doc?.name || '',
        ...this.presetUI(),
      };
    },

    // 道具欄・レイヤー・題名のうち、前に記録してから変わった項目だけを記録する
    _flushUI() {
      if (!this.engine) return;
      const s = this.uiState(), d = {}, prev = this._ui;
      for (const k of Object.keys(s)) if (!prev || s[k] !== prev[k]) d[k] = s[k];
      if (!Object.keys(d).length) return;
      if (!prev) d.full = 1;
      this._ui = s;
      this.record('ui', d);
    },

    // 表示倍率・位置と、描くところ・窓の大きさ
    _flushView() {
      if (!this.engine || !this.view.cw) return;
      const v = this.view, r = $('#stage').getBoundingClientRect();
      const s = {
        s: Math.round(v.view.s * 1e5) / 1e5, x: Math.round(v.view.x * 10) / 10, y: Math.round(v.view.y * 10) / 10,
        w: Math.round(v.cw), h: Math.round(v.ch), l: Math.round(r.left), top: Math.round(r.top), W: window.innerWidth, H: window.innerHeight,
      };
      const key = JSON.stringify(s);
      if (key === this._vw) return;
      const first = this._vw == null; // 作品を開いて最初の記録（その前の時間は作業時間に数えない）
      this._vw = key;
      this.record('view', first ? { ...s, full: 1 } : s);
    },

    // すべての変更はここを通る：記録してから適用
    commit(ev) {
      if (!this.engine) return;
      const res = this.engine.apply(ev);
      this.writer.append(ev);
      if (res.layers?.length) { for (const id of res.layers) this._picDirty.add(id); this.schedulePicture(); }
      if (res.paper) { this.schedulePicture(); this.renderPaper(); this.drawStrokePreview(); if (this.scratch.isOpen) this.scratch.render(); }
      if (TL.isMark(ev) && ev.color) this.noteColor(ev.color);
      if (this.writer.error) notify('保存に失敗しています。ブラウザのストレージ容量を確認してください。', 8000);
      this.fixActive();
      this.refresh(!!res.structure, res.layers);
      this.scheduleMeta();
    },

    undo() {
      if (!this.engine?.canUndo()) return;
      this.commit({ type: 'undo', t: Date.now(), target: this.engine.undoStack.at(-1) });
    },
    redo() {
      if (!this.engine?.canRedo()) return;
      this.commit({ type: 'redo', t: Date.now(), target: this.engine.redoStack.at(-1) });
    },

    fixActive() {
      const o = this.engine.order;
      if (!o.includes(this.active)) this.active = o[Math.min(o.length - 1, Math.max(0, this._lastActiveIndex ?? 0))] ?? o.at(-1);
      this._lastActiveIndex = o.indexOf(this.active);
    },

    refresh(structure = false, layers = null) {
      this.view.redraw();
      $('#btn-undo').disabled = !this.engine.canUndo();
      $('#btn-redo').disabled = !this.engine.canRedo();
      if (structure || !this._layerRows) this.renderLayers();
      else (layers || []).forEach((id) => this.updateLayerThumb(id));
      this.drawMeta();
      this.drawPreview();
    },

    // 下のバーの左：線の本数と作業時間（手を止めていた時間は数えない）
    drawMeta() {
      if (!this.engine || $('#editor').hidden) return;
      const n = this.engine.activeStrokeCount();
      const all = this.engine.events.reduce((a, ev) => a + TL.marksIn(ev), 0);
      $('#process-meta').textContent = `${n}本${all > n ? `（消した線 ${all - n}本）` : ''}　作業時間 ${TL.timelapse.formatMs(TL.timelapse.workTime(this.engine.events))}`;
    },

    // 下のバーの右：表示の大きさ。画面にちょうど収まる大きさを 100% として出す
    syncZoom() {
      const v = this.view;
      if (!v?.engine) return;
      const rel = v.view.s / v.fitScale();
      $('#zoom-label').textContent = `${Math.round(rel * 100)}%`;
      const sl = $('#zoom-slider');
      if (document.activeElement !== sl) sl.value = sliderFromZoom(rel);
    },

    // ---- レイヤー ----
    toggleLayers() {
      this.layersOpen = !this.layersOpen;
      $('#layers-panel').hidden = !this.layersOpen;
      $('#layers-strip').hidden = this.layersOpen;
      this.drawPreview();
      this.noteUI();
    },

    renderLayers() {
      const list = $('#layer-list');
      list.replaceChildren();
      this._layerRows = new Map();
      const order = [...this.engine.order].reverse();
      for (const id of order) {
        const L = this.engine.layers.get(id);
        const thumb = el('canvas', { class: 'layer-thumb', width: 64, height: Math.max(16, Math.round((64 * this.engine.height) / this.engine.width)) });
        const selected = id === this.active;
        const name = el('span', { class: 'layer-name', text: L.name, title: selected ? 'クリックで名前を変える' : null });
        const startRename = () => {
          const input = el('input', { class: 'layer-rename', value: L.name, 'aria-label': 'レイヤーの名前' });
          name.replaceWith(input);
          input.focus(); input.select();
          const done = () => { const v = input.value.trim(); if (v && v !== L.name) this.layerProps(id, { name: v }); else this.renderLayers(); };
          input.addEventListener('blur', done, { once: true });
          input.addEventListener('keydown', (k) => {
            k.stopPropagation();
            if (composing(k)) return;
            if (k.key === 'Enter') input.blur();
            if (k.key === 'Escape') { input.value = L.name; input.blur(); }
          });
          input.addEventListener('click', (k) => k.stopPropagation());
        };
        const row = el('li', { class: 'layer-row', role: 'option', 'aria-selected': String(selected), tabindex: 0, 'data-layer': id,
          title: 'ドラッグで順番を入れ替えられます',
          onclick: (e) => {
            if (this._layerDragged) { this._layerDragged = false; return; } // ドラッグで並べ替えた直後のクリックは無視
            if (selected && e.target === name) { startRename(); return; } // 選択中のレイヤーは名前のクリックで名前を変える
            this.active = id; this._lastActiveIndex = this.engine.order.indexOf(id); this.renderLayers();
          },
          onkeydown: (e) => { if (e.key === 'Enter' && e.target === row) row.click(); },
          onpointerdown: (e) => this._layerDragStart(e, id, row),
        }, [
          el('button', { class: 'layer-eye', title: L.visible ? '隠す' : '表示する', 'aria-label': L.visible ? 'レイヤーを隠す' : 'レイヤーを表示する',
            onclick: (e) => { e.stopPropagation(); this.layerProps(id, { visible: !L.visible }); } }, [icon(L.visible ? 'eye' : 'eyeOff')]),
          thumb, name,
          el('span', { class: 'layer-mark', title: '描く先', 'aria-hidden': 'true' }, id === this.active ? [icon('pencil')] : []),
        ]);
        row.classList.toggle('hidden-layer', !L.visible);
        name.addEventListener('dblclick', (e) => { e.stopPropagation(); startRename(); });
        list.append(row);
        this._layerRows.set(id, { row, thumb });
        this.updateLayerThumb(id);
      }
      const L = this.engine.layers.get(this.active);
      $('#layer-opacity').value = Math.round((L?.opacity ?? 1) * 100);
      $('#layer-opacity-label').textContent = L ? `「${L.name}」の濃さ` : 'レイヤーの濃さ';
      $('#layer-del').disabled = this.engine.order.length <= 1;
      const i = this.engine.order.indexOf(this.active);
      $('#layer-up').disabled = i >= this.engine.order.length - 1;
      $('#layer-down').disabled = i <= 0;
      this.renderPaper();
      this.drawPreview();
      this.noteUI?.();
    },

    // ---- 一覧の下の縮小図 ----
    // ふだんは絵の全体（隠したレイヤーは出さない）。レイヤーにカーソルを乗せている間は、紙の上にそのレイヤーだけを出す
    peekLayer(id) {
      if (id === this._peek) return;
      this._peek = id;
      this.drawPreview();
    },

    drawPreview() {
      if (this._previewRaf) return;
      this._previewRaf = requestAnimationFrame(() => { this._previewRaf = 0; this._paintPreview(); });
    },

    _paintPreview() {
      const e = this.engine, box = $('#layer-preview');
      if (!e?.width || $('#editor').hidden || $('#layers-panel').hidden) return;
      const c = $('#layer-preview-canvas'), dpr = window.devicePixelRatio || 1;
      const k = Math.min((box.clientWidth - 16) / e.width, 176 / e.height); // 低い画面でも一覧が隠れないよう、高さは抑える
      const w = Math.max(1, Math.round(e.width * k)), h = Math.max(1, Math.round(e.height * k));
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
      c.style.width = w + 'px'; c.style.height = h + 'px';
      const ctx = c.getContext('2d'), L = this._peek && e.layers.get(this._peek);
      ctx.setTransform(c.width / e.width, 0, 0, c.height / e.height, 0, 0);
      ctx.imageSmoothingQuality = 'high';
      if (L) {
        ctx.globalAlpha = 1; ctx.fillStyle = e.bg; ctx.fillRect(0, 0, e.width, e.height);
        if (L.canvas) ctx.drawImage(L.canvas, 0, 0);
      } else e.composite(ctx);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const label = $('#layer-preview-label');
      label.hidden = !L;
      label.textContent = L ? `「${L.name}」だけ` : '';
    },

    // 紙の色：レイヤー一覧の上に、新しい絵を作るときと同じ色を並べる。押すとその色にする（取り消せる）。
    // 最後の丸は左の道具欄でいま選んでいるペンの色で、ほかの色にしたいときは左で選んでからこれを押す
    renderPaper() {
      if (!this.engine) return;
      const bg = this.engine.bg.toLowerCase(), pen = this.tool.color.toLowerCase();
      const fixed = PAPERS.some((p) => p.color === bg);
      const set = (c) => { if (this.engine.bg.toLowerCase() !== c) this.commit({ type: 'paper', id: TL.uid(), t: Date.now(), color: c }); };
      const penBtn = el('button', {
        class: 'paper-btn paper-pen', type: 'button', style: `background:${pen};color:${inkOn(pen)}`, 'data-color': pen, 'data-pen': '1',
        title: '紙を、左で選んでいるペンの色にする', 'aria-label': '紙を、左で選んでいるペンの色にする', 'aria-pressed': String(!fixed && pen === bg),
        onclick: () => set(this.tool.color.toLowerCase()),
      }, [icon('pencil')]);
      $('#paper-colors').replaceChildren(...PAPERS.map((p) => el('button', {
        class: 'paper-btn', type: 'button', style: `background:${p.color}`, 'data-color': p.color,
        title: `紙を${p.label}にする`, 'aria-label': `紙を${p.label}にする`, 'aria-pressed': String(p.color === bg),
        onclick: () => set(p.color),
      })), el('span', { class: 'paper-sep', 'aria-hidden': 'true' }), penBtn);
    },

    // ---- レイヤーをドラッグで並べ替える ----
    // 少し（5px）動かすまではクリック扱い。離した位置に挿入線を出し、1件の layer-move として記録する
    _layerDragStart(e, id, row) {
      if (e.button !== 0 || e.target.closest('button, input')) return;
      const d = { id, row, y0: e.clientY, started: false, slot: -1 };
      const list = $('#layer-list');
      const rows = () => [...list.children].filter((r) => r !== row);
      const clearMarks = () => list.querySelectorAll('.drop-before, .drop-after').forEach((r) => r.classList.remove('drop-before', 'drop-after'));
      const move = (ev) => {
        const dy = ev.clientY - d.y0;
        if (!d.started) {
          if (Math.abs(dy) < 5) return;
          d.started = true;
          row.classList.add('dragging');
          list.classList.add('drag-active');
        }
        row.style.transform = `translateY(${dy}px)`;
        const others = rows();
        let s = 0;
        for (const r of others) { const b = r.getBoundingClientRect(); if (ev.clientY > b.top + b.height / 2) s++; }
        d.slot = s;
        clearMarks();
        if (others.length) (s < others.length ? others[s] : others.at(-1)).classList.add(s < others.length ? 'drop-before' : 'drop-after');
      };
      const end = (ev) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', end);
        window.removeEventListener('pointercancel', end);
        if (!d.started) return;
        clearMarks();
        row.classList.remove('dragging');
        list.classList.remove('drag-active');
        row.style.transform = '';
        this._layerDragged = true;
        setTimeout(() => { this._layerDragged = false; }, 0);
        if (ev.type === 'pointercancel') { this.renderLayers(); return; }
        // 一覧は上が手前（engine.order の逆順）。上から s 番目に入れる = 並び順の n-1-s 番目
        const n = this.engine.order.length, to = n - 1 - d.slot, from = this.engine.order.indexOf(id);
        this.active = id;
        if (to !== from) this.commit({ type: 'layer-move', id: TL.uid(), t: Date.now(), layer: id, to });
        else this.renderLayers();
      };
      // 捕捉（setPointerCapture）はしない：クリックの宛先が行に変わり、名前のクリックを判定できなくなるため
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', end);
      window.addEventListener('pointercancel', end);
    },

    updateLayerThumb(id) {
      const r = this._layerRows?.get(id);
      const L = this.engine.layers.get(id);
      if (!r || !L) return;
      const c = r.thumb, ctx = c.getContext('2d');
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.drawImage(L.canvas, 0, 0, c.width, c.height);
    },

    layerProps(id, props) { this.commit({ type: 'layer-props', t: Date.now(), layer: id, props }); },
    addLayer() {
      const n = this.engine.layers.size + 1;
      const id = TL.uid();
      const index = this.engine.order.indexOf(this.active) + 1;
      this.commit({ type: 'layer-add', id: TL.uid(), t: Date.now(), layer: id, name: `レイヤー ${n}`, index });
      this.active = id;
      this.renderLayers();
    },
    deleteLayer() {
      if (this.engine.order.length <= 1) return;
      this._lastActiveIndex = Math.max(0, this.engine.order.indexOf(this.active) - 1);
      this.commit({ type: 'layer-delete', id: TL.uid(), t: Date.now(), layer: this.active });
    },
    moveLayer(dir) {
      const i = this.engine.order.indexOf(this.active), to = i + dir;
      if (to < 0 || to >= this.engine.order.length) return;
      this.commit({ type: 'layer-move', id: TL.uid(), t: Date.now(), layer: this.active, to });
    },
    clearLayer() {
      this.commit({ type: 'layer-clear', id: TL.uid(), t: Date.now(), layer: this.active });
    },

    // ---- 保存 ----
    scheduleMeta() {
      clearTimeout(this._metaTimer);
      this._metaTimer = setTimeout(() => this.saveMeta(), 1500);
    },
    async saveMeta(final = false) {
      clearTimeout(this._metaTimer);
      if (!this.doc) return;
      const e = this.engine;
      const tw = 480, th = Math.round((tw * e.height) / e.width);
      const c = TL.makeCanvas(tw, th), ctx = c.getContext('2d');
      ctx.scale(tw / e.width, th / e.height);
      ctx.imageSmoothingQuality = 'high';
      e.composite(ctx);
      const thumb = await new Promise((res) => c.toBlob(res, 'image/png'));
      Object.assign(this.doc, { updated: editedAt(this.doc, e.events), edited: 1, strokes: e.activeStrokeCount(), work: TL.timelapse.workTime(e.events), thumb, activeLayer: this.active, bg: e.bg });
      await TL.storage.putDoc({ ...this.doc });
      if (final) await this.writer.flush();
    },
    async rename(name) {
      name = name.trim() || '無題';
      this.doc.name = name;
      $('#doc-title').value = name;
      document.title = `${name} — 俺のスケブ`;
      this.noteUI();
      await TL.storage.putDoc({ ...this.doc });
    },

    // 保存の前に「背景あり／背景を透明に」を、実際の見た目の小さな見本つきで選んでもらう
    openPngDialog() {
      const e = this.engine;
      const k = Math.min(180 / e.width, 120 / e.height, 1);
      for (const [id, background] of [['#png-pv-bg', true], ['#png-pv-clear', false]]) {
        const c = $(id);
        c.width = Math.max(1, Math.round(e.width * k)); c.height = Math.max(1, Math.round(e.height * k));
        const ctx = c.getContext('2d');
        ctx.clearRect(0, 0, c.width, c.height);
        ctx.save(); ctx.scale(k, k); e.composite(ctx, { background }); ctx.restore();
      }
      this.setPngSize(e.width);
      document.querySelectorAll('#png-scales button').forEach((b) => {
        b.disabled = +b.dataset.k > this.pngMaxScale();
        b.title = b.disabled ? '大きすぎて保存できません' : `${e.width * b.dataset.k} × ${e.height * b.dataset.k}`;
      });
      const dlg = $('#dlg-png');
      dlg.returnValue = '';
      dlg.showModal();
    },

    // ブラウザで扱える大きさ（1辺 16000px、合わせて 1億画素）に収まる、いちばん大きい倍率
    pngMaxScale() {
      const { width: w, height: h } = this.engine;
      return Math.min(16000 / Math.max(w, h), Math.sqrt(1e8 / (w * h)));
    },

    // 横の画素数から大きさを決める（縦は縦横比から）。editing は入力中の欄で、打っている途中の数字を書き換えない
    setPngSize(w, editing = null) {
      const e = this.engine, k = Math.min(this.pngMaxScale(), Math.max(16 / Math.min(e.width, e.height), (w || 0) / e.width));
      this.pngSize = [Math.round(e.width * k), Math.round(e.height * k)];
      if (editing !== 'w') $('#png-w').value = this.pngSize[0];
      if (editing !== 'h') $('#png-h').value = this.pngSize[1];
      document.querySelectorAll('#png-scales button').forEach((b) => b.setAttribute('aria-pressed', String(this.pngSize[0] === e.width * b.dataset.k)));
    },

    async exportPng(transparent = false) {
      const name = TL.fileio.safeName(this.doc.name) + (transparent ? '（背景透明）' : ''), [w, h] = this.pngSize;
      const big = w > this.engine.width;
      if (big) notify('PNGを作っています…', 600000);
      try {
        const c = await this.engine.renderAt(w, h, { background: !transparent, onProgress: (p) => notify(`PNGを作っています… ${Math.round(p * 100)}%`, 600000) });
        const b = await new Promise((res) => c.toBlob(res, 'image/png'));
        if (!b) throw new Error('画像が大きすぎます。小さめの大きさで試してください。');
        TL.fileio.download(b, `${name}.png`);
        if (big) notify(`${w} × ${h} のPNGを保存しました。`);
      } catch (err) {
        console.error(err);
        notify(`PNGを保存できませんでした：${err.message}`, 8000);
      }
    },

    onKey(e) {
      if ($('#editor').hidden || !this.engine) return;
      if (document.querySelector('dialog[open]')) return; // ヘルプなどを開いている間は、描く道具のキーを効かせない
      if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && document.activeElement.type !== 'range') return;
      if (!$('#timelapse').hidden) { if (e.key === 'Escape') timelapse.close(); if (e.code === 'Space') { e.preventDefault(); timelapse.togglePlay(); } return; }
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); return; }
      if (mod && k === 'y') { e.preventDefault(); this.redo(); return; }
      if (mod && (k === '0')) { e.preventDefault(); this.view.fit(); return; }
      if (mod && (k === '=' || k === '+' || k === ';')) { e.preventDefault(); this.view.zoomAt(1.25); return; }
      if (mod && k === '-') { e.preventDefault(); this.view.zoomAt(0.8); return; }
      if (mod && k === 'c' && this.view.sel.active && !this.view.sel.busy) { e.preventDefault(); this.copy(); return; }
      if (mod && k === 'v' && this.clip) { e.preventDefault(); this.paste(); return; }
      if (mod && k === 'd' && this.view.sel.active) { e.preventDefault(); this.duplicate(); return; }
      if (mod && k === 's') { e.preventDefault(); this.saveMeta(true).then(() => notify('保存しました。描いた内容は自動でも保存されています。')); return; }
      if (mod) return;
      if (e.key === 'Escape' && (this.view.cancelFill() || this.view.cancelShape() || this.view.sel.cancel())) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && this.view.sel.remove()) { e.preventDefault(); return; }
      const tex = TEXTURES.find((t) => t.key === k);
      if (tex) { this.setTexture(tex.id); return; }
      const map = { e: 'eraser', f: 'fill', l: 'line', o: 'ellipse', s: 'select' };
      if (map[k]) { this.setTool(map[k]); return; }
      if (k === '[' || k === ']') {
        const ss = this.selStyle();
        if (ss) { if (ss.pts) this.applyStyle({ size: sizeFromSlider(Math.max(0, Math.min(100, sliderFromSize(ss.size) + (k === ']' ? 4 : -4)))) }); return; }
        if (!this.tool.brush) return;
        const v = sliderFromSize(this.tool.size) + (k === ']' ? 4 : -4);
        this.tool.size = sizeFromSlider(Math.max(0, Math.min(100, v)));
        this.savePrefs(); this.syncRail(); this.view.redraw();
      }
    },
  };

  // 太さスライダーは対数目盛り（0..100 → 0.5..120px）
  // 入り・抜き：スライダー 0–100 → 絵の上の px（0–240、短い側を細かく調整できるよう2乗）
  const taperPx = (v) => Math.round(240 * (v / 100) ** 2 * 10) / 10;
  // 表示の大きさのスライダー（0〜1000）：画面にちょうど収まる大きさの 1/4 倍〜16 倍。倍率ごとに等間隔
  const ZOOM_MIN = 0.25, ZOOM_SPAN = 64;
  const zoomFromSlider = (v) => ZOOM_MIN * ZOOM_SPAN ** (v / 1000);
  const sliderFromZoom = (rel) => Math.max(0, Math.min(1000, Math.round((1000 * Math.log(rel / ZOOM_MIN)) / Math.log(ZOOM_SPAN))));
  const sliderFromTaper = (px) => Math.min(100, Math.max(0, 100 * Math.sqrt(px / 240)));
  // よく使う線の中身（質感・色・太さ・濃さ・入り抜きのスライダー値）
  const pickPreset = (s) => ({ tex: s.tex, color: s.color, size: s.size, opacity: s.opacity, ti: s.ti, to: s.to });
  const validPreset = (s) => !!s && TEXTURES.some((t) => t.id === s.tex) && /^#[0-9a-f]{6}$/i.test(s.color) && s.size > 0 && s.opacity > 0 && s.ti >= 0 && s.to >= 0;
  const samePreset = (a, b) => a.tex === b.tex && String(a.color).toLowerCase() === String(b.color).toLowerCase()
    && Math.round(a.size * 10) === Math.round(b.size * 10) && Math.round(a.opacity * 100) === Math.round(b.opacity * 100)
    && Math.round(a.ti) === Math.round(b.ti) && Math.round(a.to) === Math.round(b.to);
  const presetDesc = (s) => [TEXTURES.find((t) => t.id === s.tex)?.label, s.color, sizeLabel(s.size), `${Math.round(s.opacity * 100)}%`,
    s.ti > 0 ? `入り${taperLabel(taperPx(s.ti))}` : null, s.to > 0 ? `抜き${taperLabel(taperPx(s.to))}` : null].filter(Boolean).join('・');
  // タイルの見本。太い線は細くして収める（違いが見分けられる太さまで）。白に近い色は灰色の上に描く
  const presetBg = (c) => { const n = parseInt(c.slice(1), 16); return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 225 ? '#dfe3e7' : '#fff'; };
  function paintPreset(c, s, dpr) {
    const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
    if (!w || !h) return;
    c.width = w; c.height = h;
    TL.screen.paintSample(c, { id: 'pen', brush: s.tex, color: s.color, size: s.size, opacity: s.opacity, taper: [taperPx(s.ti), taperPx(s.to)] }, Math.min(1, 10 / s.size), presetBg(s.color), dpr);
  }
  // 変えようとしている項目が、選んだ線の今の描き方と同じか（同じなら記録しない）
  const sameStyle = (v, part) => Object.entries(part).every(([k, x]) => {
    if (k === 'color') return String(x).toLowerCase() === String(v.color).toLowerCase();
    if (k === 'size') return Math.round(x * 10) === Math.round(v.size * 10);
    if (k === 'opacity') return Math.round(x * 100) === Math.round((v.opacity ?? 1) * 100);
    if (k === 'taper') { const t = v.taper || [0, 0]; return x.every((l, i) => Math.round(l * 10) === Math.round(t[i] * 10)); }
    return x === v[k];
  });
  // 手ぶれ補正：スライダー 0–100 → 前後ならしの幅（画面 px）。50 で約12、75 で約29、100 で 55
  const stabSigma = (v) => 55 * (v / 100) ** 2.2;
  const stabLabel = (v) => (v < 25 ? '弱め' : v < 60 ? 'ふつう' : v < 85 ? '強め' : '最大');
  const taperLabel = (px) => (px <= 0 ? 'なし' : px < 30 ? '短め' : px < 90 ? 'ふつう' : px < 170 ? '長め' : '最長');
  // 貼り付けるたびにずらす量（画面の px）
  const PASTE_STEP = 16;
  // 線の写しを (dx, dy) ずらして作る。extra で id などを差し替える
  const shifted = (v, dx, dy, extra) => {
    const o = { ...v, ...extra };
    for (const k of ['pts', 'poly', 'tris']) {
      if (!v[k]) continue;
      const st = k === 'pts' ? 4 : 2, a = new Float32Array(v[k]);
      for (let i = 0; i < a.length; i += st) { a[i] += dx; a[i + 1] += dy; }
      o[k] = a;
    }
    return o;
  };
  // 線を引く道具（ペンと図形）。質感・太さ・濃さ・入り抜きはどれも同じ設定を使う
  const drawsLine = (id) => id === 'pen' || id === 'line' || id === 'ellipse';
  const sizeFromSlider = (v) => Math.round(0.5 * Math.pow(240, v / 100) * 10) / 10;
  const sliderFromSize = (s) => Math.round((Math.log(s / 0.5) / Math.log(240)) * 100);
  const sizeLabel = (s) => `${s < 10 ? s.toFixed(1) : Math.round(s)}px`;
  // タイムラプスの「画面全体」で道具欄を描き直すときにも使う
  TL.ui = { PALETTE, TEXTURES, ICONS, drawsLine, taperPx, taperLabel, stabLabel, sizeLabel, sliderFromSize };

  // 続けて呼ばれても ms に1回だけ fn を呼ぶ（最後の呼び出しの後にも必ず1回呼ぶ）
  const throttle = (fn, ms) => {
    let timer = null, last = -Infinity;
    return () => {
      if (timer) return;
      timer = setTimeout(() => { timer = null; last = performance.now(); fn(); }, Math.max(0, last + ms - performance.now()));
    };
  };

  // 絵に関わる操作の数（画面の様子の記録は絵を変えないので数えない）。絵の控えが最新かどうかの目印
  const marksOf = (events) => { let n = 0; for (const ev of events) if (ev.type !== 'screen') n++; return n; };

  // ---------------------------------------------------------------- タイムラプス
  const timelapse = {
    playing: false, head: 0, tl: null, renderer: null, rect: null,

    init() {
      $('#tl-close').onclick = () => this.close();
      $('#tl-play').onclick = () => this.togglePlay();
      $('#tl-export').onclick = () => this.export();
      $('#tl-cancel').onclick = () => this.abort?.abort();
      for (const id of ['tl-mode', 'tl-crop']) $('#' + id).addEventListener('change', () => this.rebuild());
      $('#tl-seconds').addEventListener('change', () => this.updateMeta());
      $('#tl-res').addEventListener('change', () => this.updateMeta());
      const rib = $('#ribbon-full');
      const seek = (e) => {
        const r = rib.getBoundingClientRect();
        this.head = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * this.tl.total;
        this.render();
      };
      rib.addEventListener('pointerdown', (e) => { this.pause(); rib.setPointerCapture(e.pointerId); seek(e); rib.onpointermove = seek; });
      rib.addEventListener('pointerup', () => (rib.onpointermove = null));
      new ResizeObserver(() => this.render()).observe($('#tl-stage'));
    },

    open() {
      if (!editor.engine) return;
      $('#timelapse').hidden = false;
      const total = TL.timelapse.build(editor.engine.events).total;
      // 既定の長さ：作業時間に応じて 15〜60 秒
      $('#tl-seconds').value = Math.round(Math.min(60, Math.max(15, total / 1000 / 40)));
      this.head = Infinity; // 最後の場面（できあがった絵）から見せる
      this.rebuild();
      $('#tl-play').focus();
    },

    close() {
      this.pause();
      this.abort?.abort();
      $('#timelapse').hidden = true;
      editor.view.redraw();
    },

    rebuild() {
      const mode = $('#tl-mode').value, crop = $('#tl-crop').value, e = editor.engine;
      // 画面全体：道具欄・ズーム・試し書きも含めて、描いていたときの画面を描き直す
      this.screen = crop === 'screen';
      // 切り替えても同じ場面のままにする：いまの位置を実際に描いていた時刻に直し、新しい時間軸でその時刻の位置へ。
      // 画面全体では画面の様子の記録も時間軸に入り、手が止まっていた時間の詰め方が変わるので、位置をそのまま使うとずれる
      const old = this.tl, atEnd = !old || this.head >= old.total, real = old && !atEnd ? TL.timelapse.realAt(old, this.head) : null;
      this.tl = TL.timelapse.build(editor.engine.events, { mode, screen: this.screen });
      if (real != null) this.head = TL.timelapse.timeAt(this.tl, real);
      this.renderer = new TL.timelapse.Renderer(this.tl, { done: e });
      if (this.screen) {
        this.script = new TL.screen.Script(this.tl, { engine: e, doc: editor.doc, geo: TL.screen.measure() });
        this.painter = new TL.screen.Painter(this.script);
        this.rect = { x: 0, y: 0, w: this.script.W, h: this.script.H };
      } else this.rect = crop === 'content' ? TL.timelapse.contentRect(this.tl, e.width, e.height) : { x: 0, y: 0, w: e.width, h: e.height };
      this.head = atEnd ? this.tl.total : Math.min(this.head, this.tl.total);
      this.updateMeta();
      this.render();
    },

    outputSize() {
      const res = $('#tl-res').value;
      if (this.screen) { // 画面は文字が読めるよう、短い辺を解像度に合わせる。原寸は窓の大きさそのまま
        const k = res === 'source' ? window.devicePixelRatio || 1 : +res / Math.min(this.rect.w, this.rect.h);
        const w = Math.round((this.rect.w * k) / 2) * 2;
        return { w, h: Math.round((this.rect.h * k) / 2) * 2 };
      }
      let w = res === 'source' ? this.rect.w : +res;
      // 縦長の絵は高さ基準にする
      if (res !== 'source' && this.rect.h > this.rect.w) w = (+res * this.rect.w) / this.rect.h;
      w = Math.round(w / 2) * 2;
      return { w, h: Math.round((w * this.rect.h) / this.rect.w / 2) * 2 };
    },

    updateMeta() {
      const { w, h } = this.outputSize();
      const strokes = this.tl.items.reduce((a, i) => a + TL.marksIn(i.ev), 0);
      const undos = this.tl.items.filter((i) => i.ev.type === 'undo').length;
      $('#tl-meta').textContent = `作業時間 ${TL.timelapse.formatMs(TL.timelapse.workTime(editor.engine.events))}　${strokes}本の線${undos ? `・取り消し ${undos}回` : ''}　→　${$('#tl-seconds').value}秒の動画（${w}×${h}）`;
    },

    render() {
      if (!this.tl || $('#timelapse').hidden) return;
      const stage = $('#tl-stage'), c = $('#tl-canvas');
      const sr = stage.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const k = Math.min((sr.width - 48) / this.rect.w, (sr.height - 48) / this.rect.h);
      const cw = Math.max(1, Math.round(this.rect.w * k)), ch = Math.max(1, Math.round(this.rect.h * k));
      c.style.width = `${cw}px`; c.style.height = `${ch}px`;
      if (c.width !== Math.round(cw * dpr)) { c.width = Math.round(cw * dpr); c.height = Math.round(ch * dpr); }
      // 線の多い作品で前に戻すと、最初から描き直すので時間がかかる。固まらないよう少しずつ描き、
      // 間に合わないあいだは前の画を残しておく（拡大した絵の描き直しも同じ）
      const deadline = performance.now() + 25;
      let incomplete;
      if (this.screen) incomplete = this.painter.frame(c, this.head, this.renderer, { deadline });
      else if ((incomplete = !this.renderer.seek(this.head, deadline)) === false) this.renderer.draw(c, this.rect);
      if (incomplete && !this.playing && !this.again) {
        this.again = requestAnimationFrame(() => { this.again = 0; this.render(); });
      }
      TL.timelapse.drawRibbon($('#ribbon-full'), this.tl, { playhead: this.head });
      const secs = +$('#tl-seconds').value || 30;
      $('#tl-time').textContent = `${(this.head / Math.max(1, this.tl.total) * secs).toFixed(1)} / ${secs}秒`;
    },

    togglePlay() { this.playing ? this.pause() : this.play(); },
    play() {
      if (this.head >= this.tl.total) this.head = 0;
      this.playing = true;
      $('#tl-play').textContent = '一時停止';
      let last = performance.now();
      const step = (now) => {
        if (!this.playing) return;
        const secs = +$('#tl-seconds').value || 30;
        this.head = Math.min(this.tl.total, this.head + ((now - last) / 1000) * (this.tl.total / secs));
        last = now;
        this.render();
        if (this.head >= this.tl.total) { this.pause(); return; }
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    },
    pause() {
      this.playing = false;
      $('#tl-play').textContent = '再生';
    },

    async export() {
      this.pause();
      const { w, h } = this.outputSize();
      const secs = Math.max(3, Math.min(600, +$('#tl-seconds').value || 30));
      let frame = null;
      if (this.screen) { // 見本の再生とは別に、最初から描き進める
        const r = new TL.timelapse.Renderer(this.tl), painter = new TL.screen.Painter(this.script);
        frame = (out, T) => painter.frame(out, T, r);
      }
      const prog = $('#tl-progress');
      const name = editor.doc.name; // 書き出しの途中で作品を閉じることもあるので、先に控える
      $('#tl-export').hidden = true; $('#tl-exporting').hidden = false;
      this.abort = new AbortController();
      try {
        const res = await TL.timelapse.exportVideo(this.tl, {
          rect: this.rect, width: w, height: h, frame, seconds: secs, fps: 30, hold: 2.5, signal: this.abort.signal,
          onProgress: (p) => { prog.value = p; $('#tl-progress-label').textContent = `${Math.round(p * 100)}%`; },
        });
        TL.fileio.download(res.blob, `${TL.fileio.safeName(name)}_timelapse.${res.ext}`);
        notify(res.ext === 'mp4' ? 'MP4を書き出しました。' : 'このブラウザはMP4に対応していないため、WebMで書き出しました。', 5000);
      } catch (e) {
        if (e.name !== 'AbortError') { console.error(e); notify(`書き出せませんでした：${e.message}`, 8000); }
        else notify('書き出しを中止しました。');
      } finally {
        $('#tl-export').hidden = false; $('#tl-exporting').hidden = true;
        this.abort = null;
        this.render();
      }
    },
  };

  // ---------------------------------------------------------------- 起動
  // 画面のキーの書き方は Mac の表記で書いてある。Mac 以外（Windows など）では、そのキーボードにあるキーの名前に置き換える
  const IS_MAC = navigator.userAgentData?.platform === 'macOS' || /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const KEY_NAMES = [['⇧⌘Z', 'Ctrl+Shift+Z'], ['⌘+ ⌘-', 'Ctrl+プラス / Ctrl+マイナス'], ['⌘+）', 'Ctrl+プラス）'], ['⌘-）', 'Ctrl+マイナス）'], ['⌘を', 'Ctrl を'], ['⌘', 'Ctrl+'], ['Option', 'Alt']];
  const keyNames = (s) => KEY_NAMES.reduce((t, [a, b]) => t.split(a).join(b), s);
  function localizeKeys(root = document.body) {
    if (IS_MAC) return;
    for (const el of root.querySelectorAll('[title]')) if (/⌘|Option/.test(el.title)) el.title = keyNames(el.title);
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) if (/⌘|Option/.test(n.nodeValue)) n.nodeValue = keyNames(n.nodeValue);
  }

  async function boot() {
    localizeKeys();
    editor.init();
    timelapse.init();
    $('#btn-new').onclick = () => newDocDialog();
    const help = $('#dlg-help');
    for (const b of document.querySelectorAll('.help-btn')) b.onclick = () => {
      help.showModal();
      help.scrollTop = 0; // いちばん下の「閉じる」に移動して先頭が隠れるので、先頭から見せる
    };
    help.addEventListener('click', (e) => { // 外側（暗いところ）を押しても閉じる
      const r = help.getBoundingClientRect();
      if (e.target === help && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) help.close();
    });
    $('#btn-import').onclick = () => $('#file-import').click();
    $('#file-import').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importProjectFile(f); });
    $('#new-cancel').onclick = () => $('#dlg-new').close();
    $('#new-form').addEventListener('submit', async (e) => {
      if (e.submitter?.value !== 'create') return;
      const fd = new FormData(e.target);
      const p = PRESETS[+fd.get('size')], paper = PAPERS[+fd.get('paper')];
      const name = ($('#new-name').value || '').trim() || `${fmtDate(Date.now())}の絵`;
      const id = await createDoc(name, p.w(), p.h(), paper.color);
      editor.open(id);
    });
    window.addEventListener('beforeunload', () => { if (editor.doc) editor.saveMeta(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden && editor.doc) { editor.saveMeta(); editor.savePicture(); } });
    if (!window.indexedDB) { notify('このブラウザでは保存機能が使えません。', 10000); return; }
    await TL.storage.open();
    // 容量が逼迫してもブラウザに記録を消されないよう、永続化を求める
    navigator.storage?.persist?.().catch(() => {});
    const last = openDocFromUrl();
    if (last && await TL.storage.getDoc(last)) await editor.open(last);
    else gallery.show();
  }
  TL.app = { editor, timelapse, gallery };
  boot();
})();
