/* Mídia ADSP — mesa de trabalho: limpar tudo + dimensões (2026-12-20)
   Pedidos do Manoel: botão pra limpar a mesa (apaga elementos, vídeos
   e fundo, com confirmação e desfazer) e opções de outras dimensões
   além do 9:16 (1:1 feed, 4:5 retrato, 16:9 horizontal).
   O documento continua 1080×1920 por dentro; a dimensão é um quadro de
   exportação: 1:1 e 4:5 cortam o centro (guia escura no preview mostra
   o que sai), 16:9 encaixa o story inteiro com laterais desfocadas.
   Vale p/ PNG (intercepta o Baixar) e p/ vídeo (video.js lê o formato).
   Modelo 9:16 aberto em outra dimensão: nada quebra, só o quadro muda —
   elementos fora da faixa central ficam fora da exportação. */
(function () {
  'use strict';

  var FORMATS = {
    '9:16': { id: '9:16', label: '9:16 Story', W: 1080, H: 1920, mode: 'cover' },
    '1:1': { id: '1:1', label: '1:1 Feed quadrado', W: 1080, H: 1080, mode: 'cover' },
    '4:5': { id: '4:5', label: '4:5 Feed retrato', W: 1080, H: 1350, mode: 'cover' },
    '16:9': { id: '16:9', label: '16:9 Horizontal', W: 1920, H: 1080, mode: 'fit' }
  };
  var formatId = '9:16';
  try {
    var saved = localStorage.getItem('midia-adsp-formato-v1');
    if (saved && FORMATS[saved]) formatId = saved;
  } catch (e) {}
  window.__ADSP_FORMAT__ = {
    get: function () { return FORMATS[formatId]; },
    set: function (id) { if (FORMATS[id]) setFormat(id); }
  };

  function toast(msg) {
    var ed = window.__ADSP_EDITOR__;
    if (ed && ed.toast) { ed.toast(msg); return; }
    if (window.__ADSP_TOAST__) window.__ADSP_TOAST__(msg);
  }

  var css = [
    '#adsp-mesa-btn{position:fixed;right:14px;bottom:calc(148px + env(safe-area-inset-bottom,0px));z-index:71;display:none;border:1px solid rgba(255,255,255,.7);border-radius:999px;padding:12px 16px;background:#161616;color:#EDEDED;font:800 13px Archivo,system-ui,sans-serif;box-shadow:0 12px 30px rgba(0,0,0,.55);cursor:pointer}',
    '#adsp-top-btn{bottom:calc(212px + env(safe-area-inset-bottom,0px))!important}',
    '#adsp-mesa-panel{position:fixed;left:10px;right:10px;bottom:calc(76px + env(safe-area-inset-bottom,0px));z-index:72;display:none;padding:14px;border:1px solid rgba(255,255,255,.55);border-radius:18px;background:rgba(17,17,17,.98);color:#FFFFFF;font:600 13px Archivo,system-ui,sans-serif;box-shadow:0 18px 44px rgba(0,0,0,.65)}',
    '#adsp-mesa-panel h3{margin:0 0 8px;font-size:15px;color:#EDEDED}',
    '#adsp-mesa-panel .row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0}',
    '#adsp-mesa-panel button{border:0;border-radius:999px;padding:10px 14px;min-height:40px;font-weight:800;cursor:pointer;background:#FFFFFF;color:#111111;font-size:13px;font-family:inherit}',
    '#adsp-mesa-panel button.ghost{background:transparent;color:#EDEDED;border:1px solid rgba(255,255,255,.55)}',
    '#adsp-mesa-panel button.active{background:#EDEDED;outline:2px solid #FFFFFF}',
    '#adsp-mesa-panel button.danger{background:#B3261E;color:#FFF}',
    '#adsp-mesa-note{color:#B5B5B5;line-height:1.5}',
    '#adsp-mesa-note b{color:#FFFFFF}',
    '.adsp-format-guide{position:absolute;left:0;right:0;z-index:64;pointer-events:none;background:rgba(0,0,0,.58)}',
    '.adsp-format-guide span{position:absolute;left:50%;transform:translateX(-50%);background:rgba(17,17,17,.9);color:#EDEDED;border:1px solid rgba(255,255,255,.6);border-radius:999px;padding:3px 10px;font:800 11px Archivo,system-ui,sans-serif;white-space:nowrap}'
  ].join('');
  var styleEl = document.createElement('style');
  styleEl.textContent = css;
  document.head.appendChild(styleEl);

  var btn = document.createElement('button');
  btn.id = 'adsp-mesa-btn';
  btn.type = 'button';
  btn.textContent = '🧹 Mesa · 9:16';
  document.body.appendChild(btn);

  var panel = document.createElement('div');
  panel.id = 'adsp-mesa-panel';
  panel.innerHTML =
    '<h3>🧹 Mesa de trabalho</h3>' +
    '<div class="row" id="ms-formats">' +
    Object.keys(FORMATS).map(function (id) {
      return '<button type="button" class="ghost" data-format="' + id + '">' + FORMATS[id].label + '</button>';
    }).join('') +
    '</div>' +
    '<div id="adsp-mesa-note"></div>' +
    '<div class="row">' +
    '<button type="button" class="danger" id="ms-clear">🧹 Limpar a mesa</button>' +
    '<button type="button" class="ghost" id="ms-close">Fechar</button></div>' +
    '<div class="row" id="ms-confirm" style="display:none">' +
    '<span>Apagar <b>tudo</b> da mesa? Elementos, figurinhas, textos, molduras, vídeos e fundo.</span>' +
    '<button type="button" class="danger" id="ms-clear-yes">Sim, limpar tudo</button>' +
    '<button type="button" class="ghost" id="ms-clear-no">Cancelar</button></div>';
  document.body.appendChild(panel);

  function note() {
    var f = FORMATS[formatId];
    var text;
    if (formatId === '9:16') {
      text = '<b>9:16 (padrão)</b> — story inteiro, sem corte. PNG e vídeo saem 1080×1920.';
    } else if (f.mode === 'cover') {
      text = '<b>' + f.label + '</b> — exporta o <b>centro</b> do story em ' + f.W + '×' + f.H +
        '. A parte escura no preview fica fora; deixa o importante dentro da faixa clara. ' +
        'Modelo feito em 9:16 não quebra: só o quadro muda, reposiciona o que ficar fora.';
    } else {
      text = '<b>16:9 Horizontal</b> — o story inteiro entra no meio em 1920×1080, com as laterais ' +
        'preenchidas pelo fundo desfocado. Nada é cortado.';
    }
    panel.querySelector('#adsp-mesa-note').innerHTML = text;
    btn.textContent = '🧹 Mesa · ' + formatId;
    Array.prototype.forEach.call(panel.querySelectorAll('[data-format]'), function (b) {
      b.classList.toggle('active', b.dataset.format === formatId);
      b.classList.toggle('ghost', b.dataset.format !== formatId);
    });
  }
  function setFormat(id) {
    formatId = id;
    try { localStorage.setItem('midia-adsp-formato-v1', id); } catch (e) {}
    note();
    updateGuide();
    toast('Dimensão ' + FORMATS[id].label + ' — vale pro preview (guia), PNG e vídeo exportado.');
  }
  Array.prototype.forEach.call(panel.querySelectorAll('[data-format]'), function (b) {
    b.onclick = function () { setFormat(b.dataset.format); };
  });
  btn.onclick = function () {
    var open = panel.style.display !== 'block';
    panel.style.display = open ? 'block' : 'none';
    if (open) note();
  };
  panel.querySelector('#ms-close').onclick = function () { panel.style.display = 'none'; };

  /* ---------- limpar a mesa ---------- */
  panel.querySelector('#ms-clear').onclick = function () {
    panel.querySelector('#ms-confirm').style.display = 'flex';
  };
  panel.querySelector('#ms-clear-no').onclick = function () {
    panel.querySelector('#ms-confirm').style.display = 'none';
  };
  panel.querySelector('#ms-clear-yes').onclick = function () {
    var ed = window.__ADSP_EDITOR__;
    panel.querySelector('#ms-confirm').style.display = 'none';
    if (!ed || !ed.setDoc) { toast('Editor ainda carregando — tenta de novo.'); return; }
    /* vídeos e legenda saem junto (ficam só no aparelho, não no doc) */
    var V = window.__ADSP_VIDEO__;
    if (V && V.remove && (!V.hasVideo || V.hasVideo())) V.remove(); /* vídeos de moldura saem ao limpar o doc */
    if (window.__ADSP_CAPTIONS__ && window.__ADSP_CAPTIONS__.clear) window.__ADSP_CAPTIONS__.clear();
    /* setDoc entra no histórico: o Desfazer do editor volta a mesa
       (elementos e fundo; vídeos precisam ser recolocados) */
    ed.setDoc({
      bg: { type: 'preset', presetId: 'verde', zoom: 1, ox: 0, oy: 0, dim: 0 },
      elements: []
    });
    if (ed.select) ed.select(null);
    panel.style.display = 'none';
    toast('Mesa limpa. Se foi sem querer, toca em Desfazer — elementos e fundo voltam (vídeos precisam recolocar).');
  };

  /* ---------- guia de corte no preview ---------- */
  var guideTop = document.createElement('div');
  guideTop.className = 'adsp-format-guide';
  guideTop.innerHTML = '<span>fora do quadro</span>';
  var guideBottom = document.createElement('div');
  guideBottom.className = 'adsp-format-guide';
  guideBottom.innerHTML = '<span>fora do quadro</span>';
  function updateGuide() {
    var canvas = document.querySelector('#root [role="application"]');
    btn.style.display = canvas ? 'block' : 'none';
    if (!canvas) return;
    var f = FORMATS[formatId];
    if (f.mode !== 'cover' || formatId === '9:16') {
      guideTop.style.display = 'none';
      guideBottom.style.display = 'none';
      return;
    }
    /* faixa central que entra na exportação, em % da altura do story */
    var cropH = 1080 * f.H / f.W;           /* altura do corte em coords do doc */
    var marginPct = Math.max(0, (1920 - cropH) / 2 / 1920 * 100);
    if (guideTop.parentNode !== canvas) canvas.appendChild(guideTop);
    if (guideBottom.parentNode !== canvas) canvas.appendChild(guideBottom);
    guideTop.style.display = 'block';
    guideBottom.style.display = 'block';
    guideTop.style.top = '0';
    guideTop.style.height = marginPct + '%';
    guideTop.style.borderBottom = '2px dashed #FFFFFF';
    guideTop.querySelector('span').style.bottom = '6px';
    guideBottom.style.bottom = '0';
    guideBottom.style.top = 'auto';
    guideBottom.style.height = marginPct + '%';
    guideBottom.style.borderTop = '2px dashed #FFFFFF';
    guideBottom.querySelector('span').style.top = '6px';
  }
  var observer = new MutationObserver(updateGuide);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  setInterval(updateGuide, 800);
  note();
  updateGuide();

  /* ---------- PNG na dimensão escolhida ----------
     Em 9:16 o Baixar nativo segue igual. Nas outras dimensões,
     intercepta e exporta o quadro certo a partir do render do editor. */
  document.addEventListener('click', function (e) {
    if (formatId === '9:16') return;
    var target = e.target.closest ? e.target.closest('button') : null;
    if (!target || target.textContent.trim() !== 'Baixar') return; /* só o Baixar do topo (não o 'Baixar assim mesmo' do vídeo) */
    if (target.id && target.id.indexOf('adsp-') === 0) return;
    var ed = window.__ADSP_EDITOR__;
    if (!ed || typeof window.__ADSP_RENDER__ !== 'function') return;
    e.preventDefault();
    e.stopPropagation();
    var f = FORMATS[formatId];
    window.__ADSP_RENDER__(ed.doc, 1).then(function (rendered) {
      var out = document.createElement('canvas');
      out.width = f.W; out.height = f.H;
      var ctx = out.getContext('2d');
      if (f.mode === 'fit') {
        ctx.filter = 'blur(60px) brightness(0.75)';
        var s = Math.max(f.W / 1080, f.H / 1920) * 1.15;
        ctx.drawImage(rendered, (f.W - 1080 * s) / 2, (f.H - 1920 * s) / 2, 1080 * s, 1920 * s);
        ctx.filter = 'none';
        var s2 = Math.min(f.W / 1080, f.H / 1920);
        ctx.drawImage(rendered, (f.W - 1080 * s2) / 2, (f.H - 1920 * s2) / 2, 1080 * s2, 1920 * s2);
      } else {
        var cropH = 1080 * f.H / f.W;
        ctx.drawImage(rendered, 0, (1920 - cropH) / 2, 1080, cropH, 0, 0, f.W, f.H);
      }
      out.toBlob(function (blob) {
        if (!blob) { toast('Não consegui gerar o PNG nessa dimensão.'); return; }
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = 'adsp-' + formatId.replace(':', 'x') + '-' +
          new Date().toISOString().slice(0, 10) + '.png';
        a.click();
        setTimeout(function () { URL.revokeObjectURL(url); }, 120000);
        toast('PNG ' + f.W + '×' + f.H + ' (' + formatId + ') baixado.');
      }, 'image/png');
    }).catch(function () {
      toast('Não consegui gerar o PNG nessa dimensão. Tenta de novo.');
    });
  }, true);
})();
