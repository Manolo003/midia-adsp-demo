/* Mídia ADSP — um único botão "Ferramentas" (2026-12-21).
   Os botões flutuantes (↑ Story, Mesa, Legenda, Vídeo, molduras) se
   amontoavam por cima do story no celular. Ficam escondidos e viram
   itens de um menu; cada item só chama o botão original, então nada
   do que já existe muda. Só aparecem os que estão disponíveis agora. */
(function () {
  'use strict';
  var IDS = [
    { id: 'adsp-frame-chip', icon: '✎' },
    { id: 'adsp-frame-video-chip', icon: '🎬' },
    { id: 'adsp-video-fab', icon: '🎬' },
    { id: 'adsp-legenda-btn', icon: '💬' },
    { id: 'adsp-vedit-btn', icon: '🎞' },
    { id: 'adsp-mesa-btn', icon: '🧹' },
    { id: 'adsp-top-btn', icon: '↑' },
    /* v30: Biblioteca/Equipe/Sair moravam na barra do topo, que sumiu;
       os botões originais ficam escondidos no #adsp-chip e o menu os chama.
       Equipe só existe p/ admin; Instalar só quando o navegador oferece. */
    { id: 'chip-library', icon: '📚' },
    { id: 'chip-admin', icon: '👥' },
    { id: 'chip-install', icon: '📲' },
    { id: 'chip-out', icon: '🚪' }
  ];
  var css = IDS.map(function (o) { return '#' + o.id; }).join(',') +
    '{visibility:hidden!important;pointer-events:none!important}' +
    '#adsp-tools-fab{position:fixed;right:14px;bottom:calc(84px + env(safe-area-inset-bottom,0px));z-index:71;display:none;border:1px solid rgba(255,255,255,.7);border-radius:999px;padding:14px 18px;background:#FFFFFF;color:#111111;font:800 14px Archivo,system-ui,sans-serif;box-shadow:0 12px 30px rgba(0,0,0,.55);cursor:pointer;touch-action:none;user-select:none;-webkit-user-select:none}' +
    '#adsp-tools-menu{position:fixed;right:14px;bottom:calc(148px + env(safe-area-inset-bottom,0px));z-index:73;display:flex;flex-direction:column;gap:8px;align-items:stretch;min-width:210px;padding:10px;border:1px solid rgba(255,255,255,.55);border-radius:18px;background:rgba(17,17,17,.98);box-shadow:0 18px 44px rgba(0,0,0,.65);opacity:0;visibility:hidden;transform:translateY(10px) scale(.97);transform-origin:bottom right;transition:opacity .22s ease,transform .26s cubic-bezier(.22,.9,.28,1),visibility .26s;pointer-events:none}' +
    '#adsp-tools-menu.open{opacity:1;visibility:visible;transform:none;pointer-events:auto}' +
    '#adsp-tools-fab{transition:transform .12s ease,opacity .2s ease}#adsp-tools-fab:active{transform:scale(.96)}' +
    '#adsp-tools-menu button{transition:background-color .16s ease,transform .12s ease}#adsp-tools-menu button:active{transform:scale(.98)}' +
    /* painéis das camadas sobem suaves ao abrir (animação roda no display none->block) */
    '@keyframes adsp-rise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}' +
    '#adsp-mesa-panel,#adsp-legenda-panel,#adsp-frame-bar{animation:adsp-rise .26s cubic-bezier(.22,.9,.28,1) both}' +
    '@media (prefers-reduced-motion:reduce){#adsp-tools-menu{transition:none}#adsp-mesa-panel,#adsp-legenda-panel,#adsp-frame-bar{animation:none}}' +
    '#adsp-tools-menu .who{padding:4px 8px 2px;color:#FFFFFF;font:600 13px Archivo,system-ui,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '#adsp-tools-menu .who small{display:block;font-size:9px;font-weight:700;letter-spacing:.18em;color:#CFCFCF}' +
    '#adsp-tools-menu button{border:1px solid rgba(255,255,255,.45);border-radius:999px;padding:12px 16px;min-height:44px;background:#161616;color:#FFFFFF;font:800 14px Archivo,system-ui,sans-serif;text-align:left;cursor:pointer}' +
    '#adsp-tools-menu button:active{background:#242424}' +
    'body.adsp-frame-editing #adsp-tools-fab,body.adsp-frame-editing #adsp-tools-menu{display:none!important}' +
    /* a lista de modelos da legenda passava da borda do painel no celular */
    '#adsp-legenda-panel .row label{max-width:100%;min-width:0}#adsp-legenda-panel select{max-width:100%;min-width:0;text-overflow:ellipsis}';
  var st = document.createElement('style');
  st.textContent = css;
  document.head.appendChild(st);

  var fab = document.createElement('button');
  fab.id = 'adsp-tools-fab'; fab.type = 'button'; fab.textContent = '🧰 Ferramentas';
  fab.setAttribute('aria-haspopup', 'menu'); fab.setAttribute('aria-expanded', 'false');
  var menu = document.createElement('div');
  menu.id = 'adsp-tools-menu'; menu.setAttribute('role', 'menu');
  document.body.appendChild(fab);
  document.body.appendChild(menu);

  function available() {
    return IDS.map(function (o) { return { o: o, el: document.getElementById(o.id) }; })
      .filter(function (x) { return x.el && getComputedStyle(x.el).display !== 'none'; });
  }
  function label(el, o) {
    var t = (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim();
    if (el.id === 'adsp-top-btn') return '↑ Voltar ao story';
    if (el.id === 'adsp-video-fab') return '🎬 Vídeo de fundo';
    if (el.id === 'adsp-vedit-btn') return '🎞 Editar vídeo (corte, filtro, música)';
    if (el.id === 'adsp-frame-chip') return '✎ Ajustar foto na moldura';
    if (el.id === 'adsp-frame-video-chip') return '🎬 Vídeo na moldura';
    if (el.id === 'chip-library') return '📚 Biblioteca';
    if (el.id === 'chip-admin') return '👥 Equipe';
    if (el.id === 'chip-install') return '📲 Instalar app';
    if (el.id === 'chip-out') return '🚪 Sair';
    return t || o.icon;
  }
  function close() { menu.classList.remove('open'); fab.setAttribute('aria-expanded', 'false'); }
  function open() {
    menu.innerHTML = '';
    var who = document.querySelector('#adsp-chip .who');
    if (who) {
      var head = document.createElement('div');
      head.className = 'who';
      var small = who.querySelector('small');
      head.innerHTML = '<small></small><b></b>';
      head.querySelector('small').textContent = small ? small.textContent : 'MÍDIA ADSP · EQUIPE';
      head.querySelector('b').textContent = who.childNodes.length > 1
        ? who.childNodes[who.childNodes.length - 1].textContent.trim() : '';
      menu.appendChild(head);
    }
    available().forEach(function (x) {
      var b = document.createElement('button');
      b.type = 'button'; b.setAttribute('role', 'menuitem');
      b.textContent = label(x.el, x.o);
      b.onclick = function () { close(); x.el.click(); };
      menu.appendChild(b);
    });
    menu.classList.add('open'); fab.setAttribute('aria-expanded', 'true');
  }
  /* v25 (pedido do Manoel): botão flutuante manipulável — arrasta pra
     onde quiser, posição salva no aparelho; toque curto abre o menu. */
  var POS_KEY = 'midia-adsp-tools-pos-v1';
  var suppressClick = false;
  function clampPos(x, y) {
    var w = fab.offsetWidth || 150, h = fab.offsetHeight || 48;
    return {
      x: Math.max(6, Math.min(window.innerWidth - w - 6, x)),
      y: Math.max(6, Math.min(window.innerHeight - h - 6, y))
    };
  }
  function place(x, y, save) {
    var c = clampPos(x, y);
    fab.style.left = c.x + 'px'; fab.style.top = c.y + 'px';
    fab.style.right = 'auto'; fab.style.bottom = 'auto';
    if (save) { try { localStorage.setItem(POS_KEY, JSON.stringify(c)); } catch (e) {} }
    return c;
  }
  function restorePos() {
    try {
      var raw = localStorage.getItem(POS_KEY);
      if (!raw) return;
      var c = JSON.parse(raw);
      if (c && isFinite(c.x) && isFinite(c.y)) place(c.x, c.y, false);
    } catch (e) {}
  }
  function placeMenu() {
    var r = fab.getBoundingClientRect();
    var mw = Math.max(210, menu.offsetWidth || 210);
    var left = Math.max(6, Math.min(window.innerWidth - mw - 6, r.right - mw));
    menu.style.left = left + 'px'; menu.style.right = 'auto';
    var mh = menu.offsetHeight || 260;
    if (r.top - mh - 10 >= 6) { menu.style.top = (r.top - mh - 10) + 'px'; menu.style.bottom = 'auto'; }
    else { menu.style.top = Math.min(window.innerHeight - mh - 6, r.bottom + 10) + 'px'; menu.style.bottom = 'auto'; }
  }
  var drag = null;
  fab.addEventListener('pointerdown', function (e) {
    var r = fab.getBoundingClientRect();
    drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: r.left, oy: r.top, moved: false };
    try { fab.setPointerCapture(e.pointerId); } catch (err) {}
  });
  fab.addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    var dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) < 9) return;
    drag.moved = true;
    close();
    drag.pos = place(drag.ox + dx, drag.oy + dy, false);
    e.preventDefault();
  });
  function endDrag(e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.moved && drag.pos) {
      place(drag.pos.x, drag.pos.y, true);
      suppressClick = true;
      setTimeout(function () { suppressClick = false; }, 350);
    }
    drag = null;
  }
  fab.addEventListener('pointerup', endDrag);
  fab.addEventListener('pointercancel', endDrag);
  window.addEventListener('resize', function () {
    if (fab.style.left) { var r = fab.getBoundingClientRect(); place(r.left, r.top, false); }
    if (menu.classList.contains('open')) placeMenu();
  });
  restorePos();
  fab.onclick = function () {
    if (suppressClick) return;
    if (menu.classList.contains('open')) close(); else { open(); placeMenu(); }
  };
  document.addEventListener('click', function (e) {
    if (menu.classList.contains('open') && !menu.contains(e.target) && e.target !== fab) close();
  }, true);

  function panelOpen() {
    return ['adsp-mesa-panel', 'adsp-legenda-panel', 'adsp-frame-video-bar'].some(function (id) {
      var p = document.getElementById(id);
      return p && getComputedStyle(p).display !== 'none';
    });
  }
  function sync() {
    var any = available().length > 0 && !panelOpen();
    fab.style.display = any ? 'block' : 'none';
    if (!any) close();
  }
  setInterval(sync, 400);
  sync();
})();
