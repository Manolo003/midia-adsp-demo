/* Mídia ADSP — formatos de moldura da colagem + fechamento de pontas
   (2026-12-20, cache v15). Pedido do Manoel: "mais modelos de foto,
   molds e tal, lá no individual o que adiciona na colagem, digo
   formatos das mídias" + o que fosse necessário analisando os ajustes
   do dia.

   Geometria única das molduras (preview, PNG, vídeo exportado e
   miniatura do seletor usam a MESMA forma): formas de canto
   arredondado (rounded/sharp/arch/arch-down/asym/asym2/soft/circle/
   oval/pill/egg/drop/blob), formas recortadas por polígono (heart/
   diamond/hexagon/octagon/pentagon/shield/banner/star) e especiais
   (polaroid/double). Todas aceitam foto E vídeo, ajuste com os dedos
   (colagem.js) e borda/cor editáveis (accentColor + frameBorderW).

   Análise dos ajustes de hoje — pontas fechadas aqui:
   - botões flutuantes da esquerda se sobrepunham (💬 Legenda e
     ✎ Ajustar foto no mesmo canto/altura): pilha reorganizada;
   - no modo de ajuste da moldura, os flutuantes saem da frente;
   - vídeos (fundo + molduras) pausam quando o app sai da tela e
     voltam sozinhos — desempenho/bateria com vários vídeos juntos
     (não pausa durante a exportação). */
