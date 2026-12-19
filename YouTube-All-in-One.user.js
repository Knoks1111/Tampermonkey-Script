// ==UserScript==
// @name         YouTube – All in One
// @namespace    http://tampermonkey.net/
// @version      8.2.3
// @updateURL    https://raw.githubusercontent.com/Knoks1111/Tampermonkey-Script/main/YouTube-All-in-One.user.js
// @downloadURL  https://raw.githubusercontent.com/Knoks1111/Tampermonkey-Script/main/YouTube-All-in-One.user.js
// @description  Volume précis à 1% sur YouTube + qualité max automatique + sans Shorts
// @author       Knoks
// @icon         https://www.youtube.com/img/favicon_96.png
// @match        *://*.youtube.com/*
// @grant        none
// @noframes
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // ── Lecteur actif ────────────────────────────────────────────────
  // YouTube est une SPA : les éléments peuvent être remplacés sans
  // rechargement complet. Les getters interrogent donc toujours le DOM.
  const getPlayer = () => document.getElementById('movie_player');
  const getVideo = () => {
    const player = getPlayer();
    return player ? player.querySelector('video.html5-main-video,video') :
      document.querySelector('video.html5-main-video,video');
  };
  const getPanel = () => {
    const player = getPlayer();
    return player ? player.querySelector('.ytp-volume-panel') :
      document.querySelector('.ytp-volume-panel');
  };

  // Les prévisualisations au survol ont leur propre lecteur : le script ne doit
  // jamais leur appliquer le volume global ni le reste des réglages.
  const isPreview = (node) => !!node?.closest?.('#inline-preview-player');

  // Le miniplayer réutilise #movie_player : on garde le contrôle du volume,
  // mais on n'y injecte pas le badge (barre de contrôle trop étroite).
  const isMiniplayer = (node) => !!node?.closest?.('ytd-miniplayer');

  let activePlayer = null, activeVideo = null, activePanel = null;

  // ── CSS (createElement évite le blocage Trusted Types) ───────────
  document.getElementById('yt-precise-vol-css')?.remove();
  const _s = document.createElement('style');
  _s.id = 'yt-precise-vol-css';
  _s.textContent =
    '.ytpv-muted .ytp-volume-panel,.ytpv-muted .ytp-mute-button{opacity:.4!important;transition:opacity .2s}' +
    '.ytp-time-display .ytp-time-duration,.ytp-time-display .ytp-time-separator{font-weight:500!important}' +
    '.ytp-network-info,.ytp-offline-slate,yt-notification-action-renderer{display:none!important}' +
    'ytd-guide-entry-renderer:has(a[title="Shorts"]),ytd-mini-guide-entry-renderer:has(a[title="Shorts"]),' +
    'ytd-reel-shelf-renderer,ytd-rich-shelf-renderer[is-shorts],' +
    'ytm-shorts-lockup-view-model,ytd-shorts-lockup-view-model,' +
    // L'onglet Shorts des chaînes est masqué en CSS et jamais retiré du DOM :
    // le supprimer casse le chargement paresseux de la grille « Vidéos ».
    'yt-tab-shape[tab-title="Shorts"],tp-yt-paper-tab[tab-title="Shorts"]{display:none!important}';
  (document.head || document.documentElement).appendChild(_s);

  // ── Badge % ──────────────────────────────────────────────────────
  let badge = null, badgePanel = null, badgeResizeObserver = null, lastVolume = -1;
  let badgeFontSynced = false;

  function destroyBadge() {
    badgeResizeObserver?.disconnect();
    badgeResizeObserver = null;
    badge?.remove();
    badge = null;
    badgePanel = null;
    badgeFontSynced = false;
  }

  // Le compteur de temps peut ne pas exister encore au premier passage :
  // on réessaie tant que la police n'a pas pu être alignée.
  function syncBadgeFont() {
    if (badgeFontSynced || !badge?.isConnected) return;
    const timeEl = document.querySelector('.ytp-time-current');
    if (!timeEl) return;
    const cs = getComputedStyle(timeEl);
    badge.style.fontSize = cs.fontSize;
    badge.style.fontWeight = cs.fontWeight;
    badgeFontSynced = true;
  }

  function createBadge() {
    const panel = getPanel();
    const parent = panel?.parentElement;
    if (!panel || !parent) return null;
    if (isMiniplayer(panel)) return null;
    if (badge?.isConnected && badgePanel === panel && badge.parentElement === parent) return badge;

    destroyBadge();
    document.getElementById('yt-vol-badge')?.remove();
    badge = document.createElement('span');
    badge.id = 'yt-vol-badge';
    badge.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:42px;color:#fff;line-height:40px;font-variant-numeric:tabular-nums;font-family:"YouTube Noto",Roboto,Arial,sans-serif;user-select:none;cursor:default';
    badge.title = '↑↓ = ±1%  |  Roulette = ±1%';
    parent.insertBefore(badge, panel.nextSibling);
    badgePanel = panel;
    syncBadgeFont();
    const updatePosition = () => {
      if (!badge?.isConnected || !panel.isConnected) return;
      const open = panel.getBoundingClientRect().width > 20;
      badge.style.marginLeft = open ? '4px' : '-5px';
      badge.style.transform  = open ? 'none' : 'translateX(-4px)';
    };
    badgeResizeObserver = new ResizeObserver(updatePosition);
    badgeResizeObserver.observe(panel);
    updatePosition();
    return badge;
  }

  function updateBadge(force = false) {
    const video = getVideo();
    if (!video) return;
    syncBadgeFont();
    const vol = video.muted ? 0 : Math.round(video.volume * 100);
    if (!badge?.isConnected || badgePanel !== getPanel()) createBadge();
    if (!force && vol === lastVolume && badge?.textContent === vol + '%') return;
    lastVolume = vol;
    if (badge) { badge.textContent = vol + '%'; badge.style.color = vol ? '#fff' : '#aaa'; }
    getPlayer()?.classList.toggle('ytpv-muted', !vol);
  }

  // ── Volume ───────────────────────────────────────────────────────
  const VOLUME_STORAGE_KEY = 'yt-player-volume';
  const VOLUME_STORAGE_TTL = 30 * 24 * 60 * 60 * 1000;

  function persistVolume(vol) {
    const now = Date.now();
    const value = {
      data: JSON.stringify({ volume: Math.round(vol * 100), muted: vol === 0 }),
      expiration: now + VOLUME_STORAGE_TTL,
      creation: now
    };
    try { localStorage.setItem(VOLUME_STORAGE_KEY, JSON.stringify(value)); } catch (_) {}
  }

  function readPersistedVolume() {
    try {
      const value = JSON.parse(localStorage.getItem(VOLUME_STORAGE_KEY));
      if (!value || (value.expiration && value.expiration <= Date.now())) return null;
      const data = typeof value.data === 'string' ? JSON.parse(value.data) : value.data;
      const volume = Number(data?.volume);
      if (!Number.isFinite(volume) || volume < 0 || volume > 100) return null;
      return { volume: volume / 100, muted: Boolean(data?.muted) };
    } catch (_) { return null; }
  }

  function commitVolume(video, player, vol) {
    const preciseLowVolume = vol > 0 && vol < 0.05;
    try { if (vol > 0) player?.unMute?.(); } catch (_) {}
    video.muted = vol === 0;
    video.volume = vol;

    // L'API interne de YouTube arrondit 1–4 % à 5 %. Dans cette plage,
    // la balise vidéo reste donc la source de vérité.
    if (!preciseLowVolume) {
      try { player?.setVolume?.(Math.round(vol * 100)); } catch (_) {}
      try { vol > 0 ? player?.unMute?.() : player?.mute?.(); } catch (_) {}
    }
  }

  function restorePreciseStoredVolume(video = getVideo()) {
    const saved = readPersistedVolume();
    if (!video || !saved || saved.muted || saved.volume <= 0 || saved.volume >= 0.05) return false;
    if (!video.muted && Math.abs(video.volume - saved.volume) <= 0.001) return false;
    commitVolume(video, getPlayer(), saved.volume);
    lastVolume = -1;
    return true;
  }

  function applyVolume(vol) {
    vol = Math.min(1, Math.max(0, Math.round(vol * 100) / 100));
    const video = getVideo(), player = getPlayer();
    if (!video) return;

    commitVolume(video, player, vol);
    persistVolume(vol);

    lastVolume = -1; updateBadge();

    // Certains changements de lecteur réappliquent brièvement l'ancien volume.
    requestAnimationFrame(() => {
      if (getVideo() !== video) return;
      if (Math.abs(video.volume - vol) > 0.001 || video.muted !== (vol === 0)) {
        commitVolume(video, player, vol);
        lastVolume = -1;
        updateBadge(true);
      }
    });
  }

  // ── Qualité max ──────────────────────────────────────────────────
  const QUALITY_ORDER = ['highres', 'hd4320', 'hd2880', 'hd2160', 'hd1440', 'hd1080', 'hd720', 'large', 'medium', 'small', 'tiny'];
  let qualityGeneration = 0, qualityTimer = null;

  function setMaxQuality() {
    const player = getPlayer();
    if (!player || typeof player.getAvailableQualityLevels !== 'function') return false;
    let levels;
    try { levels = player.getAvailableQualityLevels().filter(q => q && q !== 'auto'); }
    catch (_) { return false; }
    if (!levels.length) return false;
    const best = QUALITY_ORDER.find(q => levels.includes(q)) || levels[0];
    try {
      player.setPlaybackQualityRange?.(best, best);
      player.setPlaybackQuality?.(best);
      return player.getPlaybackQuality?.() === best;
    } catch (_) { return false; }
  }

  function cancelQualityRetries() {
    qualityGeneration++;
    if (qualityTimer !== null) clearTimeout(qualityTimer);
    qualityTimer = null;
  }

  function restartQualityRetries(maxRetries = 12) {
    cancelQualityRetries();
    const generation = qualityGeneration;
    const attempt = (remaining) => {
      if (generation !== qualityGeneration || setMaxQuality() || remaining <= 0) return;
      qualityTimer = setTimeout(() => attempt(remaining - 1), 1000);
    };
    attempt(maxRetries);
  }

  // ── Mode cinéma ──────────────────────────────────────────────────
  // userDisabled : true si l'utilisateur a cliqué manuellement pour désactiver
  let cinemaUserDisabled = false, navigationRefreshTimer = null;

  function setCinemaMode() {
    if (cinemaUserDisabled || !location.pathname.startsWith('/watch')) return;
    const flexy = document.querySelector('ytd-watch-flexy');
    if (!flexy) return;
    if (!flexy.hasAttribute('theater')) getPlayer()?.querySelector('.ytp-size-button')?.click();
  }

  // Écoute le clic sur le bouton cinéma pour détecter une désactivation manuelle
  document.addEventListener('click', (e) => {
    if (!e.target?.closest?.('.ytp-size-button')) return;
    const flexy = document.querySelector('ytd-watch-flexy');
    if (!flexy) return;
    // Si le mode était actif et qu'on clique → l'utilisateur le désactive
    cinemaUserDisabled = flexy.hasAttribute('theater');
  }, true);

  // Réinitialise le flag à chaque nouvelle vidéo
  document.addEventListener('yt-navigate-finish', () => {
    cinemaUserDisabled = false;
    cancelQualityRetries();
    lastVolume = -1;
    scheduleRefresh(true);
    if (navigationRefreshTimer !== null) clearTimeout(navigationRefreshTimer);
    navigationRefreshTimer = setTimeout(() => {
      navigationRefreshTimer = null;
      scheduleRefresh(true);
    }, 800);
  });
  document.addEventListener('yt-player-updated', () => scheduleRefresh());
  document.addEventListener('yt-page-data-updated', () => scheduleRefresh());

  // ── Roulette ─────────────────────────────────────────────────────
  function isVideoSideZone(e, video) {
    const player = getPlayer();
    if (!player?.contains(e.target)) return false;
    const rect = video.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 &&
      e.clientY >= rect.top && e.clientY <= rect.bottom &&
      (e.clientX < rect.left || e.clientX > rect.right);
  }

  let wheelAccumulator = 0, wheelDirection = 0, wheelLastTime = 0;
  function getWheelDirection(e) {
    const direction = Math.sign(e.deltaY);
    if (!direction) return 0;
    const now = performance.now();
    if (direction !== wheelDirection || now - wheelLastTime > 250) wheelAccumulator = 0;
    wheelDirection = direction;
    wheelLastTime = now;

    const magnitude = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? Math.abs(e.deltaY) * 16 :
      e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? Math.abs(e.deltaY) * innerHeight : Math.abs(e.deltaY);
    if (magnitude >= 40) { wheelAccumulator = 0; return direction; }
    wheelAccumulator += magnitude;
    if (wheelAccumulator < 20) return 0;
    wheelAccumulator -= 20;
    return direction;
  }

  document.addEventListener('wheel', (e) => {
    if (location.pathname.startsWith('/shorts') || e.ctrlKey || e.metaKey || e.altKey) return;
    const player = getPlayer(), panel = getPanel(), video = getVideo();
    if (!player || !video || isPreview(e.target)) return;
    const onControls = panel?.parentElement?.contains(e.target) || badge?.contains(e.target) || video.contains(e.target);
    if (!onControls && !isVideoSideZone(e, video)) return;
    e.preventDefault();
    e.stopPropagation();
    const direction = getWheelDirection(e);
    if (direction) applyVolume((video.muted ? 0 : video.volume) + (direction < 0 ? 0.01 : -0.01));
  }, { passive: false, capture: true });

  // ── Overlay drag ─────────────────────────────────────────────────
  let overlay = null, overlayPanel = null, overlayCleanup = null;
  const SLOW_THRESHOLD = 1, SLOW_DIVISOR = 2;

  function destroyOverlay() {
    overlayCleanup?.();
    overlayCleanup = null;
    overlay?.remove();
    overlay = null;
    overlayPanel = null;
  }

  function createOverlay() {
    const panel = getPanel();
    if (!panel) return;
    const slider = panel.querySelector('.ytp-volume-slider-container,.ytp-volume-slider') || panel;
    if (overlay?.isConnected && overlayPanel === panel && overlay.parentElement === slider) return overlay;

    destroyOverlay();
    document.getElementById('yt-vol-overlay')?.remove();
    const element = document.createElement('div');
    element.id = 'yt-vol-overlay';
    const previousPosition = slider.style.position;
    const positionChanged = getComputedStyle(slider).position === 'static';
    if (positionChanged) slider.style.position = 'relative';
    element.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;cursor:pointer;z-index:999;background:transparent;touch-action:none';
    slider.appendChild(element);
    overlay = element;
    overlayPanel = panel;

    let dragging = false, pointerId = null, lastX = 0, lastT = 0, accumDelta = 0, sr = null;
    const finishDrag = () => {
      if (dragging && pointerId !== null) {
        try { element.releasePointerCapture?.(pointerId); } catch (_) {}
      }
      dragging = false;
      pointerId = null;
      accumDelta = 0;
      sr = null;
    };
    const onPointerDown = (e) => {
      if (e.button !== 0) return;
      sr = element.getBoundingClientRect();
      if (!sr.width) return;
      e.preventDefault();
      dragging = true;
      pointerId = e.pointerId;
      lastX = e.clientX;
      lastT = performance.now();
      accumDelta = 0;
      try { element.setPointerCapture?.(pointerId); } catch (_) {}
      applyVolume((e.clientX - sr.left) / sr.width);
    };
    const onPointerMove = (e) => {
      if (!dragging || e.pointerId !== pointerId || !sr || !element.isConnected) return;
      if (e.clientX < sr.left || e.clientX > sr.right) { lastX = e.clientX; lastT = performance.now(); return; }
      const now = performance.now(), dx = e.clientX - lastX, dt = now - lastT;
      if (!dx) return;
      const speed = Math.abs(dx) / (dt || 1);
      let vd;
      if (speed < SLOW_THRESHOLD) {
        accumDelta += (dx / sr.width) / SLOW_DIVISOR;
        const step = Math.trunc(accumDelta * 100) / 100;
        if (Math.abs(step) < 0.01) { lastX = e.clientX; lastT = now; return; }
        vd = step; accumDelta -= step;
      } else { vd = dx / sr.width; accumDelta = 0; }
      const video = getVideo();
      if (video) applyVolume((video.muted ? 0 : video.volume) + vd);
      lastX = e.clientX; lastT = now;
    };
    const onPointerUp = (e) => { if (pointerId === null || e.pointerId === pointerId) finishDrag(); };

    element.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('pointerup', onPointerUp);
    document.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('blur', finishDrag);
    overlayCleanup = () => {
      element.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerup', onPointerUp);
      document.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('blur', finishDrag);
      finishDrag();
      if (positionChanged && slider.isConnected && slider.style.position === 'relative') slider.style.position = previousPosition;
    };
    return element;
  }

  // ── Clavier ──────────────────────────────────────────────────────
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const ae = document.activeElement;
    if (ae?.matches?.('input,textarea,select,button,a[href],[contenteditable="true"],[role="button"],[role="textbox"],[role="slider"],[role="menuitem"]') || ae?.isContentEditable) return;
    const delta = e.key === 'ArrowUp' ? 0.01 : e.key === 'ArrowDown' ? -0.01 : 0;
    if (!delta) return;
    const player = getPlayer(), video = getVideo();
    if (!player || !video || isPreview(e.target)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    applyVolume((video.muted ? 0 : video.volume) + delta);
  }, true);

  // ── Shorts Remover (base.1.4 by Mr_Comand, MIT) ─────────────────
  (function () {
    const URL_SHORT   = /youtube\.com\/shorts(?:\/|[?#]|$)/;
    const URL_START   = /youtube\.com\/?$/;
    const URL_FEED    = /youtube\.com\/(feed(?!\/sub)|gaming)/;
    const URL_SUBS    = /youtube\.com\/feed\/subscriptions/;
    const URL_WATCH   = /youtube\.com\/watch/;
    const URL_SEARCH  = /youtube\.com\/results/;
    const URL_CHANNEL = /youtube\.com\/(?!feed|watch|short|playlist|podcasts|gaming|results).+/;
    const URL_CHSHORT = /^(https?:\/\/(?:www\.)?youtube\.com\/(?!feed|watch|short|playlist|podcasts|gaming|results).+)\/shorts\/?$/;

    const onScroll = (e) => {
      if (!URL_SHORT.test(location.href)) return;
      if (e.target?.closest?.('#comments,ytd-engagement-panel-section-list-renderer')) return;
      if (e.cancelable) e.preventDefault();
      location.href = 'https://www.youtube.com/';
    };
    window.addEventListener('scroll', onScroll);
    window.addEventListener('wheel', onScroll, { passive: false });

    const qs = (sel) => document.querySelectorAll(sel);
    const rm = (el)  => el.parentNode?.removeChild(el);
    const SHORT_CHILD_SELECTOR = 'a[href*="/shorts/"],[is-shorts],[is-reel-item-style-avatar-circle],ytd-reel-item-renderer,ytm-shorts-lockup-view-model,ytd-shorts-lockup-view-model';

    function removeShortShelves() {
      qs('ytd-reel-shelf-renderer').forEach(rm);
      qs('grid-shelf-view-model').forEach(el => {
        if (el.querySelector(SHORT_CHILD_SELECTOR)) rm(el);
      });
    }

    function removeShorts() {
      const url = location.href;
      qs('yt-chip-cloud-chip-renderer').forEach(el => { if (el.textContent.trim() === 'Shorts') el.style.display = 'none'; });
      if (URL_SHORT.test(url))   { location.href = 'https://www.youtube.com/'; return; }
      if (URL_START.test(url))   qs('[is-shorts],[is-reel-item-style-avatar-circle],ytd-reel-item-renderer').forEach(rm);
      if (URL_FEED.test(url))    { removeShortShelves(); qs('[is-shorts],[is-reel-item-style-avatar-circle],ytd-reel-item-renderer').forEach(rm); }
      if (URL_SUBS.test(url))    qs('[is-shorts],[is-reel-item-style-avatar-circle],ytd-reel-item-renderer').forEach(rm);
      if (URL_WATCH.test(url))   removeShortShelves();
      if (URL_CHANNEL.test(url)) {
        const m = URL_CHSHORT.exec(url); if (m) { location.href = m[1]; return; }
        removeShortShelves();
        qs('[is-shorts],[is-reel-item-style-avatar-circle],ytd-reel-item-renderer').forEach(rm);
      }
      if (URL_SEARCH.test(url))  { removeShortShelves(); qs('[is-shorts],[is-reel-item-style-avatar-circle],ytd-reel-item-renderer,ytd-video-renderer:has([href*="/shorts/"])').forEach(rm); }
    }

    let pending = false;
    const scheduleRemoval = () => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => { pending = false; removeShorts(); });
    };
    const obs = new MutationObserver((list) => {
      for (const m of list) {
        const t = m.target;
        const addedShorts = Array.from(m.addedNodes).some(node =>
          node.nodeType === Node.ELEMENT_NODE &&
          (node.matches?.(SHORT_CHILD_SELECTOR + ',ytd-reel-shelf-renderer,grid-shelf-view-model') ||
           node.querySelector?.(SHORT_CHILD_SELECTOR + ',ytd-reel-shelf-renderer,grid-shelf-view-model'))
        );
        if (addedShorts || t.id === 'page-manager' || t.id === 'primary' || t.tagName === 'YTD-VIDEO-RENDERER') {
          scheduleRemoval();
          break;
        }
      }
    });
    const root = document.body || document.documentElement;
    obs.observe(root, { childList: true, subtree: true });
    document.addEventListener('yt-navigate-finish', scheduleRemoval);
    removeShorts();
  })();

  // ── Init ─────────────────────────────────────────────────────────
  function bindVideo(video) {
    if (video === activeVideo) return false;
    activeVideo?.removeEventListener('volumechange', updateBadge);
    activeVideo = video || null;
    activeVideo?.addEventListener('volumechange', updateBadge);
    lastVolume = -1;
    return true;
  }

  function refreshPlayerState(force = false) {
    const player = getPlayer(), video = getVideo(), panel = getPanel();
    const playerChanged = player !== activePlayer;
    const panelChanged = panel !== activePanel;
    const videoChanged = video !== activeVideo;

    if (playerChanged || panelChanged) {
      destroyBadge();
      destroyOverlay();
    }
    if (videoChanged) bindVideo(video);
    activePlayer = player || null;
    activePanel = panel || null;

    if (!player || !video || !panel) {
      destroyBadge();
      destroyOverlay();
      if (playerChanged || videoChanged) cancelQualityRetries();
      return false;
    }
    createBadge();
    createOverlay();
    restorePreciseStoredVolume(video);
    updateBadge(force || playerChanged || panelChanged || videoChanged);

    if (force || playerChanged || panelChanged || videoChanged) {
      restartQualityRetries();
      setCinemaMode();
    }
    return true;
  }

  let refreshTimer = null, refreshForce = false;
  function scheduleRefresh(force = false, delay = 0) {
    refreshForce ||= force;
    if (refreshTimer !== null) {
      if (delay > 0) return;
      clearTimeout(refreshTimer);
    }
    refreshTimer = setTimeout(() => {
      const mustForce = refreshForce;
      refreshForce = false;
      refreshTimer = null;
      refreshPlayerState(mustForce);
    }, delay);
  }

  scheduleRefresh(true);
  const healthInterval = setInterval(() => refreshPlayerState(), 750);

  window.addEventListener('pagehide', (e) => {
    if (e.persisted) return;
    clearInterval(healthInterval);
    if (refreshTimer !== null) clearTimeout(refreshTimer);
    if (navigationRefreshTimer !== null) clearTimeout(navigationRefreshTimer);
    cancelQualityRetries();
    activeVideo?.removeEventListener('volumechange', updateBadge);
    destroyBadge();
    destroyOverlay();
  }, { once: true });

})();
