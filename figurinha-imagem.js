/* Mídia ADSP — transformar imagem em figurinha (2026-12-22, cache v21).
   Pedido do Manoel: imagem vira figurinha reutilizável. Três caminhos no
   aparelho: remover o fundo automaticamente (preenchimento a partir das
   bordas pela cor de fundo — funciona bem com fundo liso/contraste),
   recorte manual (círculo/arredondado/quadrado, arrastar + zoom) ou a
   imagem original. Contorno opcional (branco/preto fosco) e nome.
   O resultado PNG volta p/ o editor (Vr), que salva na biblioteca
   compartilhada e adiciona ao story como qualquer figurinha.
   Limite honesto: não é recorte por IA — fundo muito parecido com o
   objeto pode vazar; o recorte manual cobre esse caso. */
(function () {
  'use strict';
  var MAX = 1024;

  var css = [
    '#adsp-imgst{position:fixed;inset:0;z-index:120;display:none;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.72)}',
    '#adsp-imgst .sheet{width:100%;max-width:520px;max-height:94dvh;overflow:auto;padding:16px;border:1px solid rgba(255,255,255,.35);border-radius:20px 20px 0 0;background:#161616;color:#FFFFFF;font:600 13px Archivo,system-ui,sans-serif;box-shadow:0 -18px 44px rgba(0,0,0,.65)}',
    '#adsp-imgst h3{margin:0 0 4px;font-size:16px}',
    '#adsp-imgst .note{color:#B5B5B5;line-height:1.5;font-size:12px;margin:4px 0 10px}',
    '#adsp-imgst .stage{position:relative;border-radius:16px;overflow:hidden;border:1px solid rgba(255,255,255,.25);background:repeating-conic-gradient(#2A2A2A 0% 25%,#1E1E1E 0% 50%) 0 0/24px 24px;touch-action:none}',
    '#adsp-imgst canvas{display:block;width:100%;height:auto}',
    '#adsp-imgst .row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:10px 0}',
    '#adsp-imgst button{border:0;border-radius:999px;padding:10px 14px;min-height:42px;font-weight:800;cursor:pointer;background:#FFFFFF;color:#111111;font-size:13px;font-family:inherit}',
    '#adsp-imgst button.ghost{background:transparent;color:#EDEDED;border:1px solid rgba(255,255,255,.45)}',
    '#adsp-imgst button.on{background:#EDEDED;outline:2px solid #FFFFFF}',
    '#adsp-imgst label{display:flex;align-items:center;gap:6px;color:#B5B5B5;font-size:12px}',
    '#adsp-imgst input[type=range]{width:120px;accent-color:#FFFFFF}',
    '#adsp-imgst input[type=text]{flex:1;min-width:160px;background:#111111;color:#FFFFFF;border:1px solid rgba(255,255,255,.35);border-radius:12px;padding:11px 12px;font:700 14px Archivo,system-ui,sans-serif}',
    '#adsp-imgst .save{width:100%;margin-top:6px;padding:14px;font-size:15px}'
  ].join('');
  var st = document.createElement('style'); st.textContent = css;
  (document.head || document.documentElement).appendChild(st);

  var root = document.createElement('div');
  root.id = 'adsp-imgst'; root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Transformar imagem em figurinha');
  root.innerHTML =
    '<div class="sheet">' +
    '<h3>Transformar em figurinha</h3>' +
    '<p class="note">Remover fundo funciona melhor com fundo liso ou bem diferente do objeto. Se vazar, usa o recorte manual.</p>' +
    '<div class="stage"><canvas id="is-canvas"></canvas></div>' +
    '<div class="row" id="is-modes">' +
    '<button type="button" data-mode="auto">Remover fundo</button>' +
    '<button type="button" data-mode="manual" class="ghost">Recorte manual</button>' +
    '<button type="button" data-mode="original" class="ghost">Original</button></div>' +
    '<div class="row" id="is-auto-ctl"><label>Força do recorte <input id="is-tol" type="range" min="10" max="120" value="48"></label></div>' +
    '<div class="row" id="is-manual-ctl" style="display:none">' +
    '<button type="button" data-shape="circle" class="ghost">Círculo</button>' +
    '<button type="button" data-shape="rounded" class="ghost">Arredondado</button>' +
    '<button type="button" data-shape="square" class="ghost">Quadrado</button>' +
    '<label>Zoom <input id="is-zoom" type="range" min="50" max="300" value="100"></label>' +
    '<span class="note">Arrasta a imagem pra enquadrar.</span></div>' +
    '<div class="row" id="is-outline">' +
    '<span class="note" style="margin:0">Contorno:</span>' +
    '<button type="button" data-out="none" class="ghost">Sem</button>' +
    '<button type="button" data-out="#FFFFFF" class="ghost">Branco</button>' +
    '<button type="button" data-out="#161616" class="ghost">Preto fosco</button>' +
    '<label>Espessura <input id="is-outw" type="range" min="2" max="28" value="12"></label></div>' +
    '<div class="row"><input id="is-name" type="text" maxlength="60" placeholder="Nome da figurinha"></div>' +
    '<button type="button" id="is-save" class="save">Salvar figurinha e usar no story</button>' +
    '<div class="row"><button type="button" id="is-cancel" class="ghost" style="flex:1">Cancelar</button></div>' +
    '</div>';
  document.body.appendChild(root);

  var canvas = root.querySelector('#is-canvas');
  var ctx = canvas.getContext('2d'); if (!ctx) return;
  var state = null; /* {img,w,h,mode,shape,zoom,ox,oy,tol,outline,outW,resolve} */

  function loadImage(file) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); res(img); };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('img')); };
      img.src = url;
    });
  }

  /* remove fundo: BFS a partir das bordas pela distância à cor de fundo */
  function removeBackground(src, tol) {
    var w = src.width, h = src.height;
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    var x = c.getContext('2d'); x.drawImage(src, 0, 0);
    var data = x.getImageData(0, 0, w, h), px = data.data;
    /* cor de fundo = média dos cantos */
    var corners = [[2, 2], [w - 3, 2], [2, h - 3], [w - 3, h - 3]], bg = [0, 0, 0], n = 0;
    corners.forEach(function (p) {
      var i = (p[1] * w + p[0]) * 4;
      if (px[i + 3] > 10) { bg[0] += px[i]; bg[1] += px[i + 1]; bg[2] += px[i + 2]; n++; }
    });
    if (!n) return c; /* já transparente */
    bg = bg.map(function (v) { return v / n; });
    var dist = new Float32Array(w * h);
    for (var i = 0; i < w * h; i++) {
      var dr = px[i * 4] - bg[0], dg = px[i * 4 + 1] - bg[1], db = px[i * 4 + 2] - bg[2];
      dist[i] = Math.sqrt(dr * dr + dg * dg + db * db);
    }
    var seen = new Uint8Array(w * h), stack = [];
    function push(i) { if (!seen[i] && dist[i] <= tol + 30) { seen[i] = 1; stack.push(i); } }
    for (var bx = 0; bx < w; bx++) { push(bx); push((h - 1) * w + bx); }
    for (var by = 0; by < h; by++) { push(by * w); push(by * w + w - 1); }
    while (stack.length) {
      var cur = stack.pop(), cx = cur % w, cy = (cur / w) | 0;
      if (dist[cur] <= tol) px[cur * 4 + 3] = 0;
      else px[cur * 4 + 3] = Math.round(px[cur * 4 + 3] * (dist[cur] - tol) / 30);
      if (cx > 0) push(cur - 1);
      if (cx < w - 1) push(cur + 1);
      if (cy > 0) push(cur - w);
      if (cy < h - 1) push(cur + w);
    }
    x.putImageData(data, 0, 0);
    return trim(c);
  }

  function trim(c) {
    var w = c.width, h = c.height;
    var data = c.getContext('2d').getImageData(0, 0, w, h).data;
    var minX = w, minY = h, maxX = -1, maxY = -1;
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 12) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
    if (maxX < 0) return c;
    var pad = 8;
    minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
    maxX = Math.min(w - 1, maxX + pad); maxY = Math.min(h - 1, maxY + pad);
    var out = document.createElement('canvas');
    out.width = maxX - minX + 1; out.height = maxY - minY + 1;
    out.getContext('2d').drawImage(c, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
    return out;
  }

  function manualCrop() {
    var S = 880, c = document.createElement('canvas'); c.width = S; c.height = S;
    var x = c.getContext('2d');
    x.beginPath();
    if (state.shape === 'circle') x.arc(S / 2, S / 2, S / 2 - 6, 0, Math.PI * 2);
    else if (state.shape === 'rounded') x.roundRect(6, 6, S - 12, S - 12, 150);
    else x.rect(6, 6, S - 12, S - 12);
    x.clip();
    var scale = Math.max(S / state.w, S / state.h) * (state.zoom / 100);
    var dw = state.w * scale, dh = state.h * scale;
    x.drawImage(state.img, (S - dw) / 2 + state.ox, (S - dh) / 2 + state.oy, dw, dh);
    return c;
  }

  function withOutline(src, color, width) {
    if (!color || width <= 0) return src;
    var pad = width + 4;
    var sil = document.createElement('canvas'); sil.width = src.width; sil.height = src.height;
    var sx = sil.getContext('2d'); sx.drawImage(src, 0, 0);
    sx.globalCompositeOperation = 'source-in'; sx.fillStyle = color;
    sx.fillRect(0, 0, sil.width, sil.height);
    var out = document.createElement('canvas');
    out.width = src.width + pad * 2; out.height = src.height + pad * 2;
    var x = out.getContext('2d');
    var steps = 36;
    for (var i = 0; i < steps; i++) {
      var a = (i / steps) * Math.PI * 2;
      x.drawImage(sil, pad + Math.cos(a) * width, pad + Math.sin(a) * width);
    }
    x.drawImage(src, pad, pad);
    return out;
  }

  function render() {
    if (!state) return;
    var base;
    if (state.mode === 'auto') {
      var src = document.createElement('canvas'); src.width = state.w; src.height = state.h;
      src.getContext('2d').drawImage(state.img, 0, 0, state.w, state.h);
      base = removeBackground(src, state.tol);
    } else if (state.mode === 'manual') base = manualCrop();
    else {
      base = document.createElement('canvas'); base.width = state.w; base.height = state.h;
      base.getContext('2d').drawImage(state.img, 0, 0, state.w, state.h);
    }
    state.result = withOutline(base, state.outline, state.outW);
    canvas.width = state.result.width; canvas.height = state.result.height;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(state.result, 0, 0);
  }

  function markOn(container, btn) {
    container.querySelectorAll('button').forEach(function (b) {
      b.classList.toggle('on', b === btn);
      b.classList.toggle('ghost', b !== btn);
    });
  }

  root.querySelector('#is-modes').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b || !state) return;
    state.mode = b.dataset.mode; markOn(this, b);
    root.querySelector('#is-auto-ctl').style.display = state.mode === 'auto' ? 'flex' : 'none';
    root.querySelector('#is-manual-ctl').style.display = state.mode === 'manual' ? 'flex' : 'none';
    render();
  });
  root.querySelector('#is-manual-ctl').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-shape]'); if (!b || !state) return;
    state.shape = b.dataset.shape;
    this.querySelectorAll('button[data-shape]').forEach(function (x) {
      x.classList.toggle('on', x === b); x.classList.toggle('ghost', x !== b);
    });
    render();
  });
  root.querySelector('#is-outline').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-out]'); if (!b || !state) return;
    state.outline = b.dataset.out === 'none' ? null : b.dataset.out;
    this.querySelectorAll('button[data-out]').forEach(function (x) {
      x.classList.toggle('on', x === b); x.classList.toggle('ghost', x !== b);
    });
    render();
  });
  root.querySelector('#is-tol').addEventListener('input', function () { if (state) { state.tol = +this.value; render(); } });
  root.querySelector('#is-zoom').addEventListener('input', function () { if (state) { state.zoom = +this.value; render(); } });
  root.querySelector('#is-outw').addEventListener('input', function () { if (state) { state.outW = +this.value; render(); } });

  /* arrastar p/ enquadrar no recorte manual */
  var drag = null;
  canvas.addEventListener('pointerdown', function (e) {
    if (!state || state.mode !== 'manual') return;
    drag = { x: e.clientX, y: e.clientY, ox: state.ox, oy: state.oy };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', function (e) {
    if (!drag || !state) return;
    var k = 880 / canvas.getBoundingClientRect().width;
    state.ox = drag.ox + (e.clientX - drag.x) * k;
    state.oy = drag.oy + (e.clientY - drag.y) * k;
    render();
  });
  canvas.addEventListener('pointerup', function () { drag = null; });

  function close(result) {
    root.style.display = 'none';
    var r = state && state.resolve; state = null;
    if (r) r(result);
  }
  root.querySelector('#is-cancel').onclick = function () { close(null); };
  root.querySelector('#is-save').onclick = function () {
    if (!state || !state.result) return;
    var name = root.querySelector('#is-name').value.trim() || 'Minha figurinha';
    var dataUrl = state.result.toDataURL('image/png');
    close({
      dataBase64: dataUrl.split(',')[1],
      aspect: state.result.height / Math.max(1, state.result.width),
      name: name
    });
  };

  window.__ADSP_IMG_STICKER__ = {
    process: function (file) {
      return loadImage(file).then(function (img) {
        var scale = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight));
        return new Promise(function (resolve) {
          state = {
            img: img,
            w: Math.max(1, Math.round(img.naturalWidth * scale)),
            h: Math.max(1, Math.round(img.naturalHeight * scale)),
            mode: 'auto', shape: 'circle', zoom: 100, ox: 0, oy: 0,
            tol: 48, outline: '#FFFFFF', outW: 12, resolve: resolve, result: null
          };
          root.querySelector('#is-name').value = (file.name || 'Minha figurinha').replace(/\.[^.]+$/, '');
          root.querySelector('#is-tol').value = 48;
          root.querySelector('#is-zoom').value = 100;
          root.querySelector('#is-outw').value = 12;
          markOn(root.querySelector('#is-modes'),
            root.querySelector('#is-modes button[data-mode="auto"]'));
          root.querySelector('#is-auto-ctl').style.display = 'flex';
          root.querySelector('#is-manual-ctl').style.display = 'none';
          root.querySelectorAll('#is-outline button[data-out]').forEach(function (x) {
            var on = x.dataset.out === '#FFFFFF';
            x.classList.toggle('on', on); x.classList.toggle('ghost', !on);
          });
          root.querySelectorAll('#is-manual-ctl button[data-shape]').forEach(function (x) {
            var on = x.dataset.shape === 'circle';
            x.classList.toggle('on', on); x.classList.toggle('ghost', !on);
          });
          root.style.display = 'flex';
          render();
        });
      });
    }
  };
})();
