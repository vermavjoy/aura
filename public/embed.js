/**
 * Sapphire AI — Embeddable Chat Widget v2
 *
 * Usage:
 *   <script
 *     src="https://your-aura-domain.com/embed.js"
 *     data-business-id="your-business-uuid"
 *     data-api-url="https://your-aura-domain.com"
 *     data-position="bottom-right"   <!-- bottom-right | bottom-left | bottom-center | top-right | top-left -->
 *   ></script>
 */
(function () {
  'use strict';

  // ─── Read config from script tag ──────────────────────────────────────────
  var currentScript = document.currentScript ||
    (function () {
      var scripts = document.getElementsByTagName('script');
      return scripts[scripts.length - 1];
    })();

  var businessId = currentScript.getAttribute('data-business-id') || '';
  var apiUrl     = (currentScript.getAttribute('data-api-url') || '').replace(/\/$/, '');
  var position   = currentScript.getAttribute('data-position') || 'bottom-right';
  var sessionId  = 'sess_' + Math.random().toString(36).slice(2) + Date.now().toString(36);

  if (!businessId || !apiUrl) {
    console.warn('[Sapphire AI] embed.js: missing data-business-id or data-api-url attributes.');
    return;
  }

  // ─── Resolve position CSS ─────────────────────────────────────────────────
  var posMap = {
    'bottom-right':  { btn: 'bottom:24px;right:24px;',         frame: 'bottom:92px;right:24px;',        frameOrig: 'translateY(12px) scale(.97)',  frameOpen: 'translateY(0) scale(1)' },
    'bottom-left':   { btn: 'bottom:24px;left:24px;',          frame: 'bottom:92px;left:24px;',         frameOrig: 'translateY(12px) scale(.97)',  frameOpen: 'translateY(0) scale(1)' },
    'bottom-center': { btn: 'bottom:24px;left:50%;transform:translateX(-50%);', frame: 'bottom:92px;left:50%;transform:translateX(-50%);', frameOrig: 'translateY(12px) scale(.97)', frameOpen: 'translateY(0) scale(1)' },
    'top-right':     { btn: 'top:24px;right:24px;',            frame: 'top:92px;right:24px;',           frameOrig: 'translateY(-12px) scale(.97)', frameOpen: 'translateY(0) scale(1)' },
    'top-left':      { btn: 'top:24px;left:24px;',             frame: 'top:92px;left:24px;',            frameOrig: 'translateY(-12px) scale(.97)', frameOpen: 'translateY(0) scale(1)' },
  };
  var pos = posMap[position] || posMap['bottom-right'];

  // ─── Inject CSS ───────────────────────────────────────────────────────────
  var style = document.createElement('style');
  style.textContent = [
    /* Pulse keyframe */
    '@keyframes aura-pulse{0%,100%{box-shadow:0 0 0 0 rgba(250,82,15,.6)}50%{box-shadow:0 0 0 8px rgba(250,82,15,0)}}',
    '@keyframes aura-breathe{0%,100%{opacity:1}50%{opacity:.75}}',

    /* Button */
    '#aura-widget-btn{position:fixed;' + pos.btn + 'z-index:999998;',
    'width:60px;height:60px;border-radius:9999px;background:linear-gradient(135deg,#fa520f,#ff8105);color:#fff;',
    'border:none;cursor:pointer;',
    'box-shadow:0 4px 20px rgba(250,82,15,.5),0 0 0 0 rgba(250,82,15,.4);',
    'display:flex;align-items:center;justify-content:center;',
    'transition:transform .2s ease,box-shadow .2s ease;',
    'animation:aura-pulse 3s ease-in-out infinite;}',

    '#aura-widget-btn:hover{transform:scale(1.1);box-shadow:0 6px 28px rgba(250,82,15,.6);}',
    '#aura-widget-btn svg,#aura-widget-btn img{pointer-events:none;}',

    /* Frame */
    '#aura-widget-frame{position:fixed;' + pos.frame + 'z-index:999999;',
    'width:390px;max-width:calc(100vw - 32px);',
    'height:580px;max-height:calc(100vh - 116px);',
    'border-radius:20px;overflow:hidden;',
    'box-shadow:0 12px 48px rgba(0,0,0,.3),0 0 0 1px rgba(255,255,255,.06);',
    'border:1px solid rgba(42,42,42,.8);opacity:0;pointer-events:none;',
    'transform:' + pos.frameOrig + ';',
    'transition:opacity .25s cubic-bezier(.4,0,.2,1),transform .25s cubic-bezier(.4,0,.2,1);}',

    '#aura-widget-frame.open{opacity:1;pointer-events:all;transform:' + pos.frameOpen + ';}',
    '#aura-widget-frame iframe{width:100%;height:100%;border:none;display:block;}',

    /* Unread badge */
    '#aura-badge{position:absolute;top:-5px;right:-5px;width:20px;height:20px;',
    'border-radius:9999px;background:#ef4444;color:#fff;font-size:10px;font-weight:700;',
    'display:none;align-items:center;justify-content:center;',
    'border:2.5px solid #0d0d0d;animation:aura-breathe 2s ease-in-out infinite;}',

    /* Tooltip */
    '#aura-tooltip{position:fixed;' + (position.includes('right') ? 'right:92px;' : 'left:92px;') +
      (position.includes('top') ? 'top:30px;' : 'bottom:30px;') +
    'background:#1a1a1a;color:#fff;font-size:13px;font-family:system-ui,sans-serif;',
    'padding:8px 14px;border-radius:10px;white-space:nowrap;',
    'box-shadow:0 4px 16px rgba(0,0,0,.4);border:1px solid rgba(255,255,255,.08);',
    'opacity:0;pointer-events:none;transition:opacity .2s ease;z-index:999997;}',
    '#aura-tooltip.show{opacity:1;}'
  ].join('');
  document.head.appendChild(style);

  // ─── Avatar SVGs by type ──────────────────────────────────────────────────
  var chatIcon = [
    '<svg width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24">',
    '<path stroke-linecap="round" stroke-linejoin="round" ',
    'd="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8',
    'a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12',
    'c0-4.418 4.03-8 9-8s9 3.582 9 8z"/>',
    '</svg>'
  ].join('');

  var closeIcon = [
    '<svg width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24">',
    '<path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/>',
    '</svg>'
  ].join('');

  // ─── Tooltip ──────────────────────────────────────────────────────────────
  var tooltip = document.createElement('div');
  tooltip.id = 'aura-tooltip';
  tooltip.textContent = 'Chat with us!';
  document.body.appendChild(tooltip);

  // ─── Create bubble button ─────────────────────────────────────────────────
  var btn = document.createElement('button');
  btn.id = 'aura-widget-btn';
  btn.setAttribute('aria-label', 'Open chat');
  btn.innerHTML = chatIcon + '<span id="aura-badge">1</span>';
  document.body.appendChild(btn);

  // ─── Create iframe wrapper ────────────────────────────────────────────────
  var frame = document.createElement('div');
  frame.id = 'aura-widget-frame';
  var iframe = document.createElement('iframe');
  iframe.setAttribute('allow', 'clipboard-write');
  iframe.setAttribute('title', 'Sapphire AI Chat');
  frame.appendChild(iframe);
  document.body.appendChild(frame);

  // ─── Toggle logic ─────────────────────────────────────────────────────────
  var isOpen = false;
  var loaded = false;

  function openWidget() {
    if (!loaded) {
      iframe.src = apiUrl + '/chat?businessId=' + encodeURIComponent(businessId) + '&sessionId=' + encodeURIComponent(sessionId);
      loaded = true;
    }
    frame.classList.add('open');
    btn.setAttribute('aria-label', 'Close chat');
    btn.innerHTML = closeIcon;
    btn.style.animation = 'none';
    isOpen = true;
    hideBadge();
    tooltip.classList.remove('show');
  }

  function closeWidget() {
    frame.classList.remove('open');
    btn.setAttribute('aria-label', 'Open chat');
    btn.innerHTML = chatIcon + '<span id="aura-badge" style="display:none">1</span>';
    btn.style.animation = 'aura-pulse 3s ease-in-out infinite';
    isOpen = false;
  }

  btn.addEventListener('click', function () {
    isOpen ? closeWidget() : openWidget();
  });

  // Tooltip hover
  btn.addEventListener('mouseenter', function () {
    if (!isOpen) tooltip.classList.add('show');
  });
  btn.addEventListener('mouseleave', function () {
    tooltip.classList.remove('show');
  });

  // Show unread badge after 4s if not yet opened
  function showBadge() {
    var badge = document.getElementById('aura-badge');
    if (badge) { badge.style.display = 'flex'; }
    tooltip.classList.add('show');
    setTimeout(function () { tooltip.classList.remove('show'); }, 3500);
  }
  function hideBadge() {
    var badge = document.getElementById('aura-badge');
    if (badge) { badge.style.display = 'none'; }
  }
  setTimeout(function () {
    if (!isOpen) showBadge();
  }, 4000);

  // ─── Public API ───────────────────────────────────────────────────────────
  window.SapphireAI = {
    open:   openWidget,
    close:  closeWidget,
    toggle: function () { isOpen ? closeWidget() : openWidget(); }
  };
})();
