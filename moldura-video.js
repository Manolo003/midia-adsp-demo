/* Mídia ADSP — vídeo dentro das molduras de colagem (2026-12-20)
   Pedido do Manoel: nas colagens, colocar vídeos também nas molduras e
   fazer foto + vídeo rodarem juntos na mesma colagem.
   Cada moldura de foto pode receber um vídeo do aparelho (misturado com
   fotos nas outras molduras); vários tocam ao mesmo tempo, mutados por
   padrão, com som de um deles se ele quiser. Ajuste igual ao da foto:
   toque duplo na moldura → arrastar posiciona, pinça dá zoom (colagem.js).
   Os vídeos ficam SÓ neste aparelho: não sobem pra biblioteca e não vão
   no modelo salvo (o documento do story não guarda vídeo nenhum). */
(function () {
  'use strict';
  var MAX_FRAME_VIDEOS = 4;   /* limite honesto p/ o aparelho aguentar */
  var MAX_MB = 250;

  var css = [
    '#adsp-frame-video-chip{position:fixed;left:14px;bottom:calc(148px + env(safe-area-inset-bottom,0px));z-index:71;display:none;border:0;border-radius:999px;padding:14px 18px;background:#FFFFFF;color:#111111;font:800 14px Archivo,system-ui,sans-serif;box-shadow:0 12px 30px rgba(0,0,0,.55);cursor:pointer}',
    '#adsp-frame-video-chip:active{transform:scale(.96)}',
    '#adsp-frame-video-bar{position:fixed;left:14px;bottom:calc(212px + env(safe-area-inset-bottom,0px));z-index:71;display:none;max-width:min(92vw,430px);padding:10px 12px;border:1px solid rgba(255,255,255,.55);border-radius:16px;background:rgba(17,17,17,.96);color:#FFFFFF;font:600 12px Archivo,system-ui,sans-serif;box-shadow:0 14px 34px rgba(0,0,0,.55)}',
    '#adsp-frame-video-bar .row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}',
    '#adsp-frame-video-bar button{border:0;border-radius:999px;padding:8px 12px;min-height:36px;font-weight:800;cursor:pointer;background:#FFFFFF;color:#111111;font-size:12px;font-family:inherit}',
    '#adsp-frame-video-bar button.ghost{background:transparent;color:#EDEDED;border:1px solid rgba(255,255,255,.55)}',
    '#adsp-frame-video-bar select{background:#161616;color:#FFFFFF;border:1px solid rgba(255,255,255,.55);border-radius:999px;padding:8px 10px;font:700 12px Archivo,system-ui,sans-serif;max-width:170px}',
    '#adsp-frame-video-bar .note{margin-top:7px;color:#B5B5B5;line-height:1.4}',
    '#adsp-frame-video-bar .note b{color:#FFFFFF}',
    /* no modo de ajuste da moldura, os controles saem da frente da barra */
    'body.adsp-frame-editing #adsp-frame-video-chip,body.adsp-frame-editing #adsp-frame-video-bar{display:none!important}'
  ].join('');
  var style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);

  /* registro lido pelo editor.js (PNG) e pelo video.js (exportação) */
  var registry = {};
  window.__ADSP_FRAME_VIDEOS__ = registry;
  var audioChoice = 'auto'; /* auto | none | bg | frame:<id> */
  /* aviso recolhível: some ao terminar de editar (✕ ou 8s sem mexer),
     reabre tocando no botão 🎬 Vídeo ou selecionando uma moldura */
  var barDismissed = false;
  var barTimer = null;
  var lastCount = 0;
  function armBarAutoHide() {
    clearTimeout(barTimer);
    barTimer = setTimeout(function () { barDismissed = true; syncUI(); }, 8000);
  }
  function showBar() { barDismissed = false; armBarAutoHide(); syncUI(); }
  window.__ADSP_FRAME_BAR_SHOW__ = showBar;
  var hintShown = false;

  function editor() { return window.__ADSP_EDITOR__ || null; }
  function canvasEl() { return document.querySelector('#root [role="application"]'); }
  function docElements() {
    var ed = editor();
    return ed && ed.doc && Array.isArray(ed.doc.elements) ? ed.doc.elements : [];
  }
  function docEl(id) {
    var els = docElements();
    for (var i = 0; i < els.length; i++) if (els[i].id === id) return els[i];
    return null;
  }
  function toast(msg, kind) {
    var ed = editor();
    if (ed && ed.toast) { ed.toast(msg, kind); return; }
    var t = document.getElementById('adsp-toast');
    if (t) { t.textContent = msg; t.style.opacity = '1'; }
  }
  function frameIdsInDocOrder() {
    return docElements().filter(function (el) { return registry[el.id]; })
      .map(function (el) { return el.id; });
  }
  function count() { return Object.keys(registry).length; }

  /* ---------- UI: botão + barra de controles ---------- */
  var chip = document.createElement('button');
  chip.id = 'adsp-frame-video-chip';
  chip.type = 'button';
  chip.setAttribute('aria-label', 'Colocar vídeo nesta moldura da colagem');
  document.body.appendChild(chip);

  var bar = document.createElement('div');
  bar.id = 'adsp-frame-video-bar';
  bar.innerHTML =
    '<div class="row">' +
    '<button type="button" id="afv-playall">⏸ Pausar todos</button>' +
    '<label>Som <select id="afv-sound" aria-label="Qual vídeo toca o som"></select></label>' +
    '<button type="button" class="ghost" id="afv-remove" style="display:none">Remover vídeo</button>' +
    '<button type="button" class="ghost" id="afv-close" aria-label="Fechar aviso dos vídeos">✕</button>' +
    '</div>' +
    '<div class="note" id="afv-note"></div>';
  document.body.appendChild(bar);

  var fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'video/*';
  fileInput.style.display = 'none';
  fileInput.setAttribute('aria-label', 'Enviar vídeo para a moldura');
  document.body.appendChild(fileInput);

  chip.onclick = function () {
    showBar();
    var ed = editor();
    if (!ed || !ed.selectedId) return;
    if (!registry[ed.selectedId] && count() >= MAX_FRAME_VIDEOS) {
      toast('Limite de ' + MAX_FRAME_VIDEOS + ' vídeos nas molduras ao mesmo tempo, pra o aparelho aguentar. Remove um pra colocar outro.', 'erro');
      return;
    }
    fileInput.click();
  };
  fileInput.onchange = function () {
    var f = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    var ed = editor();
    if (f && ed && ed.selectedId) setFrameVideo(ed.selectedId, f);
  };
  bar.querySelector('#afv-playall').onclick = function () {
    var ids = frameIdsInDocOrder();
    var anyPlaying = ids.some(function (id) { return !registry[id].el.paused; });
    ids.forEach(function (id) {
      if (anyPlaying) registry[id].el.pause();
      else registry[id].el.play().catch(function () {});
    });
    syncUI();
  };
  bar.querySelector('#afv-remove').onclick = function () {
    var ed = editor();
    if (ed && ed.selectedId && registry[ed.selectedId]) {
      removeFrameVideo(ed.selectedId);
      toast('Vídeo removido da moldura. A foto (se tinha) volta a aparecer.');
    }
  };
  bar.querySelector('#afv-close').onclick = function () {
    barDismissed = true;
    clearTimeout(barTimer);
    syncUI();
    toast('Aviso fechado. Toca no botão 🎬 Vídeo pra reabrir os controles da colagem.');
  };
  bar.addEventListener('pointerdown', armBarAutoHide);
  bar.querySelector('#afv-sound').onchange = function (e) {
    audioChoice = e.target.value;
    applyAudioChoice(true);
  };

  /* ---------- som: um vídeo por vez (ou o de fundo) ---------- */
  function chosenAudioEl() {
    if (audioChoice === 'none') return null;
    if (audioChoice === 'bg') return window.__ADSP_VIDEO_EL__ || null;
    if (audioChoice.indexOf('frame:') === 0) {
      var entry = registry[audioChoice.slice(6)];
      return entry ? entry.el : null;
    }
    /* auto: fundo se tiver, senão a primeira moldura com vídeo */
    if (window.__ADSP_VIDEO_EL__) return window.__ADSP_VIDEO_EL__;
    var ids = frameIdsInDocOrder();
    return ids.length ? registry[ids[0]].el : null;
  }
  window.__ADSP_CHOSEN_AUDIO_EL__ = chosenAudioEl;
  function applyAudioChoice(announce) {
    var chosen = chosenAudioEl();
    var route = window.__ADSP_AUDIO_ROUTE__;
    Object.keys(registry).forEach(function (id) {
      var el = registry[id].el;
      var isChosen = el === chosen;
      el.muted = !isChosen;
      if (route && route.setSpeaker) route.setSpeaker(el, isChosen ? 1 : 0);
      if (isChosen) el.play().catch(function () {});
    });
    var bg = window.__ADSP_VIDEO_EL__;
    if (bg && audioChoice !== 'auto') {
      bg.muted = bg !== chosen;
      if (route && route.setSpeaker) route.setSpeaker(bg, bg === chosen ? 1 : 0);
    }
    if (announce && chosen) {
      if (route && route.ensure) route.ensure(chosen);
      if (route && route.setSpeaker) route.setSpeaker(chosen, 1);
      chosen.muted = false;
      chosen.play().catch(function () {});
    }
    syncUI();
  }

  /* ---------- colocar / remover vídeo na moldura ---------- */
  function setFrameVideo(id, file) {
    var el = docEl(id);
    if (!el || el.kind !== 'photo') {
      toast('Seleciona uma moldura da colagem primeiro, depois toca em 🎬 Vídeo na moldura.', 'erro');
      return;
    }
    if (file.size > MAX_MB * 1024 * 1024) {
      toast('Vídeo muito pesado (' + Math.round(file.size / 1048576) + ' MB). Usa um de até ' + MAX_MB + ' MB.', 'erro');
      return;
    }
    if (!registry[id] && count() >= MAX_FRAME_VIDEOS) {
      toast('Limite de ' + MAX_FRAME_VIDEOS + ' vídeos nas molduras ao mesmo tempo, pra o aparelho aguentar.', 'erro');
      return;
    }
    removeFrameVideo(id, true);
    var url = URL.createObjectURL(file);
    var v = document.createElement('video');
    v.className = 'adsp-frame-video';
    v.dataset.frameId = id;
    v.src = url;
    v.loop = true;
    v.muted = true;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.preload = 'auto';
    v.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;pointer-events:none;max-width:none;';
    registry[id] = { el: v, url: url, name: file.name || 'Vídeo', duration: 0 };
    function storeDuration() {
      if (registry[id] && registry[id].el === v) {
        /* maior leitura, nunca a primeira: MP4 fragmentado reporta só o
           primeiro fragmento (~4s) e corrige depois (bug export 4s) */
        var d = window.__ADSP_BEST_DUR__ ? window.__ADSP_BEST_DUR__(v)
          : (isFinite(v.duration) && v.duration > 0 ? v.duration : 0);
        if (d) registry[id].duration = Math.max(registry[id].duration || 0, d);
      }
    }
    v.addEventListener('loadedmetadata', function () { storeDuration(); syncAll(); });
    /* vídeo de celular pode vir com duration=Infinity e só revelar a
       real depois (durationchange / seek trick no video.js); sem isso a
       exportação cortava pelo maior vídeo conhecido (bug v11: 4s) */
    v.addEventListener('durationchange', function () {
      storeDuration();
      syncAll();
      if (window.__ADSP_VIDEO_REFRESH__) window.__ADSP_VIDEO_REFRESH__();
    });
    v.addEventListener('error', function () {
      toast('Não consegui abrir esse vídeo neste aparelho. Tenta um MP4 (H.264) da galeria.', 'erro');
      removeFrameVideo(id, true);
      syncAll();
    });
    v.addEventListener('play', syncUI);
    v.addEventListener('pause', syncUI);
    syncAll();
    /* resolve a duração real antes de tocar (seek trick parado não pula
       a imagem); só então toca e aplica a escolha de som */
    var resolve = window.__ADSP_RESOLVE_DURATION__;
    if (resolve) {
      resolve(v).then(function (d) {
        if (!registry[id] || registry[id].el !== v) return;
        if (d) registry[id].duration = Math.max(registry[id].duration || 0, d);
        syncAll();
        if (window.__ADSP_VIDEO_REFRESH__) window.__ADSP_VIDEO_REFRESH__();
        v.play().catch(function () {});
        applyAudioChoice(false);
      });
    } else {
      v.play().catch(function () {});
      applyAudioChoice(false);
    }
    toast('Vídeo na moldura! Foto e vídeo rodam juntos na colagem. Toque duplo na moldura ajusta o enquadramento com os dedos. O vídeo fica só neste aparelho — não vai no modelo salvo.');
  }
  function removeFrameVideo(id, silent) {
    var entry = registry[id];
    if (!entry) return;
    try { entry.el.pause(); } catch (e) {}
    if (entry.el.parentNode) entry.el.parentNode.removeChild(entry.el);
    URL.revokeObjectURL(entry.url);
    delete registry[id];
    if (audioChoice === 'frame:' + id) audioChoice = 'auto';
    if (!silent) syncAll();
  }

  /* ---------- manter os vídeos dentro das molduras (React re-renderiza) ---------- */
  function syncFrame(id) {
    var entry = registry[id];
    var el = docEl(id);
    if (!entry || !el) return;
    var node = document.querySelector('#root [data-el="' + id + '"]');
    if (!node) return;
    var inner = node.firstElementChild;
    if (!inner) return;
    if (entry.el.parentNode !== inner) inner.appendChild(entry.el);
    /* esconde a foto/placeholder atrás do vídeo (sem apagar nada) */
    Array.prototype.forEach.call(inner.children, function (child) {
      if (child !== entry.el && child.style.visibility !== 'hidden') {
        child.style.visibility = 'hidden';
      }
    });
    var transform = 'translate(' + (el.photoOx || 0) + '%, ' + (el.photoOy || 0) +
      '%) scale(' + (el.photoZoom || 1) + ')';
    if (entry.el.style.transform !== transform) entry.el.style.transform = transform;
    var filter = 'brightness(' + (el.photoBright || 1) + ')' +
      (el.grayscale ? ' grayscale(1) contrast(1.05)' : '');
    if (entry.el.style.filter !== filter) entry.el.style.filter = filter;
    /* polaroid: vídeo recuado dentro do papel branco, igual à foto */
    var inset = window.__ADSP_FRAME__ && window.__ADSP_FRAME__.mediaInset && window.__ADSP_FRAME__.mediaInset(el);
    var box = inset || { top: '0', left: '0', width: '100%', height: '100%' };
    ['top', 'left', 'width', 'height'].forEach(function (k) {
      if (entry.el.style[k] !== box[k]) entry.el.style[k] = box[k];
    });
  }
  function cleanupOrphans() {
    var ids = {};
    docElements().forEach(function (el) { ids[el.id] = true; });
    Object.keys(registry).forEach(function (id) {
      if (!ids[id]) removeFrameVideo(id, true);
    });
  }
  function syncUI() {
    var ed = editor();
    var sel = ed && ed.selectedId ? docEl(ed.selectedId) : null;
    var selIsFrame = !!sel && sel.kind === 'photo';
    var showChip = !!canvasEl() && selIsFrame;
    chip.style.display = showChip ? 'block' : 'none';
    if (showChip) {
      chip.textContent = registry[sel.id] ? '🎬 Trocar vídeo da moldura' : '🎬 Vídeo na moldura';
      if (!hintShown) {
        hintShown = true;
        toast('Essa moldura aceita foto ou vídeo: toca em 🎬 Vídeo na moldura e mistura com as fotos das outras. Toque duplo ajusta o enquadramento.');
      }
    }
    var ids = frameIdsInDocOrder();
    if (ids.length !== lastCount) {
      if (ids.length > lastCount) { barDismissed = false; armBarAutoHide(); }
      lastCount = ids.length;
    }
    bar.style.display = (canvasEl() && ids.length && !barDismissed) ? 'block' : 'none';
    if (!ids.length) return;
    var anyPlaying = ids.some(function (id) { return !registry[id].el.paused; });
    bar.querySelector('#afv-playall').textContent = anyPlaying ? '⏸ Pausar todos' : '▶ Tocar todos';
    bar.querySelector('#afv-remove').style.display =
      (selIsFrame && registry[sel.id]) ? '' : 'none';
    var select = bar.querySelector('#afv-sound');
    var options = ['<option value="auto">Automático</option>', '<option value="none">Sem som</option>'];
    if (window.__ADSP_VIDEO_EL__) options.push('<option value="bg">Vídeo de fundo</option>');
    ids.forEach(function (id, i) {
      options.push('<option value="frame:' + id + '">Moldura ' + (i + 1) + '</option>');
    });
    var html = options.join('');
    if (select.innerHTML !== html) select.innerHTML = html;
    if (select.value !== audioChoice) {
      select.value = audioChoice;
      if (select.value !== audioChoice) { audioChoice = 'auto'; select.value = 'auto'; }
    }
    var durInfo = window.__ADSP_VIDEO__ && window.__ADSP_VIDEO__.exportDurationInfo
      ? window.__ADSP_VIDEO__.exportDurationInfo() : null;
    var durLabel = durInfo
      ? ' Duração da exportação: <b>' + (durInfo.unknown ? 'até ' : '') +
        Math.floor(durInfo.total / 60) + ':' + ('0' + Math.round(durInfo.total % 60)).slice(-2) + '</b>.'
      : '';
    bar.querySelector('#afv-note').innerHTML =
      '<b>' + ids.length + (ids.length === 1 ? ' vídeo rodando' : ' vídeos rodando') +
      ' na colagem</b> (máx. ' + MAX_FRAME_VIDEOS + ').' + durLabel +
      ' Exporta em <b>⬇ Exportar vídeo</b> na barra 🎬. ✕ fecha este aviso.';
  }
  var syncQueued = false;
  function syncAll() {
    if (syncQueued) return;
    syncQueued = true;
    requestAnimationFrame(function () {
      syncQueued = false;
      cleanupOrphans();
      Object.keys(registry).forEach(syncFrame);
      syncUI();
    });
  }
  var observer = new MutationObserver(syncAll);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  setInterval(syncAll, 600);
  syncAll();

  /* API mínima (teste/manutenção) */
  window.__ADSP_FRAME_VIDEO__ = {
    setFile: setFrameVideo,
    remove: removeFrameVideo,
    list: function () {
      return frameIdsInDocOrder().map(function (id) {
        return { id: id, name: registry[id].name, duration: registry[id].duration };
      });
    },
    playAll: function () {
      frameIdsInDocOrder().forEach(function (id) { registry[id].el.play().catch(function () {}); });
    },
    pauseAll: function () {
      frameIdsInDocOrder().forEach(function (id) { registry[id].el.pause(); });
    },
    max: MAX_FRAME_VIDEOS
  };
})();
