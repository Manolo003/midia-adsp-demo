/* Mídia ADSP — edição de vídeo estilo CapCut (2026-12-26, v32)
   Núcleo mais usado, no navegador: corte (início/fim), velocidade,
   filtros/ajustes, transição (fade + zoom suave), texto sobre o vídeo
   com tempo de entrada/saída, música por cima com volume/fade e volume
   do áudio original. Legenda automática continua no 💬 Legenda.
   Vale no preview e na exportação (hooks no video.js).
   Limites honestos: um vídeo principal (o de fundo) — sem linha do
   tempo com vários clipes colados, sem efeitos de IA/recorte de fundo,
   sem biblioteca de músicas/efeitos do CapCut; exportação em tempo
   real até 60s, como já era. */
(function () {
  'use strict';
  var KEY = 'midia-adsp-video-edit-v1';
  var FILTERS = {
    original: '', vivo: 'contrast(1.12) saturate(1.35)',
    quente: 'sepia(0.32) saturate(1.18) contrast(1.05)',
    frio: 'hue-rotate(-12deg) saturate(1.08) contrast(1.06)',
    pb: 'grayscale(1) contrast(1.12)',
    cinema: 'contrast(1.18) saturate(0.82) sepia(0.14)',
    suave: 'contrast(0.94) saturate(0.9) brightness(1.05)'
  };
  var state = {
    trimIn: 0, trimOut: 0, speed: 1, filter: 'original',
    contrast: 1, saturate: 1, fadeIn: 0, fadeOut: 0, zoomFx: 'none',
    texts: [], origVol: 1, muteOrig: false, musicVol: 0.8, musicFade: true
  };
  try {
    var saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    Object.keys(state).forEach(function (k) { if (saved[k] != null) state[k] = saved[k]; });
  } catch (e) {}
  if (!Array.isArray(state.texts)) state.texts = [];
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} }
  function bg() { return window.__ADSP_VIDEO_EL__ || null; }
  function dur() {
    var el = bg();
    var d = el && window.__ADSP_BEST_DUR__ ? window.__ADSP_BEST_DUR__(el) : 0;
    return d || (el && isFinite(el.duration) ? el.duration : 0) || 0;
  }
  function trim() {
    var d = dur();
    var tin = Math.max(0, state.trimIn || 0);
    var tout = state.trimOut > 0 ? state.trimOut : d;
    if (d) tout = Math.min(tout, d);
    if (tout <= tin) tout = d || tin + 1;
    return { tin: tin, tout: tout, len: Math.max(0.1, tout - tin) };
  }
  function exportTotal() {
    if (!bg()) return 0;
    return Math.min(60, trim().len / (state.speed || 1));
  }
  function cssFilter(brightness) {
    var parts = ['brightness(' + (brightness || 1) + ')'];
    if (FILTERS[state.filter]) parts.push(FILTERS[state.filter]);
    if (state.contrast !== 1) parts.push('contrast(' + state.contrast + ')');
    if (state.saturate !== 1) parts.push('saturate(' + state.saturate + ')');
    return parts.join(' ');
  }
  function fadeAlpha(elapsed, total) {
    var a = 0;
    if (state.fadeIn > 0 && elapsed < state.fadeIn) a = Math.max(a, 1 - elapsed / state.fadeIn);
    if (state.fadeOut > 0 && total > 0 && elapsed > total - state.fadeOut) {
      a = Math.max(a, (elapsed - (total - state.fadeOut)) / state.fadeOut);
    }
    return Math.min(1, Math.max(0, a));
  }
  function zoomScale(elapsed, total) {
    if (state.zoomFx === 'none' || !total) return 1;
    var p = Math.min(1, Math.max(0, elapsed / total));
    return state.zoomFx === 'in' ? 1 + 0.12 * p : 1.12 - 0.12 * p;
  }
  /* ---------- música ---------- */
  var musicEl = null, musicUrl = null, musicName = '';
  function setMusic(file) {
    if (musicUrl) URL.revokeObjectURL(musicUrl);
    musicUrl = URL.createObjectURL(file);
    musicName = file.name || 'Música';
    if (!musicEl) { musicEl = document.createElement('audio'); musicEl.loop = true; musicEl.preload = 'auto'; }
    musicEl.src = musicUrl;
    renderPanel();
    toast('Música "' + musicName + '" pronta — entra na exportação por cima do vídeo.');
  }
  function toast(msg) { if (window.__ADSP_TOAST__) window.__ADSP_TOAST__(msg); }
  /* ---------- textos com tempo ---------- */
  function drawTexts(ctx, W, H, elapsed) {
    state.texts.forEach(function (t) {
      if (elapsed < t.start || elapsed > t.end) return;
      var local = elapsed - t.start, remain = t.end - elapsed;
      var alpha = 1, scale = 1, dy = 0;
      if (t.anim === 'fade') alpha = Math.min(1, local / 0.3, remain / 0.3);
      if (t.anim === 'pop') scale = local < 0.25 ? 0.6 + 0.4 * (local / 0.25) : 1;
      if (t.anim === 'slide') dy = local < 0.35 ? (1 - local / 0.35) * 60 : 0;
      var size = (t.size || 64) * (W / 1080);
      var y = t.pos === 'top' ? H * 0.14 : t.pos === 'center' ? H * 0.5 : H * 0.84;
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.translate(W / 2, y + dy * (H / 1920));
      ctx.scale(scale, scale);
      ctx.font = '800 ' + size + 'px Archivo, Arial, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      var lines = String(t.text || '').split('\n');
      lines.forEach(function (line, i) {
        var ly = (i - (lines.length - 1) / 2) * size * 1.18;
        ctx.lineWidth = size / 7; ctx.strokeStyle = 'rgba(0,0,0,0.72)';
        ctx.strokeText(line, 0, ly);
        ctx.fillStyle = t.color || '#FFFFFF';
        ctx.fillText(line, 0, ly);
      });
      ctx.restore();
    });
  }
  /* ---------- preview ---------- */
  var overlay = null;
  function ensureOverlay() {
    var c = document.querySelector('#root [role="application"]');
    if (!c) return null;
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'adsp-vedit-overlay';
      overlay.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:65;overflow:hidden';
    }
    if (overlay.parentNode !== c) c.appendChild(overlay);
    return overlay;
  }
  function previewTick() {
    var el = bg();
    var ov = ensureOverlay();
    if (!el) { if (ov) ov.innerHTML = ''; return; }
    el.playbackRate = state.speed || 1;
    try { el.preservesPitch = true; } catch (e) {}
    el.volume = state.muteOrig ? 0 : state.origVol;
    var tr = trim();
    if (!el.paused && dur()) {
      if (el.currentTime < tr.tin - 0.35 || el.currentTime >= tr.tout - 0.03) {
        try { el.currentTime = tr.tin; } catch (e) {}
      }
    }
    var elapsed = Math.max(0, (el.currentTime - tr.tin) / (state.speed || 1));
    var total = exportTotal();
    el.style.opacity = String(1 - fadeAlpha(elapsed, total));
    var zs = zoomScale(elapsed, total);
    el.style.transform = zs !== 1 ? 'scale(' + zs + ')' : '';
    el.style.transformOrigin = 'center';
    if (window.__ADSP_VIDEO_TRANSFORM__) {
      el.style.filter = cssFilter(window.__ADSP_VIDEO_TRANSFORM__.brightness);
    }
    if (ov) {
      var html = state.texts.filter(function (t) { return elapsed >= t.start && elapsed <= t.end; })
        .map(function (t) {
          var top = t.pos === 'top' ? '10%' : t.pos === 'center' ? '46%' : '80%';
          return '<div style="position:absolute;left:4%;right:4%;top:' + top +
            ';text-align:center;font:800 ' + Math.round((t.size || 64) / 3.4) +
            'px Archivo,Arial,sans-serif;color:' + (t.color || '#fff') +
            ';text-shadow:0 2px 10px rgba(0,0,0,.8);white-space:pre-line">' +
            String(t.text || '').replace(/[<>&]/g, '') + '</div>';
        }).join('');
      if (ov._html !== html) { ov.innerHTML = html; ov._html = html; }
    }
    var pos = document.getElementById('ve-pos');
    if (pos && panel && panel.style.display !== 'none') {
      pos.textContent = fmt(el.currentTime) + ' / ' + fmt(dur()) +
        ' · trecho ' + fmt(tr.tin) + '–' + fmt(tr.tout) +
        ' → exporta ' + fmt(total);
    }
  }
  setInterval(previewTick, 200);
  function fmt(s) {
    s = Math.max(0, Math.round(s || 0));
    return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
  }
  /* ---------- exportação (hooks do video.js) ---------- */
  function prepareExport() {
    var el = bg();
    if (el) {
      el.playbackRate = state.speed || 1;
      try { el.currentTime = trim().tin; } catch (e) {}
    }
    if (musicEl) {
      try { musicEl.currentTime = 0; } catch (e) {}
      musicEl.volume = 1;
      var pr = musicEl.play();
      if (pr && pr.catch) pr.catch(function () {});
    }
  }
  function exportTick(elapsed, total) {
    var el = bg();
    if (el && dur() && el.currentTime >= trim().tout - 0.03 && elapsed < total - 0.1) {
      try { el.currentTime = trim().tin; } catch (e) {}
    }
    if (musicEl && window.__ADSP_AUDIO_ROUTE__ && window.__ADSP_AUDIO_ROUTE__.setCapture) {
      var g = state.musicVol;
      if (state.musicFade) {
        g *= Math.min(1, elapsed / 1, Math.max(0, (total - elapsed) / 1.5));
      }
      window.__ADSP_AUDIO_ROUTE__.setCapture(musicEl, g);
    }
  }
  function endExport() {
    if (musicEl) { try { musicEl.pause(); } catch (e) {} }
    var el = bg();
    if (el) { el.style.opacity = ''; el.style.transform = ''; }
  }
  window.__ADSP_VIDEO_EDIT__ = {
    state: state, cssFilter: cssFilter, exportTotal: exportTotal,
    fadeAlpha: fadeAlpha, zoomScale: zoomScale, drawTexts: drawTexts,
    prepareExport: prepareExport, exportTick: exportTick, endExport: endExport,
    musicEl: function () { return musicEl; },
    origGain: function () { return state.muteOrig ? 0 : state.origVol; },
    musicGain: function () { return state.musicFade ? 0 : state.musicVol; }
  };
  /* ---------- painel ---------- */
  var css = [
    '#adsp-vedit-btn{position:fixed;right:14px;bottom:calc(84px + env(safe-area-inset-bottom,0px));z-index:70;display:none}',
    '#adsp-vedit-panel{position:fixed;left:10px;right:10px;bottom:calc(10px + env(safe-area-inset-bottom,0px));z-index:82;max-height:74dvh;overflow:auto;border:1px solid rgba(255,255,255,.55);border-radius:20px;background:rgba(17,17,17,.98);color:#fff;padding:14px;font:600 13px Archivo,system-ui,sans-serif;box-shadow:0 18px 44px rgba(0,0,0,.65);animation:adsp-rise .26s cubic-bezier(.22,.9,.28,1) both}',
    '#adsp-vedit-panel h3{margin:14px 0 8px;font-size:13px;letter-spacing:.08em}',
    '#adsp-vedit-panel .row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:6px 0}',
    '#adsp-vedit-panel button{border:1px solid rgba(255,255,255,.5);border-radius:999px;padding:8px 13px;min-height:38px;background:#161616;color:#fff;font:800 12px Archivo,system-ui,sans-serif;cursor:pointer}',
    '#adsp-vedit-panel button.on{background:#fff;color:#111}',
    '#adsp-vedit-panel select,#adsp-vedit-panel input[type=text],#adsp-vedit-panel input[type=number]{background:#161616;color:#fff;border:1px solid rgba(255,255,255,.5);border-radius:10px;padding:8px;font:700 12px Archivo,system-ui,sans-serif}',
    '#adsp-vedit-panel input[type=range]{accent-color:#fff}',
    '#adsp-vedit-panel label{display:flex;align-items:center;gap:6px;color:#CFCFCF;font-size:12px}',
    '#adsp-vedit-panel .note{color:#CFCFCF;font-size:11px;line-height:1.45}',
    '#adsp-vedit-panel .txtitem{display:flex;gap:8px;align-items:center;justify-content:space-between;border:1px solid rgba(255,255,255,.25);border-radius:12px;padding:8px 10px;margin:5px 0}'
  ].join('');
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  var fab = document.createElement('button');
  fab.id = 'adsp-vedit-btn'; fab.type = 'button'; fab.textContent = '🎞 Editar vídeo';
  fab.setAttribute('aria-label', 'Editar vídeo: corte, velocidade, filtros, textos e música');
  document.body.appendChild(fab);
  var panel = null;
  fab.onclick = function () {
    if (!panel) { buildPanel(); panel.style.display = 'block'; renderPanel(); return; }
    panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
    if (panel.style.display === 'block') renderPanel();
  };
  function buildPanel() {
    panel = document.createElement('div');
    panel.id = 'adsp-vedit-panel';
    document.body.appendChild(panel);
  }
  function esc(s) { return String(s).replace(/[<>&"]/g, ''); }
  function renderPanel() {
    if (!panel) return;
    var d = dur() || 60, tr = trim();
    var speeds = [0.5, 0.75, 1, 1.25, 1.5, 2].map(function (v) {
      return '<button type="button" data-speed="' + v + '"' + (state.speed === v ? ' class="on"' : '') + '>' + v + '×</button>';
    }).join('');
    var filters = Object.keys(FILTERS).map(function (k) {
      var label = { original: 'Original', vivo: 'Vivo', quente: 'Quente', frio: 'Frio', pb: 'Preto e branco', cinema: 'Cinema', suave: 'Suave' }[k];
      return '<option value="' + k + '"' + (state.filter === k ? ' selected' : '') + '>' + label + '</option>';
    }).join('');
    var texts = state.texts.map(function (t, i) {
      return '<div class="txtitem"><span><b>' + esc(t.text) + '</b> · ' + t.start + 's–' + t.end + 's</span>' +
        '<button type="button" data-deltxt="' + i + '">Apagar</button></div>';
    }).join('') || '<p class="note">Nenhum texto com tempo ainda.</p>';
    panel.innerHTML =
      '<div class="row" style="justify-content:space-between"><b>🎞 Editar vídeo</b>' +
      '<button type="button" id="ve-x">✕ Fechar</button></div>' +
      '<p class="note" id="ve-pos"></p>' +
      (bg() ? '' : '<p class="note"><b>Importa um vídeo de fundo primeiro</b> (Ferramentas → Vídeo de fundo). Corte/velocidade/filtro valem pra ele.</p>') +
      '<h3>✂️ CORTE</h3>' +
      '<div class="row"><label>Início <input type="range" id="ve-in" min="0" max="' + d + '" step="0.1" value="' + tr.tin + '"></label>' +
      '<button type="button" id="ve-in-here">Início aqui</button></div>' +
      '<div class="row"><label>Fim <input type="range" id="ve-out" min="0" max="' + d + '" step="0.1" value="' + tr.tout + '"></label>' +
      '<button type="button" id="ve-out-here">Fim aqui</button>' +
      '<button type="button" id="ve-trim-reset">Vídeo inteiro</button></div>' +
      '<h3>⏩ VELOCIDADE</h3><div class="row">' + speeds + '</div>' +
      '<h3>🎨 FILTRO E AJUSTES</h3>' +
      '<div class="row"><label>Filtro <select id="ve-filter">' + filters + '</select></label>' +
      '<label>Contraste <input type="range" id="ve-contrast" min="0.6" max="1.5" step="0.01" value="' + state.contrast + '"></label>' +
      '<label>Cor <input type="range" id="ve-sat" min="0" max="2" step="0.01" value="' + state.saturate + '"></label></div>' +
      '<h3>🌫 TRANSIÇÃO</h3>' +
      '<div class="row"><label>Fade entrada <select id="ve-fadein">' +
      [0, 0.5, 1].map(function (v) { return '<option value="' + v + '"' + (state.fadeIn === v ? ' selected' : '') + '>' + (v ? v + 's' : 'Nenhum') + '</option>'; }).join('') +
      '</select></label><label>Fade saída <select id="ve-fadeout">' +
      [0, 0.5, 1].map(function (v) { return '<option value="' + v + '"' + (state.fadeOut === v ? ' selected' : '') + '>' + (v ? v + 's' : 'Nenhum') + '</option>'; }).join('') +
      '</select></label><label>Zoom <select id="ve-zoomfx">' +
      '<option value="none"' + (state.zoomFx === 'none' ? ' selected' : '') + '>Nenhum</option>' +
      '<option value="in"' + (state.zoomFx === 'in' ? ' selected' : '') + '>Aproximar devagar</option>' +
      '<option value="out"' + (state.zoomFx === 'out' ? ' selected' : '') + '>Afastar devagar</option></select></label></div>' +
      '<h3>💬 TEXTO NO TEMPO DO VÍDEO</h3>' + texts +
      '<div class="row"><input type="text" id="ve-txt" placeholder="Texto que aparece" style="flex:1;min-width:140px">' +
      '<label>De <input type="number" id="ve-txt-start" min="0" step="0.5" value="0" style="width:64px">s</label>' +
      '<label>até <input type="number" id="ve-txt-end" min="0" step="0.5" value="3" style="width:64px">s</label></div>' +
      '<div class="row"><label>Posição <select id="ve-txt-pos"><option value="bottom">Embaixo</option><option value="center">Meio</option><option value="top">Em cima</option></select></label>' +
      '<label>Tamanho <input type="range" id="ve-txt-size" min="40" max="110" step="2" value="64"></label>' +
      '<label>Cor <input type="color" id="ve-txt-color" value="#FFFFFF"></label>' +
      '<label>Entrada <select id="ve-txt-anim"><option value="fade">Suave</option><option value="pop">Pop</option><option value="slide">Subindo</option><option value="none">Direta</option></select></label>' +
      '<button type="button" id="ve-txt-add">＋ Adicionar texto</button></div>' +
      '<h3>🎵 ÁUDIO E MÚSICA</h3>' +
      '<div class="row"><label>Volume do vídeo <input type="range" id="ve-origvol" min="0" max="1" step="0.05" value="' + state.origVol + '"></label>' +
      '<label><input type="checkbox" id="ve-muteorig"' + (state.muteOrig ? ' checked' : '') + '> Silenciar vídeo</label></div>' +
      '<div class="row"><button type="button" id="ve-music-pick">🎵 ' + (musicName ? esc(musicName) : 'Pôr música por cima') + '</button>' +
      '<input type="file" id="ve-music-file" accept="audio/*" style="display:none">' +
      (musicEl ? '<button type="button" id="ve-music-play">▶ Ouvir</button><button type="button" id="ve-music-del">Tirar música</button>' : '') +
      '<label>Volume da música <input type="range" id="ve-musicvol" min="0" max="1" step="0.05" value="' + state.musicVol + '"></label>' +
      '<label><input type="checkbox" id="ve-musicfade"' + (state.musicFade ? ' checked' : '') + '> Fade na música</label></div>' +
      '<div class="row"><button type="button" id="ve-captions">💬 Legenda automática</button></div>' +
      '<p class="note">Tudo vale no preview e na exportação. Limites: edição do vídeo de fundo (um clipe principal, sem colar vários clipes numa linha do tempo), sem efeitos de IA nem biblioteca de músicas — a música é um arquivo teu. Exportação em tempo real, até 60s.</p>';
    bind();
    previewTick();
  }
  function bind() {
    var $ = function (id) { return panel.querySelector(id); };
    $('#ve-x').onclick = function () { panel.style.display = 'none'; };
    $('#ve-in').oninput = function (e) { state.trimIn = parseFloat(e.target.value) || 0; save(); };
    $('#ve-out').oninput = function (e) { state.trimOut = parseFloat(e.target.value) || 0; save(); };
    $('#ve-in-here').onclick = function () { var el = bg(); if (el) { state.trimIn = el.currentTime; save(); renderPanel(); } };
    $('#ve-out-here').onclick = function () { var el = bg(); if (el) { state.trimOut = el.currentTime; save(); renderPanel(); } };
    $('#ve-trim-reset').onclick = function () { state.trimIn = 0; state.trimOut = 0; save(); renderPanel(); };
    panel.querySelectorAll('[data-speed]').forEach(function (b) {
      b.onclick = function () { state.speed = parseFloat(b.getAttribute('data-speed')) || 1; save(); renderPanel(); };
    });
    $('#ve-filter').onchange = function (e) { state.filter = e.target.value; save(); previewTick(); };
    $('#ve-contrast').oninput = function (e) { state.contrast = parseFloat(e.target.value) || 1; save(); previewTick(); };
    $('#ve-sat').oninput = function (e) { state.saturate = parseFloat(e.target.value) || 1; save(); previewTick(); };
    $('#ve-fadein').onchange = function (e) { state.fadeIn = parseFloat(e.target.value) || 0; save(); };
    $('#ve-fadeout').onchange = function (e) { state.fadeOut = parseFloat(e.target.value) || 0; save(); };
    $('#ve-zoomfx').onchange = function (e) { state.zoomFx = e.target.value; save(); previewTick(); };
    $('#ve-txt-add').onclick = function () {
      var text = $('#ve-txt').value.trim();
      if (!text) { toast('Escreve o texto primeiro.'); return; }
      var start = parseFloat($('#ve-txt-start').value) || 0;
      var end = parseFloat($('#ve-txt-end').value) || start + 3;
      if (end <= start) end = start + 1;
      state.texts.push({
        text: text, start: start, end: end, pos: $('#ve-txt-pos').value,
        size: parseInt($('#ve-txt-size').value, 10) || 64,
        color: $('#ve-txt-color').value, anim: $('#ve-txt-anim').value
      });
      save(); renderPanel();
    };
    panel.querySelectorAll('[data-deltxt]').forEach(function (b) {
      b.onclick = function () { state.texts.splice(parseInt(b.getAttribute('data-deltxt'), 10), 1); save(); renderPanel(); };
    });
    $('#ve-origvol').oninput = function (e) { state.origVol = parseFloat(e.target.value); save(); previewTick(); };
    $('#ve-muteorig').onchange = function (e) { state.muteOrig = e.target.checked; save(); previewTick(); };
    var mf = $('#ve-music-file');
    $('#ve-music-pick').onclick = function () { mf.click(); };
    mf.onchange = function () { var f = mf.files && mf.files[0]; mf.value = ''; if (f) setMusic(f); };
    var mp = $('#ve-music-play');
    if (mp) mp.onclick = function () {
      if (musicEl.paused) { musicEl.volume = state.musicVol; musicEl.play().catch(function () {}); mp.textContent = '⏸ Pausar'; }
      else { musicEl.pause(); mp.textContent = '▶ Ouvir'; }
    };
    var md = $('#ve-music-del');
    if (md) md.onclick = function () {
      if (musicEl) musicEl.pause();
      musicEl = null; musicName = '';
      if (musicUrl) URL.revokeObjectURL(musicUrl);
      musicUrl = null; renderPanel();
    };
    $('#ve-musicvol').oninput = function (e) { state.musicVol = parseFloat(e.target.value); save(); };
    $('#ve-musicfade').onchange = function (e) { state.musicFade = e.target.checked; save(); };
    $('#ve-captions').onclick = function () {
      var b = document.getElementById('adsp-legenda-btn');
      panel.style.display = 'none';
      if (b) b.click();
    };
  }
  function mount() {
    var c = document.querySelector('#root [role="application"]');
    fab.style.display = c ? 'block' : 'none';
  }
  new MutationObserver(mount).observe(document.documentElement, { childList: true, subtree: true });
  mount();
})();
