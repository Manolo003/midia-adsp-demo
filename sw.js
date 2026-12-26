/* Mídia ADSP — service worker: app shell em cache, offline básico.
   Chamadas ao Supabase (auth/dados/storage) sempre vão à rede. */
var CACHE = 'midia-adsp-v32';
var SHELL = [
  '.',
  'index.html',
  'app.css',
  'supabase.js',
  'sync.js',
  'molduras.js',
  'editor.js',
  'video.js',
  'colagem.js',
  'moldura-video.js',
  'legenda.js',
  'legenda-worker.js',
  'mesa.js',
  'ferramentas.js',
  'figurinha-imagem.js',
  'selecao.js',
  'video-edit.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) { return c.addAll(SHELL); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // Supabase e qualquer origem externa: rede (com fallback de cache só p/ imagens públicas)
  if (url.origin !== self.location.origin) {
    if (url.pathname.indexOf('/storage/v1/object/public/') !== -1) {
      e.respondWith(
        caches.open(CACHE).then(function (c) {
          return c.match(e.request).then(function (hit) {
            var net = fetch(e.request).then(function (res) {
              if (res.ok) c.put(e.request, res.clone());
              return res;
            }).catch(function () { return hit; });
            return hit || net;
          });
        })
      );
    }
    return;
  }
  // Mesmo domínio: cache primeiro, atualiza em segundo plano
  e.respondWith(
    caches.open(CACHE).then(function (c) {
      return c.match(e.request, { ignoreSearch: true }).then(function (hit) {
        var net = fetch(e.request).then(function (res) {
          if (res.ok) c.put(e.request, res.clone());
          return res;
        }).catch(function () { return hit; });
        return hit || net;
      });
    })
  );
});

// versão nova ativa sozinha; a página recarrega ao abrir (sync.js)
self.addEventListener('message', function (e) {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});
