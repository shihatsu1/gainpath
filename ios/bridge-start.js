// GainPath iOS Shell — bridge part 1 (injected at document start, main frame, page world)
(function () {
  'use strict';
  if (window.__GP_IOS_BRIDGE_START__) return;
  window.__GP_IOS_BRIDGE_START__ = true;
  window.GP_NATIVE = true;

  function handler(name) {
    try {
      const mh = window.webkit && window.webkit.messageHandlers;
      return mh && mh[name] && typeof mh[name].postMessage === 'function' ? mh[name] : null;
    } catch (e) {
      return null;
    }
  }

  function post(name, payload) {
    const h = handler(name);
    if (!h) return Promise.reject(new Error('bridge unavailable: ' + name));
    try {
      const res = h.postMessage(payload);
      return res && typeof res.then === 'function' ? res : Promise.resolve(res);
    } catch (e) {
      return Promise.reject(e);
    }
  }

  function makeAbortError(msg) {
    try {
      return new DOMException(msg || 'Share cancelled', 'AbortError');
    } catch (e) {
      const err = new Error(msg || 'Share cancelled');
      err.name = 'AbortError';
      return err;
    }
  }

  // 1. Standalone & Global Privacy Control (makes analyticsOn() false in js/boot.js)
  try {
    Object.defineProperty(navigator, 'standalone', {
      get: function () { return true; },
      configurable: true
    });
  } catch (e) {}

  try {
    Object.defineProperty(navigator, 'globalPrivacyControl', {
      get: function () { return true; },
      configurable: true
    });
  } catch (e) {}

  // Helper: Blob / File / ArrayBuffer -> base64 string (chunked to avoid stack overflow)
  function arrayBufferToBase64(buf) {
    const bytes = new Uint8Array(buf);
    const chunk = 0x8000;
    let bin = '';
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function blobToBase64(blob) {
    if (typeof blob.arrayBuffer === 'function') {
      return blob.arrayBuffer().then(arrayBufferToBase64);
    }
    return new Promise(function (resolve, reject) {
      try {
        const reader = new FileReader();
        reader.onload = function () {
          const res = reader.result;
          if (res instanceof ArrayBuffer) {
            resolve(arrayBufferToBase64(res));
          } else if (typeof res === 'string') {
            const idx = res.indexOf(',');
            resolve(idx >= 0 ? res.slice(idx + 1) : res);
          } else {
            reject(new Error('unreadable blob'));
          }
        };
        reader.onerror = function () { reject(reader.error || new Error('read failed')); };
        reader.readAsArrayBuffer(blob);
      } catch (e) {
        reject(e);
      }
    });
  }

  function parseDataURL(url) {
    const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(url);
    if (!m) return null;
    const type = m[1] || 'application/octet-stream';
    if (m[2]) {
      return { base64: m[3], type: type };
    }
    try {
      const decoded = decodeURIComponent(m[3]);
      return { base64: btoa(unescape(encodeURIComponent(decoded))), type: type };
    } catch (e) {
      return null;
    }
  }

  function sanitizeName(name, type) {
    const clean = String(name || '').replace(/[\/\\:*?"<>|\x00-\x1f]/g, '_').trim();
    if (clean) return clean;
    const extMap = {
      'application/json': '.json',
      'text/csv': '.csv',
      'application/pdf': '.pdf',
      'image/png': '.png',
      'image/jpeg': '.jpg',
      'text/plain': '.txt'
    };
    return 'gainpath-export' + (extMap[type] || '.bin');
  }

  // 2. navigator.canShare / navigator.share -> native UIActivityViewController
  function bridgeCanShare(data) {
    if (!data || typeof data !== 'object') return false;
    const hasFiles = Array.isArray(data.files) && data.files.length > 0;
    const hasText = typeof data.text === 'string' && data.text.length > 0;
    const hasTitle = typeof data.title === 'string' && data.title.length > 0;
    const hasUrl = typeof data.url === 'string' && data.url.length > 0;
    return hasFiles || hasText || hasTitle || hasUrl;
  }

  // Track native share errors so exportData()'s anchor fallback never counts as a backup
  // and never shows a duplicate share sheet or duplicate error message.
  let lastShareErrorAt = 0;

  function detectLang() {
    const raw = String(navigator.language || 'en').toLowerCase();
    return raw.startsWith('ja') ? 'ja' : raw.startsWith('ko') ? 'ko' : 'en';
  }

  const SHARE_ERR_MSG = {
    en: 'Could not share the file. Your data is still in GainPath.',
    ja: 'ファイルを共有できませんでした。データはGainPath内に残っています。',
    ko: '파일을 공유하지 못했습니다. 데이터는 GainPath에 그대로 남아 있습니다.'
  };

  function isBackupFilename(name) {
    return /^gainpath-backup.*\.json$/i.test(String(name || ''));
  }

  function snapshotExportState() {
    let lastExport = null;
    let hasLastExport = false;
    try {
      lastExport = localStorage.getItem('gp_last_export');
      hasLastExport = true;
    } catch (e) {}
    let expLen = undefined;
    try {
      if (typeof CFG !== 'undefined' && CFG) expLen = CFG.exportedAtHistoryLen;
    } catch (e) {}
    return { hasLastExport: hasLastExport, lastExport: lastExport, expLen: expLen };
  }

  function restoreExportState(snap) {
    if (!snap) return;
    if (snap.hasLastExport) {
      try {
        if (snap.lastExport === null) localStorage.removeItem('gp_last_export');
        else localStorage.setItem('gp_last_export', snap.lastExport);
      } catch (e) {}
    }
    try {
      if (typeof CFG !== 'undefined' && CFG) {
        if (snap.expLen === undefined) delete CFG.exportedAtHistoryLen;
        else CFG.exportedAtHistoryLen = snap.expLen;
        if (typeof saveCFG === 'function') saveCFG();
      }
    } catch (e) {}
    try {
      const st = document.getElementById('ex-st');
      if (st) st.textContent = '';
    } catch (e) {}
    try { if (typeof renderHomeBanners === 'function') renderHomeBanners(); } catch (e) {}
    try { if (typeof renderBackupStatus === 'function') renderBackupStatus(); } catch (e) {}
  }

  function showShareErrorOnce() {
    try {
      if (typeof window.alert === 'function') {
        window.alert(SHARE_ERR_MSG[detectLang()]);
      }
    } catch (e) {}
  }

  async function bridgeShare(data) {
    if (!bridgeCanShare(data)) {
      throw new TypeError('Nothing to share');
    }
    const filesOut = [];
    if (Array.isArray(data.files)) {
      for (let i = 0; i < data.files.length; i++) {
        const f = data.files[i];
        if (!f) continue;
        const type = f.type || 'application/octet-stream';
        const name = sanitizeName(f.name, type);
        const base64 = await blobToBase64(f);
        filesOut.push({ name: name, type: type, data: base64 });
      }
    }
    const payload = {
      title: typeof data.title === 'string' ? data.title : undefined,
      text: typeof data.text === 'string' ? data.text : undefined,
      url: typeof data.url === 'string' ? data.url : undefined,
      files: filesOut
    };
    let reply;
    try {
      reply = await post('gpShare', payload);
    } catch (err) {
      lastShareErrorAt = Date.now();
      showShareErrorOnce();
      throw err instanceof Error ? err : new Error(String(err));
    }
    if (reply && reply.cancelled) {
      throw makeAbortError('Share cancelled');
    }
    if (reply && reply.error) {
      lastShareErrorAt = Date.now();
      showShareErrorOnce();
      throw new Error(String(reply.error));
    }
    return undefined;
  }

  try {
    Object.defineProperty(navigator, 'canShare', {
      value: bridgeCanShare,
      configurable: true,
      writable: true
    });
  } catch (e) {}

  try {
    Object.defineProperty(navigator, 'share', {
      value: bridgeShare,
      configurable: true,
      writable: true
    });
  } catch (e) {}

  // 3. Blob registry & download interception (CSP forbids fetch(blob:))
  const blobRegistry = new Map();
  const origCreateObjectURL = URL.createObjectURL ? URL.createObjectURL.bind(URL) : null;
  const origRevokeObjectURL = URL.revokeObjectURL ? URL.revokeObjectURL.bind(URL) : null;
  const REVOKE_GRACE_MS = 10000;

  if (origCreateObjectURL) {
    URL.createObjectURL = function (obj) {
      const url = origCreateObjectURL(obj);
      try {
        if (obj && (obj instanceof Blob || (typeof File !== 'undefined' && obj instanceof File))) {
          blobRegistry.set(url, { blob: obj, timer: null });
        }
      } catch (e) {}
      return url;
    };
  }

  if (origRevokeObjectURL) {
    URL.revokeObjectURL = function (url) {
      try {
        const entry = blobRegistry.get(url);
        if (entry) {
          if (entry.timer) clearTimeout(entry.timer);
          entry.timer = setTimeout(function () {
            blobRegistry.delete(url);
            try { origRevokeObjectURL(url); } catch (e) {}
          }, REVOKE_GRACE_MS);
          return;
        }
      } catch (e) {}
      return origRevokeObjectURL(url);
    };
  }

  function handleAnchorShareResult(name, snap, promise) {
    const isBackup = isBackupFilename(name);
    promise.then(function (reply) {
      if (reply && reply.cancelled) {
        if (isBackup) restoreExportState(snap);
        return;
      }
      if (reply && reply.error) {
        if (isBackup) restoreExportState(snap);
        showShareErrorOnce();
      }
    }).catch(function () {
      if (isBackup) restoreExportState(snap);
      showShareErrorOnce();
    });
  }

  function shareFromAnchor(anchor) {
    if (!anchor || anchor.tagName !== 'A') return false;
    if (!anchor.hasAttribute || !anchor.hasAttribute('download')) return false;
    const href = anchor.getAttribute('href') || anchor.href || '';
    if (!href) return false;

    const dlName = anchor.getAttribute('download') || anchor.download || '';

    // If navigator.share just failed for a backup export, suppress the duplicate anchor share
    // and roll back gp_last_export / status after exportData() finishes its synchronous tail.
    if (isBackupFilename(dlName) && lastShareErrorAt && (Date.now() - lastShareErrorAt) < 2000) {
      const snap = snapshotExportState();
      setTimeout(function () { restoreExportState(snap); }, 0);
      return true;
    }

    if (href.indexOf('blob:') === 0) {
      const entry = blobRegistry.get(href);
      if (!entry || !entry.blob) return false;
      const blob = entry.blob;
      const type = blob.type || 'application/octet-stream';
      const name = sanitizeName(dlName || blob.name, type);
      const snap = isBackupFilename(name) ? snapshotExportState() : null;
      const p = blobToBase64(blob).then(function (base64) {
        return post('gpShare', {
          title: name,
          files: [{ name: name, type: type, data: base64 }]
        });
      });
      handleAnchorShareResult(name, snap, p);
      return true;
    }

    if (href.indexOf('data:') === 0) {
      const parsed = parseDataURL(href);
      if (!parsed) return false;
      const name = sanitizeName(dlName, parsed.type);
      const snap = isBackupFilename(name) ? snapshotExportState() : null;
      const p = post('gpShare', {
        title: name,
        files: [{ name: name, type: parsed.type, data: parsed.base64 }]
      });
      handleAnchorShareResult(name, snap, p);
      return true;
    }

    return false;
  }

  // Intercept a.click()
  try {
    const origAnchorClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      try {
        if (shareFromAnchor(this)) return;
      } catch (e) {}
      return origAnchorClick.apply(this, arguments);
    };
  } catch (e) {}

  // Intercept dispatchEvent(new MouseEvent('click')) on detached <a> (used by jsPDF)
  try {
    const origDispatchEvent = EventTarget.prototype.dispatchEvent;
    EventTarget.prototype.dispatchEvent = function (ev) {
      try {
        if (ev && ev.type === 'click' && this && this.tagName === 'A' && shareFromAnchor(this)) {
          return true;
        }
      } catch (e) {}
      return origDispatchEvent.apply(this, arguments);
    };
  } catch (e) {}

  // Intercept real user clicks on <a download>
  try {
    document.addEventListener('click', function (ev) {
      try {
        const el = ev.target && ev.target.closest ? ev.target.closest('a[download]') : null;
        if (el && shareFromAnchor(el)) {
          ev.preventDefault();
          ev.stopPropagation();
        }
      } catch (e) {}
    }, true);
  } catch (e) {}

  // 4. navigator.vibrate -> native haptics
  try {
    Object.defineProperty(navigator, 'vibrate', {
      value: function (pattern) {
        try {
          const p = Array.isArray(pattern) ? pattern : [Number(pattern) || 0];
          post('gpHaptics', { pattern: p }).catch(function () {});
          return true;
        } catch (e) {
          return false;
        }
      },
      configurable: true,
      writable: true
    });
  } catch (e) {}

  // 4b. navigator.wakeLock polyfill backed by UIApplication.isIdleTimerDisabled
  let activeSentinels = 0;

  function createSentinel() {
    let released = false;
    const listeners = {};
    const sentinel = {
      type: 'screen',
      onrelease: null,
      get released() { return released; },
      addEventListener: function (type, fn) {
        if (typeof fn !== 'function') return;
        if (!listeners[type]) listeners[type] = [];
        if (listeners[type].indexOf(fn) === -1) listeners[type].push(fn);
      },
      removeEventListener: function (type, fn) {
        if (!listeners[type]) return;
        const i = listeners[type].indexOf(fn);
        if (i >= 0) listeners[type].splice(i, 1);
      },
      dispatchEvent: function (ev) {
        const type = ev && ev.type;
        if (type === 'release' && typeof sentinel.onrelease === 'function') {
          try { sentinel.onrelease(ev); } catch (e) {}
        }
        const list = listeners[type];
        if (list) {
          list.slice().forEach(function (fn) {
            try { fn(ev); } catch (e) {}
          });
        }
        return true;
      },
      release: function () {
        if (released) return Promise.resolve();
        released = true;
        activeSentinels = Math.max(0, activeSentinels - 1);
        const p = activeSentinels === 0
          ? post('gpWakeLock', { enabled: false }).catch(function () {})
          : Promise.resolve();
        let ev;
        try { ev = new Event('release'); } catch (e) { ev = { type: 'release' }; }
        sentinel.dispatchEvent(ev);
        return p;
      }
    };
    return sentinel;
  }

  try {
    Object.defineProperty(navigator, 'wakeLock', {
      value: {
        request: function (type) {
          if (type && type !== 'screen') {
            return Promise.reject(new TypeError('Unsupported wake lock type: ' + type));
          }
          activeSentinels++;
          const sentinel = createSentinel();
          return post('gpWakeLock', { enabled: true })
            .catch(function () {})
            .then(function () { return sentinel; });
        }
      },
      configurable: true,
      writable: true
    });
  } catch (e) {}

  // Expose text-scale setter for iOS Dynamic Type (100%..200%).
  function applyTextScale(pct) {
    const n = Math.max(100, Math.min(200, Math.round(Number(pct) || 100)));
    try {
      const root = document.documentElement;
      if (root) {
        root.style.webkitTextSizeAdjust = n + '%';
        root.classList.toggle('gp-large-text', n >= 130);
        root.classList.toggle('gp-xl-text', n >= 170);
      }
    } catch (e) {}
  }

  try {
    Object.defineProperty(window, '__gpSetTextScale', {
      value: applyTextScale,
      configurable: true,
      enumerable: false
    });
  } catch (e) {}

  // Record initial presence of gp_cfg and gp_h before any app script runs
  // (startup code can save gp_h as [] before bridge-end.js inspects storage).
  let bootStorageState = null;
  try {
    bootStorageState = Object.freeze({
      hadCfg: localStorage.getItem('gp_cfg') !== null,
      hadH: localStorage.getItem('gp_h') !== null
    });
  } catch (e) {}
  try {
    Object.defineProperty(window, '__gpBootStorage', {
      value: bootStorageState,
      configurable: true,
      enumerable: false
    });
  } catch (e) {}

  // Expose helper for part 2 (kept non-enumerable)
  try {
    Object.defineProperty(window, '__gpBridgePost', {
      value: post,
      configurable: true,
      enumerable: false
    });
  } catch (e) {}
})();