(function () {
  'use strict';

  /* ---------- polígonos (coordenadas 0..1) ---------- */
  function heartPoints() {
    var pts = [];
    for (var i = 0; i <= 40; i++) {
      var t = (i / 40) * Math.PI * 2;
      var x = 16 * Math.pow(Math.sin(t), 3);
      var y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
      pts.push([0.5 + x / 33, 0.51 - y / 35.5]);
    }
    return pts;
  }
  function starPoints(n, inner) {
    var pts = [];
    for (var i = 0; i < n * 2; i++) {
      var r = i % 2 === 0 ? 0.5 : inner;
      var a = (i / (n * 2)) * Math.PI * 2 - Math.PI / 2;
      pts.push([0.5 + r * Math.cos(a), 0.5 + r * Math.sin(a)]);
    }
    return pts;
  }
  function leafPoints(mirror) {
    var pts = [];
    for (var i = 0; i <= 24; i++) {
      var t = i / 24;
      var x = 0.06 + 0.88 * t, y = 0.94 - 0.88 * t - 0.34 * Math.sin(t * Math.PI);
      pts.push(mirror ? [1 - x, y] : [x, y]);
    }
    for (var j = 24; j >= 0; j--) {
      var u = j / 24;
      var x2 = 0.06 + 0.88 * u, y2 = 0.94 - 0.88 * u + 0.34 * Math.sin(u * Math.PI);
      pts.push(mirror ? [1 - x2, y2] : [x2, y2]);
    }
    return pts;
  }
  function dropInvPoints() {
    var pts = [];
    for (var i = 0; i <= 36; i++) {
      var t = (i / 36) * Math.PI * 2;
      var x = 0.5 + 0.46 * Math.sin(t);
      var y = 0.52 - 0.48 * Math.cos(t) + 0.16 * Math.cos(t) * Math.abs(Math.cos(t));
      pts.push([x, Math.max(0.01, Math.min(0.99, y))]);
    }
    return pts;
  }
  function polyPoints(frame) {
    switch (frame) {
      case 'heart': return heartPoints();
      case 'star': return starPoints(12, 0.40);
      case 'diamond': return [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]];
      case 'hexagon': return [[0.25, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0.25, 1], [0, 0.5]];
      case 'octagon': return [[0.30, 0], [0.70, 0], [1, 0.30], [1, 0.70], [0.70, 1], [0.30, 1], [0, 0.70], [0, 0.30]];
      case 'pentagon': return [[0.5, 0], [1, 0.38], [0.81, 1], [0.19, 1], [0, 0.38]];
      case 'shield': return [[0.06, 0.04], [0.94, 0.04], [0.94, 0.42], [0.90, 0.66], [0.76, 0.85], [0.5, 1], [0.24, 0.85], [0.10, 0.66], [0.06, 0.42]];
      case 'banner': return [[0, 0], [1, 0], [1, 1], [0.5, 0.86], [0, 1]];
      /* v23: +11 formas */
      case 'v23-cruz': return [[0.38, 0], [0.62, 0], [0.62, 0.3], [1, 0.3], [1, 0.52], [0.62, 0.52], [0.62, 1], [0.38, 1], [0.38, 0.52], [0, 0.52], [0, 0.3], [0.38, 0.3]];
      case 'v23-estrela5': return starPoints(5, 0.24);
      case 'v23-triangulo': return [[0.5, 0], [1, 1], [0, 1]];
      case 'v23-trapezio': return [[0.18, 0], [0.82, 0], [1, 1], [0, 1]];
      case 'v23-seta': return [[0, 0.22], [0.62, 0.22], [0.62, 0], [1, 0.5], [0.62, 1], [0.62, 0.78], [0, 0.78]];
      case 'v23-casa': return [[0.5, 0], [1, 0.34], [0.9, 0.34], [0.9, 1], [0.1, 1], [0.1, 0.34], [0, 0.34]];
      case 'v23-folha': return leafPoints(false);
      case 'v23-folha2': return leafPoints(true);
      case 'v23-gota-inv': return dropInvPoints();
      case 'v23-sino': return [[0.5, 0], [0.62, 0.06], [0.7, 0.2], [0.72, 0.55], [0.86, 0.86], [0.92, 0.92], [0.08, 0.92], [0.14, 0.86], [0.28, 0.55], [0.3, 0.2], [0.38, 0.06]];
      default: return null;
    }
  }

  /* ---------- raios dos cantos [TL,TR,BR,BL] como {x,y} em px do doc ---------- */
  function radii(frame, O, Q) {
    var G = Math.min(O, Q);
    function r(x, y) { return { x: x, y: y == null ? x : y }; }
    switch (frame) {
      case 'sharp': case 'polaroid': return [r(0), r(0), r(0), r(0)];
      case 'arch': return [r(O / 2, Q * 0.42), r(O / 2, Q * 0.42), r(G * 0.06), r(G * 0.06)];
      case 'arch-down': return [r(G * 0.06), r(G * 0.06), r(O / 2, Q * 0.42), r(O / 2, Q * 0.42)];
      case 'asym': return [r(G * 0.34), r(G * 0.05), r(G * 0.34), r(G * 0.05)];
      case 'asym2': return [r(G * 0.05), r(G * 0.34), r(G * 0.05), r(G * 0.34)];
      case 'soft': return [r(G * 0.20), r(G * 0.20), r(G * 0.20), r(G * 0.20)];
      case 'circle': case 'oval': case 'pill':
        return [r(O / 2, Q / 2), r(O / 2, Q / 2), r(O / 2, Q / 2), r(O / 2, Q / 2)];
      case 'egg': return [r(O * 0.50, Q * 0.58), r(O * 0.50, Q * 0.58), r(O * 0.50, Q * 0.42), r(O * 0.50, Q * 0.42)];
      case 'drop': return [r(G * 0.06), r(O * 0.50, Q * 0.50), r(O * 0.50, Q * 0.50), r(O * 0.50, Q * 0.50)];
      case 'blob': return [r(O * 0.58, Q * 0.55), r(O * 0.42, Q * 0.48), r(O * 0.55, Q * 0.52), r(O * 0.45, Q * 0.45)];
      case 'double': return [r(G * 0.10), r(G * 0.10), r(G * 0.10), r(G * 0.10)];
      case 'v23-arco-duplo': return [r(O / 2, Q * 0.42), r(O / 2, Q * 0.42), r(G * 0.06), r(G * 0.06)];
      default: return [r(G * 0.09), r(G * 0.09), r(G * 0.09), r(G * 0.09)]; /* rounded */
    }
  }

  function path(ctx, el, O, Q) {
    var frame = (el && el.frame) || 'rounded';
    ctx.beginPath();
    var pts = polyPoints(frame);
    if (pts) {
      pts.forEach(function (p, i) {
        var x = -O / 2 + p[0] * O, y = -Q / 2 + p[1] * Q;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.closePath();
      return;
    }
    if (frame === 'polaroid') {
      /* foto recuada dentro da moldura branca (faixa maior embaixo) */
      var mx = O * 0.055, mt = O * 0.055, mb = Q * 0.20;
      ctx.rect(-O / 2 + mx, -Q / 2 + mt, O - mx * 2, Q - mt - mb);
      return;
    }
    ctx.roundRect(-O / 2, -Q / 2, O, Q, radii(frame, O, Q));
  }

  function border(ctx, el, O, Q, fallbackColor) {
    if (!el || (!el.frameBorder && el.frame !== 'polaroid')) return;
    var color = el.accentColor || fallbackColor || '#C9A227';
    var w = Math.max(3, O * (el.frameBorderW || 0.01));
    ctx.save();
    if (el.frame === 'polaroid') {
      /* papel branco só na faixa da moldura (a foto já foi desenhada) */
      ctx.beginPath();
      ctx.rect(-O / 2, -Q / 2, O, Q);
      var mx = O * 0.055, mt = O * 0.055, mb = Q * 0.20;
      ctx.rect(-O / 2 + mx, -Q / 2 + mt, O - mx * 2, Q - mt - mb);
      ctx.fillStyle = (color === '#C9A227' || color === '#FFFFFF') ? '#FFFFFF' : color;
      ctx.fill('evenodd');
      ctx.strokeStyle = 'rgba(0,0,0,0.18)';
      ctx.lineWidth = Math.max(2, O * 0.004);
      ctx.strokeRect(-O / 2, -Q / 2, O, Q);
      ctx.restore();
      return;
    }
    path(ctx, el, O, Q);
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.stroke();
    if (el.frame === 'double' || el.frame === 'v23-arco-duplo') {
      var inset = w * 2.2;
      ctx.beginPath();
      ctx.roundRect(-O / 2 + inset, -Q / 2 + inset, O - inset * 2, Q - inset * 2,
        radii(el.frame, O - inset * 2, Q - inset * 2));
      ctx.lineWidth = Math.max(2, w * 0.55);
      ctx.stroke();
    }
    ctx.restore();
  }

  /* ---------- estilo do preview (mesma forma do canvas) ---------- */
  function radiusCss(frame, aspect) {
    var O = 100, Q = 100 * (aspect || 1);
    var rs = radii(frame, O, Q);
    function pct(v, total) { return Math.min(50, (v / total) * 100).toFixed(1) + '%'; }
    var horiz = rs.map(function (p) { return pct(p.x, O); }).join(' ');
    var vert = rs.map(function (p) { return pct(p.y, Q); }).join(' ');
    return horiz + ' / ' + vert;
  }
  function clipCss(frame) {
    var pts = polyPoints(frame);
    if (!pts) return undefined;
    return 'polygon(' + pts.map(function (p) {
      return (p[0] * 100).toFixed(1) + '% ' + (p[1] * 100).toFixed(1) + '%';
    }).join(',') + ')';
  }
  function previewStyle(el) {
    var frame = (el && el.frame) || 'rounded';
    var style = {};
    var clip = clipCss(frame);
    if (clip) style.clipPath = clip;
    else style.borderRadius = radiusCss(frame, el.aspect);
    if (frame === 'polaroid') {
      style.background = (el.accentColor && el.accentColor !== '#C9A227' && el.accentColor !== '#FFFFFF') ? el.accentColor : '#FFFFFF';
      style.boxShadow = '0 1.2cqw 3cqw rgba(0,0,0,0.35)';
      return style;
    }
    if (el.frameBorder) {
      var bw = ((el.w || 620) * (el.frameBorderW || 0.01) / 10.8).toFixed(2) + 'cqw';
      var color = el.accentColor || '#C9A227';
      if (clip) {
        /* borda seguindo o recorte: contorno por sombras direcionais */
        style.filter = 'drop-shadow(' + bw + ' 0 0 ' + color + ') drop-shadow(-' + bw +
          ' 0 0 ' + color + ') drop-shadow(0 ' + bw + ' 0 ' + color + ') drop-shadow(0 -' +
          bw + ' 0 ' + color + ')';
      } else {
        style.border = bw + ' solid ' + color;
        if (frame === 'double' || frame === 'v23-arco-duplo') {
          style.outline = 'calc(' + bw + ' * 0.55) solid ' + color;
          style.outlineOffset = 'calc(' + bw + ' * -2.2)';
        }
      }
    }
    return style;
  }
  /* foto/vídeo dentro da polaroid fica recuada (preview) */
  function mediaInset(el) {
    if (!el || el.frame !== 'polaroid') return null;
    return { top: '4.4%', left: '5.5%', width: '89%', height: '75.6%' };
  }
  function thumbStyle(frame, aspect, opts) {
    var el = { frame: frame, aspect: aspect, w: 620, frameBorder: !!(opts && opts.frameBorder),
      frameBorderW: opts && opts.frameBorderW, accentColor: (opts && opts.accentColor) || '#C9A227' };
    var style = previewStyle(el);
    if (frame === 'polaroid') {
      style.background = 'linear-gradient(150deg,#1D5C3F,#0B2E22)';
      style.border = '6px solid #F7F1DE';
      style.borderBottomWidth = '20px';
      style.boxShadow = 'none';
    }
    if (style.border) style.border = style.border.replace(/[\d.]+cqw/, '3px');
    if (style.outline) style.outline = style.outline.replace(/calc\([^)]*\)/, '2px');
    if (style.outlineOffset) style.outlineOffset = '-7px';
    if (style.filter) style.filter = style.filter.replace(/[\d.]+cqw/g, '2px');
    return style;
  }

  /* MESCLA (colagem.js guarda edit/done/isEditing no mesmo objeto) */
  window.__ADSP_FRAME__ = Object.assign(window.__ADSP_FRAME__ || {}, {
    path: path, border: border, radii: radii, polyPoints: polyPoints,
    previewStyle: previewStyle, mediaInset: mediaInset, thumbStyle: thumbStyle,
    clipCss: clipCss, radiusCss: radiusCss
  });

  /* ---------- análise de hoje: pilha de botões sem sobreposição ---------- */
  var css = [
    /* esquerda: 💬 Legenda (84) · 🎬 Vídeo na moldura (148) · ✎ Ajustar foto (212) */
    '#adsp-frame-chip{bottom:calc(212px + env(safe-area-inset-bottom,0px))!important}',
    '#adsp-frame-video-bar{bottom:calc(276px + env(safe-area-inset-bottom,0px))!important}',
    /* ajustando a foto/vídeo dentro da moldura: flutuantes saem da frente */
    'body.adsp-frame-editing #adsp-legenda-btn,body.adsp-frame-editing #adsp-mesa-btn,' +
    'body.adsp-frame-editing #adsp-frame-chip{display:none!important}'
  ].join('');
  var style = document.createElement('style');
  style.textContent = css;
  (document.head || document.documentElement).appendChild(style);

  /* ---------- desempenho: pausa vídeos com o app fora da tela ---------- */
  var autoPaused = [];
  function allVideos() {
    var list = [];
    if (window.__ADSP_VIDEO_EL__) list.push(window.__ADSP_VIDEO_EL__);
    var reg = window.__ADSP_FRAME_VIDEOS__ || {};
    Object.keys(reg).forEach(function (id) { if (reg[id] && reg[id].el) list.push(reg[id].el); });
    return list;
  }
  function exportingNow() {
    var btn = document.getElementById('av-export');
    return !!btn && /Exportando/.test(btn.textContent || '');
  }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      if (exportingNow()) return; /* exportação em tempo real não pausa */
      autoPaused = allVideos().filter(function (v) { return !v.paused; });
      autoPaused.forEach(function (v) { try { v.pause(); } catch (e) {} });
    } else if (autoPaused.length) {
      var resume = autoPaused;
      autoPaused = [];
      resume.forEach(function (v) { if (v.isConnected) v.play().catch(function () {}); });
    }
  });
})();
