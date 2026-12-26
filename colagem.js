/* Mídia ADSP — ajustar a foto DENTRO da moldura com os dedos (2026-12-20)
   Pedido do Manoel: nas colagens, manipular a imagem de dentro com os
   dedos porque algumas fotos ficam cortadas.
   Modo de ajuste: toque duas vezes numa moldura com foto (ou botão
   "✎ Ajustar foto" com a moldura selecionada) → arrastar com um dedo
   move a foto interna, pinça dá zoom, sem mover a moldura e sem rolar
   a página. Grava nos mesmos campos que os sliders do painel já usam
   (photoZoom/photoOx/photoOy), então vale igual no preview, no PNG,
   no vídeo exportado e no modelo salvo. Fora do modo, nada muda:
   arrastar a moldura move a moldura, deslizar no fundo rola a página. */
(function () {
  'use strict';
  var MIN_ZOOM = 1;   /* 1 = foto cobrindo a moldura (sem buraco) */
  var MAX_ZOOM = 3;   /* mesmo teto do slider "Zoom da foto" */

  var css = [
    '#adsp-frame-overlay{position:absolute;z-index:96;touch-action:none;cursor:grab;border:3px dashed #FFFFFF;box-sizing:border-box;transform-origin:center}',
    '#adsp-frame-overlay:active{cursor:grabbing}',
    '#adsp-frame-overlay .chip{position:absolute;top:6px;left:50%;transform:translateX(-50%);background:rgba(17,17,17,.9);color:#EDEDED;border:1px solid rgba(255,255,255,.6);border-radius:999px;padding:5px 10px;font:800 11px Archivo,system-ui,sans-serif;white-space:nowrap;pointer-events:none;max-width:96%;overflow:hidden;text-overflow:ellipsis}',
    '#adsp-frame-bar{position:fixed;left:12px;right:12px;bottom:calc(78px + env(safe-area-inset-bottom,0px));z-index:82;padding:10px 12px;border:1px solid rgba(255,255,255,.55);border-radius:16px;background:rgba(17,17,17,.96);color:#FFFFFF;font:600 13px Archivo,system-ui,sans-serif;box-shadow:0 14px 34px rgba(0,0,0,.55)}',
    '#adsp-frame-bar .row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}',
    '#adsp-frame-bar .info{flex:1;min-width:150px;line-height:1.4;color:#B5B5B5}',
    '#adsp-frame-bar .info b{color:#FFFFFF}',
    '#adsp-frame-bar button{border:0;border-radius:999px;padding:9px 14px;min-height:38px;font-weight:800;cursor:pointer;background:#FFFFFF;color:#111111;font-size:13px;font-family:inherit}',
    '#adsp-frame-bar button.ghost{background:transparent;color:#EDEDED;border:1px solid rgba(255,255,255,.55)}',
    '#adsp-frame-bar label.zoom{display:flex;align-items:center;gap:6px;color:#B5B5B5;font-size:12px}',
    '#adsp-frame-bar input[type=range]{width:90px;accent-color:#FFFFFF}',
    '#adsp-frame-chip{position:fixed;left:14px;bottom:calc(84px + env(safe-area-inset-bottom,0px));z-index:71;display:none;border:1px solid rgba(255,255,255,.65);border-radius:999px;padding:14px 18px;background:#111111;color:#EDEDED;font:800 14px Archivo,system-ui,sans-serif;box-shadow:0 12px 30px rgba(0,0,0,.55);cursor:pointer}',
    '#adsp-frame-chip:active{transform:scale(.96)}',
    /* no modo de ajuste, o botão do vídeo sobe pra não ficar sob a barra */
    'body.adsp-frame-editing #adsp-video-fab{bottom:calc(232px + env(safe-area-inset-bottom,0px))}',
    'body.adsp-frame-editing #adsp-top-btn{bottom:296px}'
  ].join('');
  var style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);

  var editingId = null;
  var transform = { zoom: 1, ox: 0, oy: 0 };
  var overlay = null, bar = null, chipBtn = null;
  var pointers = {};
  var lastDist = 0, lastMid = null;
  var gestureBegan = false;
  var hintShown = false;

  function editor() { return window.__ADSP_EDITOR__ || null; }
  function canvasEl() { return document.querySelector('#root [role="application"]'); }
  function docEl(id) {
    var ed = editor();
    if (!ed || !ed.doc || !Array.isArray(ed.doc.elements)) return null;
    for (var i = 0; i < ed.doc.elements.length; i++) {
      if (ed.doc.elements[i].id === id) return ed.doc.elements[i];
    }
    return null;
  }
  function hasFrameVideo(id) {
    return !!(window.__ADSP_FRAME_VIDEOS__ && window.__ADSP_FRAME_VIDEOS__[id]);
  }
  function isPhotoFrame(el) {
    return !!el && el.kind === 'photo' && (!!el.url || hasFrameVideo(el.id));
  }
  function frameImg(id) {
    var video = document.querySelector('#root [data-el="' + id + '"] .adsp-frame-video');
    if (video) return video;
    var node = document.querySelector('#root [data-el="' + id + '"] img');
    return node || null;
  }
  function mediaSize(node) {
    if (!node) return null;
    var w = node.naturalWidth || node.videoWidth || 0;
    var h = node.naturalHeight || node.videoHeight || 0;
    return w && h ? { w: w, h: h } : null;
  }

  /* ---------- trava: a foto sempre cobre a moldura ---------- */
  function clampTransform() {
    transform.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, transform.zoom || 1));
    var img = editingId ? frameImg(editingId) : null;
    var size = mediaSize(img);
    if (!overlay || !overlay.clientWidth || !size) {
      transform.ox = Math.min(100, Math.max(-100, transform.ox || 0));
      transform.oy = Math.min(100, Math.max(-100, transform.oy || 0));
      return;
    }
    var fw = overlay.clientWidth, fh = overlay.clientHeight;
    var cover = Math.max(fw / size.w, fh / size.h);
    var dw = size.w * cover * transform.zoom;
    var dh = size.h * cover * transform.zoom;
    var maxOx = Math.max(0, (dw - fw) / 2) / fw * 100;
    var maxOy = Math.max(0, (dh - fh) / 2) / fh * 100;
    transform.ox = Math.min(maxOx, Math.max(-maxOx, transform.ox || 0));
    transform.oy = Math.min(maxOy, Math.max(-maxOy, transform.oy || 0));
  }
  function applyTransform() {
    clampTransform();
    var ed = editor();
    if (ed && editingId) {
      ed.update(editingId, {
        photoZoom: Math.round(transform.zoom * 1000) / 1000,
        photoOx: Math.round(transform.ox * 10) / 10,
        photoOy: Math.round(transform.oy * 10) / 10
      }, false);
    }
    var slider = bar && bar.querySelector('#af-zoom');
    if (slider && Math.abs(parseFloat(slider.value) - transform.zoom) > 0.005) {
      slider.value = String(transform.zoom);
    }
  }
  function beginGesture() {
    if (gestureBegan) return;
    gestureBegan = true;
    var ed = editor();
    if (ed && ed.begin) ed.begin(); /* snapshot p/ desfazer */
  }
  function endGesture() {
    if (!gestureBegan) return;
    gestureBegan = false;
    var ed = editor();
    if (ed && ed.end) ed.end(); /* fecha um passo de desfazer */
  }

  /* ---------- overlay sobre a moldura ---------- */
  function radiusFor(el) {
    /* mesma forma da moldura (molduras.js): raio ou recorte poligonal */
    if (window.__ADSP_FRAME__ && window.__ADSP_FRAME__.previewStyle) {
      var st = window.__ADSP_FRAME__.previewStyle(el);
      return st.borderRadius || '0';
    }
    if (el.frame === 'sharp') return '0';
    if (el.frame === 'arch') return '999px 999px 8px 8px';
    if (el.frame === 'asym') return '28px 4px 28px 4px';
    return '12px';
  }
  function layoutOverlay() {
    var el = editingId ? docEl(editingId) : null;
    var c = canvasEl();
    if (!el || !c || !overlay) return false;
    if (overlay.parentNode !== c) c.appendChild(overlay);
    overlay.style.left = (el.x / 1080 * 100) + '%';
    overlay.style.top = (el.y / 1920 * 100) + '%';
    overlay.style.width = (el.w / 1080 * 100) + '%';
    overlay.style.aspectRatio = String(1 / Math.max(el.aspect || 1, 0.05));
    overlay.style.transform = 'translate(-50%, -50%) rotate(' + (el.rotation || 0) + 'deg)';
    /* tracejado acompanha os cantos; sem clip pra não cortar o chip */
    overlay.style.borderRadius = radiusFor(el);
    return true;
  }
  function buildBar() {
    if (bar) return bar;
    bar = document.createElement('div');
    bar.id = 'adsp-frame-bar';
    bar.innerHTML =
      '<div class="row">' +
      '<span class="info"><b>Ajustando a foto/vídeo na moldura:</b> arrasta com um dedo pra mover, pinça pra zoom. A moldura fica parada.</span>' +
      '<label class="zoom">Zoom <input type="range" id="af-zoom" min="1" max="3" step="0.01" value="1" aria-label="Zoom da foto na moldura"></label>' +
      '<button type="button" class="ghost" id="af-center">Centralizar</button>' +
      '<button type="button" class="ghost" id="af-fill">Preencher</button>' +
      '<button type="button" id="af-done">✓ Concluir</button>' +
      '</div>';
    bar.querySelector('#af-zoom').addEventListener('input', function (e) {
      beginGesture();
      transform.zoom = parseFloat(e.target.value) || 1;
      applyTransform();
    });
    bar.querySelector('#af-zoom').addEventListener('change', endGesture);
    bar.querySelector('#af-center').onclick = function () {
      beginGesture();
      transform.ox = 0; transform.oy = 0;
      applyTransform();
      endGesture();
    };
    bar.querySelector('#af-fill').onclick = function () {
      beginGesture();
      transform.zoom = 1; transform.ox = 0; transform.oy = 0;
      applyTransform();
      endGesture();
    };
    bar.querySelector('#af-done').onclick = function () { exitEdit(); };
    return bar;
  }
  function enterEdit(id) {
    var el = docEl(id);
    if (!isPhotoFrame(el)) return;
    if (document.getElementById('adsp-video-edit-overlay')) {
      var ed0 = editor();
      if (ed0 && ed0.toast) ed0.toast('Conclui a edição do vídeo primeiro, depois ajusta a foto da moldura.', 'erro');
      return;
    }
    if (editingId === id) return;
    exitEdit(true);
    editingId = id;
    transform = {
      zoom: el.photoZoom || 1,
      ox: el.photoOx || 0,
      oy: el.photoOy || 0
    };
    var ed = editor();
    if (ed && ed.select) ed.select(id);
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'adsp-frame-overlay';
      overlay.setAttribute('aria-label', 'Ajustar foto dentro da moldura: arrastar move, pinça dá zoom');
      overlay.innerHTML = '<span class="chip">✎ Arrasta a foto/vídeo · pinça pra zoom</span>';
      attachGestures(overlay);
    }
    document.body.appendChild(buildBar());
    document.body.classList.add('adsp-frame-editing');
    layoutOverlay();
    clampTransform();
    var slider = bar.querySelector('#af-zoom');
    if (slider) slider.value = String(transform.zoom);
    var c = canvasEl();
    if (c) {
      var r = c.getBoundingClientRect();
      if (r.bottom < 80 || r.top > window.innerHeight - 80) {
        c.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
    syncChip();
  }
  function exitEdit(silent) {
    if (!editingId && !overlay) { syncChip(); return; }
    endGesture();
    editingId = null;
    pointers = {}; lastDist = 0; lastMid = null;
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    if (bar && bar.parentNode) bar.parentNode.removeChild(bar);
    document.body.classList.remove('adsp-frame-editing');
    if (!silent) {
      var ed = editor();
      if (ed && ed.toast) ed.toast('Enquadramento ajustado na moldura. Vale no PNG e no vídeo exportado.');
    }
    syncChip();
  }

  /* ---------- gestos dentro da moldura ---------- */
  function attachGestures(el) {
    function pts() { return Object.keys(pointers).map(function (k) { return pointers[k]; }); }
    el.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      e.stopPropagation();
      try { el.setPointerCapture(e.pointerId); } catch (err) {}
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      var p = pts();
      if (p.length === 2) {
        lastDist = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
        lastMid = { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 };
      } else {
        lastMid = { x: e.clientX, y: e.clientY };
      }
      beginGesture();
    });
    el.addEventListener('pointermove', function (e) {
      if (!pointers[e.pointerId]) return;
      e.preventDefault();
      e.stopPropagation();
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      if (!overlay || !overlay.clientWidth) return;
      var p = pts();
      var mid = p.length === 2
        ? { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 }
        : { x: e.clientX, y: e.clientY };
      if (p.length === 2 && lastDist > 0) {
        var dist = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
        if (dist > 0) transform.zoom = transform.zoom * (dist / lastDist);
        lastDist = dist;
      }
      if (lastMid) {
        /* delta da tela → eixo da moldura (respeita a rotação dela) */
        var dx = mid.x - lastMid.x, dy = mid.y - lastMid.y;
        var frame = docEl(editingId);
        var rot = -((frame && frame.rotation) || 0) * Math.PI / 180;
        var lx = dx * Math.cos(rot) - dy * Math.sin(rot);
        var ly = dx * Math.sin(rot) + dy * Math.cos(rot);
        transform.ox += lx / overlay.clientWidth * 100;
        transform.oy += ly / overlay.clientHeight * 100;
      }
      lastMid = mid;
      applyTransform();
    });
    function end(e) {
      if (!pointers[e.pointerId]) return;
      delete pointers[e.pointerId];
      var p = pts();
      lastDist = 0;
      lastMid = p.length ? { x: p[0].x, y: p[0].y } : null;
      if (!p.length) endGesture();
    }
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('wheel', function (e) {
      e.preventDefault();
      e.stopPropagation();
      beginGesture();
      transform.zoom = transform.zoom * (e.deltaY < 0 ? 1.06 : 0.94);
      applyTransform();
      clearTimeout(el._wheelT);
      el._wheelT = setTimeout(endGesture, 350);
    }, { passive: false });
  }

  /* ---------- entrada: toque duplo na moldura ---------- */
  var lastTap = null;
  var downPointers = {};
  document.addEventListener('pointerdown', function (e) {
    var singleTouch = Object.keys(downPointers).length === 0;
    downPointers[e.pointerId] = true;
    if (editingId || !singleTouch || !e.isPrimary) { lastTap = null; return; }
    var node = e.target && e.target.closest ? e.target.closest('[data-el]') : null;
    var c = canvasEl();
    if (!node || !c || !c.contains(node)) { lastTap = null; return; }
    var id = node.getAttribute('data-el');
    if (!isPhotoFrame(docEl(id))) { lastTap = null; return; }
    var now = Date.now();
    if (lastTap && lastTap.id === id && now - lastTap.t < 420 &&
        Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 48) {
      lastTap = null;
      e.preventDefault();
      e.stopPropagation();
      enterEdit(id);
    } else {
      lastTap = { id: id, t: now, x: e.clientX, y: e.clientY };
    }
  }, true);
  function clearDown(e) { delete downPointers[e.pointerId]; }
  document.addEventListener('pointerup', clearDown, true);
  document.addEventListener('pointercancel', clearDown, true);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && editingId) exitEdit();
  });

  /* ---------- entrada: botão com a moldura selecionada ---------- */
  chipBtn = document.createElement('button');
  chipBtn.id = 'adsp-frame-chip';
  chipBtn.type = 'button';
  chipBtn.textContent = '✎ Ajustar foto/vídeo';
  chipBtn.setAttribute('aria-label', 'Ajustar a foto dentro da moldura com os dedos');
  chipBtn.onclick = function () {
    var ed = editor();
    if (ed && ed.selectedId) enterEdit(ed.selectedId);
  };
  document.body.appendChild(chipBtn);

  function syncChip() {
    var ed = editor();
    var sel = ed && ed.selectedId ? docEl(ed.selectedId) : null;
    var show = !editingId && !!canvasEl() && isPhotoFrame(sel);
    chipBtn.style.display = show ? 'block' : 'none';
    if (show && !hintShown) {
      hintShown = true;
      if (ed.toast) {
        ed.toast('Moldura de foto/vídeo: toca duas vezes nela (ou em ✎ Ajustar foto/vídeo) e move a imagem de dentro com os dedos.');
      }
    }
  }

  /* mantém overlay/chip em sincronia com o editor (React re-renderiza) */
  function sync() {
    if (editingId) {
      var el = docEl(editingId);
      var ed = editor();
      if (!isPhotoFrame(el) || !canvasEl() ||
          (ed && ed.selectedId && ed.selectedId !== editingId)) {
        exitEdit(true);
      } else {
        layoutOverlay();
        /* se o ajuste mudou pelos sliders do painel, acompanha */
        if (!Object.keys(pointers).length && !gestureBegan) {
          transform.zoom = el.photoZoom || 1;
          transform.ox = el.photoOx || 0;
          transform.oy = el.photoOy || 0;
          var slider = bar && bar.querySelector('#af-zoom');
          if (slider && document.activeElement !== slider) slider.value = String(transform.zoom);
        }
      }
    }
    syncChip();
  }
  var observer = new MutationObserver(sync);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  setInterval(sync, 500);
  sync();

  /* API mínima (teste/manutenção) — MESCLA com a geometria de
     molduras.js (previewStyle/path/border/...); sobrescrever aqui
     derrubava a aba Modelos (bug v15, corrigido na v16). */
  window.__ADSP_FRAME__ = Object.assign(window.__ADSP_FRAME__ || {}, {
    edit: enterEdit,
    done: function () { exitEdit(); },
    isEditing: function () { return !!editingId; },
    editingId: function () { return editingId; },
    transform: function () { return { zoom: transform.zoom, ox: transform.ox, oy: transform.oy }; }
  });
})();
