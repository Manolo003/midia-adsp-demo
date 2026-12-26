/* Mídia ADSP — worker da legenda automática (2026-12-20, cache v14)
   Correção do relato do Manoel: "ele trava o app, ele tem que ter
   filtragem de voz com cancelamento de ruído, eliminar a música e
   focar só na voz humana, transcrever o vídeo selecionado e ter a
   opção do x também pra parar de mexer nessa parte".

   Antes o Whisper (transformers.js/WASM) rodava na thread principal e
   congelava a interface inteira durante a transcrição. Agora tudo
   pesado roda AQUI, num Web Worker:
   1. filtragem de voz (cancelamento de ruído + redução de música):
      passa-alta, foco no canal central (voz costuma estar no centro,
      música espalhada no estéreo), subtração espectral do ruído de
      fundo estimado nos trechos quietos, gate suave e normalização;
   2. transcrição Whisper em pedaços de 15s, com progresso de verdade;
   3. cancelar = a página mata este worker (terminate) na hora.
   O modelo fica em cache do navegador (Cache Storage, acessível do
   worker) e o pipeline fica vivo entre transcrições. */

'use strict';

/* ---------- lógica pura (testável em harness) ---------- */
/*__PURE_START__*/
function fft(re, im, invert) {
  var n = re.length;
  for (var i = 1, j = 0; i < n; i++) {
    var bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      var tr = re[i]; re[i] = re[j]; re[j] = tr;
      var ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (var len = 2; len <= n; len <<= 1) {
    var ang = 2 * Math.PI / len * (invert ? 1 : -1);
    var wr = Math.cos(ang), wi = Math.sin(ang);
    for (var i2 = 0; i2 < n; i2 += len) {
      var cwr = 1, cwi = 0;
      for (var k = 0; k < len / 2; k++) {
        var ur = re[i2 + k], ui = im[i2 + k];
        var vr = re[i2 + k + len / 2] * cwr - im[i2 + k + len / 2] * cwi;
        var vi = re[i2 + k + len / 2] * cwi + im[i2 + k + len / 2] * cwr;
        re[i2 + k] = ur + vr; im[i2 + k] = ui + vi;
        re[i2 + k + len / 2] = ur - vr; im[i2 + k + len / 2] = ui - vi;
        var nwr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr; cwr = nwr;
      }
    }
  }
  if (invert) {
    for (var m = 0; m < n; m++) { re[m] /= n; im[m] /= n; }
  }
}

/* passa-alta de 2ª ordem (RBJ), aplicado no lugar */
function highpassInPlace(x, sampleRate, freq) {
  var w = 2 * Math.PI * freq / sampleRate;
  var alpha = Math.sin(w) / (2 * 0.7071);
  var cos = Math.cos(w);
  var b0 = (1 + cos) / 2, b1 = -(1 + cos), b2 = (1 + cos) / 2;
  var a0 = 1 + alpha, a1 = -2 * cos, a2 = 1 - alpha;
  b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
  var x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (var i = 0; i < x.length; i++) {
    var x0 = x[i];
    var y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x0; y2 = y1; y1 = y0;
    x[i] = y0;
  }
  return x;
}

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

/* Filtragem de voz: recebe L/R (Float32Array, 16 kHz) e devolve mono
   focado na voz humana. onProgress(pct) é opcional (0–100). */
function voiceFilterAudio(left, right, sampleRate, onProgress) {
  var n = Math.min(left.length, right ? right.length : left.length);
  var L = new Float32Array(left.subarray(0, n));
  var R = right ? new Float32Array(right.subarray(0, n)) : new Float32Array(L);
  highpassInPlace(L, sampleRate, 85);
  highpassInPlace(R, sampleRate, 85);

  var FRAME = 1024, HOP = 512, BINS = FRAME / 2 + 1;
  var frames = Math.max(1, Math.floor((n - FRAME) / HOP) + 1);
  var win = new Float32Array(FRAME);
  for (var w = 0; w < FRAME; w++) win[w] = 0.5 - 0.5 * Math.cos(2 * Math.PI * w / (FRAME - 1));

  /* 1ª passada: espectro do canal central (mid) e do lateral (side) */
  var midRe = [], midIm = [], midMag = [], sideMag = [], frameEnergy = [];
  var re = new Float32Array(FRAME), im = new Float32Array(FRAME);
  var re2 = new Float32Array(FRAME), im2 = new Float32Array(FRAME);
  for (var f = 0; f < frames; f++) {
    var off = f * HOP;
    for (var i = 0; i < FRAME; i++) {
      var idx = off + i;
      re[i] = (idx < n ? L[idx] : 0) * win[i]; im[i] = 0;
      re2[i] = (idx < n ? R[idx] : 0) * win[i]; im2[i] = 0;
    }
    fft(re, im, false);
    fft(re2, im2, false);
    var mRe = new Float32Array(BINS), mIm = new Float32Array(BINS);
    var mMag = new Float32Array(BINS), sMag = new Float32Array(BINS);
    var energy = 0;
    for (var b = 0; b < BINS; b++) {
      mRe[b] = (re[b] + re2[b]) / 2;
      mIm[b] = (im[b] + im2[b]) / 2;
      mMag[b] = Math.hypot(mRe[b], mIm[b]);
      sMag[b] = Math.hypot((re[b] - re2[b]) / 2, (im[b] - im2[b]) / 2);
      energy += mMag[b] * mMag[b];
    }
    midRe.push(mRe); midIm.push(mIm); midMag.push(mMag); sideMag.push(sMag);
    frameEnergy.push(energy);
    if (onProgress && f % 250 === 0) onProgress(Math.round(f / frames * 45));
  }

  /* perfil de ruído/música de fundo: média dos 20% quadros mais quietos */
  var order = frameEnergy.map(function (e, i) { return i; })
    .sort(function (a, b) { return frameEnergy[a] - frameEnergy[b]; });
  var quietCount = Math.max(1, Math.floor(frames * 0.2));
  var noise = new Float32Array(BINS);
  for (var q = 0; q < quietCount; q++) {
    var mag = midMag[order[q]];
    for (var b2 = 0; b2 < BINS; b2++) noise[b2] += mag[b2] / quietCount;
  }
  var noiseEnergy = frameEnergy[order[Math.floor(quietCount / 2)]] || 0;

  /* 2ª passada: ganho por frequência + overlap-add */
  var out = new Float32Array(n + FRAME);
  var norm = new Float32Array(n + FRAME);
  var prevGain = new Float32Array(BINS).fill(1);
  var gateSmooth = 1;
  for (var f2 = 0; f2 < frames; f2++) {
    var mRe2 = midRe[f2], mIm2 = midIm[f2], mMag2 = midMag[f2], sMag2 = sideMag[f2];
    /* gate suave: quadro perto do nível de fundo = provavelmente só
       música/ruído entre as falas */
    var ratioE = noiseEnergy > 0 ? frameEnergy[f2] / noiseEnergy : 99;
    var gateTarget = ratioE < 1.6 ? 0.45 : (ratioE < 4 ? 0.75 : 1);
    gateSmooth += (gateTarget - gateSmooth) * 0.35;
    var fullRe = new Float32Array(FRAME), fullIm = new Float32Array(FRAME);
    for (var b3 = 0; b3 < BINS; b3++) {
      var freq = b3 * sampleRate / FRAME;
      /* faixa da voz: corta grave de caixa/ambiente e agudo de chiado */
      var band = freq < 70 ? 0.05
        : freq < 140 ? 0.35 + 0.65 * (freq - 70) / 70
        : freq > 7200 ? 0.3
        : freq > 5500 ? 1 - 0.5 * (freq - 5500) / 1700
        : 1;
      /* subtração espectral do fundo estimado */
      var sub = mMag2[b3] > 0 ? clamp(1 - 0.85 * noise[b3] / mMag2[b3], 0.25, 1) : 0.25;
      /* foco no centro: o que está só nos lados (música espalhada,
         eco da sala) é atenuado; voz no centro passa */
      var centerRatio = mMag2[b3] / (mMag2[b3] + sMag2[b3] + 1e-9);
      var center = clamp((centerRatio - 0.32) / 0.5, 0.35, 1);
      var gain = band * sub * center * gateSmooth;
      gain = prevGain[b3] + (gain - prevGain[b3]) * 0.65; /* suaviza p/ não "borbulhar" */
      prevGain[b3] = gain;
      fullRe[b3] = mRe2[b3] * gain;
      fullIm[b3] = mIm2[b3] * gain;
      if (b3 > 0 && b3 < BINS - 1) {
        fullRe[FRAME - b3] = fullRe[b3];
        fullIm[FRAME - b3] = -fullIm[b3];
      }
    }
    fft(fullRe, fullIm, true);
    var off2 = f2 * HOP;
    for (var i2 = 0; i2 < FRAME; i2++) {
      out[off2 + i2] += fullRe[i2] * win[i2];
      norm[off2 + i2] += win[i2] * win[i2];
    }
    if (onProgress && f2 % 250 === 0) onProgress(45 + Math.round(f2 / frames * 50));
  }
  var result = new Float32Array(n);
  var peak = 0;
  for (var i3 = 0; i3 < n; i3++) {
    result[i3] = norm[i3] > 1e-6 ? out[i3] / norm[i3] : 0;
    var a = Math.abs(result[i3]);
    if (a > peak) peak = a;
  }
  /* normalização por RMS: voz no volume que o Whisper gosta de ouvir */
  rmsNormalizeInPlace(result);
  if (onProgress) onProgress(100);
  return result;
}

/* sem filtro: mono sem cancelamento + normalização por RMS */
function monoNormalize(left, right) {
  return rmsNormalizeInPlace(monoMix(left, right));
}

function planChunks(totalSeconds, chunkSeconds) {
  var chunks = [];
  var size = chunkSeconds || 15;
  for (var start = 0; start < totalSeconds; start += size) {
    chunks.push({ start: start, end: Math.min(totalSeconds, start + size) });
  }
  return chunks.length ? chunks : [{ start: 0, end: totalSeconds }];
}
/* filtro SUAVE (canto/louvor): só o canal central + passa-alta + volume.
   Não corta nada por "gate" nem subtrai espectro — esses cortes estragam
   a voz cantada e o Whisper passa a escrever só [Música]. */
function softVoiceAudio(left, right, sampleRate) {
  var mid = monoMix(left, right);
  highpassInPlace(mid, sampleRate, 80);
  return rmsNormalizeInPlace(mid);
}

/* O Whisper "legenda" a música como texto: [Música], (música), ♪… e,
   no silêncio, inventa frases de legenda de vídeo. Isso não é fala. */
function isMusicTag(text) {
  var t = String(text || '').toLowerCase()
    .replace(/[\[\]\(\)\{\}\u266a\u266b\u2669\u266c*_#"'.,!?\u2026\-\u2013\u2014]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  if (!t) return true;
  if (/^(m\u00fasica|musica|music|musical|instrumental|aplausos|palmas|applause|risos|sil\u00eancio|silencio|ru\u00eddo|ruido|noise)( (de fundo|ao fundo|instrumental|tocando|suave|alegre))*$/.test(t)) return true;
  return /legendas? pela comunidade|amara\.org|inscreva-se|obrigado por assistir|transcri\u00e7\u00e3o e legendas/.test(t);
}
function cleanSegmentText(text) {
  return String(text || '').replace(/[\u266a\u266b\u2669\u266c]/g, ' ').replace(/\s+/g, ' ').trim();
}

/* Normalização por RMS (não por pico): um pico de bateria/grito fazia
   a normalização por pico deixar a VOZ baixinha e o Whisper errava.
   Alvo RMS ~0,12 com limitador suave nos picos. */
function rmsNormalizeInPlace(x) {
  var sum = 0, peak = 0;
  for (var i = 0; i < x.length; i++) {
    sum += x[i] * x[i];
    var a = Math.abs(x[i]); if (a > peak) peak = a;
  }
  var rms = Math.sqrt(sum / Math.max(1, x.length));
  if (!(rms > 1e-5)) return x;
  var gain = 0.12 / rms;
  if (gain > 12) gain = 12;
  for (var j = 0; j < x.length; j++) {
    var v = x[j] * gain;
    if (v > 0.95 || v < -0.95) v = Math.tanh(v);
    x[j] = v;
  }
  return x;
}
/* Mono sem cancelamento: se L/R estiverem em antifase (celular/gravação
   de sala), (L+R)/2 apaga a voz — usa o canal mais forte. */
function monoMix(left, right) {
  var n = Math.min(left.length, right ? right.length : left.length);
  var out = new Float32Array(n);
  if (!right) { out.set(left.subarray(0, n)); return out; }
  var dot = 0, eL = 0, eR = 0;
  for (var i = 0; i < n; i++) {
    dot += left[i] * right[i]; eL += left[i] * left[i]; eR += right[i] * right[i];
  }
  var corr = dot / Math.max(1e-12, Math.sqrt(eL * eR));
  if (corr < -0.15) {
    out.set((eL >= eR ? left : right).subarray(0, n));
    return out;
  }
  for (var j = 0; j < n; j++) out[j] = (left[j] + right[j]) / 2;
  return out;
}
/* qualidade da transcrição p/ decidir nova tentativa com outro filtro */
function scoreSegments(segments, seconds) {
  if (!segments || !segments.length || !(seconds > 0)) return 0;
  var covered = 0, words = 0, seen = {}, uniq = 0;
  segments.forEach(function (sg) {
    covered += Math.max(0, Math.min(seconds, sg.end) - Math.max(0, sg.start));
    String(sg.text || '').toLowerCase().split(/\s+/).filter(Boolean)
      .forEach(function (w) { words++; if (!seen[w]) { seen[w] = 1; uniq++; } });
  });
  var coverage = Math.min(1, covered / seconds);
  var wps = words / seconds;
  var uniqRatio = words ? uniq / words : 0;
  return coverage * 2 + Math.min(1, wps / 2) + uniqRatio;
}
function isPoorTranscription(segments, seconds) {
  if (!segments || !segments.length) return true;
  var covered = 0, words = 0;
  segments.forEach(function (sg) {
    covered += Math.max(0, Math.min(seconds, sg.end) - Math.max(0, sg.start));
    words += String(sg.text || '').split(/\s+/).filter(Boolean).length;
  });
  return (covered / seconds < 0.25 && words / seconds < 0.7) ||
    scoreSegments(segments, seconds) < 0.9;
}
/* limpa segmentos: ordena, corta no fim do áudio, remove repetição
   idêntica seguida (loop de alucinação do Whisper) */
function tidySegments(segments, seconds) {
  var out = [];
  (segments || []).slice().sort(function (a, b) { return a.start - b.start; })
    .forEach(function (sg) {
      var text = cleanSegmentText(sg.text);
      if (!text) return;
      var start = Math.max(0, Math.min(seconds, sg.start || 0));
      var end = Math.max(start + 0.2, Math.min(seconds, sg.end || start + 2));
      var prev = out[out.length - 1];
      if (prev && prev.text.toLowerCase() === text.toLowerCase() &&
          start - prev.end < 1.5) { prev.end = end; return; }
      out.push({ start: start, end: end, text: text });
    });
  return out;
}
/*__PURE_END__*/

/* ---------- worker ---------- */
var pipelineCache = {}; /* modelo -> pipeline (fica vivo entre usos) */

function post(msg) { self.postMessage(msg); }

async function getPipeline(model, id) {
  if (pipelineCache[model]) return pipelineCache[model];
  var tf;
  if (self.__ADSP_TEST_TRANSFORMERS__) {
    tf = self.__ADSP_TEST_TRANSFORMERS__;
  } else {
    post({ type: 'progress', id: id, stage: 'download', pct: 0,
      label: 'Baixando o modelo de transcrição (só na 1ª vez)…' });
    tf = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.2');
  }
  if (tf.env) {
    tf.env.allowLocalModels = false;
    /* um fio só: sem isolamento cross-origin o navegador não libera
       vários; deixar explícito evita travar tentando paralelizar */
    try {
      if (tf.env.backends && tf.env.backends.onnx && tf.env.backends.onnx.wasm) {
        tf.env.backends.onnx.wasm.numThreads = 1;
      }
    } catch (e) {}
  }
  var pipe = await tf.pipeline('automatic-speech-recognition', model, {
    dtype: 'q8',
    progress_callback: function (p) {
      if (p && p.status === 'progress' && p.total) {
        post({ type: 'progress', id: id, stage: 'download',
          pct: Math.round(p.loaded / p.total * 100),
          label: 'Baixando o modelo… ' + Math.round(p.loaded / p.total * 100) +
            '% (fica guardado no aparelho)' });
      }
    }
  });
  pipelineCache[model] = pipe;
  return pipe;
}

function prepAudio(mode, left, right, sampleRate, id) {
  if (mode === 'forte') {
    return voiceFilterAudio(left, right, sampleRate, function (pct) {
      post({ type: 'progress', id: id, stage: 'filter', pct: pct,
        label: 'Filtrando a voz (cancelando ruído e reduzindo a música)… ' + pct + '%' });
    });
  }
  if (mode === 'suave') return softVoiceAudio(left, right, sampleRate);
  return monoNormalize(left, right);
}

/* uma rodada completa: prepara o áudio no modo pedido e transcreve o
   áudio INTEIRO de uma vez. Antes cortava em pedaços duros de 15s —
   palavra/frase cortada na emenda, sem contexto, e o Whisper errava
   justamente nas bordas. Agora quem fatia é a pipeline (janela nativa
   de 30s com 5s de sobreposição, só quando passa de 30s). */
async function runPass(msg, mode, left, right, seconds, sampleRate, note) {
  var id = msg.id;
  post({ type: 'progress', id: id, stage: 'filter', pct: 0,
    label: (note || '') + (mode === 'forte' ? 'Filtrando a voz (cancelando ruído e reduzindo a música)…' : 'Preparando o áudio…') });
  var audio = prepAudio(mode, left, right, sampleRate, id);
  var pipe = await getPipeline(msg.model, id);
  post({ type: 'progress', id: id, stage: 'transcribe', pct: 15,
    label: (note || '') + 'Transcrevendo a voz em português… (pode levar um tempo, o app não trava)' });
  var opts = {
    language: 'portuguese', task: 'transcribe',
    return_timestamps: true
  };
  if (seconds > 30) { opts.chunk_length_s = 30; opts.stride_length_s = 5; }
  var out = await pipe(audio, opts);
  var tags = 0;
  var raw = (out.chunks || []).map(function (ch) {
    return {
      start: ch.timestamp[0] || 0,
      end: ch.timestamp[1] != null ? ch.timestamp[1] : (ch.timestamp[0] || 0) + 2,
      text: String(ch.text || '').trim()
    };
  }).filter(function (sg) { return sg.text; });
  if (!raw.length && out.text && String(out.text).trim()) {
    raw = [{ start: 0, end: seconds, text: String(out.text).trim() }];
  }
  var segments = [];
  raw.forEach(function (sg) {
    if (isMusicTag(sg.text)) { tags++; return; }
    segments.push(sg);
  });
  segments = tidySegments(segments, seconds);
  return { segments: segments, tags: tags, mode: mode,
    score: scoreSegments(segments, seconds) };
}

async function transcribe(msg) {
  var id = msg.id;
  var sampleRate = msg.sampleRate || 16000;
  var left = new Float32Array(msg.left);
  var right = msg.right ? new Float32Array(msg.right) : null;
  var seconds = left.length / sampleRate;
  var requested = msg.mode || (msg.filter === false ? 'nenhum' : 'forte');
  /* Se a 1ª rodada sair ruim (só música OU pouca cobertura/palavra —
     sinal de filtro errado p/ aquele áudio: suave em pregação com
     fundo, forte destruindo canto), tenta o outro tratamento e fica
     com o de melhor qualidade medida, não com o primeiro. */
  var order = requested === 'forte' ? ['forte', 'suave']
    : requested === 'suave' ? ['suave', 'forte'] : ['nenhum', 'suave'];
  var best = null, retried = false;
  for (var a = 0; a < order.length; a++) {
    var res = await runPass(msg, order[a], left.slice(), right ? right.slice() : null, seconds, sampleRate,
      a > 0 ? 'A 1ª tentativa saiu fraca — tentando com outro tratamento do áudio… ' : '');
    if (!best || res.score > best.score) best = res;
    var onlyMusic = res.segments.length === 0 || res.tags > res.segments.length * 2;
    if (!onlyMusic && !isPoorTranscription(res.segments, seconds)) break;
    retried = a < order.length - 1;
  }
  post({ type: 'progress', id: id, stage: 'transcribe', pct: 100,
    label: 'Transcrevendo a voz… 100%' });
  post({ type: 'done', id: id, segments: best.segments, seconds: seconds,
    mode: best.mode, musicOnly: best.segments.length === 0, retried: retried });
}

self.onmessage = function (e) {
  var msg = e.data || {};
  if (msg.cmd !== 'transcribe') return;
  transcribe(msg).catch(function (err) {
    post({ type: 'error', id: msg.id,
      message: err && err.message ? err.message : String(err || 'erro') });
  });
};
