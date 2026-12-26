/* Mídia ADSP — login e biblioteca compartilhada (Supabase).
   Expõe window.__ADSP_SERVICE__ com a mesma interface que o editor espera.
   Quem se cadastra entra direto (sem aprovação). Sem login / offline /
   tabelas ainda não criadas: o editor continua funcionando com a
   biblioteca local deste aparelho. */
(function () {
  'use strict';
  var SUPABASE_URL = 'https://SEU-PROJETO.supabase.co';
  var SUPABASE_KEY = 'SUA_CHAVE_PUBLISHABLE';
  var LIB_KEY = 'midia-adsp-library-v1';

  var sb = null;
  try { sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY); } catch (e) { sb = null; }

  var state = {
    user: null, profile: null, isAdmin: false,
    setupError: false, determined: false
  };
  var readyResolve;
  var ready = new Promise(function (r) { readyResolve = r; });
  function markDetermined() {
    if (!state.determined) {
      state.determined = true; readyResolve();
      if (typeof renderGate === 'function' && gate) renderGate();
    }
  }
  // nunca travar o editor esperando rede
  setTimeout(markDetermined, 6000);

  /* ---------- biblioteca local (fallback / rascunho pessoal) ---------- */
  var localCache = null;
  function emptyLib() { return { seq: 0, compositions: [], customStickers: [], myStickers: [], blobs: {} }; }
  function localLib() {
    if (localCache) return localCache;
    try {
      var raw = localStorage.getItem(LIB_KEY);
      if (raw) { var c = JSON.parse(raw); localCache = Object.assign(emptyLib(), c, { blobs: c.blobs || {} }); return localCache; }
    } catch (e) {
      /* arquivo local corrompido: guarda uma cópia antes de a biblioteca nova sobrescrever */
      try { localStorage.setItem(LIB_KEY + '-corrompido', localStorage.getItem(LIB_KEY) || ''); } catch (e3) {}
    }
    localCache = emptyLib(); return localCache;
  }
  /* outra aba salvou: não usar o cache velho (evita uma aba apagar o que a outra guardou) */
  window.addEventListener('storage', function (e) { if (e.key === LIB_KEY) localCache = null; });
  function warnFull(dropped) {
    showToast(dropped < 0
      ? 'A memória deste aparelho está cheia: não consegui guardar isto aqui. Entra com internet pra salvar na equipe.'
      : 'A memória deste aparelho encheu: ' + dropped + (dropped === 1 ? ' foto antiga' : ' fotos antigas') +
        ' deixou de ficar guardada aqui. Entra com internet pra salvar na equipe.');
  }
  /* Persistência conservadora: nunca descartar blobs referenciados por modelos.
     A versão anterior removia fundos/figurinhas para caber no LocalStorage, mas
     mantinha as referências nos documentos — isso corrompia silenciosamente artes.
     Se exceder a quota, preservamos o estado em memória e avisamos sem mutilar dados. */
  function saveLocal(lib) {
    localCache = lib;
    try {
      localStorage.setItem(LIB_KEY, JSON.stringify(lib));
      return true;
    } catch (e) {
      warnFull(-1);
      return false;
    }
  }
  function stripDocUrls(doc) {
    try {
      var c = JSON.parse(doc);
      if (c.bg && c.bg.blobKey) delete c.bg.url;
      (c.elements || []).forEach(function (p) { if (p.blobKey) delete p.url; });
      return JSON.stringify(c);
    } catch (e) { return doc; }
  }
  function isUuid(id) { return typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(id); }
  function publicUrl(bucket, path) {
    return SUPABASE_URL + '/storage/v1/object/public/' + bucket + '/' + path;
  }
  function cloudReady() { return !!(sb && state.user && !state.setupError); }

  function friendlyError(err, fallback) {
    var msg = (err && err.message) || '';
    if (/row-level security|permission|not authorized/i.test(msg))
      return 'Sem permissão: só quem criou ou o admin pode alterar este item.';
    if (/does not exist|schema cache|42P01|PGRST205/i.test(msg))
      return 'O banco ainda não foi configurado (falta colar o SQL no Supabase).';
    if (isNetworkError(err))
      return 'Sem conexão agora. Ficou salvo neste aparelho.';
    return fallback || msg || 'Algo deu errado. Tenta de novo.';
  }
  function isNetworkError(err) {
    return /fetch|network|offline|failed to load/i.test((err && err.message) || '');
  }
  var SYNC_MSG = 'Sem conexão agora. Salvou neste aparelho e envia pra equipe quando a internet voltar.';
  /* o doc só vale na nuvem se não depender de foto/fundo guardado só neste aparelho */
  function hasLocalBlobs(doc) {
    try {
      var c = typeof doc === 'string' ? JSON.parse(doc) : doc;
      if (c.bg && c.bg.blobKey && String(c.bg.blobKey).indexOf('sb:') !== 0) return true;
      return (c.elements || []).some(function (p) { return p.blobKey && String(p.blobKey).indexOf('sb:') !== 0; });
    } catch (e) { return true; }
  }
  var syncing = false;
  /* manda pra equipe o que foi salvo sem internet (só modelos/figurinhas criadas, sem fotos locais) */
  async function syncPending() {
    if (syncing || !cloudReady()) return false;
    syncing = true;
    var lib = localLib(), done = 0;
    try {
      for (var i = 0; i < lib.compositions.length; i++) {
        var p = lib.compositions[i];
        if (!p.pending || p.cloudId || hasLocalBlobs(p.doc)) continue;
        var ins = await sb.from('templates').insert({ name: p.name, owner_id: state.user.id,
          data: { doc: p.doc, thumbBase64: p.thumbBase64 || null } }).select('id').single();
        if (ins.error) { if (isNetworkError(ins.error)) break; continue; }
        p.cloudId = ins.data.id; p.pending = false; done++;
      }
      for (var j = 0; j < lib.myStickers.length; j++) {
        var m = lib.myStickers[j];
        if (!m.pending || m.cloudId) continue;
        var si = await sb.from('stickers').insert({ name: m.name, owner_id: state.user.id,
          category: 'Minhas', kind: 'created', data: { spec: m.spec } }).select('id').single();
        if (si.error) { if (isNetworkError(si.error)) break; continue; }
        m.cloudId = si.data.id; m.pending = false; done++;
      }
    } catch (e) {} finally { syncing = false; }
    if (done) {
      saveLocal(lib);
      showToast(done + (done === 1 ? ' item enviado' : ' itens enviados') + ' pra equipe.');
    }
    return done > 0;
  }
  window.addEventListener('online', function () { syncPending(); });
  function isSetupError(err) {
    var msg = (err && err.message) || '';
    return /does not exist|schema cache|42P01|PGRST205|relation .* does not exist/i.test(msg) ||
      (err && (err.code === '42P01' || err.code === 'PGRST205'));
  }


  /* ---------- compressão de foto e miniaturas (pacote performance) ---------- */
  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = reject;
      img.src = src;
    });
  }
  function canvasBlob(canvas, type, quality) {
    return new Promise(function (resolve) {
      if (canvas.toBlob) canvas.toBlob(function (b) { resolve(b); }, type, quality);
      else resolve(null);
    });
  }
  // Redimensiona p/ lado maior <= maxSide e re-encoda. PNG (figurinha, com
  // transparência) vira WebP com alfa se ficar menor; foto vira WebP/JPEG.
  // Retorna {blob, mimeType, ext} ou null se não valer a pena/falhar.
  async function compressImage(dataUrl, mimeType, maxSide, quality) {
    try {
      var img = await loadImage(dataUrl);
      var w = img.naturalWidth, h = img.naturalHeight;
      if (!w || !h) return null;
      var scale = Math.min(1, maxSide / Math.max(w, h));
      var canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      var isPng = mimeType === 'image/png';
      var blob = await canvasBlob(canvas, 'image/webp', quality);
      var type = 'image/webp', ext = 'webp';
      if (!blob || blob.type !== 'image/webp') {
        type = isPng ? 'image/png' : 'image/jpeg';
        ext = isPng ? 'png' : 'jpg';
        blob = await canvasBlob(canvas, type, quality);
      }
      if (!blob) return null;
      return { blob: blob, mimeType: type, ext: ext, width: canvas.width, height: canvas.height };
    } catch (e) { return null; }
  }
  function blobToDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = reject;
      r.readAsDataURL(blob);
    });
  }
  // Miniatura leve (~320px) a partir de data URL; retorna Blob ou null.
  async function makeThumbBlob(dataUrl, keepAlpha) {
    var c = await compressImage(dataUrl, keepAlpha ? 'image/png' : 'image/jpeg', 320, 0.75);
    return c ? c : null;
  }
  async function uploadThumb(dataUrl, folder, keepAlpha) {
    var t = await makeThumbBlob(dataUrl, keepAlpha);
    if (!t) return null;
    var path = state.user.id + '/' + folder + '/' + crypto.randomUUID() + '.' + t.ext;
    var up = await sb.storage.from('thumbnails').upload(path, t.blob, { contentType: t.mimeType });
    if (up.error) return null;
    return path;
  }

  /* Envia recursos locais referenciados pelo documento antes de publicar o modelo.
     O manifesto fica dentro do JSON `data`, sem exigir alteração de schema no banco. */
  async function publishLocalAssets(doc, lib) {
    var parsed;
    try { parsed = JSON.parse(doc); } catch (e) { throw new Error('Não foi possível validar os recursos deste modelo.'); }
    var refs = [];
    if (parsed.bg && parsed.bg.blobKey) refs.push(parsed.bg);
    (parsed.elements || []).forEach(function (el) { if (el && el.blobKey) refs.push(el); });
    var manifest = [], seen = Object.create(null);
    for (var i = 0; i < refs.length; i++) {
      var item = refs[i], key = String(item.blobKey || '');
      if (!key || seen[key]) continue;
      seen[key] = true;
      if (key.indexOf('sb:') === 0) {
        var remote = key.slice(3), splitAt = remote.indexOf('/');
        if (splitAt > 0) manifest.push({ key: key, bucket: remote.slice(0, splitAt), path: remote.slice(splitAt + 1), mimeType: null, size: null, sha256: null });
        continue;
      }
      var dataUrl = lib.blobs && lib.blobs[key];
      if (!dataUrl || !/^data:image\/(png|jpeg|webp);base64,/i.test(dataUrl)) {
        throw new Error('O modelo usa uma imagem que não está mais disponível neste aparelho. O compartilhamento foi bloqueado para evitar uma arte incompleta.');
      }
      if (!cloudReady()) throw new Error('Entre com internet para enviar as imagens deste modelo à biblioteca da equipe.');
      var match = dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,/i);
      var mime = match[1].toLowerCase();
      var bytes = Uint8Array.from(atob(dataUrl.split(',')[1]), function (ch) { return ch.charCodeAt(0); });
      var blob = new Blob([bytes], { type: mime });
      var ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
      var bucket = key.indexOf('stickers/') === 0 ? 'stickers' : 'thumbnails';
      var folder = bucket === 'stickers' ? 'figurinhas' : 'fundos';
      var path = state.user.id + '/' + folder + '/' + crypto.randomUUID() + '.' + ext;
      var uploaded = await sb.storage.from(bucket).upload(path, blob, { contentType: mime, upsert: false });
      if (uploaded.error) throw uploaded.error;
      var remoteKey = 'sb:' + bucket + '/' + path;
      refs.forEach(function (ref) { if (ref.blobKey === key) { ref.blobKey = remoteKey; delete ref.url; } });
      var digest = null;
      try {
        if (crypto && crypto.subtle && blob.arrayBuffer) {
          var hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
          digest = Array.from(new Uint8Array(hash)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
        }
      } catch (e) {}
      manifest.push({ key: remoteKey, bucket: bucket, path: path, mimeType: mime, size: blob.size, sha256: digest });
    }
    return { doc: JSON.stringify(parsed), manifest: manifest, uploaded: manifest.length };
  }

  /* ---------- serviço que o editor consome ---------- */
  var service = {
    async listLibrary() {
      await ready;
      var lib = localLib();
      var compositions = lib.compositions.filter(function (p) { return !p.cloudId; })
        .map(function (p) {
          return { id: p.id, name: p.name, thumbUrl: p.thumbBase64 ? 'data:image/jpeg;base64,' + p.thumbBase64 : null, updatedAt: p.updatedAt };
        });
      var customStickers = lib.customStickers.filter(function (p) { return !p.cloudId; })
        .map(function (p) { return { id: p.id, name: p.name, blobKey: p.blobKey, url: lib.blobs[p.blobKey] || '' }; });
      var myStickers = lib.myStickers.filter(function (p) { return !p.cloudId; })
        .map(function (p) { return { id: p.id, name: p.name, spec: p.spec, updatedAt: p.updatedAt }; });

      if (cloudReady()) {
        try {
          if (await syncPending()) { return service.listLibrary(); }
          // lista leve: sem o doc do modelo, só nome + miniatura
          var t = await sb.from('templates')
            .select('id,name,updated_at,thumbnail_path,thumb:data->>thumbBase64')
            .order('updated_at', { ascending: false });
          if (t.error) { // fallback p/ schema antigo
            t = await sb.from('templates').select('id,name,data,updated_at').order('updated_at', { ascending: false });
            if (t.error) throw t.error;
            (t.data || []).forEach(function (r) { r.thumb = r.data && r.data.thumbBase64; });
          }
          (t.data || []).forEach(function (r) {
            compositions.push({
              id: r.id, name: r.name,
              thumbUrl: r.thumbnail_path ? publicUrl('thumbnails', r.thumbnail_path)
                : r.thumb ? 'data:image/jpeg;base64,' + r.thumb : null,
              updatedAt: r.updated_at
            });
          });
          var s = await sb.from('stickers').select('id,name,kind,data,image_path,updated_at').order('updated_at', { ascending: false });
          if (s.error) throw s.error;
          (s.data || []).forEach(function (r) {
            if (r.kind === 'upload' && r.image_path) {
              // grade usa miniatura leve; a cheia volta via blobKey ao exportar/abrir
              var thumbPath = r.data && r.data.thumb_path;
              customStickers.push({ id: r.id, name: r.name, blobKey: 'sb:stickers/' + r.image_path,
                url: thumbPath ? publicUrl('thumbnails', thumbPath) : publicUrl('stickers', r.image_path) });
            } else if (r.kind === 'created' && r.data && r.data.spec) {
              myStickers.push({ id: r.id, name: r.name, spec: r.data.spec, updatedAt: r.updated_at });
            }
          });
        } catch (e) {
          if (isSetupError(e)) { state.setupError = true; renderGate(); }
          showToast(friendlyError(e, 'Não consegui carregar a biblioteca da equipe. Mostrando a deste aparelho.'));
        }
      }
      compositions.sort(function (a, b) { return String(b.updatedAt).localeCompare(String(a.updatedAt)); });
      myStickers.sort(function (a, b) { return String(b.updatedAt).localeCompare(String(a.updatedAt)); });
      return { compositions: compositions, customStickers: customStickers, myStickers: myStickers };
    },

    async getComposition(u) {
      await ready;
      if (isUuid(u.id) && cloudReady()) {
        var r = await sb.from('templates').select('id,name,data').eq('id', u.id).single();
        if (r.error) throw new Error(friendlyError(r.error, 'Modelo não encontrado.'));
        return { id: r.data.id, name: r.data.name, doc: r.data.data.doc };
      }
      var c = localLib().compositions.find(function (p) { return p.id === u.id || p.cloudId === u.id; });
      if (!c) throw new Error('Composição não encontrada.');
      return { id: c.cloudId || c.id, name: c.name, doc: c.doc };
    },

    async saveComposition(u) {
      await ready;
      var lib = localLib();
      var now = new Date().toISOString();
      var doc = stripDocUrls(u.doc);
      var local = lib.compositions.find(function (p) { return p.id === u.id || (u.id && p.cloudId === u.id); });
      var cloudId = isUuid(u.id) ? u.id : (local && local.cloudId) || null;
      var pending = false;
      var assetManifest = [];

      if (cloudReady()) {
        try {
          /* Nunca publicar um documento que dependa de imagens locais sem antes
             transferi-las. Isso evita modelos compartilhados com imagens quebradas. */
          if (hasLocalBlobs(doc)) {
            var published = await publishLocalAssets(doc, lib);
            doc = stripDocUrls(published.doc);
            assetManifest = published.manifest;
          }
          var thumbB64 = u.thumbBase64 || (local && local.thumbBase64) || null;
          var payload = { name: u.name, data: { doc: doc, thumbBase64: thumbB64, assetManifest: assetManifest } };
          if (thumbB64) {
            var tp = await uploadThumb('data:image/jpeg;base64,' + thumbB64, 'modelos', false).catch(function () { return null; });
            if (tp) { payload.thumbnail_path = tp; payload.data.thumbBase64 = null; }
          }
          if (cloudId) {
            var up = await sb.from('templates').update(payload).eq('id', cloudId).select('id');
            if (up.error) throw up.error;
            if (!up.data || !up.data.length) throw new Error('Sem permissão: só quem criou ou o admin pode alterar este modelo.');
          } else {
            payload.owner_id = state.user.id;
            var ins = await sb.from('templates').insert(payload).select('id').single();
            if (ins.error) throw ins.error;
            cloudId = ins.data.id;
          }
        } catch (e) {
          pending = !cloudId && isNetworkError(e);
          showToast(pending ? SYNC_MSG : friendlyError(e));
          if (isUuid(u.id)) throw new Error(friendlyError(e));
        }
      }
      if (local) {
        local.name = u.name; local.doc = doc; local.updatedAt = now;
        if (u.thumbBase64) local.thumbBase64 = u.thumbBase64;
        if (cloudId) local.cloudId = cloudId;
        local.pending = pending;
        saveLocal(lib);
        return { id: cloudId || local.id };
      }
      var id = ++lib.seq;
      lib.compositions.push({ id: id, cloudId: cloudId, name: u.name, doc: doc, thumbBase64: u.thumbBase64, updatedAt: now, pending: pending });
      saveLocal(lib);
      return { id: cloudId || id };
    },

    async deleteComposition(u) {
      await ready;
      var lib = localLib();
      var local = lib.compositions.find(function (p) { return p.id === u.id || p.cloudId === u.id; });
      var cloudId = isUuid(u.id) ? u.id : (local && local.cloudId) || null;
      if (cloudId && cloudReady()) {
        var r = await sb.from('templates').delete().eq('id', cloudId).select('id');
        if (r.error) throw new Error(friendlyError(r.error));
        if (!r.data || !r.data.length) throw new Error('Sem permissão: só quem criou ou o admin pode excluir este modelo.');
      }
      lib.compositions = lib.compositions.filter(function (p) { return p !== local && p.cloudId !== cloudId; });
      saveLocal(lib);
      return { ok: true };
    },

    async uploadImage(u) {
      await ready;
      var lib = localLib();
      var ext = u.mimeType === 'image/png' ? 'png' : u.mimeType === 'image/webp' ? 'webp' : 'jpg';
      var dataUrl = 'data:' + u.mimeType + ';base64,' + u.dataBase64;
      var mimeType = u.mimeType;
      var blob = null;
      // comprime no aparelho: lado maior <= 1600px, WebP/JPEG q~0.82
      // (figurinha PNG mantém transparência via WebP com alfa)
      var comp = await compressImage(dataUrl, u.mimeType, 1600, 0.82);
      if (comp) {
        var origBytes = Math.floor(u.dataBase64.length * 3 / 4);
        if (comp.blob.size < origBytes) {
          blob = comp.blob; mimeType = comp.mimeType; ext = comp.ext;
          dataUrl = await blobToDataUrl(blob).catch(function () { return dataUrl; });
        }
      }
      if (!blob) {
        var bytes0 = Uint8Array.from(atob(u.dataBase64), function (ch) { return ch.charCodeAt(0); });
        blob = new Blob([bytes0], { type: mimeType });
      }

      if (cloudReady()) {
        try {
          var bucket = u.kind === 'sticker' ? 'stickers' : 'thumbnails';
          var path = state.user.id + '/' + (u.kind === 'sticker' ? 'figurinhas' : 'fundos') + '/' + crypto.randomUUID() + '.' + ext;
          var up = await sb.storage.from(bucket).upload(path, blob, { contentType: mimeType });
          if (up.error) throw up.error;
          var blobKey = 'sb:' + bucket + '/' + path;
          var url = publicUrl(bucket, path);
          var stickerId = null;
          if (u.kind === 'sticker') {
            var thumbPath = await uploadThumb(dataUrl, 'figurinhas', true).catch(function () { return null; });
            var ins = await sb.from('stickers').insert({
              owner_id: state.user.id, name: u.name || 'Minha figurinha',
              category: 'Minhas', kind: 'upload', image_path: path,
              data: thumbPath ? { thumb_path: thumbPath } : null
            }).select('id').single();
            if (ins.error) throw ins.error;
            stickerId = ins.data.id;
            var lid = ++lib.seq;
            lib.customStickers.push({ id: lid, cloudId: stickerId, name: u.name || 'Minha figurinha', blobKey: blobKey });
            lib.blobs[blobKey] = url;
            saveLocal(lib);
          }
          return { blobKey: blobKey, url: url, stickerId: stickerId };
        } catch (e) {
          showToast(friendlyError(e));
        }
      }
      var key = (u.kind === 'sticker' ? 'stickers' : 'backgrounds') + '/' + crypto.randomUUID() + '.' + ext;
      lib.blobs[key] = dataUrl;
      var sid = null;
      if (u.kind === 'sticker') {
        sid = ++lib.seq;
        lib.customStickers.push({ id: sid, name: u.name || 'Minha figurinha', blobKey: key });
      }
      saveLocal(lib);
      return { blobKey: key, url: dataUrl, stickerId: sid };
    },

    async deleteCustomSticker(u) {
      await ready;
      var lib = localLib();
      var local = lib.customStickers.find(function (p) { return p.id === u.id || p.cloudId === u.id; });
      var cloudId = isUuid(u.id) ? u.id : (local && local.cloudId) || null;
      if (cloudId && cloudReady()) {
        var r = await sb.from('stickers').delete().eq('id', cloudId).select('id');
        if (r.error) throw new Error(friendlyError(r.error));
        if (!r.data || !r.data.length) throw new Error('Sem permissão: só quem criou ou o admin pode excluir esta figurinha.');
      }
      lib.customStickers = lib.customStickers.filter(function (p) { return p !== local && p.cloudId !== cloudId; });
      saveLocal(lib);
      return { ok: true };
    },

    async saveMySticker(u) {
      await ready;
      var lib = localLib();
      var now = new Date().toISOString();
      var local = lib.myStickers.find(function (p) { return p.id === u.id || (u.id && p.cloudId === u.id); });
      var cloudId = isUuid(u.id) ? u.id : (local && local.cloudId) || null;
      var pendingSt = false;

      if (cloudReady()) {
        try {
          var payload = { name: u.name, category: 'Minhas', kind: 'created', data: { spec: u.spec } };
          if (cloudId) {
            var up = await sb.from('stickers').update(payload).eq('id', cloudId).select('id');
            if (up.error) throw up.error;
            if (!up.data || !up.data.length) throw new Error('Sem permissão: só quem criou ou o admin pode alterar esta figurinha.');
          } else {
            payload.owner_id = state.user.id;
            var ins = await sb.from('stickers').insert(payload).select('id').single();
            if (ins.error) throw ins.error;
            cloudId = ins.data.id;
          }
        } catch (e) {
          pendingSt = !cloudId && isNetworkError(e);
          showToast(pendingSt ? SYNC_MSG : friendlyError(e));
          if (isUuid(u.id)) throw new Error(friendlyError(e));
        }
      }
      if (local) {
        local.name = u.name; local.spec = u.spec; local.updatedAt = now;
        if (cloudId) local.cloudId = cloudId;
        local.pending = pendingSt;
        saveLocal(lib);
        return { id: cloudId || local.id };
      }
      var id = ++lib.seq;
      lib.myStickers.push({ id: id, cloudId: cloudId, name: u.name, spec: u.spec, updatedAt: now, pending: pendingSt });
      saveLocal(lib);
      return { id: cloudId || id };
    },

    async deleteMySticker(u) {
      await ready;
      var lib = localLib();
      var local = lib.myStickers.find(function (p) { return p.id === u.id || p.cloudId === u.id; });
      var cloudId = isUuid(u.id) ? u.id : (local && local.cloudId) || null;
      if (cloudId && cloudReady()) {
        var r = await sb.from('stickers').delete().eq('id', cloudId).select('id');
        if (r.error) throw new Error(friendlyError(r.error));
        if (!r.data || !r.data.length) throw new Error('Sem permissão: só quem criou ou o admin pode excluir esta figurinha.');
      }
      lib.myStickers = lib.myStickers.filter(function (p) { return p !== local && p.cloudId !== cloudId; });
      saveLocal(lib);
      return { ok: true };
    },

    async resolveBlobUrls(u) {
      var lib = localLib();
      var urls = {};
      (u.keys || []).forEach(function (k) {
        if (typeof k === 'string' && k.indexOf('sb:') === 0) {
          var rest = k.slice(3);
          var slash = rest.indexOf('/');
          urls[k] = publicUrl(rest.slice(0, slash), rest.slice(slash + 1));
        } else if (lib.blobs[k]) {
          urls[k] = lib.blobs[k];
        }
      });
      return { urls: urls };
    }
  };
  window.__ADSP_SERVICE__ = service;


  /* ---------- v29: backup/importação + biblioteca inicial ---------- */
  var CURATED_SEED_IDS = [
    'domingo-cartaz', 'convite-domingo', 'e-hoje', 'santa-ceia',
    'versiculo-dia', 'louvor', 'culto-oracao', 'culto-jovem',
    'colagem-foto-video', 'pregacao-video-principal', 'arcos-domingo',
    'v23-palavra-dia'
  ];
  function backupFileName() {
    var d = new Date(), pad = function (n) { return String(n).padStart(2, '0'); };
    return 'midia-adsp-biblioteca-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) +
      '-' + pad(d.getHours()) + pad(d.getMinutes()) + '.json';
  }
  function downloadJson(filename, value) {
    var blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 180000);
  }
  function assetRefsFromDoc(doc) {
    var refs = [];
    try {
      var c = typeof doc === 'string' ? JSON.parse(doc) : doc;
      var keys = [];
      if (c && c.bg && c.bg.blobKey) keys.push(c.bg.blobKey);
      ((c && c.elements) || []).forEach(function (el) { if (el && el.blobKey) keys.push(el.blobKey); });
      keys.forEach(function (key) {
        if (typeof key !== 'string' || key.indexOf('sb:') !== 0) return;
        var rest = key.slice(3), slash = rest.indexOf('/');
        if (slash > 0) refs.push({ bucket: rest.slice(0, slash), path: rest.slice(slash + 1) });
      });
    } catch (e) {}
    return refs;
  }
  async function collectBackupAssets(templates, stickers, progress) {
    var wanted = {}, list = [];
    function want(bucket, path) {
      if (!bucket || !path) return;
      var key = bucket + '/' + path;
      if (!wanted[key]) { wanted[key] = true; list.push({ bucket: bucket, path: path }); }
    }
    templates.forEach(function (t) {
      want('thumbnails', t.thumbnail_path);
      ((t.data && t.data.assetManifest) || []).forEach(function (a) { want(a.bucket, a.path); });
      assetRefsFromDoc(t.data && t.data.doc).forEach(function (a) { want(a.bucket, a.path); });
    });
    stickers.forEach(function (st) {
      want('stickers', st.image_path);
      want('thumbnails', st.data && st.data.thumb_path);
    });
    var assets = [], missing = [];
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      if (progress) progress('Guardando imagens do backup ' + (i + 1) + '/' + list.length + '…');
      try {
        var res = await fetch(publicUrl(item.bucket, item.path));
        if (!res.ok) throw new Error('HTTP ' + res.status);
        var blob = await res.blob();
        assets.push({ bucket: item.bucket, path: item.path, mimeType: blob.type || null,
          size: blob.size, dataUrl: await blobToDataUrl(blob) });
      } catch (e) {
        missing.push({ bucket: item.bucket, path: item.path });
      }
    }
    return { assets: assets, missing: missing };
  }
  async function exportLibraryBackup(progress) {
    if (!cloudReady()) throw new Error('Entra com internet pra exportar a biblioteca compartilhada.');
    if (progress) progress('Lendo modelos e figurinhas da equipe…');
    var t = await sb.from('templates')
      .select('id,owner_id,name,data,thumbnail_path,is_shared,created_at,updated_at')
      .order('created_at', { ascending: true });
    if (t.error) throw new Error(friendlyError(t.error, 'Não consegui ler os modelos.'));
    var st = await sb.from('stickers')
      .select('id,owner_id,name,category,kind,data,image_path,is_shared,created_at,updated_at')
      .order('created_at', { ascending: true });
    if (st.error) throw new Error(friendlyError(st.error, 'Não consegui ler as figurinhas.'));
    var collected = await collectBackupAssets(t.data || [], st.data || [], progress);
    var backup = {
      app: 'midia-adsp', kind: 'library-backup', schemaVersion: 1,
      exportedAt: new Date().toISOString(), sourceProject: SUPABASE_URL,
      templates: t.data || [], stickers: st.data || [],
      assets: collected.assets, missingAssets: collected.missing,
      local: JSON.parse(JSON.stringify(localLib()))
    };
    downloadJson(backupFileName(), backup);
    return { templates: backup.templates.length, stickers: backup.stickers.length,
      assets: backup.assets.length, missing: backup.missingAssets.length };
  }
  function dataUrlToBlob(dataUrl) {
    var m = String(dataUrl || '').match(/^data:([^;,]+)?(;base64)?,(.*)$/s);
    if (!m) throw new Error('Imagem do backup inválida.');
    var mime = m[1] || 'application/octet-stream';
    if (m[2]) {
      var bytes = Uint8Array.from(atob(m[3]), function (ch) { return ch.charCodeAt(0); });
      return new Blob([bytes], { type: mime });
    }
    return new Blob([decodeURIComponent(m[3])], { type: mime });
  }
  function extForMime(mime, fallbackPath) {
    if (mime === 'image/png') return 'png';
    if (mime === 'image/webp') return 'webp';
    if (mime === 'image/jpeg') return 'jpg';
    var m = String(fallbackPath || '').match(/\.([a-z0-9]+)$/i);
    return m ? m[1].toLowerCase() : 'bin';
  }
  async function importLibraryBackup(file, progress) {
    if (!cloudReady()) throw new Error('Entra com internet pra importar pra biblioteca compartilhada.');
    if (!file) throw new Error('Escolhe o arquivo JSON do backup.');
    var backup;
    try { backup = JSON.parse(await file.text()); } catch (e) { throw new Error('Esse arquivo não é um JSON válido.'); }
    if (!backup || backup.app !== 'midia-adsp' || backup.schemaVersion !== 1 ||
        !Array.isArray(backup.templates) || !Array.isArray(backup.stickers)) {
      throw new Error('Esse JSON não é um backup da biblioteca do Mídia ADSP.');
    }
    var total = backup.templates.length + backup.stickers.length;
    if (!confirm('Importar ' + backup.templates.length + ' modelo(s) e ' + backup.stickers.length +
        ' figurinha(s)? Nada será apagado; itens iguais serão pulados.')) return null;

    var existingT = await sb.from('templates').select('name,data');
    if (existingT.error) throw new Error(friendlyError(existingT.error, 'Não consegui conferir os modelos atuais.'));
    var existingS = await sb.from('stickers').select('name,kind,data,image_path');
    if (existingS.error) throw new Error(friendlyError(existingS.error, 'Não consegui conferir as figurinhas atuais.'));
    var templateKeys = {}, stickerKeys = {};
    (existingT.data || []).forEach(function (r) {
      templateKeys[String(r.name) + '\n' + String(r.data && r.data.doc || '')] = true;
    });
    (existingS.data || []).forEach(function (r) {
      stickerKeys[String(r.name) + '\n' + r.kind + '\n' +
        (r.kind === 'created' ? JSON.stringify(r.data && r.data.spec || null) : String(r.image_path || ''))] = true;
    });

    var assetByKey = {};
    (backup.assets || []).forEach(function (a) { assetByKey[a.bucket + '/' + a.path] = a; });
    var remapped = {};
    async function remapAsset(bucket, path) {
      if (!bucket || !path) return path || null;
      var key = bucket + '/' + path;
      if (remapped[key]) return remapped[key];
      var asset = assetByKey[key];
      if (!asset || !asset.dataUrl) { remapped[key] = path; return path; }
      var blob = dataUrlToBlob(asset.dataUrl);
      var mime = asset.mimeType || blob.type || 'application/octet-stream';
      var newPath = state.user.id + '/importados/' + crypto.randomUUID() + '.' + extForMime(mime, path);
      var up = await sb.storage.from(bucket).upload(newPath, blob, { contentType: mime, upsert: false });
      if (up.error) throw up.error;
      remapped[key] = newPath;
      return newPath;
    }

    var result = { templates: 0, stickers: 0, skipped: 0, errors: 0, local: 0 };
    for (var i = 0; i < backup.templates.length; i++) {
      var t = backup.templates[i];
      if (progress) progress('Importando modelos ' + (i + 1) + '/' + backup.templates.length + '…');
      try {
        var data = JSON.parse(JSON.stringify(t.data || {}));
        var docKey = String(t.name || 'Modelo') + '\n' + String(data.doc || '');
        if (!data.doc || templateKeys[docKey]) { result.skipped++; continue; }
        var refs = assetRefsFromDoc(data.doc);
        for (var r = 0; r < refs.length; r++) {
          var oldKey = 'sb:' + refs[r].bucket + '/' + refs[r].path;
          var newPath = await remapAsset(refs[r].bucket, refs[r].path);
          data.doc = String(data.doc).split(oldKey).join('sb:' + refs[r].bucket + '/' + newPath);
        }
        if (Array.isArray(data.assetManifest)) {
          for (var a = 0; a < data.assetManifest.length; a++) {
            var ma = data.assetManifest[a];
            ma.path = await remapAsset(ma.bucket, ma.path);
            ma.key = 'sb:' + ma.bucket + '/' + ma.path;
          }
        }
        var thumbPath = t.thumbnail_path ? await remapAsset('thumbnails', t.thumbnail_path) : null;
        var ins = await sb.from('templates').insert({
          owner_id: state.user.id, name: t.name || 'Modelo importado', data: data,
          thumbnail_path: thumbPath, is_shared: true
        }).select('id').single();
        if (ins.error) throw ins.error;
        templateKeys[docKey] = true; result.templates++;
      } catch (e) { result.errors++; }
    }
    for (var j = 0; j < backup.stickers.length; j++) {
      var srow = backup.stickers[j];
      if (progress) progress('Importando figurinhas ' + (j + 1) + '/' + backup.stickers.length + '…');
      try {
        var sdata = JSON.parse(JSON.stringify(srow.data || null));
        var skey = String(srow.name || 'Figurinha') + '\n' + srow.kind + '\n' +
          (srow.kind === 'created' ? JSON.stringify(sdata && sdata.spec || null) : String(srow.image_path || ''));
        if (stickerKeys[skey]) { result.skipped++; continue; }
        var imagePath = srow.image_path ? await remapAsset('stickers', srow.image_path) : null;
        if (sdata && sdata.thumb_path) sdata.thumb_path = await remapAsset('thumbnails', sdata.thumb_path);
        var sins = await sb.from('stickers').insert({
          owner_id: state.user.id, name: srow.name || 'Figurinha importada',
          category: srow.category || 'Minhas', kind: srow.kind, data: sdata,
          image_path: imagePath, is_shared: true
        }).select('id').single();
        if (sins.error) throw sins.error;
        stickerKeys[skey] = true; result.stickers++;
      } catch (e) { result.errors++; }
    }

    /* itens só deste aparelho no backup voltam pra biblioteca local, sem apagar nada */
    if (backup.local && typeof backup.local === 'object') {
      var lib = localLib();
      Object.keys(backup.local.blobs || {}).forEach(function (k) {
        if (!lib.blobs[k]) lib.blobs[k] = backup.local.blobs[k];
      });
      (backup.local.compositions || []).filter(function (p) { return !p.cloudId; }).forEach(function (p) {
        var exists = lib.compositions.some(function (x) { return x.name === p.name && x.doc === p.doc; });
        if (!exists) { p.id = ++lib.seq; p.pending = !!p.pending; lib.compositions.push(p); result.local++; }
      });
      (backup.local.myStickers || []).filter(function (p) { return !p.cloudId; }).forEach(function (p) {
        var spec = JSON.stringify(p.spec || null);
        var exists = lib.myStickers.some(function (x) { return x.name === p.name && JSON.stringify(x.spec || null) === spec; });
        if (!exists) { p.id = ++lib.seq; lib.myStickers.push(p); result.local++; }
      });
      (backup.local.customStickers || []).filter(function (p) { return !p.cloudId; }).forEach(function (p) {
        var exists = lib.customStickers.some(function (x) { return x.name === p.name && x.blobKey === p.blobKey; });
        if (!exists) { p.id = ++lib.seq; lib.customStickers.push(p); result.local++; }
      });
      saveLocal(lib);
    }
    if (progress) progress('Importação concluída.');
    return result;
  }
  async function seedCuratedTemplates(progress) {
    if (!state.isAdmin) throw new Error('Só o admin pode povoar a biblioteca inicial.');
    if (!cloudReady()) throw new Error('Entra com internet pra povoar a biblioteca.');
    var presets = window.__ADSP_PRESETS__ || [];
    if (!presets.length) throw new Error('Os modelos prontos ainda não carregaram. Fecha e abre o app e tenta de novo.');
    var existing = await sb.from('templates').select('name,data');
    if (existing.error) throw new Error(friendlyError(existing.error, 'Não consegui conferir a biblioteca atual.'));
    var seedIds = {}, names = {};
    (existing.data || []).forEach(function (r) {
      names[String(r.name)] = true;
      if (r.data && r.data.seedId) seedIds[r.data.seedId] = true;
    });
    var result = { inserted: 0, skipped: 0, missing: 0 };
    for (var i = 0; i < CURATED_SEED_IDS.length; i++) {
      var id = CURATED_SEED_IDS[i];
      var preset = presets.find(function (p) { return p.id === id; });
      if (!preset) { result.missing++; continue; }
      if (seedIds[id] || names[preset.name]) { result.skipped++; continue; }
      if (progress) progress('Salvando modelo inicial ' + (i + 1) + '/' + CURATED_SEED_IDS.length + ': ' + preset.name + '…');
      var doc = preset.make();
      var thumb = null;
      try {
        if (window.__ADSP_RENDER__) {
          var canvas = await window.__ADSP_RENDER__(doc, 0.25);
          if (canvas && canvas.toDataURL) thumb = canvas.toDataURL('image/jpeg', 0.82).split(',')[1] || null;
        }
      } catch (e) {}
      var ins = await sb.from('templates').insert({
        owner_id: state.user.id, name: preset.name, is_shared: true,
        data: { doc: JSON.stringify(doc), thumbBase64: thumb, seedId: id, assetManifest: [] }
      }).select('id').single();
      if (ins.error) throw new Error(friendlyError(ins.error, 'Não consegui salvar “' + preset.name + '”.'));
      result.inserted++;
    }
    return result;
  }
  window.__ADSP_LIBRARY_TOOLS__ = {
    exportBackup: exportLibraryBackup,
    importBackup: importLibraryBackup,
    seedCurated: seedCuratedTemplates,
    curatedIds: CURATED_SEED_IDS.slice()
  };

  /* ---------- interface: login / equipe ---------- */
  var gate, toastEl, chipEl, updateBtn;
  function el(html) { var d = document.createElement('div'); d.innerHTML = html; return d.firstElementChild; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(function () { toastEl.classList.remove('show'); }, 4200);
  }
  /* v28 fluidez: a abertura (splash) só sai quando a tela certa já está
     montada — app pra quem tem sessão, login pra quem não tem. */
  var splashGone = false;
  function hideSplash() {
    if (splashGone) return; splashGone = true;
    var sp = document.getElementById('adsp-splash');
    if (!sp) return;
    requestAnimationFrame(function () {
      sp.classList.add('hide');
      setTimeout(function () { if (sp.parentNode) sp.remove(); }, 450);
    });
  }

  window.__ADSP_TOAST__ = showToast; /* um só aviso na tela: as outras camadas usam este */

  function buildChrome() {
    var style = document.createElement('style');
    style.textContent = [
      '#adsp-gate{position:fixed;inset:0;z-index:99990;display:flex;align-items:center;justify-content:center;padding:20px;opacity:0;visibility:hidden;pointer-events:none;transition:opacity .32s ease,visibility .32s}',
      'background:radial-gradient(900px 600px at 50% -10%,#2A2A2A 0%,#161616 45%,#111111 100%);color:#FFFFFF;',
      'font-family:Archivo,system-ui,sans-serif}',
      '#adsp-gate.show{opacity:1;visibility:visible;pointer-events:auto}',
      '#adsp-gate .card{width:100%;max-width:400px;background:rgba(17,17,17,.72);border:1px solid rgba(255,255,255,.45);',
      'border-radius:20px;padding:28px 24px;max-height:calc(100dvh - 40px);overflow-y:auto;box-shadow:0 24px 60px rgba(0,0,0,.55);transform:translateY(12px) scale(.985);transition:transform .34s cubic-bezier(.22,.9,.28,1)}',
      '#adsp-gate.show .card{transform:none}',
      '#adsp-gate .card.swap{animation:adsp-card-in .26s ease both}',
      '@keyframes adsp-card-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}',
      '#adsp-gate button,#adsp-chip button{transition:background-color .18s ease,color .18s ease,border-color .18s ease,transform .12s ease,opacity .18s ease}',
      '#adsp-gate button:active,#adsp-chip button:active{transform:scale(.975)}',
      '#adsp-gate input{transition:border-color .18s ease,background-color .18s ease}',
      '#adsp-gate h1{font-family:Anton,"Arial Narrow",sans-serif;font-size:40px;letter-spacing:.04em;margin:0;line-height:1}',
      '#adsp-gate h1 span{color:#FFFFFF}',
      '#adsp-gate .sub{color:#EDEDED;font-size:12px;letter-spacing:.22em;text-transform:uppercase;margin:8px 0 20px}',
      '#adsp-gate label{display:block;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#D8D8D8;margin:14px 0 6px}',
      '#adsp-gate input{width:100%;box-sizing:border-box;background:#141414;border:1px solid rgba(255,255,255,.35);',
      'border-radius:12px;color:#FFFFFF;padding:13px 14px;font-size:16px;outline:none}',
      '#adsp-gate input:focus{border-color:#FFFFFF}',
      '#adsp-gate .btn{width:100%;margin-top:20px;background:#FFFFFF;color:#111111;border:0;border-radius:12px;',
      'padding:14px;font-size:16px;font-weight:800;cursor:pointer}',
      '#adsp-gate .btn:disabled{opacity:.55;cursor:wait}',
      '#adsp-gate .btn.ghost{background:transparent;color:#EDEDED;border:1px solid rgba(255,255,255,.5)}',
      '#adsp-gate .tabs{display:flex;gap:8px;margin-bottom:6px}',
      '#adsp-gate .tabs button{flex:1;background:transparent;border:1px solid rgba(255,255,255,.35);color:#D8D8D8;',
      'border-radius:999px;padding:9px;font-weight:700;cursor:pointer}',
      '#adsp-gate .tabs button.on{background:#FFFFFF;color:#111111;border-color:#FFFFFF}',
      '#adsp-gate .msg{margin-top:14px;font-size:14px;line-height:1.45;color:#EDEDED}',
      '#adsp-gate .msg.err{color:#ffb4a2}',
      '#adsp-gate .member{display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid rgba(255,255,255,.18)}',
      '#adsp-gate .member .who{flex:1;min-width:0}',
      '#adsp-gate .member .who b{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '#adsp-gate .member .who small{color:#A8A8A8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block}',
      '#adsp-gate .member button{background:transparent;border:1px solid rgba(255,255,255,.5);color:#EDEDED;',
      'border-radius:999px;padding:7px 12px;font-weight:700;cursor:pointer;font-size:13px}',
      '#adsp-gate .member button.primary{background:#FFFFFF;color:#111111}',
      '#adsp-toast{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:99999;max-width:92vw;',
      'background:#111111;color:#EDEDED;border:1px solid rgba(255,255,255,.6);border-radius:12px;padding:11px 16px;',
      'font:600 14px Archivo,system-ui,sans-serif;opacity:0;transform:translate(-50%,10px);transition:opacity .28s ease,transform .28s cubic-bezier(.22,.9,.28,1);pointer-events:none;text-align:center}',
      '#adsp-toast.show{opacity:1;transform:translate(-50%,0)}',
      /* v30 (pedido do Manoel): a barra do topo (nome/Biblioteca/Equipe/Sair)
         sumiu da tela principal — os botões continuam no DOM escondidos e
         viram itens do menu flutuante Ferramentas (ferramentas.js). */
      '#adsp-chip{display:none!important}',
      '#adsp-gate .passwrap{position:relative}',
      '#adsp-gate .passwrap input{padding-right:64px}',
      '#adsp-gate .eye{position:absolute;right:6px;top:50%;transform:translateY(-50%);background:transparent;',
      'border:1px solid rgba(255,255,255,.4);color:#EDEDED;border-radius:999px;padding:6px 10px;font-size:12px;font-weight:700;cursor:pointer}',
      '#adsp-gate .remember{display:flex;align-items:center;gap:8px;margin-top:14px;font-size:14px;color:#EDEDED;cursor:pointer}',
      '#adsp-gate .remember input{width:18px;height:18px;accent-color:#FFFFFF}',
      '#adsp-gate .or{display:flex;align-items:center;gap:10px;margin:18px 0 0;color:#A8A8A8;font-size:12px;letter-spacing:.14em}',
      '#adsp-gate .or:before,#adsp-gate .or:after{content:"";flex:1;border-top:1px solid rgba(255,255,255,.25)}',
      '#adsp-gate .member .noaccess{color:#ffb4a2;font-weight:700}',
      '#adsp-gate .link{display:block;width:100%;background:none;border:0;color:#EDEDED;font-weight:700;',
      'padding:12px 0 0;cursor:pointer;font-size:14px;text-align:center}',
      '#adsp-gate .install{margin-top:18px;border-top:1px solid rgba(255,255,255,.25);padding-top:14px}',
      '#adsp-update{position:fixed;left:50%;top:calc(env(safe-area-inset-top,0px) + 12px);transform:translateX(-50%);',
      'z-index:99999;background:#FFFFFF;color:#111111;border:0;border-radius:999px;padding:12px 18px;min-height:44px;',
      'font:800 14px Archivo,system-ui,sans-serif;cursor:pointer;box-shadow:0 12px 32px rgba(0,0,0,.5);display:none;animation:adsp-card-in .3s ease both}',
      '@media (prefers-reduced-motion:reduce){#adsp-gate,#adsp-gate .card,#adsp-chip,#adsp-toast{transition:none}#adsp-gate .card.swap,#adsp-update{animation:none}}'
    ].join('');
    document.head.appendChild(style);

    gate = el('<div id="adsp-gate"><div class="card"></div></div>');
    updateBtn = el('<button id="adsp-update">Nova versão disponível — toque para atualizar</button>');
    document.body.appendChild(updateBtn);
    toastEl = el('<div id="adsp-toast"></div>');
    chipEl = el('<div id="adsp-chip"></div>');
    document.body.appendChild(gate);
    document.body.appendChild(toastEl);
    document.body.appendChild(chipEl);
  }

  var mode = 'login'; // login | signup | forgot | recover | setup | admin
  var deferredInstall = null;
  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }
  function isIOS() { return /iphone|ipad|ipod/i.test(navigator.userAgent); }
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredInstall = e;
    renderGate(); renderChip();
  });
  window.addEventListener('appinstalled', function () { deferredInstall = null; renderGate(); renderChip(); });
  function installBlockHtml() {
    if (isStandalone()) return '';
    if (deferredInstall)
      return '<div class="install"><button class="btn ghost" id="f-install" style="margin-top:0">Instalar app neste celular</button></div>';
    if (isIOS())
      return '<div class="install"><p class="msg" style="margin:0">Pra instalar no iPhone: toca em <b>Compartilhar</b> no Safari e depois em <b>Adicionar à Tela de Início</b>.</p></div>';
    return '';
  }
  function wireInstall(card) {
    var b = card.querySelector('#f-install');
    if (b) b.onclick = function () {
      if (!deferredInstall) return;
      deferredInstall.prompt();
      deferredInstall.userChoice.then(function () { deferredInstall = null; renderGate(); });
    };
  }
  var EMAIL_KEY = 'midia-adsp-email', INVITE_KEY = 'midia-adsp-pending-invite';
  function savedEmail() { try { return localStorage.getItem(EMAIL_KEY) || ''; } catch (e) { return ''; } }
  function rememberEmail(email, keep) {
    try { if (keep && email) localStorage.setItem(EMAIL_KEY, email); else localStorage.removeItem(EMAIL_KEY); } catch (e) {}
  }
  function wireEye(card) {
    card.querySelectorAll('.eye').forEach(function (b) {
      b.onclick = function () {
        var inp = card.querySelector('#' + b.getAttribute('data-for'));
        if (!inp) return;
        var show = inp.type === 'password';
        inp.type = show ? 'text' : 'password';
        b.textContent = show ? 'Ocultar' : 'Mostrar';
        inp.focus();
      };
    });
  }
  function passField(id, autocomplete, placeholder) {
    return '<div class="passwrap"><input id="' + id + '" type="password" autocomplete="' + autocomplete +
      '" placeholder="' + (placeholder || '••••••••') + '">' +
      '<button type="button" class="eye" data-for="' + id + '">Mostrar</button></div>';
  }
  function wireEnter(card, submit) {
    card.querySelectorAll('input').forEach(function (inp) {
      inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
    });
  }
  /* código de convite: resgata no banco; se o SQL v26 ainda não rodou, não trava ninguém */
  function redeemInvite(code) {
    if (!sb || !code) return Promise.resolve('skip');
    return sb.rpc('redeem_invite', { code: code }).then(function (r) {
      if (r.error) {
        if (/redeem_invite|PGRST202|does not exist|schema cache/i.test(r.error.message || '')) return 'pending-setup';
        return 'error';
      }
      return r.data ? 'ok' : 'wrong';
    }).catch(function () { return 'error'; });
  }

  var lastGateKey = '';
  function renderGate() {
    if (!gate) return;
    /* v28: enquanto a sessão não foi validada, nada de login piscando —
       a abertura segura a tela e a gente revela direto a tela certa. */
    if (!state.determined && mode !== 'recover') return;
    var card = gate.querySelector('.card');
    if (state.user && state.profile && state.profile.approved === false &&
        mode !== 'admin' && mode !== 'recover' && mode !== 'library') mode = 'invite';
    if (state.user && mode !== 'admin' && mode !== 'recover' && mode !== 'invite' && mode !== 'library') {
      gate.classList.remove('show');
      lastGateKey = '';
      renderChip();
      hideSplash();
      return;
    }
    var gateKey = mode + (state.setupError ? '|setup' : '');
    if (gateKey !== lastGateKey) {
      lastGateKey = gateKey;
      card.classList.remove('swap'); void card.offsetWidth; card.classList.add('swap');
    }
    gate.classList.add('show');
    chipEl.classList.remove('show');
    document.body.classList.remove('adsp-in');
    document.documentElement.classList.remove('adsp-known-session');
    hideSplash();

    if (state.setupError) {
      card.innerHTML =
        '<h1>MÍDIA <span>ADSP</span></h1><div class="sub">Configuração pendente</div>' +
        '<p class="msg">O banco da equipe ainda não foi criado. Falta colar o arquivo SQL ' +
        'no <b>Supabase → SQL Editor</b> e rodar uma vez. Depois disso, recarrega esta página.</p>' +
        '<button class="btn" id="adsp-retry">Já colei — tentar de novo</button>' +
        (state.user ? '<button class="btn ghost" id="adsp-out">Sair</button>' : '');
      card.querySelector('#adsp-retry').onclick = function () { location.reload(); };
      var out = card.querySelector('#adsp-out');
      if (out) out.onclick = signOut;
      return;
    }

    if (mode === 'admin') { renderAdmin(card); return; }
    if (mode === 'library') { renderLibrary(card); return; }
    if (mode === 'invite') { renderInvite(card); return; }
    if (mode === 'forgot') { renderForgot(card); return; }
    if (mode === 'recover') { renderRecover(card); return; }

    var isSignup = mode === 'signup';
    card.innerHTML =
      '<h1>MÍDIA <span>ADSP</span></h1><div class="sub">Editor de stories da equipe</div>' +
      '<div class="tabs"><button id="tab-login" class="' + (!isSignup ? 'on' : '') + '">Entrar</button>' +
      '<button id="tab-signup" class="' + (isSignup ? 'on' : '') + '">Criar conta</button></div>' +
      (isSignup ? '<label>Teu nome</label><input id="f-name" autocomplete="name" placeholder="Como a equipe te chama">' : '') +
      '<label>E-mail</label><input id="f-email" type="email" autocomplete="email" placeholder="voce@email.com" value="' + esc(savedEmail()) + '">' +
      '<label>Senha' + (isSignup ? ' (mínimo 8 caracteres)' : '') + '</label>' +
      passField('f-pass', isSignup ? 'new-password' : 'current-password') +
      (isSignup ? '<label>Código de convite da equipe</label>' +
        '<input id="f-invite" autocomplete="off" autocapitalize="characters" placeholder="Pede o código pra quem te convidou">' : '') +
      '<label class="remember"><input type="checkbox" id="f-remember" checked' +
      '> Lembrar meu e-mail neste aparelho</label>' +
      '<button class="btn" id="f-go">' + (isSignup ? 'Criar conta e entrar' : 'Entrar') + '</button>' +
      (!isSignup ? '<button class="link" id="f-forgot">Esqueci minha senha</button>' : '') +
      '<div class="or">OU</div>' +
      '<button class="btn ghost" id="f-google" style="margin-top:14px">Entrar com Google</button>' +
      '<div class="msg" id="f-msg"></div>' + installBlockHtml();
    wireEye(card);
    card.querySelector('#f-google').onclick = function () {
      var gmsg = card.querySelector('#f-msg');
      gmsg.className = 'msg'; gmsg.textContent = 'Abrindo o Google…';
      sb.auth.signInWithOAuth({ provider: 'google',
        options: { redirectTo: location.origin + location.pathname } })
        .then(function (r) {
          if (r.error) { gmsg.className = 'msg err'; gmsg.textContent = authMessage(r.error); }
        })
        .catch(function (e) { gmsg.className = 'msg err'; gmsg.textContent = friendlyError(e, 'Não consegui abrir o Google. Confere a conexão.'); });
    };
    var forgotBtn = card.querySelector('#f-forgot');
    if (forgotBtn) forgotBtn.onclick = function () { mode = 'forgot'; renderGate(); };
    wireInstall(card);
    card.querySelector('#tab-login').onclick = function () { mode = 'login'; renderGate(); };
    card.querySelector('#tab-signup').onclick = function () { mode = 'signup'; renderGate(); };
    var go = card.querySelector('#f-go');
    var msg = card.querySelector('#f-msg');
    function submit() {
      var email = card.querySelector('#f-email').value.trim();
      var pass = card.querySelector('#f-pass').value;
      var nameEl = card.querySelector('#f-name');
      var inviteEl = card.querySelector('#f-invite');
      var invite = inviteEl ? inviteEl.value.trim() : '';
      if (isSignup && !(nameEl && nameEl.value.trim())) { msg.className = 'msg err'; msg.textContent = 'Coloca teu nome, pra equipe saber quem é.'; return; }
      if (!email || !pass) { msg.className = 'msg err'; msg.textContent = 'Preenche e-mail e senha.'; return; }
      if (isSignup && pass.length < 8) { msg.className = 'msg err'; msg.textContent = 'A senha precisa ter pelo menos 8 caracteres.'; return; }
      if (isSignup && !invite) { msg.className = 'msg err'; msg.textContent = 'Coloca o código de convite da equipe (pede pra quem te convidou).'; return; }
      rememberEmail(email, card.querySelector('#f-remember').checked);
      go.disabled = true; msg.className = 'msg'; msg.textContent = 'Um instante…';
      var action = isSignup
        ? sb.auth.signUp({ email: email, password: pass, options: {
            emailRedirectTo: location.origin + location.pathname,
            data: { display_name: nameEl.value.trim() } } })
        : sb.auth.signInWithPassword({ email: email, password: pass });
      action.then(function (r) {
        go.disabled = false;
        if (r.error) {
          msg.className = 'msg err';
          msg.textContent = authMessage(r.error);
          if (!isSignup && /email not confirmed/i.test(r.error.message || '')) {
            var resend = document.createElement('button');
            resend.className = 'link'; resend.textContent = 'Reenviar e-mail de confirmação';
            resend.onclick = function () {
              resend.disabled = true;
              sb.auth.resend({ type: 'signup', email: email,
                options: { emailRedirectTo: location.origin + location.pathname } })
                .then(function (rr) {
                  msg.className = rr.error ? 'msg err' : 'msg';
                  msg.textContent = rr.error ? authMessage(rr.error)
                    : 'E-mail de confirmação reenviado. Abre o link e depois entra aqui.';
                });
            };
            msg.appendChild(resend);
          }
          return;
        }
        if (isSignup && invite) {
          try { localStorage.setItem(INVITE_KEY, invite); } catch (e) {}
        }
        if (isSignup && !r.data.session) {
          msg.className = 'msg';
          msg.textContent = 'Conta criada! Confirma o e-mail que chegou pra ti (olha o spam) e depois entra aqui — o código de convite fica guardado neste aparelho.';
          mode = 'login';
          return;
        }
        msg.textContent = 'Entrando…';
        if (isSignup && invite) {
          redeemInvite(invite).then(function () { refreshProfile(true); });
        } else refreshProfile(true);
      }).catch(function (e) {
        go.disabled = false;
        msg.className = 'msg err';
        msg.textContent = friendlyError(e, 'Não consegui falar com o servidor. Confere a conexão.');
      });
    }
    go.onclick = submit;
    wireEnter(card, submit);
  }

  function authMessage(err) {
    var m = (err && err.message) || '';
    if (/invalid login/i.test(m)) return 'E-mail ou senha incorretos.';
    if (/already registered|already been registered/i.test(m)) return 'Esse e-mail já tem conta. Usa a aba Entrar.';
    if (/email not confirmed/i.test(m)) return 'Falta confirmar o e-mail. Abre o link que chegou na tua caixa (olha o spam).';
    if (/password should be|weak password/i.test(m)) {
      var n = (m.match(/at least (\d+)/) || [])[1];
      return 'Senha fraca: usa pelo menos ' + (n || 8) + ' caracteres.';
    }
    if (/rate limit|too many|after \d+ seconds/i.test(m)) return 'Muitas tentativas seguidas. Espera uns minutos e tenta de novo.';
    if (/provider.*not enabled|unsupported provider/i.test(m)) return 'O login com Google ainda não foi ligado no painel. Entra com e-mail e senha por enquanto.';
    if (/invalid.*email|unable to validate email/i.test(m)) return 'Esse e-mail parece inválido. Confere e tenta de novo.';
    return friendlyError(err, 'Não consegui entrar. Tenta de novo.');
  }

  function renderForgot(card) {
    card.innerHTML =
      '<h1>MÍDIA <span>ADSP</span></h1><div class="sub">Recuperar senha</div>' +
      '<p class="msg" style="margin-top:0">Coloca o e-mail da tua conta que a gente te manda um link pra criar uma senha nova.</p>' +
      '<label>E-mail</label><input id="f-email" type="email" autocomplete="email" placeholder="voce@email.com" value="' + esc(savedEmail()) + '">' +
      '<button class="btn" id="f-go">Enviar link de recuperação</button>' +
      '<button class="link" id="f-back">Voltar pra entrar</button>' +
      '<div class="msg" id="f-msg"></div>';
    var go = card.querySelector('#f-go');
    var msg = card.querySelector('#f-msg');
    card.querySelector('#f-back').onclick = function () { mode = 'login'; renderGate(); };
    wireEnter(card, function () { go.click(); });
    go.onclick = function () {
      var email = card.querySelector('#f-email').value.trim();
      if (!email) { msg.className = 'msg err'; msg.textContent = 'Coloca teu e-mail primeiro.'; return; }
      go.disabled = true; msg.className = 'msg'; msg.textContent = 'Enviando…';
      sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname })
        .then(function (r) {
          go.disabled = false;
          if (r.error) { msg.className = 'msg err'; msg.textContent = friendlyError(r.error, 'Não consegui enviar. Confere o e-mail e tenta de novo.'); return; }
          msg.className = 'msg';
          msg.textContent = 'Link enviado! Abre teu e-mail, toca no link e cria a senha nova. Se não chegar em uns minutos, olha a caixa de spam.';
        })
        .catch(function (e) { go.disabled = false; msg.className = 'msg err'; msg.textContent = friendlyError(e, 'Não consegui enviar. Confere a conexão.'); });
    };
  }

  function renderRecover(card) {
    card.innerHTML =
      '<h1>MÍDIA <span>ADSP</span></h1><div class="sub">Criar senha nova</div>' +
      '<p class="msg" style="margin-top:0">Tu voltou pelo link do e-mail. Escolhe a senha nova da tua conta:</p>' +
      '<label>Senha nova (mínimo 8 caracteres)</label>' + passField('f-pass', 'new-password') +
      '<label>Repete a senha nova</label>' + passField('f-pass2', 'new-password') +
      '<button class="btn" id="f-go">Salvar senha nova e entrar</button>' +
      '<div class="msg" id="f-msg"></div>';
    var go = card.querySelector('#f-go');
    var msg = card.querySelector('#f-msg');
    wireEye(card);
    wireEnter(card, function () { go.click(); });
    go.onclick = function () {
      var p1 = card.querySelector('#f-pass').value;
      var p2 = card.querySelector('#f-pass2').value;
      if (!p1 || p1.length < 8) { msg.className = 'msg err'; msg.textContent = 'A senha precisa ter pelo menos 8 caracteres.'; return; }
      if (p1 !== p2) { msg.className = 'msg err'; msg.textContent = 'As duas senhas não conferem.'; return; }
      go.disabled = true; msg.className = 'msg'; msg.textContent = 'Salvando…';
      sb.auth.updateUser({ password: p1 }).then(function (r) {
        go.disabled = false;
        if (r.error) { msg.className = 'msg err'; msg.textContent = friendlyError(r.error, 'Não consegui salvar. Pede um link novo em "Esqueci minha senha".'); return; }
        msg.textContent = 'Senha nova salva! Entrando…';
        mode = 'login';
        history.replaceState(null, '', location.pathname);
        refreshProfile(true);
      }).catch(function (e) { go.disabled = false; msg.className = 'msg err'; msg.textContent = friendlyError(e, 'Não consegui salvar. Confere a conexão.'); });
    };
  }

  function renderChip() {
    if (!state.user) {
      chipEl.classList.remove('show');
      document.body.classList.remove('adsp-in');
      return;
    }
    var name = (state.profile && (state.profile.display_name || state.profile.email)) || state.user.email;
    chipEl.innerHTML = '<span class="who"><small>MÍDIA ADSP · EQUIPE</small>' + esc(name) + '</span>' +
      (!isStandalone() && deferredInstall ? '<button class="ghost" id="chip-install">Instalar app</button>' : '') +
      '<button class="ghost" id="chip-library">Biblioteca</button>' +
      (state.isAdmin ? '<button id="chip-admin">Equipe</button>' : '') +
      '<button class="ghost" id="chip-out">Sair</button>';
    chipEl.classList.add('show');
    document.body.classList.add('adsp-in');
    var inst = chipEl.querySelector('#chip-install');
    if (inst) inst.onclick = function () {
      if (!deferredInstall) return;
      deferredInstall.prompt();
      deferredInstall.userChoice.then(function () { deferredInstall = null; renderChip(); });
    };
    var libBtn = chipEl.querySelector('#chip-library');
    if (libBtn) libBtn.onclick = function () { mode = 'library'; renderGate(); };
    var adm = chipEl.querySelector('#chip-admin');
    if (adm) adm.onclick = function () { mode = 'admin'; renderGate(); };
    chipEl.querySelector('#chip-out').onclick = signOut;
  }


  function renderLibrary(card) {
    card.innerHTML =
      '<h1>BIBLIOTECA <span>ADSP</span></h1><div class="sub">Backup e modelos iniciais</div>' +
      '<p class="msg" style="margin-top:0">Exporta um JSON com modelos, figurinhas, imagens da nuvem e itens deste aparelho. ' +
      'Importar não apaga nada: cria cópias na tua conta e pula itens iguais.</p>' +
      '<button class="btn" id="lib-export">Exportar backup da biblioteca</button>' +
      '<label>Importar backup JSON</label>' +
      '<input id="lib-file" type="file" accept="application/json,.json">' +
      '<button class="btn ghost" id="lib-import">Importar arquivo escolhido</button>' +
      (state.isAdmin
        ? '<button class="btn ghost" id="lib-seed">Povoar com 12 modelos iniciais</button>' +
          '<p class="msg">Um toque salva os modelos curados na biblioteca compartilhada. Tocar de novo não duplica.</p>'
        : '<p class="msg">Os 12 modelos iniciais são povoados pelo admin em Biblioteca.</p>') +
      '<button class="btn ghost" id="lib-close">Voltar ao editor</button>' +
      '<div class="msg" id="lib-msg"></div>';
    var msg = card.querySelector('#lib-msg');
    function progress(text) { msg.className = 'msg'; msg.textContent = text; }
    function busy(on) {
      card.querySelectorAll('button,input').forEach(function (b) { b.disabled = on; });
    }
    card.querySelector('#lib-close').onclick = function () { mode = 'login'; renderGate(); };
    card.querySelector('#lib-export').onclick = function () {
      busy(true); progress('Preparando backup…');
      exportLibraryBackup(progress).then(function (r) {
        progress('Backup baixado: ' + r.templates + ' modelo(s), ' + r.stickers + ' figurinha(s) e ' +
          r.assets + ' imagem(ns)' + (r.missing ? '; ' + r.missing + ' imagem(ns) não baixaram e ficaram listadas no arquivo.' : '.'));
      }).catch(function (e) {
        msg.className = 'msg err'; msg.textContent = friendlyError(e, 'Não consegui exportar o backup.');
      }).finally(function () { busy(false); });
    };
    card.querySelector('#lib-import').onclick = function () {
      var file = card.querySelector('#lib-file').files[0];
      if (!file) { msg.className = 'msg err'; msg.textContent = 'Escolhe primeiro o arquivo JSON do backup.'; return; }
      busy(true); progress('Lendo backup…');
      importLibraryBackup(file, progress).then(function (r) {
        if (!r) { progress('Importação cancelada.'); return; }
        progress('Importado: ' + r.templates + ' modelo(s), ' + r.stickers + ' figurinha(s), ' +
          r.local + ' item(ns) local(is). Pulados: ' + r.skipped + '. Erros: ' + r.errors + '.');
        showToast('Biblioteca importada. Reabre a aba Salvos pra conferir.');
      }).catch(function (e) {
        msg.className = 'msg err'; msg.textContent = friendlyError(e, 'Não consegui importar o backup.');
      }).finally(function () { busy(false); });
    };
    var seed = card.querySelector('#lib-seed');
    if (seed) seed.onclick = function () {
      busy(true); progress('Povoando a biblioteca…');
      seedCuratedTemplates(progress).then(function (r) {
        progress('Biblioteca povoada: ' + r.inserted + ' modelo(s) novo(s), ' + r.skipped +
          ' já existia(m)' + (r.missing ? ', ' + r.missing + ' não encontrado(s)' : '') + '.');
        showToast('Modelos iniciais na biblioteca da equipe.');
      }).catch(function (e) {
        msg.className = 'msg err'; msg.textContent = friendlyError(e, 'Não consegui povoar a biblioteca.');
      }).finally(function () { busy(false); });
    };
  }

  function renderInvite(card) {
    card.innerHTML =
      '<h1>MÍDIA <span>ADSP</span></h1><div class="sub">Código de convite</div>' +
      '<p class="msg" style="margin-top:0">Tu entrou, mas a biblioteca é só da equipe. ' +
      'Coloca o código de convite que quem te chamou te passou:</p>' +
      '<label>Código de convite</label>' +
      '<input id="f-invite" autocomplete="off" autocapitalize="characters" placeholder="Ex.: CODIGO-DE-CONVITE">' +
      '<button class="btn" id="f-go">Liberar meu acesso</button>' +
      '<button class="link" id="f-out">Sair desta conta</button>' +
      '<div class="msg" id="f-msg"></div>';
    var go = card.querySelector('#f-go');
    var msg = card.querySelector('#f-msg');
    card.querySelector('#f-out').onclick = signOut;
    function submit() {
      var code = card.querySelector('#f-invite').value.trim();
      if (!code) { msg.className = 'msg err'; msg.textContent = 'Coloca o código primeiro.'; return; }
      go.disabled = true; msg.className = 'msg'; msg.textContent = 'Conferindo…';
      redeemInvite(code).then(function (res) {
        go.disabled = false;
        if (res === 'ok') {
          try { localStorage.removeItem(INVITE_KEY); } catch (e) {}
          msg.textContent = 'Acesso liberado! Entrando…';
          state.justRedeemed = true;
          if (state.profile) state.profile.approved = true;
          mode = 'login';
          refreshProfile(true);
        } else if (res === 'pending-setup') {
          msg.className = 'msg err';
          msg.textContent = 'O código ainda não foi ligado no banco (falta rodar o SQL v26 no Supabase). Avisa o admin.';
        } else if (res === 'wrong') {
          msg.className = 'msg err';
          msg.textContent = 'Código não confere. Confere com quem te convidou e tenta de novo.';
        } else {
          msg.className = 'msg err';
          msg.textContent = 'Não consegui conferir agora. Confere a conexão e tenta de novo.';
        }
      });
    }
    go.onclick = submit;
    wireEnter(card, submit);
  }

  function renderAdmin(card) {
    card.innerHTML =
      '<h1>EQUIPE <span>ADSP</span></h1><div class="sub">Membros da equipe</div>' +
      '<div id="members"><p class="msg">Carregando…</p></div>' +
      '<label>Código de convite da equipe</label>' +
      '<input id="f-newcode" autocomplete="off" autocapitalize="characters" placeholder="Novo código (mínimo 6 caracteres)">' +
      '<button class="btn ghost" id="admin-code">Trocar código de convite</button>' +
      '<p class="msg">Quem se cadastra só entra na biblioteca com o código atual. ' +
      'Trocar o código não tira o acesso de quem já entrou.</p>' +
      '<button class="btn ghost" id="admin-close">Voltar ao editor</button>' +
      '<div class="msg" id="admin-msg"></div>';
    card.querySelector('#admin-close').onclick = function () { mode = 'login'; renderGate(); };
    card.querySelector('#admin-code').onclick = function () {
      var code = card.querySelector('#f-newcode').value.trim();
      var amsg = card.querySelector('#admin-msg');
      if (code.length < 6) { amsg.className = 'msg err'; amsg.textContent = 'O código precisa ter pelo menos 6 caracteres.'; return; }
      sb.rpc('set_invite_code', { new_code: code }).then(function (r) {
        if (r.error || !r.data) {
          amsg.className = 'msg err';
          amsg.textContent = r.error && /set_invite_code|PGRST202|does not exist|schema cache/i.test(r.error.message || '')
            ? 'Falta rodar o SQL v26 no Supabase pra ligar o código de convite.'
            : 'Não consegui trocar o código. Tenta de novo.';
          return;
        }
        card.querySelector('#f-newcode').value = '';
        amsg.className = 'msg';
        amsg.textContent = 'Código trocado! Passa o código novo pra quem for entrar.';
      });
    };
    sb.from('profiles').select('id,email,display_name,role,approved,created_at')
      .order('created_at', { ascending: true })
      .then(function (r) {
        var box = card.querySelector('#members');
        if (!box) return;
        if (r.error) { box.innerHTML = '<p class="msg err">' + esc(friendlyError(r.error)) + '</p>'; return; }
        if (!r.data.length) { box.innerHTML = '<p class="msg">Ninguém se cadastrou ainda.</p>'; return; }
        box.innerHTML = '';
        r.data.forEach(function (p) {
          var row = el('<div class="member"><div class="who"><b>' + esc(p.display_name || p.email) +
            (p.role === 'admin' ? ' · admin' : '') +
            (p.approved === false ? ' · <span class="noaccess">sem acesso</span>' : '') +
            '</b><small>' + esc(p.email) + '</small></div></div>');
          if (p.id !== state.user.id) {
            var roleBtn = document.createElement('button');
            roleBtn.textContent = p.role === 'admin' ? 'Tirar admin' : 'Admin';
            roleBtn.onclick = function () {
              roleBtn.disabled = true;
              sb.from('profiles').update({ role: p.role === 'admin' ? 'member' : 'admin' }).eq('id', p.id)
                .then(function (u) {
                  if (u.error) { showToast(friendlyError(u.error)); roleBtn.disabled = false; return; }
                  renderAdmin(card);
                });
            };
            row.appendChild(roleBtn);
            var accessBtn = document.createElement('button');
            accessBtn.textContent = p.approved === false ? 'Readmitir' : 'Remover';
            accessBtn.onclick = function () {
              var removing = p.approved !== false;
              if (removing && !confirm('Tirar o acesso de ' + (p.display_name || p.email) +
                  ' à biblioteca da equipe? As artes que a pessoa salvou continuam lá.')) return;
              accessBtn.disabled = true;
              var patch = removing ? { approved: false, role: 'member' } : { approved: true };
              sb.from('profiles').update(patch).eq('id', p.id)
                .then(function (u) {
                  if (u.error) { showToast(friendlyError(u.error)); accessBtn.disabled = false; return; }
                  showToast(removing ? 'Acesso removido.' : 'Membro readmitido.');
                  renderAdmin(card);
                });
            };
            row.appendChild(accessBtn);
          }
          box.appendChild(row);
        });
      });
  }

  function signOut() {
    if (!sb) return;
    /* sem isto, o próximo login nesta aba não recarregava e o editor ficava sem a biblioteca da equipe */
    try { sessionStorage.removeItem('adsp-login-reload'); } catch (e) {}
    sb.auth.signOut().then(function () { location.reload(); });
  }

  var wasIn = false;
  function refreshProfile(reloadOnLogin) {
    if (!sb) { state.setupError = true; markDetermined(); renderGate(); return; }
    sb.auth.getSession().then(function (r) {
      var session = r.data && r.data.session;
      state.user = session ? session.user : null;
      if (!state.user) {
        state.profile = null; state.isAdmin = false;
        markDetermined(); renderGate(); return;
      }
      return sb.from('profiles').select('id,email,display_name,role,approved')
        .eq('id', state.user.id).maybeSingle()
        .then(function (p) {
          if (p.error) {
            if (isSetupError(p.error)) state.setupError = true;
            else showToast(friendlyError(p.error));
            markDetermined(); renderGate(); return;
          }
          state.setupError = false;
          state.profile = p.data || null;
          if (state.justRedeemed && state.profile) state.profile.approved = true;
          /* cadastro com confirmação de e-mail: o código ficou guardado neste aparelho */
          if (state.profile && state.profile.approved === false) {
            var pending = '';
            try { pending = localStorage.getItem(INVITE_KEY) || ''; } catch (e) {}
            /* resgata o código guardado; se o SQL v26 ainda não rodou,
               mantém o comportamento antigo (não tranca ninguém fora) */
            return redeemInvite(pending || ' ').then(function (res) {
              if (res === 'ok') {
                try { localStorage.removeItem(INVITE_KEY); } catch (e) {}
                state.profile.approved = true;
              } else if (res === 'pending-setup') {
                state.profile.approved = true;
              }
              finishProfile(reloadOnLogin);
            });
          }
          finishProfile(reloadOnLogin);
        });
    }).catch(function () { markDetermined(); renderGate(); });
  }

  function finishProfile(reloadOnLogin) {
    state.isAdmin = !!(state.profile && state.profile.role === 'admin' &&
      state.profile.approved !== false);
    markDetermined();
    if (state.profile && state.profile.approved === false) { renderGate(); return; }
    if (!wasIn && reloadOnLogin && state.determined) {
      // recarrega uma vez para o editor montar já com a biblioteca da equipe
      if (!sessionStorage.getItem('adsp-login-reload')) {
        sessionStorage.setItem('adsp-login-reload', '1');
        location.reload();
        return;
      }
    }
    wasIn = true;
    renderGate();
  }

  function init() {
    buildChrome();
    if (/type=recovery/.test(location.hash)) mode = 'recover';
    if (!sb) { state.setupError = true; markDetermined(); renderGate(); return; }
    refreshProfile(false);
    sb.auth.onAuthStateChange(function (event) {
      if (event === 'PASSWORD_RECOVERY') { mode = 'recover'; renderGate(); return; }
      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') refreshProfile(true);
      if (event === 'SIGNED_OUT') { state.user = null; state.isAdmin = false; renderGate(); }
    });
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').then(function (reg) {
        function watch(worker) {
          if (!worker) return;
          worker.addEventListener('statechange', function () {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
              updateBtn.style.display = 'block';
              updateBtn.onclick = function () {
                updateBtn.textContent = 'Atualizando…';
                window.__adspUpdateAccepted = true;
                worker.postMessage({ type: 'SKIP_WAITING' });
              };
            }
          });
        }
        watch(reg.installing);
        reg.addEventListener('updatefound', function () { watch(reg.installing); });
        if (reg.waiting && navigator.serviceWorker.controller) watch(reg.waiting);
        setInterval(function () { reg.update().catch(function () {}); }, 30 * 60 * 1000);
        reg.update().catch(function () {});
        document.addEventListener('visibilitychange', function () {
          if (!document.hidden) reg.update().catch(function () {});
        });
      }).catch(function () {});
      var reloading = false;
      var hadController = !!navigator.serviceWorker.controller;
      var openedAt = Date.now();
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (reloading || !hadController) return;
        /* versão nova logo ao abrir: recarrega sozinho. No meio do uso,
           não interrompe a edição — fica o botão de atualizar. */
        if (!window.__adspUpdateAccepted && Date.now() - openedAt > 20000) {
          updateBtn.style.display = 'block';
          updateBtn.onclick = function () { location.reload(); };
          return;
        }
        reloading = true;
        location.reload();
      });
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
