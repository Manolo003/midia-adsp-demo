/* Mídia ADSP — legenda automática (2026-12-20)
   Pedido do Manoel: sistema de legenda automática com estética e ação
   editáveis, com transcrição no código — pensado p/ vídeo de pregação.
   Transcrição: Whisper rodando NO APARELHO (transformers.js/WASM, baixa
   o modelo uma vez da internet e fica em cache do navegador) ou, como
   alternativa, Web Speech API pelo microfone (precisa de internet e do
   som do vídeo saindo no alto-falante). A legenda entra no preview e é
   queimada no vídeo exportado 1080×1920 (video.js chama draw()).
   Correção v14 (relato do Manoel: "ele trava o app"): a transcrição e
   a filtragem de voz (cancelamento de ruído + redução da música, foco
   na voz humana) rodam num Web Worker (legenda-worker.js), com
   progresso visível e ✕ que cancela de verdade (mata o worker) e
   fecha o painel. A interface nunca congela. */
(function () {
  'use strict';

  /* ---------- lógica pura (testável em harness) ---------- */
  /*__PURE_START__*/
  function interpolateWords(cue) {
    var words = String(cue.text || '').split(/\s+/).filter(Boolean);
    var span = Math.max(0.1, cue.end - cue.start);
    var totalChars = words.reduce(function (a, w) { return a + w.length + 1; }, 0) || 1;
    var t = cue.start;
    return words.map(function (w) {
      var dur = span * (w.length + 1) / totalChars;
      var item = { w: w, start: t, end: t + dur };
      t += dur;
      return item;
    });
  }
  function buildCues(segments, maxWords) {
    var cues = [];
    (segments || []).forEach(function (seg) {
      var text = String(seg.text || '').trim();
      if (!text) return;
      var start = Math.max(0, seg.start || 0);
      var end = Math.max(start + 0.4, seg.end || start + 2);
      var words = text.split(/\s+/).filter(Boolean);
      var limit = Math.max(2, maxWords || 7);
      if (words.length <= limit) {
        cues.push({ start: start, end: end, text: text });
        return;
      }
      /* trecho longo: quebra em legendas curtas, tempo proporcional */
      var totalChars = text.length || 1;
      var t = start;
      for (var i = 0; i < words.length; i += limit) {
        var part = words.slice(i, i + limit).join(' ');
        var dur = (end - start) * part.length / totalChars;
        cues.push({ start: t, end: Math.min(end, t + Math.max(0.4, dur)), text: part });
        t += dur;
      }
      if (cues.length) cues[cues.length - 1].end = end;
    });
    cues.sort(function (a, b) { return a.start - b.start; });
    cues.forEach(function (c) { c.words = interpolateWords(c); });
    return cues;
  }
  function cueAt(cues, t) {
    for (var i = 0; i < (cues || []).length; i++) {
      if (t >= cues[i].start && t < cues[i].end) return cues[i];
    }
    return null;
  }
  function animationState(animation, cue, t) {
    var p = Math.max(0, t - cue.start);
    var st = { alpha: 1, dy: 0, scale: 1, visibleWords: Infinity };
    if (animation === 'fade') st.alpha = Math.min(1, p / 0.25);
    else if (animation === 'rise') {
      var k = Math.min(1, p / 0.3);
      st.alpha = k; st.dy = (1 - k) * 36;
    } else if (animation === 'pop') {
      var k2 = Math.min(1, p / 0.25);
      st.scale = 0.82 + 0.18 * (1 - Math.pow(1 - k2, 3));
      st.alpha = Math.min(1, p / 0.12);
    } else if (animation === 'word') {
      st.visibleWords = (cue.words || []).filter(function (w) { return t >= w.start; }).length || 1;
    }
    return st;
  }
  function applyEditedText(cues, text) {
    var lines = String(text || '').split('\n').map(function (s) { return s.trim(); })
      .filter(Boolean);
    if (!lines.length || !cues.length) return cues;
    var out;
    if (lines.length === cues.length) {
      out = cues.map(function (c, i) { return { start: c.start, end: c.end, text: lines[i] }; });
    } else {
      var start = cues[0].start, end = cues[cues.length - 1].end;
      var totalChars = lines.reduce(function (a, l) { return a + l.length + 1; }, 0) || 1;
      var t = start;
      out = lines.map(function (line) {
        var dur = (end - start) * (line.length + 1) / totalChars;
        var cue = { start: t, end: t + Math.max(0.4, dur), text: line };
        t += dur;
        return cue;
      });
      out[out.length - 1].end = end;
    }
    out.forEach(function (c) { c.words = interpolateWords(c); });
    return out;
  }
  /*__PURE_END__*/

  /* ---------- estado ---------- */
  var style = {
    font: 'Archivo Black', size: 64, color: '#FFFFFF', highlight: '#CFCFCF',
    box: true, boxColor: '#000000', boxOpacity: 0.55,
    position: 82, animation: 'pop', karaoke: true, uppercase: true, maxWords: 7
  };
  try {
    var saved = JSON.parse(localStorage.getItem('midia-adsp-legenda-v1') || 'null');
    if (saved) Object.keys(style).forEach(function (k) { if (k in saved) style[k] = saved[k]; });
  } catch (e) {}
  var cues = [];
  var sourceEl = null;
  var sourceLabel = '';
  var sourceDuration = 0;
  var transcribing = false;
  var micRec = null;
  var worker = null;          /* legenda-worker.js, vivo entre usos */
  var transcribeSeq = 0;      /* id da transcrição atual */
  var transcribeStartedAt = 0;
  var elapsedTimer = null;
  var lastStageLabel = '';

  function persistStyle() {
    try { localStorage.setItem('midia-adsp-legenda-v1', JSON.stringify(style)); } catch (e) {}
  }
  function durLabel(el) {
    var d = el && el.duration;
    if (!d || !isFinite(d)) return '';
    var m = Math.floor(d / 60), sec = Math.round(d % 60);
    return ' (' + m + ':' + (sec < 10 ? '0' : '') + sec + ')';
  }
  function sources() {
    var list = [];
    if (window.__ADSP_VIDEO_EL__) {
      list.push({ key: 'bg', label: 'Vídeo de fundo' + durLabel(window.__ADSP_VIDEO_EL__),
        el: window.__ADSP_VIDEO_EL__ });
    }
    var reg = window.__ADSP_FRAME_VIDEOS__ || {};
    /* molduras na ordem em que aparecem no story, não na ordem de entrada */
    var ed = window.__ADSP_EDITOR__;
    var ordered = [];
    if (ed && ed.doc && Array.isArray(ed.doc.elements)) {
      ed.doc.elements.forEach(function (el) { if (reg[el.id]) ordered.push(el.id); });
    }
    Object.keys(reg).forEach(function (id) {
      if (ordered.indexOf(id) === -1) ordered.push(id);
    });
    ordered.forEach(function (id, i) {
      if (reg[id] && reg[id].el) {
        list.push({ key: 'frame:' + id,
          label: 'Vídeo da moldura ' + (i + 1) + durLabel(reg[id].el), el: reg[id].el });
      }
    });
    return list;
  }
  /* se ele selecionou uma moldura com vídeo no editor, é esse o vídeo */
  function selectedSourceKey() {
    var ed = window.__ADSP_EDITOR__;
    var reg = window.__ADSP_FRAME_VIDEOS__ || {};
    if (ed && ed.selectedId && reg[ed.selectedId]) return 'frame:' + ed.selectedId;
    return null;
  }
  function toast(msg) {
    var ed = window.__ADSP_EDITOR__;
    if (ed && ed.toast) { ed.toast(msg); return; }
    if (window.__ADSP_TOAST__) window.__ADSP_TOAST__(msg);
  }

  /* ---------- UI ---------- */
  var css = [
    '#adsp-legenda-btn{position:fixed;left:14px;bottom:calc(84px + env(safe-area-inset-bottom,0px));z-index:71;display:none;border:0;border-radius:999px;padding:14px 18px;background:#161616;color:#EDEDED;border:1px solid rgba(255,255,255,.7);font:800 14px Archivo,system-ui,sans-serif;box-shadow:0 12px 30px rgba(0,0,0,.55);cursor:pointer}',
    '#adsp-legenda-panel{position:fixed;left:10px;right:10px;bottom:calc(76px + env(safe-area-inset-bottom,0px));z-index:72;display:none;max-height:72dvh;overflow:auto;padding:14px;border:1px solid rgba(255,255,255,.55);border-radius:18px;background:rgba(17,17,17,.98);color:#FFFFFF;font:600 13px Archivo,system-ui,sans-serif;box-shadow:0 18px 44px rgba(0,0,0,.65)}',
    '#adsp-legenda-panel h3{margin:0;font-size:15px;color:#EDEDED}',
    '#adsp-legenda-panel .head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px}',
    '#adsp-legenda-panel #lg-x{flex:0 0 auto;width:42px;height:42px;min-height:42px;padding:0;border-radius:50%;font-size:18px;line-height:1;background:transparent;color:#EDEDED;border:1px solid rgba(255,255,255,.7)}',
    '#adsp-legenda-progress{display:none;margin:10px 0}',
    '#adsp-legenda-progress .track{height:12px;border-radius:999px;background:#161616;border:1px solid rgba(255,255,255,.55);overflow:hidden}',
    '#adsp-legenda-progress .fill{height:100%;width:0%;border-radius:999px;background:#FFFFFF;transition:width .3s ease}',
    '#adsp-legenda-progress .plabel{margin-top:6px;color:#FFFFFF;font-weight:800;line-height:1.45}',
    '#adsp-legenda-panel #lg-cancel{background:#7A1F1F;color:#FFE9E9;border:1px solid rgba(255,150,150,.6)}',
    '#adsp-legenda-panel .note{color:#B5B5B5;line-height:1.5;font-size:12px;margin:4px 0}',
    '#adsp-legenda-panel .row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0}',
    '#adsp-legenda-panel button{border:0;border-radius:999px;padding:10px 14px;min-height:40px;font-weight:800;cursor:pointer;background:#FFFFFF;color:#111111;font-size:13px;font-family:inherit}',
    '#adsp-legenda-panel button.ghost{background:transparent;color:#EDEDED;border:1px solid rgba(255,255,255,.55)}',
    '#adsp-legenda-panel button:disabled{opacity:.5;cursor:wait}',
    '#adsp-legenda-panel select,#adsp-legenda-panel textarea{background:#161616;color:#FFFFFF;border:1px solid rgba(255,255,255,.55);border-radius:12px;padding:9px 10px;font:700 13px Archivo,system-ui,sans-serif}',
    '#adsp-legenda-panel textarea{width:100%;box-sizing:border-box;min-height:110px;font-weight:600;line-height:1.5}',
    '#adsp-legenda-panel label{display:flex;align-items:center;gap:6px;color:#B5B5B5;font-size:12px}',
    '#adsp-legenda-panel input[type=range]{width:110px;accent-color:#FFFFFF}',
    '#adsp-legenda-panel input[type=color]{width:38px;height:32px;border:0;background:none;padding:0}',
    '#adsp-legenda-status{color:#B5B5B5;line-height:1.5;margin:6px 0}',
    '#adsp-legenda-status b{color:#FFFFFF}',
    '#adsp-legenda-preview{position:absolute;left:4%;right:4%;z-index:65;pointer-events:none;text-align:center;line-height:1.18}'
  ].join('');
  var styleEl = document.createElement('style');
  styleEl.textContent = css;
  document.head.appendChild(styleEl);

  var btn = document.createElement('button');
  btn.id = 'adsp-legenda-btn';
  btn.type = 'button';
  btn.textContent = '💬 Legenda';
  document.body.appendChild(btn);

  var panel = document.createElement('div');
  panel.id = 'adsp-legenda-panel';
  panel.innerHTML =
    '<div class="head"><h3>💬 Legenda automática</h3>' +
    '<button type="button" id="lg-x" aria-label="Fechar a legenda (para a transcrição se estiver rodando)">✕</button></div>' +
    '<div id="adsp-legenda-status"></div>' +
    '<div class="row"><label><b>Vídeo selecionado p/ transcrever</b> <select id="lg-source"></select></label></div>' +
    '<div class="row"><label>Modelo <select id="lg-model">' +
    '<option value="Xenova/whisper-base" selected>Equilibrado — recomendado (baixa ~80 MB, 1ª vez)</option>' +
    '<option value="Xenova/whisper-small">Máxima precisão — melhor pra canto, lento (baixa ~250 MB, 1ª vez)</option>' +
    '<option value="Xenova/whisper-tiny">Rápido — leve, erra mais (baixa ~40 MB, 1ª vez)</option>' +
    '</select></label></div>' +
    '<div class="row"><label>Áudio do vídeo <select id="lg-mode">' +
    '<option value="suave" selected>Canto / louvor com música (filtro suave)</option>' +
    '<option value="forte">Pregação ou fala com música de fundo (filtro forte)</option>' +
    '<option value="nenhum">Sem filtro</option></select></label>' +
    '<input type="checkbox" id="lg-filter" checked style="display:none"></div>' +
    '<p class="note">Pregação/fala: escolhe <b>filtro forte</b>. Canto com banda: <b>filtro suave</b> ' +
    '(é o caso mais difícil pra qualquer transcrição). Se a 1ª tentativa sair fraca, ' +
    'o app tenta sozinho com o outro tratamento e fica com a melhor. Se ainda assim errar, ' +
    '<b>cole a letra</b> na caixa abaixo e toque em Aplicar: ela é distribuída ao longo do vídeo.</p>' +
    '<div id="adsp-legenda-progress"><div class="track"><div class="fill" id="lg-fill"></div></div>' +
    '<div class="plabel" id="lg-plabel"></div></div>' +
    '<div class="row"><button type="button" id="lg-whisper">🎙 Transcrever o vídeo selecionado</button>' +
    '<button type="button" id="lg-cancel" style="display:none">✕ Cancelar transcrição</button>' +
    '<button type="button" class="ghost" id="lg-mic">Usar microfone</button>' +
    '<button type="button" class="ghost" id="lg-clear">Limpar</button></div>' +
    '<label style="display:block">Texto da legenda (uma linha por trecho — corrige aqui antes de exportar)' +
    '<textarea id="lg-text" placeholder="A transcrição aparece aqui — ou cola a letra / o texto (uma linha por trecho) e toca em Aplicar."></textarea></label>' +
    '<div class="row"><button type="button" id="lg-apply">Aplicar texto / correções</button></div>' +
    '<div class="row">' +
    '<label>Fonte <select id="lg-font">' +
    '<option>Archivo Black</option><option>Bebas Neue</option><option>Archivo</option>' +
    '<option>Playfair Display</option><option>Caveat</option></select></label>' +
    '<label>Tamanho <input type="range" id="lg-size" min="36" max="110" step="2"></label>' +
    '<label>Cor <input type="color" id="lg-color"></label>' +
    '<label>Destaque <input type="color" id="lg-highlight"></label></div>' +
    '<div class="row">' +
    '<label><input type="checkbox" id="lg-box"> Caixa atrás</label>' +
    '<label>Cor da caixa <input type="color" id="lg-boxcolor"></label>' +
    '<label>Transparência <input type="range" id="lg-boxopacity" min="0" max="0.9" step="0.05"></label>' +
    '<label>Posição <input type="range" id="lg-position" min="55" max="95" step="1"></label></div>' +
    '<div class="row">' +
    '<label>Ação <select id="lg-animation">' +
    '<option value="pop">Pop (cresce)</option><option value="fade">Fade (aparece suave)</option>' +
    '<option value="rise">Subida</option><option value="word">Palavra por palavra</option>' +
    '<option value="none">Sem animação</option></select></label>' +
    '<label><input type="checkbox" id="lg-karaoke"> Karaokê (destaca a palavra)</label>' +
    '<label><input type="checkbox" id="lg-uppercase"> CAIXA ALTA</label>' +
    '<label>Palavras por trecho <input type="range" id="lg-maxwords" min="3" max="12" step="1"></label></div>';
  document.body.appendChild(panel);

  var preview = document.createElement('div');
  preview.id = 'adsp-legenda-preview';
  preview.style.display = 'none';

  function $(sel) { return panel.querySelector(sel); }
  function setStatus(html) { $('#adsp-legenda-status').innerHTML = html; }
  function escOpt(t) {
    return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function refreshSources() {
    var list = sources();
    var sel = $('#lg-source');
    var current = sel.value;
    sel.innerHTML = list.map(function (s) {
      return '<option value="' + escOpt(s.key) + '">' + escOpt(s.label) + '</option>';
    }).join('') || '<option value="">Nenhum vídeo no story</option>';
    var wanted = selectedSourceKey() || current;
    if (list.some(function (s) { return s.key === wanted; })) sel.value = wanted;
    var chosen = list.filter(function (s) { return s.key === sel.value; })[0] || list[0] || null;
    sourceEl = chosen ? chosen.el : null;
    sourceLabel = chosen ? chosen.label : '';
    if (!list.length) {
      setStatus('Põe um <b>vídeo de fundo</b> ou um <b>vídeo numa moldura</b> primeiro — a legenda transcreve o áudio dele.');
    } else if (!cues.length && !transcribing) {
      setStatus('Vai transcrever: <b>' + sourceLabel + '</b> (primeiros 60s, só a voz, ' +
        'com a música e o ruído reduzidos). Roda em segundo plano — <b>o app não trava</b> ' +
        'e dá pra cancelar no ✕. Na 1ª vez baixa o modelo (internet); depois fica guardado.');
    }
  }
  function syncControls() {
    $('#lg-font').value = style.font;
    $('#lg-size').value = style.size;
    $('#lg-color').value = style.color;
    $('#lg-highlight').value = style.highlight;
    $('#lg-box').checked = style.box;
    $('#lg-boxcolor').value = style.boxColor;
    $('#lg-boxopacity').value = style.boxOpacity;
    $('#lg-position').value = style.position;
    $('#lg-animation').value = style.animation;
    $('#lg-karaoke').checked = style.karaoke;
    $('#lg-uppercase').checked = style.uppercase;
    $('#lg-maxwords').value = style.maxWords;
  }
  function bindStyle(sel, key, parse) {
    $(sel).addEventListener('input', function (e) {
      style[key] = parse ? parse(e.target) : e.target.value;
      persistStyle();
    });
  }
  bindStyle('#lg-font', 'font');
  bindStyle('#lg-size', 'size', function (t) { return parseFloat(t.value); });
  bindStyle('#lg-color', 'color');
  bindStyle('#lg-highlight', 'highlight');
  bindStyle('#lg-box', 'box', function (t) { return t.checked; });
  bindStyle('#lg-boxcolor', 'boxColor');
  bindStyle('#lg-boxopacity', 'boxOpacity', function (t) { return parseFloat(t.value); });
  bindStyle('#lg-position', 'position', function (t) { return parseFloat(t.value); });
  bindStyle('#lg-animation', 'animation');
  bindStyle('#lg-karaoke', 'karaoke', function (t) { return t.checked; });
  bindStyle('#lg-uppercase', 'uppercase', function (t) { return t.checked; });
  bindStyle('#lg-maxwords', 'maxWords', function (t) { return parseInt(t.value, 10); });
  $('#lg-source').addEventListener('change', refreshSources);
  /* lembra modelo/modo escolhidos (antes voltava pro padrão a cada
     abertura e ele transcrevia pregação no modo de canto sem perceber) */
  try {
    var savedModel = localStorage.getItem('midia-adsp-legenda-model');
    var savedMode = localStorage.getItem('midia-adsp-legenda-mode');
    if (savedModel) $('#lg-model').value = savedModel;
    if (savedMode) $('#lg-mode').value = savedMode;
  } catch (e) {}
  $('#lg-model').addEventListener('change', function (e) {
    try { localStorage.setItem('midia-adsp-legenda-model', e.target.value); } catch (err) {}
  });
  $('#lg-mode').addEventListener('change', function (e) {
    try { localStorage.setItem('midia-adsp-legenda-mode', e.target.value); } catch (err) {}
  });
  /* ✕ do painel: para de mexer nessa parte — se estiver transcrevendo
     ou ouvindo o microfone, para de verdade e fecha, sem cobrir a arte */
  function closePanel() {
    if (transcribing) cancelTranscription(true);
    if (micRec) { try { micRec.stop(); } catch (e) {} }
    panel.style.display = 'none';
  }
  $('#lg-x').onclick = closePanel;
  btn.onclick = function () {
    var open = panel.style.display !== 'block';
    panel.style.display = open ? 'block' : 'none';
    if (open) { refreshSources(); syncControls(); }
  };
  $('#lg-clear').onclick = function () {
    if (transcribing) cancelTranscription(true);
    cues = []; sourceDuration = 0;
    $('#lg-text').value = '';
    preview.style.display = 'none';
    refreshSources();
    toast('Legenda removida.');
  };
  $('#lg-apply').onclick = function () {
    if (!cues.length) {
      /* sem transcrição: usa o texto colado (letra/fala) e espalha no tempo do vídeo */
      var lines = $('#lg-text').value.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
      refreshSources();
      var vdur = sourceEl && isFinite(sourceEl.duration) ? sourceEl.duration : 0;
      if (!lines.length) { toast('Cola a letra (uma linha por trecho) ou transcreve o vídeo.'); return; }
      if (!vdur) { toast('Põe um vídeo no story e escolhe ele acima, pra distribuir a letra no tempo.'); return; }
      var total = lines.reduce(function (a, l) { return a + l.length + 1; }, 0) || 1;
      var t0 = Math.min(0.5, vdur * 0.05), span = Math.max(1, vdur - t0 - 0.3), tt = t0;
      var segs = lines.map(function (l) {
        var d = span * (l.length + 1) / total, seg = { start: tt, end: tt + d, text: l };
        tt += d; return seg;
      });
      setCues(segs, vdur);
      setStatus('<b>' + cues.length + ' trechos</b> criados a partir do texto colado, distribuídos pelos ' +
        Math.round(vdur) + ' s do vídeo. O tempo é proporcional ao tamanho de cada linha — dá play no preview e confere.');
      toast('Letra aplicada ao vídeo.');
      return;
    }
    cues = applyEditedText(cues, $('#lg-text').value);
    $('#lg-text').value = cues.map(function (c) { return c.text; }).join('\n');
    setStatus('<b>' + cues.length + ' trechos</b> de legenda prontos. Dá play no vídeo pra ver no preview e exporta — a legenda sai queimada no vídeo.');
    toast('Correções aplicadas na legenda.');
  };

  function setCues(segments, dur) {
    cues = buildCues(segments, style.maxWords);
    sourceDuration = dur || (cues.length ? cues[cues.length - 1].end : 0);
    $('#lg-text').value = cues.map(function (c) { return c.text; }).join('\n');
    if (cues.length) {
      setStatus('<b>' + cues.length + ' trechos</b> transcritos. Corrige o texto se precisar, ajusta fonte/cor/ação e exporta — a legenda sai queimada no vídeo 1080×1920.');
      toast('Legenda pronta: ' + cues.length + ' trechos. Confere o texto antes de exportar.');
    } else {
      setStatus('Só detectei <b>música</b> nesse trecho — o app já tentou com e sem filtro. ' +
        'Tenta o modelo <b>Máxima precisão</b> ou <b>cola a letra</b> na caixa abaixo e toca em Aplicar.');
    }
  }

  /* ---------- transcrição: Whisper no aparelho (Web Worker) ----------
     v14: nada pesado na thread principal — filtragem de voz e Whisper
     rodam no legenda-worker.js, com progresso e cancelamento real. */
  function setProgress(pct, label) {
    var wrap = document.getElementById('adsp-legenda-progress');
    if (!wrap) return;
    wrap.style.display = 'block';
    document.getElementById('lg-fill').style.width =
      Math.max(0, Math.min(100, pct || 0)) + '%';
    lastStageLabel = label || lastStageLabel;
    var secs = transcribeStartedAt
      ? Math.round((Date.now() - transcribeStartedAt) / 1000) : 0;
    document.getElementById('lg-plabel').textContent =
      lastStageLabel + (secs >= 3 ? '  ·  ' + secs + 's' : '');
  }
  function hideProgress() {
    var wrap = document.getElementById('adsp-legenda-progress');
    if (wrap) wrap.style.display = 'none';
    clearInterval(elapsedTimer);
    elapsedTimer = null;
  }
  function setTranscribingUI(on) {
    $('#lg-whisper').disabled = on;
    $('#lg-mic').disabled = on;
    $('#lg-cancel').style.display = on ? '' : 'none';
    if (!on) hideProgress();
  }
  function cancelTranscription(silent) {
    if (!transcribing) return;
    transcribeSeq++; /* invalida qualquer resposta atrasada */
    if (worker) { try { worker.terminate(); } catch (e) {} worker = null; }
    transcribing = false;
    setTranscribingUI(false);
    setStatus('Transcrição <b>cancelada</b>. O app segue livre — quando quiser, ' +
      'toca em transcrever de novo (o modelo já baixado continua guardado).');
    if (!silent) toast('Transcrição cancelada.');
  }
  $('#lg-cancel').onclick = function () { cancelTranscription(false); };

  function ensureWorker() {
    if (worker) return worker;
    worker = new Worker('legenda-worker.js', { type: 'module' });
    worker.onmessage = function (e) {
      var msg = e.data || {};
      if (msg.id !== transcribeSeq) return; /* resposta de rodada cancelada */
      if (msg.type === 'progress') {
        setProgress(msg.pct, msg.label);
      } else if (msg.type === 'done') {
        transcribing = false;
        setTranscribingUI(false);
        setCues(msg.segments, msg.seconds);
        if (msg.segments && msg.segments.length && msg.retried) {
          setStatus($('#adsp-legenda-status').innerHTML + ' <i>(a 1ª tentativa saiu fraca; esta usou o outro tratamento do áudio e ficou melhor.)</i>');
        }
      } else if (msg.type === 'error') {
        transcribing = false;
        setTranscribingUI(false);
        setStatus('Não consegui transcrever (' + (msg.message || 'erro') +
          '). Confere a internet na 1ª vez (download do modelo) ou usa a opção <b>microfone</b>.');
      }
    };
    worker.onerror = function () {
      if (!transcribing) return;
      transcribing = false;
      setTranscribingUI(false);
      if (worker) { try { worker.terminate(); } catch (e) {} worker = null; }
      setStatus('O transcritor não abriu neste navegador. Usa a opção <b>microfone</b> ' +
        'ou tenta de novo com internet.');
    };
    return worker;
  }

  async function transcribeWhisper() {
    if (transcribing) return;
    refreshSources();
    if (!sourceEl) { toast('Põe um vídeo no story primeiro.'); return; }
    if (typeof Worker === 'undefined') {
      setStatus('Este navegador não suporta transcrição em segundo plano. Usa a opção <b>microfone</b>.');
      return;
    }
    var el = sourceEl;
    var label = sourceLabel;
    transcribing = true;
    var id = ++transcribeSeq;
    transcribeStartedAt = Date.now();
    setTranscribingUI(true);
    setProgress(0, 'Preparando o áudio de ' + label + '…');
    clearInterval(elapsedTimer);
    elapsedTimer = setInterval(function () {
      if (transcribing) setProgress(
        parseFloat(document.getElementById('lg-fill').style.width) || 0, lastStageLabel);
    }, 1000);
    try {
      /* extrai SÓ o áudio do vídeo selecionado (primeiros 60s),
         estéreo 16 kHz — a filtragem de voz roda no worker */
      var blob = await (await fetch(el.src)).blob();
      if (id !== transcribeSeq) return; /* cancelado no meio */
      var buf = await blob.arrayBuffer();
      var AC = window.AudioContext || window.webkitAudioContext;
      var actx = new AC();
      var decoded = await actx.decodeAudioData(buf.slice(0));
      if (actx.close) actx.close().catch(function () {});
      if (id !== transcribeSeq) return;
      var seconds = Math.min(60, decoded.duration);
      var offline = new OfflineAudioContext(2, Math.ceil(seconds * 16000), 16000);
      var srcNode = offline.createBufferSource();
      srcNode.buffer = decoded;
      srcNode.connect(offline.destination);
      srcNode.start(0, 0, seconds);
      var rendered = await offline.startRendering();
      if (id !== transcribeSeq) return;
      var left = rendered.getChannelData(0).slice();
      var right = (rendered.numberOfChannels > 1
        ? rendered.getChannelData(1) : rendered.getChannelData(0)).slice();
      setProgress(0, $('#lg-mode').value === 'forte'
        ? 'Filtrando a voz (cancelando ruído e reduzindo a música)…'
        : 'Preparando o áudio…');
      ensureWorker().postMessage({
        cmd: 'transcribe', id: id,
        model: $('#lg-model').value,
        filter: $('#lg-mode').value !== 'nenhum',
        mode: $('#lg-mode').value,
        sampleRate: 16000,
        left: left.buffer, right: right.buffer
      }, [left.buffer, right.buffer]);
    } catch (err) {
      if (id !== transcribeSeq) return;
      transcribing = false;
      setTranscribingUI(false);
      setStatus('Não consegui ler o áudio desse vídeo (' +
        (err && err.message ? err.message : 'erro') +
        '). Tenta outro vídeo ou a opção <b>microfone</b>.');
    }
  }
  $('#lg-whisper').onclick = transcribeWhisper;

  /* ---------- transcrição: microfone (Web Speech) ---------- */
  function transcribeMic() {
    if (micRec) { try { micRec.stop(); } catch (e) {} return; }
    refreshSources();
    if (!sourceEl) { toast('Põe um vídeo no story primeiro.'); return; }
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      setStatus('Este navegador não tem reconhecimento de voz. Usa o <b>Chrome no Android</b> ou a transcrição no aparelho.');
      return;
    }
    var el = sourceEl;
    var segments = [];
    var lastEnd = 0;
    var rec = new SR();
    micRec = rec;
    rec.lang = 'pt-BR';
    rec.continuous = true;
    rec.interimResults = true;
    $('#lg-mic').textContent = '⏹ Parar microfone';
    setStatus('Ouvindo pelo microfone… deixa o <b>som do vídeo ligado</b>, ambiente quieto. Toca em Parar quando acabar.');
    rec.onresult = function (e) {
      for (var i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) {
          var text = e.results[i][0].transcript.trim();
          var end = Math.min(60, el.currentTime || lastEnd + 2);
          if (text) segments.push({ start: lastEnd, end: Math.max(lastEnd + 0.4, end), text: text });
          lastEnd = end;
        }
      }
    };
    rec.onerror = function (e) {
      if (e.error === 'not-allowed') {
        setStatus('Microfone bloqueado. Permite o microfone pro app nas configurações do navegador.');
      }
    };
    rec.onend = function () {
      var dur = Math.min(60, el.duration && isFinite(el.duration) ? el.duration : lastEnd);
      if (micRec === rec && !el.ended && el.currentTime < dur - 0.3 && segments.length < 200) {
        try { rec.start(); return; } catch (e) {}
      }
      micRec = null;
      $('#lg-mic').textContent = 'Usar microfone';
      if (segments.length) setCues(segments, dur);
      else setStatus('Não ouvi fala pelo microfone. Sobe o volume do vídeo e tenta num lugar quieto.');
    };
    try { el.currentTime = 0; } catch (e) {}
    el.muted = false;
    var route = window.__ADSP_AUDIO_ROUTE__;
    if (route && route.setSpeaker) route.setSpeaker(el, 1);
    el.play().catch(function () {});
    try { rec.start(); } catch (e) { micRec = null; }
  }
  $('#lg-mic').onclick = transcribeMic;

  /* ---------- desenho (preview + exportação) ---------- */
  function displayText(text) {
    return style.uppercase ? text.toUpperCase() : text;
  }
  function wrapWords(ctx, words, maxWidth) {
    var lines = [], line = [];
    words.forEach(function (w) {
      var trial = line.concat([w]);
      var width = trial.reduce(function (a, x) {
        return a + ctx.measureText(displayText(x.w)).width;
      }, 0) + (trial.length - 1) * ctx.measureText(' ').width;
      if (width > maxWidth && line.length) { lines.push(line); line = [w]; }
      else line = trial;
    });
    if (line.length) lines.push(line);
    return lines;
  }
  function hexToRgba(hex, alpha) {
    var h = String(hex || '#000000').replace('#', '');
    if (h.length === 3) h = h.split('').map(function (c) { return c + c; }).join('');
    var n = parseInt(h, 16);
    return 'rgba(' + (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',' + alpha + ')';
  }
  function draw(ctx, W, H, elapsed) {
    if (!cues.length) return;
    var t = elapsed;
    if (sourceDuration > 0 && elapsed >= sourceDuration) t = elapsed % sourceDuration;
    var cue = cueAt(cues, t);
    if (!cue) return;
    var st = animationState(style.animation, cue, t);
    var words = (cue.words || interpolateWords(cue)).slice(0, st.visibleWords);
    if (!words.length) return;
    ctx.save();
    ctx.globalAlpha = st.alpha;
    ctx.font = '800 ' + style.size + 'px "' + style.font + '", Archivo, sans-serif';
    ctx.textBaseline = 'middle';
    var maxWidth = W * 0.88;
    var lines = wrapWords(ctx, words, maxWidth);
    var lineH = style.size * 1.18;
    var blockH = lines.length * lineH;
    var centerY = H * style.position / 100 + st.dy;
    ctx.translate(W / 2, centerY);
    ctx.scale(st.scale, st.scale);
    var spaceW = ctx.measureText(' ').width;
    var lineWidths = lines.map(function (line) {
      return line.reduce(function (a, x) { return a + ctx.measureText(displayText(x.w)).width; }, 0) +
        (line.length - 1) * spaceW;
    });
    if (style.box) {
      var bw = Math.max.apply(null, lineWidths) + 56;
      var bh = blockH + 36;
      ctx.fillStyle = hexToRgba(style.boxColor, style.boxOpacity);
      ctx.beginPath();
      ctx.roundRect(-bw / 2, -bh / 2, bw, bh, 28);
      ctx.fill();
    }
    ctx.shadowColor = 'rgba(0,0,0,.45)';
    ctx.shadowBlur = style.box ? 0 : 10;
    ctx.shadowOffsetY = style.box ? 0 : 3;
    lines.forEach(function (line, li) {
      var x = -lineWidths[li] / 2;
      var y = -blockH / 2 + lineH * (li + 0.5);
      line.forEach(function (w) {
        var label = displayText(w.w);
        ctx.fillStyle = (style.karaoke && t >= w.start && t < w.end)
          ? style.highlight : style.color;
        ctx.fillText(label, x, y);
        x += ctx.measureText(label).width + spaceW;
      });
    });
    ctx.restore();
  }

  /* preview sobre o story, seguindo o tempo do vídeo fonte */
  function previewLoop() {
    requestAnimationFrame(previewLoop);
    var canvas = document.querySelector('#root [role="application"]');
    btn.style.display = canvas ? 'block' : 'none';
    if (!canvas || !cues.length || !sourceEl) { preview.style.display = 'none'; return; }
    if (preview.parentNode !== canvas) canvas.appendChild(preview);
    var t = sourceEl.currentTime || 0;
    var cue = cueAt(cues, t);
    if (!cue) { preview.style.display = 'none'; return; }
    var st = animationState(style.animation, cue, t);
    var words = (cue.words || []).slice(0, st.visibleWords);
    var scale = canvas.clientWidth / 1080;
    preview.style.display = 'block';
    preview.style.top = 'calc(' + style.position + '% )';
    preview.style.transform = 'translateY(-50%) translateY(' + (st.dy * scale) + 'px) scale(' + st.scale + ')';
    preview.style.opacity = String(st.alpha);
    preview.style.fontFamily = '"' + style.font + '", Archivo, sans-serif';
    preview.style.fontWeight = '800';
    preview.style.fontSize = Math.max(11, style.size * scale) + 'px';
    preview.style.background = style.box ? hexToRgba(style.boxColor, style.boxOpacity) : 'transparent';
    preview.style.borderRadius = '14px';
    preview.style.padding = style.box ? '8px 12px' : '0';
    preview.innerHTML = words.map(function (w) {
      var active = style.karaoke && t >= w.start && t < w.end;
      return '<span style="color:' + (active ? style.highlight : style.color) + '">' +
        displayText(w.w).replace(/</g, '&lt;') + '</span>';
    }).join(' ');
  }
  requestAnimationFrame(previewLoop);

  window.__ADSP_CAPTIONS__ = {
    draw: draw,
    buildCues: buildCues,
    cueAt: cueAt,
    animationState: animationState,
    applyEditedText: applyEditedText,
    setCues: setCues,
    clear: function () {
      if (transcribing) cancelTranscription(true);
      cues = []; sourceDuration = 0;
      var t = document.getElementById('lg-text');
      if (t) t.value = '';
      preview.style.display = 'none';
    },
    getCues: function () { return cues; },
    cancelTranscription: cancelTranscription,
    isTranscribing: function () { return transcribing; },
    style: style
  };
})();
