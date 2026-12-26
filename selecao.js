/* Mídia ADSP — selecionar antes de editar (2026-12-26, v25).
   Pedido do Manoel: na mesa de edição, elemento só vira editável após
   um toque de seleção. Deslizar o dedo sobre elemento NÃO selecionado
   rola a página sem tirar ele do lugar (antes o arrastar começava no
   pointerdown e ele perdia a posição tentando rolar).
   Como funciona:
   - Elemento não selecionado: touch-action:pan-y (o navegador rola a
     página) e o pointerdown é barrado em captura, então o editor não
     começa arrastar/pinçar. Toque curto e parado = seleciona.
   - Elemento selecionado: touch-action:none e tudo passa — arrastar,
     pinçar, girar e redimensionar como antes.
   - Toque duplo em moldura de foto continua abrindo o ajuste interno
     (colagem.js ouve em captura antes desta camada). */
(function () {
  'use strict';

  var css = [
    '#root [data-el]{touch-action:pan-y!important}',
    '#root [data-el][data-adsp-sel="1"]{touch-action:none!important}'
  ].join('');
  var st = document.createElement('style');
  st.textContent = css;
  document.head.appendChild(st);

  function editor() { return window.__ADSP_EDITOR__ || null; }
  function canvasEl() {
    return document.querySelector('#root [role="application"]');
  }
  function markSelected() {
    var ed = editor();
    var sel = ed ? ed.selectedId : null;
    var nodes = document.querySelectorAll('#root [data-el]');
    for (var i = 0; i < nodes.length; i++) {
      var on = sel && nodes[i].getAttribute('data-el') === sel;
      if (on) nodes[i].setAttribute('data-adsp-sel', '1');
      else nodes[i].removeAttribute('data-adsp-sel');
    }
  }
  /* seleção muda por React (toque, painel, desfazer): acompanha barato */
  setInterval(markSelected, 250);
  new MutationObserver(markSelected).observe(document.documentElement, {
    childList: true, subtree: true
  });

  var tap = null;
  document.addEventListener('pointerdown', function (e) {
    if (!e.isPrimary) { tap = null; return; }
    var node = e.target && e.target.closest ? e.target.closest('[data-el]') : null;
    var c = canvasEl();
    if (!node || !c || !c.contains(node)) { tap = null; return; }
    var ed = editor();
    var id = node.getAttribute('data-el');
    if (ed && ed.selectedId === id) { tap = null; return; } /* já selecionado: edita */
    /* não selecionado: barra o editor (sem arrastar) e observa se é
       toque de seleção ou deslize pra rolar a página */
    e.stopPropagation();
    tap = { id: id, pointerId: e.pointerId, x: e.clientX, y: e.clientY, t: Date.now() };
  }, true);

  document.addEventListener('pointerup', function (e) {
    if (!tap || e.pointerId !== tap.pointerId) return;
    var moved = Math.hypot(e.clientX - tap.x, e.clientY - tap.y);
    var dt = Date.now() - tap.t;
    var id = tap.id;
    tap = null;
    if (moved < 12 && dt < 500) {
      var ed = editor();
      if (ed && ed.select) { ed.select(id); markSelected(); }
    }
    /* deslize: a página rolou (pan-y) e o elemento ficou no lugar */
  }, true);
  document.addEventListener('pointercancel', function (e) {
    if (tap && e.pointerId === tap.pointerId) tap = null;
  }, true);
})();
