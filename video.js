/* Mídia ADSP — vídeo de fundo + rolagem livre (2026-12-20)
   Camada por cima do editor: o vídeo fica NESTE aparelho (não sobe pra
   biblioteca compartilhada nem entra no modelo salvo). Figurinhas, textos
   e modelos continuam por cima; a exportação gera vídeo 1080×1920 com
   canvas.captureStream + MediaRecorder (MP4 se o navegador suportar,
   senão WebM) e o áudio original quando o navegador permite capturar. */
(function () {
  'use strict';
  var MAX_SECONDS = 60;
  var MAX_MB = 250;

  var css = [
    /* ---- rolagem livre: a página rola inteira, o story acompanha ---- */
    'html,body,#root{height:auto!important;min-height:100%}',
    'body{overscroll-behavior-y:auto!important}',
    '#root .h-dvh{height:auto!important;min-height:calc(100dvh - var(--adsp-bar,0px))}',
    '#root header{position:sticky;top:var(--adsp-bar,0px);z-index:60;background:var(--bg)}',
    '#root nav[aria-label="Ferramentas do editor"]{position:sticky;bottom:0;z-index:60}',
    /* O contêiner do story nasce com container-type:size, que colapsa a
       altura (não cresce com o filho) e fazia o canvas transbordar por
       cima do painel de figurinhas. Normal + altura automática = o story
       ocupa o espaço dele no fluxo e o painel aparece embaixo. */
    '#root div:has(>[role="application"]){flex:none!important;height:auto!important;width:100%;container-type:normal!important;padding:2px 0 12px}',
    /* Story em tamanho sensato (não gigante cobrindo a tela) e
       touch-action:pan-y no FUNDO: deslizar o dedo sobre a foto rola a
       página inteira, com o story subindo/descendo junto. Figurinha,
       texto e alças mantêm touch-action:none (inline no editor), então
       arrastar/pinçar o elemento continua manipulando o elemento. */
    '#root [role="application"]{position:relative!important;inset:auto!important;margin:0 auto!important;width:min(86vw,340px,38dvh)!important;height:auto!important;touch-action:pan-y!important}',
    '#root section{max-height:none!important;position:relative;z-index:auto}',
    '#root section>div.overflow-y-auto{overflow:visible!important;flex:none!important}',
    '@media (min-width:1024px){#root [role="application"]{width:min(42vw,420px)!important}}',
    /* ---- barra de vídeo ---- */
    '#adsp-video-bar{margin:0 12px 10px;padding:10px 12px;border:1px solid var(--border);border-radius:16px;background:var(--surface);color:var(--text);font:600 13px Archivo,system-ui,sans-serif}',
    '#adsp-video-bar .row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}',
    '#adsp-video-bar button{border:0;border-radius:999px;padding:9px 14px;min-height:38px;font-weight:800;cursor:pointer;background:#FFFFFF;color:#111111;font-size:13px}',
    '#adsp-video-bar button.ghost{background:transparent;color:#EDEDED;border:1px solid rgba(255,255,255,.55)}',
    '#adsp-video-bar button:disabled{opacity:.5;cursor:wait}',
    '#adsp-video-bar .info{flex:1;min-width:160px;color:var(--dim);font-weight:600;line-height:1.4}',
    '#adsp-video-bar .info b{color:var(--text)}',
    '#adsp-video-bar label.zoom{display:flex;align-items:center;gap:6px;color:var(--dim);font-size:12px}',
    '#adsp-video-bar input[type=range]{width:90px;accent-color:#FFFFFF}',
    '#adsp-video-bar select{background:#161616;color:#FFFFFF;border:1px solid rgba(255,255,255,.55);border-radius:999px;padding:7px 9px;font:700 12px Archivo,system-ui,sans-serif}',
    '#adsp-top-btn{position:fixed;right:14px;bottom:148px;z-index:70;display:none;border:1px solid rgba(255,255,255,.6);border-radius:999px;padding:10px 14px;background:#111111;color:#EDEDED;font:800 13px Archivo,system-ui,sans-serif;box-shadow:0 10px 26px rgba(0,0,0,.5);cursor:pointer}',
    /* ---- edição do vídeo de fundo (igual à foto: pan + zoom) ---- */
    '#adsp-video-edit-overlay{position:absolute;inset:0;z-index:90;touch-action:none;cursor:grab;border:3px dashed #FFFFFF;border-radius:12px;box-sizing:border-box}',
    '#adsp-video-edit-overlay:active{cursor:grabbing}',
    '#adsp-video-edit-overlay .chip{position:absolute;top:8px;left:50%;transform:translateX(-50%);background:rgba(17,17,17,.88);color:#EDEDED;border:1px solid rgba(255,255,255,.6);border-radius:999px;padding:6px 12px;font:800 12px Archivo,system-ui,sans-serif;white-space:nowrap;pointer-events:none}',
    '#adsp-video-bar button.active{background:#EDEDED;color:#111111;border-color:#EDEDED}',
    /* botão flutuante: entrada do vídeo impossível de perder — a barra
       acima do story rola pra fora da tela com a rolagem livre */
    '#adsp-video-fab{position:fixed;right:14px;bottom:calc(84px + env(safe-area-inset-bottom,0px));z-index:71;display:none;border:0;border-radius:999px;padding:14px 20px;background:#FFFFFF;color:#111111;font:800 15px Archivo,system-ui,sans-serif;box-shadow:0 12px 30px rgba(0,0,0,.55);cursor:pointer}',
    '#adsp-video-fab:active{transform:scale(.96)}'
  ].join('');
  var style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);

  var videoEl = null;      // <video> de fundo dentro do canvas do story
  var objectUrl = null;
  var fileName = '';
  var duration = 0;
  var exporting = false;
  var cancelExport = false;
  /* Enquadramento do vídeo, igual ao da foto de fundo (bg.zoom/ox/oy):
     zoom + deslocamento em % do story. Vale p/ preview, PNG e vídeo. */
  var transform = { zoom: 1, ox: 0, oy: 0, brightness: 1 };
  window.__ADSP_VIDEO_TRANSFORM__ = transform;
  var editingVideo = false;
  var editOverlay = null;
  var audioCtx = null, audioDest = null;
  var audioNodes = new WeakMap(); /* el -> {cap, spk} */

  function canvasEl() {
    return document.querySelector('#root [role="application"]');
  }
  function toast(msg) {
    var t = document.getElementById('adsp-toast');
    if (t) {
      t.textContent = msg;
      t.style.opacity = '1';
      clearTimeout(toast._t);
      toast._t = setTimeout(function () { t.style.opacity = '0'; }, 4600);
    }
  }
  function fmtTime(s) {
    s = Math.max(0, Math.round(s || 0));
    return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
  }
  function supportedMime() {
    if (typeof MediaRecorder === 'undefined') return null;
    var list = [
      'video/mp4;codecs=avc1.640028,mp4a.40.2',
      'video/mp4;codecs=avc1,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm'
    ];
    for (var i = 0; i < list.length; i++) {
      try { if (MediaRecorder.isTypeSupported(list[i])) return list[i]; } catch (e) {}
    }
    return null;
  }
  function frameVideoEntries() {
    var reg = window.__ADSP_FRAME_VIDEOS__ || {};
    return Object.keys(reg).map(function (id) { return { id: id, entry: reg[id] }; })
      .filter(function (x) { return x.entry && x.entry.el; });
  }
  function hasAnyVideo() { return !!videoEl || frameVideoEntries().length > 0; }
  function exportFormatLabel() {
    var m = supportedMime();
    if (!m) return null;
    return m.indexOf('mp4') !== -1 ? 'MP4' : 'WebM';
  }

  /* ---------- duração real dos vídeos (correção v12) ----------
     Vídeo de celular/WhatsApp muitas vezes reporta duration=Infinity
     (ou NaN) no loadedmetadata. Sem tratar, a duração gravada ficava 0
     e a exportação usava só o maior vídeo CONHECIDO — ex.: fundo de
     1min ilegível + moldura de 4s = exportação cortada em 4s.
     resolveDuration ouve durationchange e usa o seek trick (pular pro
     fim força o navegador a revelar a duração real), voltando pro zero.
     computeExportTotal: maior vídeo até 60s; se algum continuar
     ilegível, assume 60s (nunca corta pelo vídeo curto conhecido). */
  /*__PURE_START__*/
  function finiteDur(el) {
    var d = el && el.duration;
    return (typeof d === 'number' && isFinite(d) && d > 0) ? d : 0;
  }
  function seekableEnd(el) {
    try {
      var s = el && el.seekable;
      if (s && s.length) {
        var e = s.end(s.length - 1);
        if (typeof e === 'number' && isFinite(e) && e > 0) return e;
      }
    } catch (err) {}
    return 0;
  }
  /* Maior duração já observada deste vídeo. NUNCA confiar na primeira
     leitura finita: MP4 fragmentado (vídeo de culto/WhatsApp) reporta
     no loadedmetadata só o primeiro fragmento (~4s) e corrige depois
     via durationchange; a v12 cacheava essa primeira leitura e a
     exportação saía com 4s mesmo com a UI mostrando a duração certa.
     Aqui vale o MAIOR valor entre duration, fim do seekable e o maior
     currentTime já visto tocando (prova de que o vídeo é pelo menos
     aquilo). */
  function noteDuration(el) {
    if (!el) return 0;
    var best = Math.max(finiteDur(el), seekableEnd(el), el.__adspDurationMax || 0);
    if (best > 0) el.__adspDurationMax = best;
    return best;
  }
  function bestDuration(el) { return noteDuration(el); }
  function hookSeenTime(el) {
    if (!el || el.__adspSeenHook || !el.addEventListener) return;
    el.__adspSeenHook = true;
    el.addEventListener('timeupdate', function () {
      try {
        if (!el.seeking && el.currentTime > 0 && el.currentTime < 7200) {
          if (el.currentTime > (el.__adspDurationMax || 0)) {
            el.__adspDurationMax = el.currentTime;
          }
        }
      } catch (e) {}
    });
  }
  /* Resolve a duração REAL: seek trick (pular pro fim força o navegador
     a parsear os fragmentos e revelar a duração inteira) + espera a
     leitura estabilizar (700ms sem durationchange), ficando com o
     MAIOR valor observado — nunca com a primeira leitura. */
  function resolveDuration(el, timeoutMs) {
    if (!el) return Promise.resolve(0);
    hookSeenTime(el);
    var cached = el.__adspDuration || 0;
    var now = noteDuration(el);
    if (el.__adspDurationStable && cached > 0 && now <= cached + 0.25) {
      return Promise.resolve(Math.max(cached, now));
    }
    if (el.__adspDurPromise) return el.__adspDurPromise;
    el.__adspDurPromise = new Promise(function (resolve) {
      var done = false, sought = false, quiet = null;
      var prevTime = 0;
      try { prevTime = el.currentTime || 0; } catch (e) {}
      var hard = setTimeout(function () { finish(); }, timeoutMs || 5000);
      function cleanup() {
        clearTimeout(hard);
        clearTimeout(quiet);
        el.removeEventListener('durationchange', onChange);
        el.removeEventListener('loadedmetadata', onChange);
        el.removeEventListener('canplaythrough', onChange);
        el.removeEventListener('loadedmetadata', trySeek);
      }
      function finish() {
        if (done) return;
        done = true;
        cleanup();
        var best = noteDuration(el);
        if (best > 0) {
          el.__adspDuration = best;
          el.__adspDurationStable = true;
        }
        el.__adspDurPromise = null;
        if (sought) { try { el.currentTime = prevTime || 0; } catch (e) {} }
        resolve(best || 0);
      }
      function armQuiet() {
        clearTimeout(quiet);
        quiet = setTimeout(function () {
          if (noteDuration(el) > 0) finish();
        }, 700);
      }
      function onChange() { noteDuration(el); armQuiet(); }
      function trySeek() {
        if (done || sought || el.readyState < 1) return;
        sought = true;
        try { el.currentTime = 1e7; } catch (e) { sought = false; }
        armQuiet();
      }
      el.addEventListener('durationchange', onChange);
      el.addEventListener('loadedmetadata', onChange);
      el.addEventListener('canplaythrough', onChange);
      if (el.readyState >= 1) trySeek();
      else el.addEventListener('loadedmetadata', trySeek);
      armQuiet();
    });
    return el.__adspDurPromise;
  }
  function computeExportTotal(durations, maxSeconds) {
    var known = (durations || []).filter(function (d) { return d > 0; });
    var hasUnknown = (durations || []).some(function (d) { return !(d > 0); });
    if (hasUnknown || !known.length) return maxSeconds;
    return Math.min(Math.max.apply(null, known), maxSeconds);
  }
  /* Decide o destino do arquivo exportado comparando o que era pra ser
     (total), quanto tempo a gravação realmente rodou (wall), a duração
     que o arquivo declara (probed) e o tamanho dele:
     - 'ok': arquivo declara duração compatível;
     - 'patch': conteúdo está lá (gravou o tempo todo e o tamanho bate)
       mas o metadado declara curto — corrigir metadado MP4;
     - 'short': saiu curto de verdade — avisar e oferecer tentar de novo. */
  function decideExportOutcome(probed, wall, total, sizeBytes) {
    var expect = total > 0 ? total : wall;
    if (!(expect > 0)) return 'ok';
    if (probed > 0 && probed >= expect * 0.92) return 'ok';
    var sizeOk = sizeBytes >= expect * 120000; /* piso ~0,96 Mbps */
    if (sizeOk && wall >= expect * 0.9) return 'patch';
    return 'short';
  }
  /* Corrige a duração declarada nos boxes mvhd/tkhd/mdhd de um MP4
     (o muxer do Chrome às vezes grava duração curta no metadado e a
     galeria/Instagram mostram 4s num arquivo de 1min). Retorna um novo
     ArrayBuffer, ou null se a estrutura não for reconhecida. */
  function patchMp4Duration(buf, seconds) {
    try {
      if (!buf || !(seconds > 0)) return null;
      var view = new DataView(buf);
      var boxes = [];
      function walk(start, end, depth) {
        var off = start;
        while (off + 8 <= end) {
          var size = view.getUint32(off);
          var type = String.fromCharCode(
            view.getUint8(off + 4), view.getUint8(off + 5),
            view.getUint8(off + 6), view.getUint8(off + 7));
          var header = 8;
          if (size === 1) {
            size = view.getUint32(off + 8) * 4294967296 + view.getUint32(off + 12);
            header = 16;
          } else if (size === 0) {
            size = end - off;
          }
          if (size < header || off + size > end + 8) return false;
          var content = off + header;
          if (type === 'mvhd' || type === 'tkhd' || type === 'mdhd') {
            boxes.push({ type: type, content: content, size: size - header });
          }
          if ((type === 'moov' || type === 'trak' || type === 'mdia') && depth < 6) {
            if (!walk(content, Math.min(off + size, end), depth + 1)) return false;
          }
          off += size;
        }
        return true;
      }
      if (!walk(0, buf.byteLength, 0) || !boxes.length) return null;
      var mvhd = null;
      boxes.forEach(function (b) { if (b.type === 'mvhd') mvhd = b; });
      if (!mvhd) return null;
      function timescaleOf(b) {
        var version = view.getUint8(b.content);
        var at = b.content + (version === 1 ? 20 : 12);
        return view.getUint32(at);
      }
      var movieTimescale = timescaleOf(mvhd);
      if (!movieTimescale) return null;
      var out = buf.slice(0);
      var ov = new DataView(out);
      var patched = 0;
      boxes.forEach(function (b) {
        var version = ov.getUint8(b.content);
        var timescale = b.type === 'tkhd' ? movieTimescale : timescaleOf(b);
        if (!timescale) return;
        var dur = Math.round(seconds * timescale);
        if (b.type === 'tkhd') {
          if (version === 1) {
            ov.setUint32(b.content + 28, Math.floor(dur / 4294967296));
            ov.setUint32(b.content + 32, dur >>> 0);
          } else {
            ov.setUint32(b.content + 20, dur >>> 0);
          }
        } else if (version === 1) {
          ov.setUint32(b.content + 24, Math.floor(dur / 4294967296));
          ov.setUint32(b.content + 28, dur >>> 0);
        } else {
          ov.setUint32(b.content + 16, dur >>> 0);
        }
        patched++;
      });
      return patched ? out : null;
    } catch (e) { return null; }
  }
  /* ---------- MP4 íntegro e compatível (correção v18) ----------
     A gravação da tela do Manoel provou: exportava 0:39, a galeria
     mostrava 0:39 no contador, mas NENHUM player tocava inteiro —
     WhatsApp lia 0:02/774 kB, Instagram e galeria cortavam. Causa: o
     MediaRecorder do Chrome Android entrega MP4 FRAGMENTADO (fMP4:
     moov com mvex + pares moof/mdat, duração zerada no moov). Player
     que não entende fragmentação lê só o primeiro fragmento.
     Correção: REMUXAR no próprio app — ler as amostras dos fragmentos
     (tfhd/tfdt/trun) e escrever um MP4 progressivo de verdade:
     ftyp + moov completo (stts/ctts/stss/stsc/stsz/stco coerentes,
     durações certas) ANTES do mdat (faststart), sem moof/mvex.
     Sem recodificar: H.264/AAC originais, só a estrutura muda. */
  function mp4Boxes(view, start, end) {
    var out = [], off = start;
    while (off + 8 <= end) {
      var size = view.getUint32(off);
      var type = String.fromCharCode(view.getUint8(off + 4), view.getUint8(off + 5),
        view.getUint8(off + 6), view.getUint8(off + 7));
      var header = 8;
      if (size === 1) {
        size = view.getUint32(off + 8) * 4294967296 + view.getUint32(off + 12);
        header = 16;
      } else if (size === 0) size = end - off;
      if (size < header || off + size > end) return null;
      out.push({ type: type, start: off, size: size, header: header,
        content: off + header, end: off + size });
      off += size;
    }
    return off === end ? out : null;
  }
  function mp4Find(boxes, type) {
    for (var i = 0; i < (boxes || []).length; i++) if (boxes[i].type === type) return boxes[i];
    return null;
  }
  function mp4U64(view, off) {
    return view.getUint32(off) * 4294967296 + view.getUint32(off + 4);
  }
  /* monta um box a partir de pedaços Uint8Array */
  function mp4Box(type, parts) {
    var total = 8, i;
    for (i = 0; i < parts.length; i++) total += parts[i].length;
    var out = new Uint8Array(total);
    var v = new DataView(out.buffer);
    v.setUint32(0, total);
    for (i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    var off = 8;
    for (i = 0; i < parts.length; i++) { out.set(parts[i], off); off += parts[i].length; }
    return out;
  }
  function mp4Full(version, flags, bodyParts) {
    var head = new Uint8Array(4);
    head[0] = version;
    head[1] = (flags >> 16) & 255; head[2] = (flags >> 8) & 255; head[3] = flags & 255;
    return [head].concat(bodyParts);
  }
  function mp4U32s(values) {
    var out = new Uint8Array(values.length * 4);
    var v = new DataView(out.buffer);
    for (var i = 0; i < values.length; i++) v.setUint32(i * 4, values[i] >>> 0);
    return out;
  }
  function mp4I32s(values) {
    var out = new Uint8Array(values.length * 4);
    var v = new DataView(out.buffer);
    for (var i = 0; i < values.length; i++) v.setInt32(i * 4, values[i] | 0);
    return out;
  }
  /* agrupa valores consecutivos iguais em pares [count, value] (stts/ctts) */
  function mp4Runs(values) {
    var runs = [];
    for (var i = 0; i < values.length; i++) {
      if (runs.length && runs[runs.length - 1][1] === values[i]) runs[runs.length - 1][0]++;
      else runs.push([1, values[i]]);
    }
    return runs;
  }
  /* verifica integridade estrutural do MP4 final: moov completo antes
     do mdat, sem fragmentação, duração declarada coerente, tabelas de
     amostras apontando pra dentro do arquivo */
  function verifyMp4(buf, expectedSeconds) {
    var info = { ok: false, duration: 0, fragmented: false, moovBeforeMdat: false,
      tracks: 0, samples: 0, videoDuration: 0, audioDuration: 0,
      videoSamples: 0, reasons: [] };
    function fail(r) { if (info.reasons.indexOf(r) === -1) info.reasons.push(r); }
    try {
      if (!buf || buf.byteLength < 16) { fail('arquivo vazio'); return info; }
      var view = new DataView(buf);
      var top = mp4Boxes(view, 0, buf.byteLength);
      if (!top || !top.length || top[0].type !== 'ftyp') { fail('sem ftyp'); return info; }
      var moov = mp4Find(top, 'moov'), mdat = mp4Find(top, 'mdat');
      info.fragmented = !!mp4Find(top, 'moof');
      if (info.fragmented) fail('fragmentado (moof)');
      if (!moov || !mdat) { fail('sem moov/mdat'); return info; }
      info.moovBeforeMdat = moov.start < mdat.start;
      if (!info.moovBeforeMdat) fail('moov depois do mdat');
      var moovKids = mp4Boxes(view, moov.content, moov.end);
      if (!moovKids) { fail('moov ilegível'); return info; }
      if (mp4Find(moovKids, 'mvex')) { info.fragmented = true; fail('fragmentado (mvex)'); }
      var mvhd = mp4Find(moovKids, 'mvhd');
      if (!mvhd) { fail('sem mvhd'); return info; }
      var ver = view.getUint8(mvhd.content);
      var ts = view.getUint32(mvhd.content + (ver === 1 ? 20 : 12));
      var dur = ver === 1 ? mp4U64(view, mvhd.content + 24)
        : view.getUint32(mvhd.content + 16);
      info.duration = ts ? dur / ts : 0;
      var traks = moovKids.filter(function (b) { return b.type === 'trak'; });
      info.tracks = traks.length;
      if (!traks.length) fail('sem trilhas');
      var tablesOk = traks.length > 0;
      traks.forEach(function (trak) {
        var tk = mp4Boxes(view, trak.content, trak.end) || [];
        var mdia = mp4Find(tk, 'mdia');
        var mdiaKids = mdia ? (mp4Boxes(view, mdia.content, mdia.end) || []) : [];
        var mdhd = mp4Find(mdiaKids, 'mdhd');
        var hdlr = mp4Find(mdiaKids, 'hdlr');
        var kind = hdlr ? String.fromCharCode(view.getUint8(hdlr.content + 8),
          view.getUint8(hdlr.content + 9), view.getUint8(hdlr.content + 10),
          view.getUint8(hdlr.content + 11)) : '';
        var minf = mp4Find(mdiaKids, 'minf');
        var stbl = minf && mp4Find(mp4Boxes(view, minf.content, minf.end) || [], 'stbl');
        if (!stbl || !mdhd) { tablesOk = false; fail('trilha sem tabela'); return; }
        var mdVer = view.getUint8(mdhd.content);
        var timescale = view.getUint32(mdhd.content + (mdVer === 1 ? 20 : 12));
        var mdDur = mdVer === 1 ? mp4U64(view, mdhd.content + 24)
          : view.getUint32(mdhd.content + 16);
        if (!timescale) { tablesOk = false; fail('timescale zero'); return; }
        var kids = mp4Boxes(view, stbl.content, stbl.end) || [];
        var stsz = mp4Find(kids, 'stsz'), stco = mp4Find(kids, 'stco') || mp4Find(kids, 'co64');
        var stts = mp4Find(kids, 'stts'), stsc = mp4Find(kids, 'stsc');
        var ctts = mp4Find(kids, 'ctts');
        if (!stsz || !stco || !stts || !stsc) {
          tablesOk = false; fail('tabela de amostras incompleta'); return;
        }
        var sampleSize = view.getUint32(stsz.content + 4);
        var count = view.getUint32(stsz.content + 8);
        info.samples += count;
        if (!count) { tablesOk = false; fail('trilha sem amostras'); return; }
        var sizes = [];
        var totalBytes = 0;
        for (var i = 0; i < count; i++) {
          var sz = sampleSize || view.getUint32(stsz.content + 12 + i * 4);
          sizes.push(sz); totalBytes += sz;
          if (!(sz > 0)) { tablesOk = false; fail('amostra de tamanho zero'); }
        }
        /* duração real da trilha pelo stts (não pelo metadado) */
        var sttsEntries = view.getUint32(stts.content + 4);
        var sttsCount = 0, sttsDur = 0;
        for (var e = 0; e < sttsEntries; e++) {
          var c = view.getUint32(stts.content + 8 + e * 8);
          var d = view.getUint32(stts.content + 12 + e * 8);
          sttsCount += c; sttsDur += c * d;
          if (!(d > 0)) { tablesOk = false; fail('duração de amostra zero'); }
        }
        if (sttsCount !== count) { tablesOk = false; fail('stts não bate com stsz'); }
        var trackSec = sttsDur / timescale;
        if (mdDur && Math.abs(mdDur - sttsDur) > Math.max(timescale * 0.6, sttsDur * 0.05)) {
          tablesOk = false; fail('mdhd discorda das amostras');
        }
        /* ctts: apresentação não pode começar muito depois de 0
           (player mostra preto/congela e parece cortado) */
        if (ctts) {
          var cVer = view.getUint8(ctts.content);
          var cEntries = view.getUint32(ctts.content + 4);
          var dtsAcc = 0, idx = 0, minPres = Infinity, maxPres = -Infinity;
          var durs = [];
          for (var e2 = 0; e2 < sttsEntries; e2++) {
            var cc = view.getUint32(stts.content + 8 + e2 * 8);
            var dd = view.getUint32(stts.content + 12 + e2 * 8);
            for (var k = 0; k < cc; k++) durs.push(dd);
          }
          for (var e3 = 0; e3 < cEntries && idx < count; e3++) {
            var cn = view.getUint32(ctts.content + 8 + e3 * 8);
            var co = cVer === 1 ? view.getInt32(ctts.content + 12 + e3 * 8)
              : view.getUint32(ctts.content + 12 + e3 * 8);
            for (var k2 = 0; k2 < cn && idx < count; k2++, idx++) {
              var pres = dtsAcc + co;
              if (pres < minPres) minPres = pres;
              if (pres + (durs[idx] || 0) > maxPres) maxPres = pres + (durs[idx] || 0);
              dtsAcc += durs[idx] || 0;
            }
          }
          if (minPres > timescale * 1.0) { tablesOk = false; fail('apresentação começa tarde'); }
          if (minPres < -timescale * 1.0) { tablesOk = false; fail('apresentação negativa'); }
        }
        /* cada amostra, via stsc+stco, tem que cair dentro do mdat */
        var nChunks = view.getUint32(stco.content + 4);
        var offsets = [];
        for (var oc = 0; oc < nChunks; oc++) {
          offsets.push(stco.type === 'co64' ? mp4U64(view, stco.content + 8 + oc * 8)
            : view.getUint32(stco.content + 8 + oc * 4));
        }
        var scEntries = view.getUint32(stsc.content + 4);
        var perChunk = [];
        for (var se = 0; se < scEntries; se++) {
          var firstChunk = view.getUint32(stsc.content + 8 + se * 12);
          var samplesPer = view.getUint32(stsc.content + 12 + se * 12);
          var lastChunk = se + 1 < scEntries
            ? view.getUint32(stsc.content + 8 + (se + 1) * 12) - 1 : nChunks;
          for (var ch = firstChunk; ch <= lastChunk; ch++) perChunk[ch - 1] = samplesPer;
        }
        var sIdx = 0;
        for (var ch2 = 0; ch2 < nChunks; ch2++) {
          var pos = offsets[ch2];
          var nIn = perChunk[ch2] || 0;
          if (!(nIn > 0)) { tablesOk = false; fail('chunk sem amostras'); continue; }
          for (var si = 0; si < nIn; si++, sIdx++) {
            if (sIdx >= count) { tablesOk = false; fail('chunks além das amostras'); break; }
            if (pos < mdat.content || pos + sizes[sIdx] > mdat.end) {
              tablesOk = false; fail('amostra fora do mdat');
            }
            pos += sizes[sIdx];
          }
        }
        if (sIdx !== count) { tablesOk = false; fail('amostras não cobertas pelos chunks'); }
        if (kind === 'vide') { info.videoDuration = trackSec; info.videoSamples = count; }
        else if (kind === 'soun') info.audioDuration = trackSec;
        else if (!info.videoDuration) info.videoDuration = trackSec;
      });
      if (expectedSeconds > 0) {
        if (info.duration < expectedSeconds * 0.92) fail('duração declarada curta');
        if (info.videoDuration && info.videoDuration < expectedSeconds * 0.92) {
          fail('vídeo curto nas amostras');
        }
        if (info.audioDuration && info.audioDuration < expectedSeconds * 0.8) {
          fail('áudio curto nas amostras');
        }
      }
      info.ok = info.moovBeforeMdat && !info.fragmented && tablesOk &&
        info.duration > 0 && !info.reasons.length;
      return info;
    } catch (e) { fail('erro ao verificar'); return info; }
  }
  /* remuxa fMP4 -> MP4 progressivo faststart; MP4 já progressivo só
     ganha faststart (moov antes do mdat). Retorna ArrayBuffer ou null. */
  function remuxMp4(buf, expectedSeconds) {
    try {
      if (!buf || buf.byteLength < 16) return null;
      var src = new Uint8Array(buf);
      var view = new DataView(buf);
      var top = mp4Boxes(view, 0, buf.byteLength);
      if (!top) return null;
      var moov = mp4Find(top, 'moov');
      if (!moov) return null;
      var moofs = top.filter(function (b) { return b.type === 'moof'; });
      if (!moofs.length) return faststartMp4(buf, top, expectedSeconds);
      var moovKids = mp4Boxes(view, moov.content, moov.end);
      if (!moovKids) return null;
      var mvhd = mp4Find(moovKids, 'mvhd');
      if (!mvhd) return null;
      var mvVer = view.getUint8(mvhd.content);
      var movieTs = view.getUint32(mvhd.content + (mvVer === 1 ? 20 : 12)) || 1000;
      /* defaults do mvex/trex */
      var trex = {};
      var mvex = mp4Find(moovKids, 'mvex');
      if (mvex) (mp4Boxes(view, mvex.content, mvex.end) || []).forEach(function (b) {
        if (b.type !== 'trex') return;
        trex[view.getUint32(b.content + 4)] = {
          duration: view.getUint32(b.content + 12),
          size: view.getUint32(b.content + 16),
          flags: view.getUint32(b.content + 20)
        };
      });
      /* trilhas do moov */
      var tracks = [];
      var byId = {};
      moovKids.filter(function (b) { return b.type === 'trak'; }).forEach(function (trak) {
        var kids = mp4Boxes(view, trak.content, trak.end) || [];
        var tkhd = mp4Find(kids, 'tkhd');
        var mdia = mp4Find(kids, 'mdia');
        if (!tkhd || !mdia) return;
        var tkVer = view.getUint8(tkhd.content);
        var id = view.getUint32(tkhd.content + (tkVer === 1 ? 20 : 12));
        var mdiaKids = mp4Boxes(view, mdia.content, mdia.end) || [];
        var mdhd = mp4Find(mdiaKids, 'mdhd');
        var minf = mp4Find(mdiaKids, 'minf');
        if (!mdhd || !minf) return;
        var mdVer = view.getUint8(mdhd.content);
        var timescale = view.getUint32(mdhd.content + (mdVer === 1 ? 20 : 12));
        if (!timescale) return;
        var minfKids = mp4Boxes(view, minf.content, minf.end) || [];
        var stbl = mp4Find(minfKids, 'stbl');
        if (!stbl) return;
        var stblKids = mp4Boxes(view, stbl.content, stbl.end) || [];
        var stsd = mp4Find(stblKids, 'stsd');
        if (!stsd) return;
        var track = {
          id: id, timescale: timescale, tkhd: tkhd, mdhd: mdhd,
          hdlr: mp4Find(mdiaKids, 'hdlr'),
          minfHead: minfKids.filter(function (b) { return b.type !== 'stbl'; }),
          stsd: stsd, samples: [], chunks: [], decodeEnd: 0
        };
        tracks.push(track);
        byId[id] = track;
      });
      if (!tracks.length) return null;
      /* amostras dos fragmentos */
      var mdatRanges = top.filter(function (b) { return b.type === 'mdat'; })
        .map(function (b) { return [b.content, b.end]; });
      function insideMdat(pos, size) {
        return mdatRanges.some(function (r) { return pos >= r[0] && pos + size <= r[1]; });
      }
      top.forEach(function (box, idx) {
        if (box.type !== 'moof') return;
        var next = top[idx + 1];
        var cursor = next && next.type === 'mdat' ? next.content : box.end;
        (mp4Boxes(view, box.content, box.end) || []).forEach(function (traf) {
          if (traf.type !== 'traf') return;
          var trafKids = mp4Boxes(view, traf.content, traf.end) || [];
          var tfhd = mp4Find(trafKids, 'tfhd');
          var tfdt = mp4Find(trafKids, 'tfdt');
          if (!tfhd) return;
          var flags = (view.getUint8(tfhd.content + 1) << 16) |
            (view.getUint8(tfhd.content + 2) << 8) | view.getUint8(tfhd.content + 3);
          var trackId = view.getUint32(tfhd.content + 4);
          var track = byId[trackId];
          if (!track) return;
          var p = tfhd.content + 8;
          var baseOffset = null;
          if (flags & 0x000001) { baseOffset = mp4U64(view, p); p += 8; }
          if (flags & 0x000002) p += 4;
          var def = trex[trackId] || { duration: 0, size: 0, flags: 0 };
          var defDur = def.duration, defSize = def.size, defFlags = def.flags;
          if (flags & 0x000008) { defDur = view.getUint32(p); p += 4; }
          if (flags & 0x000010) { defSize = view.getUint32(p); p += 4; }
          if (flags & 0x000020) { defFlags = view.getUint32(p); p += 4; }
          var durationIsEmpty = !!(flags & 0x010000);
          var defaultBaseIsMoof = !!(flags & 0x020000);
          var dts = track.decodeEnd;
          if (tfdt) {
            dts = view.getUint8(tfdt.content) === 1
              ? mp4U64(view, tfdt.content + 4) : view.getUint32(tfdt.content + 4);
          }
          trafKids.filter(function (b) { return b.type === 'trun'; }).forEach(function (trun) {
            var tVer = view.getUint8(trun.content);
            var tFlags = (view.getUint8(trun.content + 1) << 16) |
              (view.getUint8(trun.content + 2) << 8) | view.getUint8(trun.content + 3);
            var count = view.getUint32(trun.content + 4);
            var q = trun.content + 8;
            var dataOffset = null, firstFlags = null;
            if (tFlags & 0x000001) { dataOffset = view.getInt32(q); q += 4; }
            if (tFlags & 0x000004) { firstFlags = view.getUint32(q); q += 4; }
            var pos;
            if (dataOffset !== null) {
              /* base: explícita > moof (default-base-is-moof) > fim dos
                 dados do traf anterior neste moof (cursor) */
              pos = (baseOffset !== null ? baseOffset
                : defaultBaseIsMoof ? box.start : cursor - 0) + dataOffset;
              if (baseOffset === null && !defaultBaseIsMoof && dataOffset > 0 &&
                  !insideMdat(pos, 1) && insideMdat(box.start + dataOffset, 1)) {
                pos = box.start + dataOffset;
              }
            } else if (baseOffset !== null) pos = baseOffset;
            else pos = cursor;
            var chunk = { track: track, samples: [], startSec: dts / track.timescale };
            for (var i = 0; i < count; i++) {
              var dur = defDur, size = defSize, sflags = defFlags, cto = 0;
              if (tFlags & 0x000100) { dur = view.getUint32(q); q += 4; }
              if (tFlags & 0x000200) { size = view.getUint32(q); q += 4; }
              if (tFlags & 0x000400) { sflags = view.getUint32(q); q += 4; }
              if (tFlags & 0x000800) {
                cto = tVer === 1 ? view.getInt32(q) : view.getUint32(q); q += 4;
              }
              if (i === 0 && firstFlags !== null) sflags = firstFlags;
              if (!(size > 0) || pos < 0 || pos + size > buf.byteLength ||
                  !insideMdat(pos, size)) {
                throw new Error('amostra fora do mdat');
              }
              if (durationIsEmpty) dur = 0;
              var sample = { offset: pos, size: size, duration: dur,
                cto: cto, flags: sflags, dts: dts };
              track.samples.push(sample);
              chunk.samples.push(sample);
              pos += size;
              dts += dur;
            }
            cursor = pos;
            track.decodeEnd = dts;
            if (chunk.samples.length) track.chunks.push(chunk);
          });
        });
      });
      tracks = tracks.filter(function (t) { return t.samples.length; });
      if (!tracks.length) return null;
      /* normaliza tempos: decode começa em 0; diferença de início entre
         trilhas vira composition offset (ctts), sem perder sincronia */
      var globalStart = Infinity;
      tracks.forEach(function (t) {
        t.samples.sort(function (a, b) { return a.dts - b.dts; });
        var first = t.samples[0];
        t.startSec = (first.dts + first.cto) / t.timescale;
        if (t.startSec < globalStart) globalStart = t.startSec;
      });
      var movieDuration = 0;
      tracks.forEach(function (t) {
        var baseDts = t.samples[0].dts;
        /* apresentação começa em 0 na trilha mais cedo; as outras
           mantêm o atraso relativo via ctts (sem buraco inicial) */
        var ctoShift = baseDts - Math.round(globalStart * t.timescale);
        t.samples.forEach(function (s, i) {
          s.dts -= baseDts;
          s.cto += ctoShift;
          var nextS = t.samples[i + 1];
          if (nextS && nextS.dts > s.dts) s.duration = nextS.dts - s.dts;
          if (!(s.duration > 0)) {
            s.duration = i > 0 ? t.samples[i - 1].duration
              : Math.round(t.timescale / 30);
          }
        });
        var last = t.samples[t.samples.length - 1];
        t.duration = last.dts + last.duration;
        t.durationSec = t.duration / t.timescale;
        if (t.durationSec > movieDuration) movieDuration = t.durationSec;
        t.chunks.forEach(function (c) {
          c.startSec = c.samples[0].dts / t.timescale;
        });
      });
      if (!(movieDuration > 0)) return null;
      /* chunks intercalados por tempo (streaming/status leem em ordem) */
      var allChunks = [];
      tracks.forEach(function (t) {
        t.chunks.forEach(function (c) { allChunks.push(c); });
      });
      allChunks.sort(function (a, b) {
        return a.startSec - b.startSec || a.track.id - b.track.id;
      });
      function rawCopy(box) { return src.slice(box.start, box.end); }
      function patchedHeader(box, durationUnits, timescaleForTkhd) {
        var copy = rawCopy(box);
        var v = new DataView(copy.buffer, copy.byteOffset, copy.byteLength);
        var ver = copy[box.header];
        var content = box.header;
        if (box.type === 'tkhd') {
          copy[content + 3] = 7; /* enabled | in_movie | in_preview */
          var durTk = Math.round(durationUnits / timescaleForTkhd * movieTs);
          if (ver === 1) {
            v.setUint32(content + 28, Math.floor(durTk / 4294967296));
            v.setUint32(content + 32, durTk >>> 0);
          } else v.setUint32(content + 20, durTk >>> 0);
        } else if (ver === 1) {
          v.setUint32(content + 24, Math.floor(durationUnits / 4294967296));
          v.setUint32(content + 28, durationUnits >>> 0);
        } else v.setUint32(content + 16, durationUnits >>> 0);
        return copy;
      }
      function buildMoov(chunkOffsets) {
        var mvhdCopy = rawCopy(mvhd);
        var mv = new DataView(mvhdCopy.buffer, mvhdCopy.byteOffset, mvhdCopy.byteLength);
        var mvDur = Math.round(movieDuration * movieTs);
        if (mvVer === 1) {
          mv.setUint32(mvhd.header + 24, Math.floor(mvDur / 4294967296));
          mv.setUint32(mvhd.header + 28, mvDur >>> 0);
        } else mv.setUint32(mvhd.header + 16, mvDur >>> 0);
        var trakBoxes = tracks.map(function (t) {
          var sttsRuns = mp4Runs(t.samples.map(function (s) { return s.duration; }));
          var sttsVals = [sttsRuns.length];
          sttsRuns.forEach(function (r) { sttsVals.push(r[0], r[1]); });
          var stblParts = [rawCopy(t.stsd),
            mp4Box('stts', mp4Full(0, 0, [mp4U32s(sttsVals)]))];
          var ctos = t.samples.map(function (s) { return s.cto; });
          if (ctos.some(function (c) { return c !== 0; })) {
            var signed = ctos.some(function (c) { return c < 0; });
            var cttsRuns = mp4Runs(ctos);
            var cttsVals = [cttsRuns.length];
            cttsRuns.forEach(function (r) { cttsVals.push(r[0], r[1]); });
            stblParts.push(mp4Box('ctts',
              mp4Full(signed ? 1 : 0, 0,
                [signed ? mp4I32s(cttsVals) : mp4U32s(cttsVals)])));
          }
          var sync = [];
          t.samples.forEach(function (s, i) {
            var dependsOn = (s.flags >> 24) & 3;
            var nonSync = (s.flags >> 16) & 1;
            if (dependsOn === 2 || !nonSync) sync.push(i + 1);
          });
          if (sync.length && sync.length < t.samples.length) {
            stblParts.push(mp4Box('stss',
              mp4Full(0, 0, [mp4U32s([sync.length].concat(sync))])));
          }
          var stscVals = [];
          var lastPerChunk = -1;
          t.chunks.forEach(function (c, i) {
            if (c.samples.length !== lastPerChunk) {
              stscVals.push(i + 1, c.samples.length, 1);
              lastPerChunk = c.samples.length;
            }
          });
          stblParts.push(mp4Box('stsc',
            mp4Full(0, 0, [mp4U32s([stscVals.length / 3].concat(stscVals))])));
          stblParts.push(mp4Box('stsz', mp4Full(0, 0, [mp4U32s(
            [0, t.samples.length].concat(
              t.samples.map(function (s) { return s.size; })))])));
          var offsets = t.chunks.map(function (c) { return chunkOffsets.get(c) || 0; });
          stblParts.push(mp4Box('stco',
            mp4Full(0, 0, [mp4U32s([offsets.length].concat(offsets))])));
          var minfParts = t.minfHead.map(rawCopy);
          minfParts.push(mp4Box('stbl', stblParts));
          var mdiaParts = [patchedHeader(t.mdhd, t.duration, t.timescale)];
          if (t.hdlr) mdiaParts.push(rawCopy(t.hdlr));
          mdiaParts.push(mp4Box('minf', minfParts));
          return mp4Box('trak', [
            patchedHeader(t.tkhd, t.duration, t.timescale),
            mp4Box('mdia', mdiaParts)
          ]);
        });
        return mp4Box('moov', [mvhdCopy].concat(trakBoxes));
      }
      var ftyp = mp4Box('ftyp', [
        new Uint8Array([105, 115, 111, 109]), mp4U32s([512]),
        new Uint8Array([105, 115, 111, 109, 105, 115, 111, 50,
          97, 118, 99, 49, 109, 112, 52, 49])
      ]);
      var moovDraft = buildMoov(new Map());
      var mdatContentStart = ftyp.length + moovDraft.length + 8;
      var chunkOffsets = new Map();
      var pos = mdatContentStart;
      allChunks.forEach(function (c) {
        chunkOffsets.set(c, pos);
        c.samples.forEach(function (s) { pos += s.size; });
      });
      var moovOut = buildMoov(chunkOffsets);
      if (moovOut.length !== moovDraft.length) return null;
      var mdatSize = 8 + (pos - mdatContentStart);
      var out = new Uint8Array(ftyp.length + moovOut.length + mdatSize);
      out.set(ftyp, 0);
      out.set(moovOut, ftyp.length);
      var ov = new DataView(out.buffer);
      ov.setUint32(ftyp.length + moovOut.length, mdatSize);
      out.set([109, 100, 97, 116], ftyp.length + moovOut.length + 4);
      var writePos = mdatContentStart;
      allChunks.forEach(function (c) {
        c.samples.forEach(function (s) {
          out.set(src.subarray(s.offset, s.offset + s.size), writePos);
          writePos += s.size;
        });
      });
      var result = out.buffer;
      var check = verifyMp4(result, expectedSeconds || movieDuration);
      return check.ok ? result : null;
    } catch (e) { return null; }
  }
  /* MP4 já progressivo: só garante moov antes do mdat (faststart),
     ajustando os offsets dos chunks, e duração declarada certa */
  function faststartMp4(buf, top, expectedSeconds) {
    try {
      var moov = mp4Find(top, 'moov'), mdat = mp4Find(top, 'mdat');
      if (!moov || !mdat) return null;
      var work = buf;
      if (expectedSeconds > 0) {
        var patched = patchMp4Duration(buf, expectedSeconds);
        if (patched) work = patched;
      }
      var view = new DataView(work);
      top = mp4Boxes(view, 0, work.byteLength);
      moov = mp4Find(top, 'moov'); mdat = mp4Find(top, 'mdat');
      if (!moov || !mdat) return null;
      if (moov.start < mdat.start) {
        return verifyMp4(work, expectedSeconds).ok ? work : null;
      }
      var ftyp = mp4Find(top, 'ftyp');
      var headLen = ftyp ? ftyp.size : 0;
      var shift = (headLen + moov.size + mdat.header) - mdat.content;
      var src = new Uint8Array(work);
      var moovCopy = src.slice(moov.start, moov.end);
      var mv = new DataView(moovCopy.buffer, moovCopy.byteOffset, moovCopy.byteLength);
      /* ajusta stco/co64 dentro da cópia do moov */
      (function adjust(start, end) {
        var boxes = mp4Boxes(mv, start, end) || [];
        boxes.forEach(function (b) {
          if (b.type === 'stco' || b.type === 'co64') {
            var n = mv.getUint32(b.content + 4);
            for (var i = 0; i < n; i++) {
              if (b.type === 'co64') {
                var v64 = mp4U64(mv, b.content + 8 + i * 8) + shift;
                mv.setUint32(b.content + 8 + i * 8, Math.floor(v64 / 4294967296));
                mv.setUint32(b.content + 12 + i * 8, v64 >>> 0);
              } else {
                mv.setUint32(b.content + 8 + i * 4,
                  (mv.getUint32(b.content + 8 + i * 4) + shift) >>> 0);
              }
            }
          } else if (['moov', 'trak', 'mdia', 'minf', 'stbl'].indexOf(b.type) !== -1) {
            adjust(b.content, b.end);
          }
        });
      })(0, moovCopy.length);
      var rest = top.filter(function (b) {
        return b.type !== 'ftyp' && b.type !== 'moov' &&
          b.type !== 'free' && b.type !== 'skip';
      });
      var total = headLen + moovCopy.length;
      rest.forEach(function (b) { total += b.size; });
      var out = new Uint8Array(total);
      var p = 0;
      if (ftyp) { out.set(src.subarray(ftyp.start, ftyp.end), p); p += ftyp.size; }
      out.set(moovCopy, p); p += moovCopy.length;
      rest.forEach(function (b) {
        out.set(src.subarray(b.start, b.end), p); p += b.size;
      });
      return verifyMp4(out.buffer, expectedSeconds).ok ? out.buffer : null;
    } catch (e) { return null; }
  }
  /*__PURE_END__*/
  window.__ADSP_RESOLVE_DURATION__ = resolveDuration;
  window.__ADSP_FINITE_DUR__ = finiteDur;
  window.__ADSP_BEST_DUR__ = bestDuration;
  /* duração escolhida por ele na barra (0 = automático: maior vídeo) */
  var exportDurOverride = 0;
  try { exportDurOverride = parseInt(localStorage.getItem('midia-adsp-export-dur'), 10) || 0; } catch (e) {}
  if ([0, 15, 30, 60].indexOf(exportDurOverride) === -1) exportDurOverride = 0;
  var forcedOpts = null; /* próxima exportação em qualidade leve (retry) */
  /* qualidade: padrão 1080p ~4,5 Mbps; leve 720p ~2,2 Mbps (status) */
  var exportQuality = 'padrao';
  try { exportQuality = localStorage.getItem('midia-adsp-export-quality') || 'padrao'; } catch (e) {}
  if (exportQuality !== 'leve') exportQuality = 'padrao';
  /* duração que a exportação vai ter, p/ mostrar na UI antes de começar */
  function exportDurationInfo() {
    if (exportDurOverride > 0) {
      return { total: exportDurOverride, unknown: false, manual: true };
    }
    var durations = frameVideoEntries().map(function (x) {
      return Math.max(x.entry.duration || 0, bestDuration(x.entry.el));
    });
    if (videoEl && window.__ADSP_VIDEO_EDIT__ && window.__ADSP_VIDEO_EDIT__.exportTotal()) {
      /* v32: corte/velocidade do painel Editar vídeo mandam na duração */
      durations.push(window.__ADSP_VIDEO_EDIT__.exportTotal());
    } else if (videoEl) durations.push(Math.max(duration || 0, bestDuration(videoEl)));
    if (!durations.length) return null;
    var unknown = durations.some(function (d) { return !(d > 0); });
    return { total: computeExportTotal(durations, MAX_SECONDS), unknown: unknown };
  }
  function exportDurationLabel() {
    var info = exportDurationInfo();
    if (!info) return '';
    if (info.manual) {
      return ' Exporta <b>' + fmtTime(info.total) + '</b> (duração escolhida por ti na barra).';
    }
    return ' Exporta <b>' + (info.unknown ? 'até ' : '') + fmtTime(info.total) + '</b>' +
      (info.unknown ? ' (duração de um vídeo não legível — os menores repetem)' : ' (maior vídeo; os menores repetem)') + '.';
  }

  /* ---------- barra de vídeo ---------- */
  var bar = null, fileInput = null;
  function buildBar() {
    if (bar) return bar;
    bar = document.createElement('div');
    bar.id = 'adsp-video-bar';
    bar.innerHTML =
      '<div class="row">' +
      '<button type="button" id="av-pick">🎬 Vídeo de fundo</button>' +
      '<span class="info" id="av-info"></span>' +
      '</div>' +
      '<div class="row" id="av-controls" style="display:none;margin-top:8px">' +
      '<button type="button" class="ghost" id="av-play">⏸ Pausar</button>' +
      '<button type="button" class="ghost" id="av-sound">🔇 Som</button>' +
      '<button type="button" class="ghost" id="av-edit">✎ Editar vídeo</button>' +
      '<label class="zoom">Zoom <input type="range" id="av-zoom" min="1" max="3" step="0.01" value="1"></label>' +
      '<label class="zoom">Qualidade <select id="av-quality" aria-label="Qualidade da exportação">' +
      '<option value="padrao">Padrão</option><option value="leve">Leve</option></select></label>' +
      '<label class="zoom">Duração <select id="av-dur" aria-label="Duração da exportação">' +
      '<option value="0">Automático</option><option value="15">15s</option>' +
      '<option value="30">30s</option><option value="60">1min</option></select></label>' +
      '<button type="button" id="av-export">⬇ Exportar vídeo</button>' +
      '<button type="button" class="ghost" id="av-remove">Remover</button>' +
      '</div>' +
      '<div class="row" id="av-edit-controls" style="display:none;margin-top:8px">' +
      '<span class="info"><b>Editando o vídeo:</b> arrasta sobre o story pra posicionar, pinça ou usa o Zoom pra aproximar.</span>' +
      '<label class="zoom">Brilho <input type="range" id="av-bright" min="0.5" max="1.5" step="0.01" value="1"></label>' +
      '<button type="button" class="ghost" id="av-center">Centralizar</button>' +
      '<button type="button" id="av-edit-done">✓ Concluir</button>' +
      '</div>' +
      '<div class="row" id="av-retry" style="display:none;margin-top:8px"></div>' +
      '<div class="row" id="av-diag" style="display:none;margin-top:8px"></div>' +
      '<input type="file" id="av-file" accept="video/*" style="display:none" aria-label="Enviar vídeo de fundo">';
    fileInput = bar.querySelector('#av-file');
    bar.querySelector('#av-pick').onclick = function () { fileInput.click(); };
    fileInput.onchange = function () {
      var f = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (f) setVideoFile(f);
    };
    bar.querySelector('#av-play').onclick = togglePlay;
    bar.querySelector('#av-sound').onclick = toggleSound;
    bar.querySelector('#av-remove').onclick = removeVideo;
    bar.querySelector('#av-export').onclick = function () {
      if (exporting) { cancelExport = true; return; }
      exportVideo();
    };
    bar.querySelector('#av-dur').onchange = function (e) {
      exportDurOverride = parseInt(e.target.value, 10) || 0;
      try { localStorage.setItem('midia-adsp-export-dur', String(exportDurOverride)); } catch (err) {}
      renderInfo();
      toast(exportDurOverride
        ? 'Exportação vai ter ' + fmtTime(exportDurOverride) + ' (duração escolhida por ti).'
        : 'Duração automática: o maior vídeo, até 1min.');
    };
    bar.querySelector('#av-quality').value = exportQuality;
    bar.querySelector('#av-quality').onchange = function (e) {
      exportQuality = e.target.value === 'leve' ? 'leve' : 'padrao';
      try { localStorage.setItem('midia-adsp-export-quality', exportQuality); } catch (err) {}
      toast(exportQuality === 'leve'
        ? 'Qualidade leve: arquivo menor, ideal pra status do WhatsApp.'
        : 'Qualidade padrão: 1080×1920, arquivo ainda leve pra postar.');
    };
    bar.querySelector('#av-zoom').oninput = function (e) {
      transform.zoom = parseFloat(e.target.value) || 1;
      clampTransform();
      layoutVideo();
    };
    bar.querySelector('#av-bright').oninput = function (e) {
      transform.brightness = parseFloat(e.target.value) || 1;
      layoutVideo();
    };
    bar.querySelector('#av-edit').onclick = function () {
      if (editingVideo) exitEditVideo(); else enterEditVideo();
    };
    bar.querySelector('#av-edit-done').onclick = exitEditVideo;
    bar.querySelector('#av-center').onclick = function () {
      transform.ox = 0; transform.oy = 0;
      layoutVideo();
    };
    renderInfo();
    return bar;
  }
  function renderInfo(extra) {
    if (!bar) return;
    /* v25 (pedido do Manoel): sem vídeo, a barra some de cima da mesa;
       importar vídeo mora no menu Ferramentas (fab). Com vídeo, a barra
       volta com os controles/exportação. */
    bar.style.display = hasAnyVideo() ? '' : 'none';
    var info = bar.querySelector('#av-info');
    var controls = bar.querySelector('#av-controls');
    var fmt = exportFormatLabel();
    var frameCount = frameVideoEntries().length;
    ['#av-play', '#av-sound', '#av-edit', '#av-remove'].forEach(function (sel) {
      var b = bar.querySelector(sel);
      if (b) b.style.display = videoEl ? '' : 'none';
    });
    var zoomLabel = bar.querySelector('label.zoom');
    if (zoomLabel) zoomLabel.style.display = videoEl ? '' : 'none';
    if (!videoEl && frameCount) {
      controls.style.display = 'flex';
      info.innerHTML = '<b>' + frameCount + (frameCount === 1 ? ' vídeo rodando' : ' vídeos rodando') +
        ' nas molduras da colagem</b>, junto com as fotos. ' +
        (fmt ? 'Exporta tudo junto em <b>' + fmt + ' 1080×1920</b>.' + exportDurationLabel() : '<b>Este navegador não exporta vídeo</b> — usa o Chrome no Android.') +
        ' Vídeos ficam só neste aparelho — não vão no modelo salvo.';
    } else if (!videoEl) {
      controls.style.display = 'none';
      info.innerHTML = fmt
        ? 'Põe um vídeo atrás das figurinhas — ou dentro das molduras da colagem, junto com as fotos — e exporta o story em <b>' + fmt + ' 1080×1920</b>. O vídeo fica só neste aparelho.'
        : 'Põe um vídeo atrás das figurinhas ou nas molduras da colagem. <b>Este navegador não exporta vídeo</b> — usa o Chrome no Android pra exportar; aqui dá pra montar e baixar o PNG do quadro.';
    } else {
      controls.style.display = 'flex';
      var trim = duration > MAX_SECONDS
        ? ' Exporta os <b>primeiros ' + MAX_SECONDS + 's</b> (limite do story).'
        : '';
      info.innerHTML = '<b>' + escapeHtml(fileName || 'Vídeo') + '</b> · ' + (duration ? fmtTime(duration) : 'duração lendo…') +
        (fmt ? ' · exporta em <b>' + fmt + '</b> com o áudio original.' + exportDurationLabel() : ' · sem exportação de vídeo neste navegador.') +
        trim + ' Fica só neste aparelho — não entra no modelo salvo nem na biblioteca.' +
        (extra ? ' ' + extra : '');
    }
    var durSel = bar.querySelector('#av-dur');
    if (durSel && durSel.value !== String(exportDurOverride)) durSel.value = String(exportDurOverride);
    var playBtn = bar.querySelector('#av-play');
    if (playBtn && videoEl) playBtn.textContent = videoEl.paused ? '▶ Tocar' : '⏸ Pausar';
    var soundBtn = bar.querySelector('#av-sound');
    if (soundBtn && videoEl) soundBtn.textContent = videoEl.muted ? '🔇 Som' : '🔊 Som';
    var editBtn = bar.querySelector('#av-edit');
    if (editBtn) {
      editBtn.textContent = editingVideo ? '✎ Editando…' : '✎ Editar vídeo';
      editBtn.classList.toggle('active', editingVideo);
    }
    if (typeof fab !== 'undefined' && fab) fab.textContent = hasAnyVideo() ? '🎬 Vídeo ✓' : '🎬 Vídeo';
    var editControls = bar.querySelector('#av-edit-controls');
    if (editControls) editControls.style.display = (videoEl && editingVideo) ? 'flex' : 'none';
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function ensureVideoInCanvas() {
    if (!videoEl) return;
    var c = canvasEl();
    if (c && videoEl.parentNode !== c) c.insertBefore(videoEl, c.firstChild);
    if (editingVideo) ensureEditOverlay();
    layoutVideo();
  }

  /* ---------- enquadramento do vídeo (igual à foto de fundo) ---------- */
  function clampTransform() {
    transform.zoom = Math.min(3, Math.max(1, transform.zoom || 1));
    var c = canvasEl();
    if (!videoEl || !videoEl.videoWidth || !c || !c.clientWidth) return;
    var W = c.clientWidth, H = c.clientHeight;
    var scale = Math.max(W / videoEl.videoWidth, H / videoEl.videoHeight) * transform.zoom;
    var maxOx = Math.max(0, (videoEl.videoWidth * scale - W) / 2) / W * 100;
    var maxOy = Math.max(0, (videoEl.videoHeight * scale - H) / 2) / H * 100;
    transform.ox = Math.min(maxOx, Math.max(-maxOx, transform.ox || 0));
    transform.oy = Math.min(maxOy, Math.max(-maxOy, transform.oy || 0));
  }
  function layoutVideo() {
    window.__ADSP_VIDEO_ZOOM__ = transform.zoom;
    if (!videoEl) return;
    var c = canvasEl();
    videoEl.style.filter = window.__ADSP_VIDEO_EDIT__ ? window.__ADSP_VIDEO_EDIT__.cssFilter(transform.brightness) : 'brightness(' + transform.brightness + ')';
    if (!c || !videoEl.videoWidth || !c.clientWidth) return;
    clampTransform();
    var W = c.clientWidth, H = c.clientHeight;
    var scale = Math.max(W / videoEl.videoWidth, H / videoEl.videoHeight) * transform.zoom;
    var w = videoEl.videoWidth * scale, h = videoEl.videoHeight * scale;
    videoEl.style.width = w + 'px';
    videoEl.style.height = h + 'px';
    videoEl.style.left = ((W - w) / 2 + transform.ox / 100 * W) + 'px';
    videoEl.style.top = ((H - h) / 2 + transform.oy / 100 * H) + 'px';
    var zoom = bar && bar.querySelector('#av-zoom');
    if (zoom && Math.abs(parseFloat(zoom.value) - transform.zoom) > 0.005) zoom.value = String(transform.zoom);
  }
  function ensureEditOverlay() {
    var c = canvasEl();
    if (!c) return;
    if (!editOverlay) {
      editOverlay = document.createElement('div');
      editOverlay.id = 'adsp-video-edit-overlay';
      editOverlay.innerHTML = '<span class="chip">✎ Arrasta pra posicionar · pinça pra zoom</span>';
      attachEditGestures(editOverlay);
    }
    if (editOverlay.parentNode !== c) c.appendChild(editOverlay);
  }
  function enterEditVideo() {
    if (!videoEl) return;
    editingVideo = true;
    ensureEditOverlay();
    renderInfo();
    var c = canvasEl();
    if (c) c.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  function exitEditVideo() {
    editingVideo = false;
    if (editOverlay && editOverlay.parentNode) editOverlay.parentNode.removeChild(editOverlay);
    renderInfo();
  }
  function attachEditGestures(el) {
    var pointers = {};
    var lastDist = 0, lastMid = null;
    function pts() { return Object.keys(pointers).map(function (k) { return pointers[k]; }); }
    el.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      var p = pts();
      if (p.length === 2) {
        lastDist = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
        lastMid = { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 };
      } else lastMid = { x: e.clientX, y: e.clientY };
    });
    el.addEventListener('pointermove', function (e) {
      if (!pointers[e.pointerId]) return;
      e.preventDefault();
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      var c = canvasEl();
      if (!c || !c.clientWidth) return;
      var p = pts();
      var mid = p.length === 2
        ? { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 }
        : { x: e.clientX, y: e.clientY };
      if (p.length === 2 && lastDist > 0) {
        var dist = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
        transform.zoom = transform.zoom * (dist / lastDist);
        lastDist = dist;
      }
      if (lastMid) {
        transform.ox += (mid.x - lastMid.x) / c.clientWidth * 100;
        transform.oy += (mid.y - lastMid.y) / c.clientHeight * 100;
      }
      lastMid = mid;
      clampTransform();
      layoutVideo();
    });
    function end(e) {
      delete pointers[e.pointerId];
      var p = pts();
      lastDist = 0;
      lastMid = p.length ? { x: p[0].x, y: p[0].y } : null;
    }
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('wheel', function (e) {
      e.preventDefault();
      transform.zoom = transform.zoom * (e.deltaY < 0 ? 1.06 : 0.94);
      clampTransform();
      layoutVideo();
    }, { passive: false });
  }
  window.addEventListener('resize', layoutVideo);
  function setVideoFile(file) {
    if (file.size > MAX_MB * 1024 * 1024) {
      toast('Vídeo muito pesado (' + Math.round(file.size / 1048576) + ' MB). Usa um de até ' + MAX_MB + ' MB.');
      return;
    }
    removeVideo(true);
    objectUrl = URL.createObjectURL(file);
    fileName = file.name || 'Vídeo';
    videoEl = document.createElement('video');
    videoEl.id = 'adsp-bg-video';
    videoEl.src = objectUrl;
    videoEl.loop = true;
    videoEl.muted = true;
    videoEl.playsInline = true;
    videoEl.setAttribute('playsinline', '');
    videoEl.preload = 'auto';
    videoEl.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;object-fit:cover;pointer-events:none;max-width:none;';
    window.__ADSP_VIDEO_EL__ = videoEl;
    transform.zoom = 1; transform.ox = 0; transform.oy = 0; transform.brightness = 1;
    window.__ADSP_VIDEO_ZOOM__ = 1;
    var zoom = bar && bar.querySelector('#av-zoom');
    if (zoom) zoom.value = '1';
    var bright = bar && bar.querySelector('#av-bright');
    if (bright) bright.value = '1';
    videoEl.addEventListener('loadedmetadata', function () {
      duration = finiteDur(videoEl);
      layoutVideo();
      renderInfo();
    });
    videoEl.addEventListener('durationchange', function () {
      var d = finiteDur(videoEl);
      if (d && d !== duration) { duration = d; renderInfo(); }
    });
    videoEl.addEventListener('play', renderInfo);
    videoEl.addEventListener('pause', renderInfo);
    videoEl.addEventListener('error', function () {
      toast('Não consegui abrir esse vídeo neste aparelho. Tenta um MP4 (H.264) da galeria.');
      removeVideo();
    });
    ensureVideoInCanvas();
    /* resolve a duração real ANTES de tocar (seek trick com o vídeo
       parado não faz a imagem pular); depois toca o preview */
    var el = videoEl;
    resolveDuration(el).then(function (d) {
      if (videoEl !== el) return;
      if (d) duration = d;
      layoutVideo();
      renderInfo();
      el.play().catch(function () {});
    });
    renderInfo();
    toast('Vídeo de fundo aplicado. Toca em ✎ Editar vídeo pra posicionar e dar zoom igual à foto, monta as figurinhas por cima e exporta.');
  }
  function removeVideo(silent) {
    if (videoEl) {
      try { videoEl.pause(); } catch (e) {}
      if (videoEl.parentNode) videoEl.parentNode.removeChild(videoEl);
    }
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    videoEl = null; objectUrl = null; fileName = ''; duration = 0;
    exitEditVideo();
    transform.zoom = 1; transform.ox = 0; transform.oy = 0; transform.brightness = 1;
    window.__ADSP_VIDEO_EL__ = null;
    window.__ADSP_VIDEO_ZOOM__ = 1;
    if (!silent) { renderInfo(); toast('Vídeo de fundo removido.'); }
  }
  function togglePlay() {
    if (!videoEl) return;
    if (videoEl.paused) videoEl.play().catch(function () {});
    else videoEl.pause();
  }
  function toggleSound() {
    if (!videoEl) return;
    videoEl.muted = !videoEl.muted;
    setSpeakerGain(videoEl, videoEl.muted ? 0 : 1);
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    if (!videoEl.muted) videoEl.play().catch(function () {});
    renderInfo();
  }

  /* ---------- exportação ---------- */
  function currentDoc() {
    try {
      var raw = localStorage.getItem('midia-adsp-story-draft-v1');
      var parsed = raw ? JSON.parse(raw) : null;
      return parsed && parsed.doc ? parsed.doc : null;
    } catch (e) { return null; }
  }
  function ensureAudioRoute(el) {
    /* Rota WebAudio por vídeo: captura p/ exportação + alto-falante,
       sem tocar alto no aparelho durante a exportação. */
    if (!el) return null;
    var existing = audioNodes.get(el);
    if (existing) return existing;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!audioCtx) {
        audioCtx = new AC();
        audioDest = audioCtx.createMediaStreamDestination();
      }
      var src = audioCtx.createMediaElementSource(el);
      var cap = audioCtx.createGain(); cap.gain.value = 0;
      var spk = audioCtx.createGain(); spk.gain.value = el.muted ? 0 : 1;
      src.connect(cap); cap.connect(audioDest);
      src.connect(spk); spk.connect(audioCtx.destination);
      var nodes = { cap: cap, spk: spk };
      audioNodes.set(el, nodes);
      return nodes;
    } catch (e) { return null; }
  }
  function setSpeakerGain(el, value) {
    var nodes = el && audioNodes.get(el);
    if (nodes) nodes.spk.gain.value = value;
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  }
  window.__ADSP_AUDIO_ROUTE__ = {
    ensure: ensureAudioRoute,
    setSpeaker: setSpeakerGain,
    setCapture: function (el, value) {
      var nodes = el && audioNodes.get(el);
      if (nodes) nodes.cap.gain.value = value;
    }
  };
  function audioTrackForExport(sourceEl) {
    var ve = window.__ADSP_VIDEO_EDIT__;
    var music = ve && ve.musicEl ? ve.musicEl() : null;
    if (!sourceEl && !music) return null;
    var nodes = sourceEl ? ensureAudioRoute(sourceEl) : null;
    if (music) ensureAudioRoute(music);
    if ((nodes || music) && audioDest) {
      if (audioCtx.state === 'suspended') audioCtx.resume();
      /* vídeo escolhido (com o volume do painel) + música por cima;
         os outros vídeos ficam mudos na captura */
      var all = frameVideoEntries().map(function (x) { return x.entry.el; });
      if (videoEl) all.push(videoEl);
      if (music) all.push(music);
      all.forEach(function (el) {
        var n = audioNodes.get(el);
        if (!n) return;
        n.cap.gain.value = el === music ? (ve.musicGain ? ve.musicGain() : 0.8)
          : el === sourceEl ? (ve && ve.origGain ? ve.origGain() : 1) : 0;
        n.spk.gain.value = 0;
      });
      var tracks = audioDest.stream.getAudioTracks();
      if (tracks.length) return tracks[0];
    }
    try {
      var stream = sourceEl.captureStream ? sourceEl.captureStream()
        : (sourceEl.mozCaptureStream ? sourceEl.mozCaptureStream() : null);
      if (stream) {
        var at = stream.getAudioTracks();
        if (at.length) return at[0];
      }
    } catch (e) {}
    return null;
  }
  function restoreAudioGains() {
    var all = frameVideoEntries().map(function (x) { return x.entry.el; });
    if (videoEl) all.push(videoEl);
    all.forEach(function (el) {
      var n = audioNodes.get(el);
      if (n) { n.cap.gain.value = 0; n.spk.gain.value = el.muted ? 0 : 1; }
    });
  }
  function webmMime() {
    if (typeof MediaRecorder === 'undefined') return null;
    var list = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    for (var i = 0; i < list.length; i++) {
      try { if (MediaRecorder.isTypeSupported(list[i])) return list[i]; } catch (e) {}
    }
    return null;
  }
  /* duração que o arquivo gerado declara (maior leitura, com seek trick) */
  function probeBlobDuration(blob) {
    return new Promise(function (resolve) {
      var url = null, el = null, done = false;
      function finish(v) {
        if (done) return;
        done = true;
        if (url) URL.revokeObjectURL(url);
        resolve(v || 0);
      }
      try {
        url = URL.createObjectURL(blob);
        el = document.createElement('video');
        el.muted = true;
        el.playsInline = true;
        el.preload = 'metadata';
        el.src = url;
        resolveDuration(el, 3500).then(function (d) {
          finish(Math.max(d || 0, bestDuration(el)));
        });
        setTimeout(function () { finish(bestDuration(el)); }, 4000);
      } catch (e) { finish(0); }
    });
  }
  function drawCover(ctx, W, H, elapsed, total) {
    if (!videoEl) return;
    var vw = videoEl.videoWidth, vh = videoEl.videoHeight;
    if (!vw || !vh) return;
    var fxZoom = window.__ADSP_VIDEO_EDIT__ && total
      ? window.__ADSP_VIDEO_EDIT__.zoomScale(elapsed || 0, total) : 1;
    var scale = Math.max(W / vw, H / vh) * (transform.zoom || 1) * fxZoom;
    var w = vw * scale, h = vh * scale;
    ctx.fillStyle = '#101613';
    ctx.fillRect(0, 0, W, H);
    try { ctx.filter = window.__ADSP_VIDEO_EDIT__ ? window.__ADSP_VIDEO_EDIT__.cssFilter(transform.brightness) : 'brightness(' + transform.brightness + ')'; } catch (e) {}
    ctx.drawImage(videoEl, (W - w) / 2 + transform.ox / 100 * W, (H - h) / 2 + transform.oy / 100 * H, w, h);
    try { ctx.filter = 'none'; } catch (e) {}
  }
  /* vídeos dentro das molduras, na ordem dos elementos da colagem */
  function drawFrameVideos(ctx, doc) {
    var reg = window.__ADSP_FRAME_VIDEOS__ || {};
    (doc.elements || []).forEach(function (v) {
      var entry = reg[v.id];
      if (!entry || !entry.el || v.kind !== 'photo') return;
      var el = entry.el;
      if (el.readyState < 2 || !el.videoWidth) return;
      var O = v.w, Q = v.w * v.aspect, G = Math.min(O, Q);
      var radii = v.frame === 'sharp' ? [0, 0, 0, 0]
        : v.frame === 'arch' ? [O / 2, O / 2, G * 0.06, G * 0.06]
        : v.frame === 'asym' ? [G * 0.34, G * 0.05, G * 0.34, G * 0.05]
        : [G * 0.09, G * 0.09, G * 0.09, G * 0.09];
      ctx.save();
      ctx.globalAlpha = v.opacity == null ? 1 : v.opacity;
      ctx.translate(v.x, v.y);
      ctx.rotate((v.rotation || 0) * Math.PI / 180);
      if (v.flip) ctx.scale(-1, 1);
      if (window.__ADSP_FRAME__ && window.__ADSP_FRAME__.path) window.__ADSP_FRAME__.path(ctx, v, O, Q);
      else { ctx.beginPath(); ctx.roundRect(-O / 2, -Q / 2, O, Q, radii); }
      ctx.clip();
      var scale = Math.max(O / el.videoWidth, Q / el.videoHeight) * (v.photoZoom || 1);
      var w = el.videoWidth * scale, h = el.videoHeight * scale;
      try { ctx.filter = 'brightness(' + (v.photoBright || 1) + ')' +
        (v.grayscale ? ' grayscale(1) contrast(1.05)' : ''); } catch (e) {}
      ctx.drawImage(el, -w / 2 + (v.photoOx || 0) / 100 * O, -h / 2 + (v.photoOy || 0) / 100 * Q, w, h);
      try { ctx.filter = 'none'; } catch (e) {}
      ctx.restore();
      /* borda/polaroid por cima do vídeo, igual ao preview e ao PNG */
      ctx.save();
      ctx.globalAlpha = v.opacity == null ? 1 : v.opacity;
      ctx.translate(v.x, v.y);
      ctx.rotate((v.rotation || 0) * Math.PI / 180);
      if (v.flip) ctx.scale(-1, 1);
      if (window.__ADSP_FRAME__ && window.__ADSP_FRAME__.border) window.__ADSP_FRAME__.border(ctx, v, O, Q, '#FFFFFF');
      ctx.restore();
    });
  }
  var lastExportDiag = null;
  function showExportDiag(diag) {
    lastExportDiag = diag;
    var row = bar && bar.querySelector('#av-diag');
    if (!row) return;
    row.style.display = 'flex';
    row.innerHTML = '<span class="info"><b>Última exportação:</b> ' +
      escapeHtml(diag) + '</span>';
  }
  function exportVideo() {
    if (!hasAnyVideo() || exporting) return;
    var mime = supportedMime();
    if (!mime || typeof HTMLCanvasElement.prototype.captureStream !== 'function') {
      toast('Este navegador não exporta vídeo. Abre no Chrome (Android) pra exportar, ou baixa o PNG do quadro no botão Baixar.');
      return;
    }
    exporting = true;
    cancelExport = false;
    var exportBtn = bar.querySelector('#av-export');
    /* estado de todos os vídeos (fundo + molduras) p/ restaurar no fim */
    var allVideos = frameVideoEntries().map(function (x) { return x.entry.el; });
    if (videoEl) allVideos.push(videoEl);
    var savedState = allVideos.map(function (el) {
      return { el: el, muted: el.muted, loop: el.loop, paused: el.paused };
    });
    function finish(msg) {
      exporting = false;
      if (window.__ADSP_VIDEO_EDIT__) {
        try { window.__ADSP_VIDEO_EDIT__.endExport(); } catch (e) {}
      }
      savedState.forEach(function (st) {
        st.el.loop = st.loop;
        st.el.muted = st.muted;
        if (st.paused) { try { st.el.pause(); } catch (e) {} }
        else st.el.play().catch(function () {});
      });
      restoreAudioGains();
      exportBtn.disabled = false;
      exportBtn.textContent = '⬇ Exportar vídeo';
      renderInfo();
      if (msg) toast(msg);
    }
    exportBtn.textContent = 'Exportando… toque pra cancelar';
    renderInfo('Exportando em tempo real — mantém o app aberto.');
    /* duração real de TODOS os vídeos antes de gravar: vídeo de celular
       pode reportar Infinity; sem resolver, o maior CONHECIDO (ex.: uma
       moldura de 4s) cortava a exportação inteira (bug v11) */
    var durationsPromise = Promise.all(allVideos.map(function (el) {
      return resolveDuration(el);
    })).then(function (durations) {
      durations.forEach(function (d, i) {
        if (!d) return;
        if (allVideos[i] === videoEl) duration = d;
        frameVideoEntries().forEach(function (x) {
          if (x.entry.el === allVideos[i]) x.entry.duration = Math.max(x.entry.duration || 0, d);
        });
      });
      return durations;
    });
    /* espera o rascunho gravar (600ms) pra pegar a última edição */
    setTimeout(function () {
      var doc = currentDoc();
      if (!doc || typeof window.__ADSP_RENDER__ !== 'function') {
        finish('Não consegui ler o story pra exportar. Mexe numa figurinha e tenta de novo.');
        return;
      }
      /* base = fundo (foto/cor/gradiente + escurecer); overlay = elementos
         (conteúdo das molduras com vídeo fica de fora, entra rodando) */
      window.__ADSP_BASE_ONLY__ = true;
      window.__ADSP_RENDER__(doc, 1).then(function (base) {
        window.__ADSP_BASE_ONLY__ = false;
        window.__ADSP_OVERLAY_ONLY__ = true;
        return window.__ADSP_RENDER__(doc, 1).then(function (overlay) {
          window.__ADSP_OVERLAY_ONLY__ = false;
          return durationsPromise.then(function (durations) {
            if (cancelExport) { finish('Exportação cancelada.'); return; }
            var fo = forcedOpts;
            forcedOpts = null;
            startRecording(doc, base, overlay, (fo && fo.mime) || mime, exportBtn, finish, durations, fo || undefined);
          });
        });
      }).catch(function () {
        window.__ADSP_BASE_ONLY__ = false;
        window.__ADSP_OVERLAY_ONLY__ = false;
        finish('Não consegui gerar as camadas do story. Tenta de novo.');
      });
    }, 800);

    function startRecording(doc, base, overlay, mime, exportBtn, finish, durations, opts) {
      opts = opts || {};
      /* dimensão escolhida na mesa (mesa.js): 9:16 padrão, 1:1, 4:5, 16:9 */
      var fmt = window.__ADSP_FORMAT__ && window.__ADSP_FORMAT__.get
        ? window.__ADSP_FORMAT__.get() : { W: 1080, H: 1920, mode: 'cover' };
      var scaleOut = opts.scale || (exportQuality === 'leve' ? 0.666 : 1);
      var W = Math.round(fmt.W * scaleOut / 2) * 2;
      var H = Math.round(fmt.H * scaleOut / 2) * 2;
      var canvas = document.createElement('canvas');
      canvas.width = W; canvas.height = H;
      var ctx = canvas.getContext('2d');
      /* captureStream(0) + requestFrame: cada quadro desenhado entra na
         gravação na hora, sem depender da amostragem automática */
      var stream = null, videoTrack = null, useRequestFrame = false;
      try {
        stream = canvas.captureStream(0);
        videoTrack = stream.getVideoTracks()[0];
        useRequestFrame = !!(videoTrack && videoTrack.requestFrame);
        if (!useRequestFrame) throw new Error('sem requestFrame');
      } catch (e) {
        stream = canvas.captureStream(30);
        videoTrack = stream.getVideoTracks()[0];
        useRequestFrame = false;
      }
      var sourceEl = window.__ADSP_CHOSEN_AUDIO_EL__
        ? window.__ADSP_CHOSEN_AUDIO_EL__() : videoEl;
      var audioTrack = audioTrackForExport(sourceEl);
      if (audioTrack) { try { stream.addTrack(audioTrack); } catch (e) { audioTrack = null; } }
      var recorder;
      try {
        recorder = new MediaRecorder(stream, {
          mimeType: mime,
          videoBitsPerSecond: opts.bitrate || (exportQuality === 'leve' ? 2200000 : 4500000),
          audioBitsPerSecond: 128000
        });
      } catch (e) {
        if (!opts.retry) { retryLight('Este navegador recusou a gravação'); return; }
        finish('Este navegador recusou a gravação do vídeo. Tenta no Chrome (Android).');
        return;
      }
      /* duração alvo: escolha manual dele manda; senão o maior vídeo
         (fundo ou moldura), até 60s; os menores repetem em loop e
         NENHUM vídeo individual encerra a gravação — só o relógio
         próprio da exportação ou o cancelar. */
      var total = exportDurOverride > 0
        ? exportDurOverride
        : (videoEl && window.__ADSP_VIDEO_EDIT__ && window.__ADSP_VIDEO_EDIT__.exportTotal()
          ? window.__ADSP_VIDEO_EDIT__.exportTotal()
          : computeExportTotal(durations, MAX_SECONDS));
      var dim = (doc.bg && doc.bg.dim) || 0;
      var vignette = ctx.createRadialGradient(540, 1920 * 0.44, 1920 * 0.28, 540, 960, 1920 * 0.72);
      vignette.addColorStop(0, 'rgba(0,0,0,0)');
      vignette.addColorStop(1, 'rgba(0,0,0,0.34)');
      var chunks = [];
      var startedAt = 0, lastDrawAt = 0, lastChunkAt = 0;
      var raf = 0, watchdog = 0, stopped = false, stopHandled = false;
      var wakeLock = null;
      recorder.ondataavailable = function (e) {
        if (e.data && e.data.size) { chunks.push(e.data); lastChunkAt = performance.now(); }
      };
      function elapsedNow() { return startedAt ? (performance.now() - startedAt) / 1000 : 0; }
      function retryLight(why) {
        if (stopped) return;
        stopped = true;
        cancelAnimationFrame(raf);
        clearInterval(watchdog);
        releaseWakeLock();
        try { if (recorder.state !== 'inactive') recorder.stop(); } catch (e) {}
        toast(why + ' — tentando de novo em qualidade leve (720p)…');
        var fb = mime.indexOf('mp4') !== -1 ? mime : webmMime();
        setTimeout(function () {
          startRecording(doc, base, overlay, fb || mime, exportBtn, finish, durations,
            { retry: true, scale: 0.666, bitrate: 2500000 });
        }, 350);
      }
      recorder.onerror = function () {
        /* encoder do aparelho desistiu no meio: em vez de entregar o
           pedaço curto como se estivesse certo, tenta de novo leve */
        if (stopped) return;
        if (!opts.retry && elapsedNow() < total * 0.9) retryLight('A gravação falhou no meio');
        else stopRecording();
      };
      function drawFrame(elapsed) {
        try {
          ctx.save();
          ctx.scale(scaleOut, scaleOut);
          if (fmt.mode === 'fit') {
            /* 16:9: laterais com fundo desfocado + story inteiro no meio */
            try { ctx.filter = 'blur(60px) brightness(0.75)'; } catch (e) {}
            var sb = Math.max(fmt.W / 1080, fmt.H / 1920) * 1.15;
            ctx.drawImage(base, (fmt.W - 1080 * sb) / 2, (fmt.H - 1920 * sb) / 2, 1080 * sb, 1920 * sb);
            try { ctx.filter = 'none'; } catch (e) {}
            var sf = Math.min(fmt.W / 1080, fmt.H / 1920);
            ctx.translate((fmt.W - 1080 * sf) / 2, (fmt.H - 1920 * sf) / 2);
            ctx.scale(sf, sf);
          } else {
            /* 9:16 / 1:1 / 4:5: quadro cobre e corta o centro do story */
            var sc = Math.max(fmt.W / 1080, fmt.H / 1920);
            ctx.translate((fmt.W - 1080 * sc) / 2, (fmt.H - 1920 * sc) / 2);
            ctx.scale(sc, sc);
          }
          /* daqui pra baixo, coordenadas do documento (1080×1920) */
          if (videoEl) {
            drawCover(ctx, 1080, 1920, elapsed, total);
            if (dim > 0) { ctx.fillStyle = 'rgba(0,0,0,' + dim + ')'; ctx.fillRect(0, 0, 1080, 1920); }
          } else {
            ctx.drawImage(base, 0, 0, 1080, 1920);
          }
          drawFrameVideos(ctx, doc);
          ctx.drawImage(overlay, 0, 0, 1080, 1920);
          ctx.fillStyle = vignette;
          ctx.fillRect(0, 0, 1080, 1920);
          /* v32: fade de entrada/saída + textos com tempo */
          if (window.__ADSP_VIDEO_EDIT__) {
            var fa = window.__ADSP_VIDEO_EDIT__.fadeAlpha(elapsed, total);
            if (fa > 0) { ctx.fillStyle = 'rgba(0,0,0,' + fa + ')'; ctx.fillRect(0, 0, 1080, 1920); }
            window.__ADSP_VIDEO_EDIT__.drawTexts(ctx, 1080, 1920, elapsed);
          }
          ctx.restore();
          /* legenda automática queimada por cima de tudo (legenda.js) */
          if (window.__ADSP_CAPTIONS__ && window.__ADSP_CAPTIONS__.draw) {
            ctx.save();
            ctx.scale(scaleOut, scaleOut);
            try { window.__ADSP_CAPTIONS__.draw(ctx, fmt.W, fmt.H, elapsed); } catch (e) {}
            ctx.restore();
          }
        } catch (e) {
          try { ctx.restore(); } catch (e2) {}
        }
        if (useRequestFrame) { try { videoTrack.requestFrame(); } catch (e) {} }
        lastDrawAt = performance.now();
        exportBtn.textContent = 'Exportando ' + fmtTime(elapsed) + '/' + fmtTime(total) +
          ' (' + Math.min(100, Math.round(elapsed / total * 100)) + '%) — toque pra cancelar';
      }
      function keepVideosAlive() {
        allVideos.forEach(function (el) {
          el.loop = true;
          if (el.ended) { try { el.currentTime = 0; } catch (e) {} }
          if (el.paused) {
            var pr = el.play();
            if (pr && pr.catch) pr.catch(function () {
              el.muted = true;
              el.play().catch(function () {});
            });
          }
        });
      }
      function tick() {
        if (stopped) return;
        var elapsed = elapsedNow();
        if (window.__ADSP_VIDEO_EDIT__) {
          try { window.__ADSP_VIDEO_EDIT__.exportTick(elapsed, total); } catch (e) {}
        }
        /* teto de 30fps: desenhar a 60/120Hz só inflava o arquivo
           (57 MB em 39s no aparelho dele) sem ganhar nada no status */
        if (performance.now() - lastDrawAt >= 33 || elapsed >= total) {
          drawFrame(elapsed);
        }
        if (cancelExport || elapsed >= total) { stopRecording(); return; }
        raf = requestAnimationFrame(tick);
      }
      function releaseWakeLock() {
        if (wakeLock) { try { wakeLock.release(); } catch (e) {} wakeLock = null; }
      }
      function stopRecording() {
        if (stopped) return;
        stopped = true;
        cancelAnimationFrame(raf);
        clearInterval(watchdog);
        releaseWakeLock();
        if (!cancelExport) {
          /* último quadro + flush do fragmento final antes de fechar */
          try { drawFrame(Math.min(elapsedNow(), total)); } catch (e) {}
          try { if (recorder.requestData) recorder.requestData(); } catch (e) {}
          setTimeout(function () {
            try { recorder.stop(); } catch (e) { handleStop(); }
          }, 300);
        } else {
          try { recorder.stop(); } catch (e) { handleStop(); }
        }
      }
      recorder.onstop = handleStop;
      function handleStop() {
        if (stopHandled) return;
        stopHandled = true;
        var wall = elapsedNow();
        if (cancelExport) { finish('Exportação cancelada.'); return; }
        var type = mime.split(';')[0];
        var ext = type.indexOf('mp4') !== -1 ? 'mp4' : 'webm';
        var blob = new Blob(chunks, { type: type });
        chunks = []; /* libera memória antes do remux */
        if (!blob.size) {
          if (!opts.retry) { stopped = false; retryLight('A gravação saiu vazia'); return; }
          finish('A gravação saiu vazia. Tenta de novo com os vídeos tocando.');
          return;
        }
        var name = 'adsp-story-video-' + new Date().toISOString().slice(0, 10) + '.' + ext;
        /* confere o arquivo gerado antes de entregar: se o metadado
           declara curto mas o conteúdo está lá, corrige o metadado;
           se saiu curto de verdade, avisa e oferece tentar de novo
           em vez de entregar 4s como se estivesse certo */
        /* MP4 do MediaRecorder vem fragmentado e nenhum player toca
           inteiro (WhatsApp lia 0:02 de um arquivo de 0:39). Remuxa
           pra MP4 progressivo faststart e só entrega se a estrutura
           passar na verificação de integridade. */
        var expected = Math.min(wall, total);
        var verifyInfo = null;
        var prepare = ext === 'mp4'
          ? blob.arrayBuffer().then(function (buf) {
              var remuxed = remuxMp4(buf, expected);
              if (remuxed) {
                verifyInfo = verifyMp4(remuxed, expected);
                if (verifyInfo.ok) return new Blob([remuxed], { type: type });
              } else {
                verifyInfo = verifyMp4(buf, expected);
              }
              return null;
            }).catch(function () { return null; })
          : Promise.resolve(blob);
        prepare.then(function (ready) {
          if (!ready) {
            /* NUNCA entregar o fragmentado/quebrado como certo */
            var why = verifyInfo && verifyInfo.reasons && verifyInfo.reasons.length
              ? verifyInfo.reasons.join(', ') : 'remux não fechou';
            showExportDiag(ext.toUpperCase() + ' alvo ' + fmtTime(total) +
              ' · gravado ' + fmtTime(wall) + ' · ' +
              (blob.size / 1048576).toFixed(1).replace('.', ',') +
              ' MB · verificação ✗ (' + why + ')');
            if (!opts.retry) {
              stopped = false;
              retryLight('O MP4 não passou na verificação (' + why + ')');
              return;
            }
            showShortRetry(blob, name, ext, 0, total);
            finish('⚠️ O arquivo não passou na verificação (' + why +
              ') — não entreguei como certo. Na barra: tentar leve, exportar em WebM ou baixar assim mesmo sabendo do risco.');
            return;
          }
          blob = ready;
          return probeBlobDuration(blob).then(function (probed) {
            var diag = ext.toUpperCase() + ' alvo ' + fmtTime(total) +
              ' · gravado ' + fmtTime(wall) +
              ' · arquivo ' + fmtTime(probed || (verifyInfo && verifyInfo.duration) || 0) +
              ' · ' + (blob.size / 1048576).toFixed(1).replace('.', ',') + ' MB' +
              (ext === 'mp4'
                ? ' · verificação ' + (verifyInfo && verifyInfo.ok ? '✓ íntegro' : '✗')
                : ' · WebM (Instagram pode recusar)');
            showExportDiag(diag);
            var outcome = decideExportOutcome(probed, wall, total, blob.size);
            /* MP4 que passou na verificação profunda das amostras é
               entregue mesmo se o probe de duração do navegador falhar;
               NÃO remendamos metadado às cegas (isso cortava o player) */
            if (ext === 'mp4' && verifyInfo && verifyInfo.ok) {
              deliver(blob, name, ext);
              return;
            }
            if (outcome === 'short') {
              showShortRetry(blob, name, ext, probed, total);
              finish('⚠️ A exportação saiu curta (' + fmtTime(probed || wall) +
                ' em vez de ' + fmtTime(total) +
                '). Não entreguei como certa — usa os botões na barra.');
              return;
            }
            deliver(blob, name, ext);
          });
        }).catch(function () {
          showExportDiag(ext.toUpperCase() + ' alvo ' + fmtTime(total) +
            ' · erro ao conferir o arquivo');
          showShortRetry(blob, name, ext, 0, total);
          finish('⚠️ Não consegui conferir o arquivo gerado — não entreguei como certo. Usa os botões na barra.');
        });
      }
      function deliver(blob, name, ext) {
        var file = null;
        try { file = new File([blob], name, { type: blob.type }); } catch (e) {}
        var doneMsg = 'Vídeo ' + ext.toUpperCase() + ' de ' + fmtTime(total) +
          ' (' + (blob.size / 1048576).toFixed(1).replace('.', ',') + ' MB) pronto pra postar' +
          (audioTrack ? ' com áudio.' : ' (sem áudio neste navegador).');
        if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
          navigator.share({ files: [file], title: 'Story ADSP' }).then(function () {
            finish(doneMsg);
          }).catch(function (err) {
            if (err && err.name === 'AbortError') { finish(''); return; }
            download(blob, name, ext);
          });
        } else {
          download(blob, name, ext);
        }
        function download(b, n, x) {
          var url = URL.createObjectURL(b);
          var a = document.createElement('a');
          a.href = url; a.download = n; a.click();
          setTimeout(function () { URL.revokeObjectURL(url); }, 180000);
          finish('Vídeo ' + x.toUpperCase() + ' de ' + fmtTime(total) + ' baixado em ' + W + '×' + H +
            (audioTrack ? ' com o áudio do vídeo escolhido.' : ' — sem áudio: este navegador não deixou capturar o som.') +
            (x === 'webm' ? ' Se o Instagram recusar WebM, exporta pelo Chrome atualizado.' : ''));
        }
      }
      function showShortRetry(blob, name, ext, probed, total) {
        var row = bar && bar.querySelector('#av-retry');
        if (!row) return;
        row.style.display = 'flex';
        row.innerHTML = '';
        var label = document.createElement('span');
        label.className = 'info';
        label.innerHTML = '<b>Não saiu íntegro' +
          (probed ? ' (' + fmtTime(probed) + ' em vez de ' + fmtTime(total) + ')' : '') +
          '.</b> Escolhe como tentar:';
        var again = document.createElement('button');
        again.type = 'button';
        again.textContent = '↻ Tentar de novo (leve)';
        again.onclick = function () {
          row.style.display = 'none';
          forcedOpts = { retry: true, scale: 0.666, bitrate: 2500000, mime: mime };
          exportVideo();
        };
        var anyway = document.createElement('button');
        anyway.type = 'button';
        anyway.className = 'ghost';
        anyway.textContent = 'Baixar assim mesmo';
        anyway.onclick = function () {
          row.style.display = 'none';
          var url = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = url; a.download = name; a.click();
          setTimeout(function () { URL.revokeObjectURL(url); }, 180000);
        };
        row.appendChild(label);
        row.appendChild(again);
        if (ext === 'mp4' && webmMime()) {
          var webmBtn = document.createElement('button');
          webmBtn.type = 'button';
          webmBtn.className = 'ghost';
          webmBtn.textContent = 'Exportar em WebM';
          webmBtn.onclick = function () {
            row.style.display = 'none';
            forcedOpts = { retry: true, scale: 0.666, bitrate: 2500000, mime: webmMime() };
            toast('Exportando em WebM — toca inteiro no aparelho, mas o Instagram pode recusar WebM.');
            exportVideo();
          };
          row.appendChild(webmBtn);
        }
        row.appendChild(anyway);
        row.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      /* todos começam do zero e rodam juntos; só o escolhido tem som */
      allVideos.forEach(function (el) {
        el.loop = true;
        el.muted = el !== sourceEl;
        try { el.currentTime = 0; } catch (e) {}
      });
      if (window.__ADSP_VIDEO_EDIT__) {
        try { window.__ADSP_VIDEO_EDIT__.prepareExport(); } catch (e) {}
      }
      var plays = allVideos.map(function (el) {
        var pr = el.play();
        return pr && pr.catch ? pr.catch(function () {
          el.muted = true;
          return el.play().catch(function () {});
        }) : Promise.resolve();
      });
      Promise.all(plays).then(function () {
        startedAt = performance.now();
        lastDrawAt = startedAt;
        try {
          if (navigator.wakeLock && navigator.wakeLock.request) {
            navigator.wakeLock.request('screen').then(function (wl) { wakeLock = wl; }).catch(function () {});
          }
        } catch (e) {}
        toast('Exportando ' + fmtTime(total) + ' em tempo real — mantém o app aberto e a tela ligada.');
        recorder.start(250);
        drawFrame(0);
        raf = requestAnimationFrame(tick);
        /* relógio próprio independente do rAF e dos vídeos: se a tela
           travar o rAF, o watchdog continua desenhando, mantém os
           vídeos tocando em loop e só para no tempo alvo/cancelar */
        watchdog = setInterval(function () {
          if (stopped) return;
          var elapsed = elapsedNow();
          if (performance.now() - lastDrawAt > 450) drawFrame(elapsed);
          keepVideosAlive();
          if (cancelExport || elapsed >= total) stopRecording();
        }, 200);
      }).catch(function () {
        finish('Não consegui tocar os vídeos pra exportar. Toca em ▶ e tenta de novo.');
      });
    }
  }

  /* ---------- montagem na tela ---------- */
  var topBtn = document.createElement('button');
  topBtn.id = 'adsp-top-btn';
  topBtn.type = 'button';
  topBtn.textContent = '↑ Story';
  topBtn.onclick = function () { window.scrollTo({ top: 0, behavior: 'smooth' }); };
  document.body.appendChild(topBtn);
  var fab = document.createElement('button');
  fab.id = 'adsp-video-fab';
  fab.type = 'button';
  fab.textContent = '🎬 Vídeo';
  fab.setAttribute('aria-label', 'Vídeo de fundo do story');
  fab.onclick = function () {
    if (window.__ADSP_FRAME_BAR_SHOW__) window.__ADSP_FRAME_BAR_SHOW__();
    var b = buildBar();
    if (!hasAnyVideo()) {
      if (fileInput) fileInput.click();
    } else {
      b.scrollIntoView({ behavior: 'smooth', block: 'center' });
      b.style.outline = '3px solid #FFFFFF';
      setTimeout(function () { b.style.outline = ''; }, 1600);
    }
  };
  document.body.appendChild(fab);
  window.addEventListener('scroll', function () {
    topBtn.style.display = window.scrollY > 700 ? 'block' : 'none';
  }, { passive: true });

  function mount() {
    var c = canvasEl();
    fab.style.display = c ? 'block' : 'none';
    if (!c) return;
    ensureVideoInCanvas();
    var b = buildBar();
    if (b) b.style.display = hasAnyVideo() ? '' : 'none';
    /* logo acima da área do story (depois dos atalhos); se o React
       reorganizar os filhos, recoloca a barra no lugar */
    var wrap = c.parentNode;
    var flexRow = wrap && wrap.parentNode;
    if (flexRow && flexRow.parentNode && b.nextSibling !== flexRow) {
      flexRow.parentNode.insertBefore(b, flexRow);
    }
  }
  var observer = new MutationObserver(function () { mount(); });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  mount();

  window.__ADSP_VIDEO_REFRESH__ = renderInfo;
  /* API mínima (teste/manutenção) */
  window.__ADSP_VIDEO__ = {
    resolveDuration: resolveDuration,
    bestDuration: bestDuration,
    computeExportTotal: computeExportTotal,
    decideExportOutcome: decideExportOutcome,
    patchMp4Duration: patchMp4Duration,
    exportDurationInfo: exportDurationInfo,
    setFile: setVideoFile,
    remove: removeVideo,
    exportVideo: exportVideo,
    format: exportFormatLabel,
    hasVideo: function () { return !!videoEl; },
    hasFrameVideos: function () { return frameVideoEntries().length; },
    transform: transform,
    edit: enterEditVideo,
    doneEditing: exitEditVideo,
    isEditing: function () { return editingVideo; }
  };
})();
