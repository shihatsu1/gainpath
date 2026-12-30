// GainPath iOS Shell — bridge part 2 (injected at document end, main frame, page world)
(function () {
  'use strict';
  if (window.__GP_IOS_BRIDGE_END__) return;
  window.__GP_IOS_BRIDGE_END__ = true;

  function post(name, payload) {
    if (typeof window.__gpBridgePost === 'function') {
      return window.__gpBridgePost(name, payload);
    }
    try {
      const mh = window.webkit && window.webkit.messageHandlers;
      const h = mh && mh[name];
      if (!h || typeof h.postMessage !== 'function') {
        return Promise.reject(new Error('bridge unavailable: ' + name));
      }
      const res = h.postMessage(payload);
      return res && typeof res.then === 'function' ? res : Promise.resolve(res);
    } catch (e) {
      return Promise.reject(e);
    }
  }

  try {
    Object.defineProperty(window, 'gpHealthPost', {
      value: function (payload) {
        return post('gpHealth', payload);
      },
      configurable: true,
      enumerable: false
    });
  } catch (e) {}

  function safeGet(fn, fallback) {
    try { return fn(); } catch (e) { return fallback; }
  }

  function detectLang() {
    const raw = String(navigator.language || 'en').toLowerCase();
    return raw.startsWith('ja') ? 'ja' : raw.startsWith('ko') ? 'ko' : 'en';
  }

  // 5. Rest notification sync (with one-time in-page explanation before iOS asks)
  let lastRestEndSent = null;
  let notifPromptChecked = false;

  const NOTIF_PROMPT_COPY = {
    en: {
      text: 'Allow notifications to get an alert when your rest timer finishes while the app is in the background?',
      allow: 'Allow',
      later: 'Not now'
    },
    ja: {
      text: 'アプリがバックグラウンドにあるときに休憩タイマー終了の通知を受け取るため、通知を許可しますか？',
      allow: '許可する',
      later: '今はしない'
    },
    ko: {
      text: '앱이 백그라운드에 있을 때 휴식 타이머가 끝나면 알림을 받을 수 있도록 알림을 허용할까요?',
      allow: '허용',
      later: '나중에'
    }
  };

  function getNotifCopy() {
    const lang = detectLang();
    const fb = NOTIF_PROMPT_COPY[lang] || NOTIF_PROMPT_COPY.en;
    return {
      text: safeGet(function () { return typeof t === 'function' ? t('rest_notif_prompt_text') : fb.text; }, fb.text),
      allow: safeGet(function () { return typeof t === 'function' ? t('rest_notif_allow') : fb.allow; }, fb.allow),
      later: safeGet(function () { return typeof t === 'function' ? t('rest_notif_not_now') : fb.later; }, fb.later)
    };
  }

  function showNotifPrePrompt(target, title, body, sound) {
    try {
      if (document.getElementById('gp-ios-notif-prompt')) return;
      const copy = getNotifCopy();
      const bar = document.createElement('div');
      bar.id = 'gp-ios-notif-prompt';
      bar.setAttribute('role', 'region');
      bar.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(env(safe-area-inset-bottom,0px) + 84px);z-index:9998;background:#141F1A;color:#F0EFE8;border:1px solid #22332A;border-radius:12px;padding:12px 14px;font-size:13px;line-height:1.45;display:flex;flex-direction:column;gap:10px;box-shadow:0 8px 24px rgba(0,0,0,.45)';
      const msg = document.createElement('div');
      msg.textContent = copy.text;
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';
      const later = document.createElement('button');
      later.type = 'button';
      later.textContent = copy.later;
      later.style.cssText = 'min-height:44px;min-width:44px;padding:8px 14px;border-radius:8px;background:transparent;color:#8FA39A;border:1px solid #22332A;font-size:13px;font-weight:600';
      later.onclick = function () {
        try { localStorage.setItem('gp_ios_notif_asked', '1'); } catch (e) {}
        if (bar.parentNode) bar.parentNode.removeChild(bar);
      };
      const allow = document.createElement('button');
      allow.type = 'button';
      allow.textContent = copy.allow;
      allow.style.cssText = 'min-height:44px;min-width:44px;padding:8px 14px;border-radius:8px;background:#C6F24E;color:#0C1512;border:0;font-size:13px;font-weight:700';
      allow.onclick = function () {
        try { localStorage.setItem('gp_ios_notif_asked', '1'); } catch (e) {}
        if (bar.parentNode) bar.parentNode.removeChild(bar);
        post('gpNotify', { action: 'requestPermission' }).then(function (reply) {
          if (!reply || !reply.granted) return;
          const curSound = !!safeGet(function () {
            return typeof CFG !== 'undefined' && CFG ? CFG.restSound : false;
          }, false);
          const currentRest = currentFutureRestEnd();
          if (currentRest !== null && (lastRestEndSent === null || currentRest >= lastRestEndSent)) {
            lastRestEndSent = currentRest;
            const curTitle = safeGet(function () {
              return typeof t === 'function' ? t('rest_notification_title') : 'Rest over, back to work';
            }, 'Rest over, back to work');
            const curBody = safeGet(function () {
              return typeof t === 'function' ? t('rest_notification_body') : 'Your rest timer is done.';
            }, 'Your rest timer is done.');
            post('gpNotify', { action: 'schedule', at: currentRest, title: curTitle, body: curBody, sound: curSound }).catch(function () {});
          }
          const currentHold = currentFutureHoldEnd();
          if (currentHold !== null && (lastHoldEndSent === null || currentHold >= lastHoldEndSent)) {
            lastHoldEndSent = currentHold;
            const holdTitle = safeGet(function () {
              return typeof t === 'function' ? t('hold_notification_title') : 'Hold finished';
            }, 'Hold finished');
            const holdBody = safeGet(function () {
              return typeof t === 'function' ? t('hold_notification_body') : 'Your timed hold is done.';
            }, 'Your timed hold is done.');
            post('gpNotify', { action: 'scheduleHold', at: currentHold, title: holdTitle, body: holdBody, sound: curSound }).catch(function () {});
          }
        }).catch(function () {});
      };
      row.appendChild(later);
      row.appendChild(allow);
      bar.appendChild(msg);
      bar.appendChild(row);
      if (document.body) document.body.appendChild(bar);
    } catch (e) {}
  }

  function maybePromptNotif(target, title, body, sound, kind) {
    if (notifPromptChecked) return;
    notifPromptChecked = true;
    try {
      if (localStorage.getItem('gp_ios_notif_asked') === '1') return;
    } catch (e) { return; }
    post('gpNotify', { action: 'status' }).then(function (reply) {
      const stillCurrent = kind === 'hold' ? (lastHoldEndSent === target) : (lastRestEndSent === target);
      if (reply && reply.status === 'notDetermined' && stillCurrent) {
        showNotifPrePrompt(target, title, body, sound);
      }
    }).catch(function () {});
  }

  function isWoPaused() {
    return !!safeGet(function () { return typeof ST !== 'undefined' && ST && ST.paused; }, false);
  }

  function currentFutureHoldEnd() {
    if (isWoPaused()) return null;
    if (safeGet(function () { return typeof HOLD_PAUSED !== 'undefined' && HOLD_PAUSED; }, false)) return null;
    const start = safeGet(function () { return typeof HOLD_START === 'number' ? HOLD_START : null; }, null);
    const target = safeGet(function () { return typeof HOLD_TARGET === 'number' ? HOLD_TARGET : null; }, null);
    const heldMs = safeGet(function () { return (typeof HOLD_HELD_MS === 'number' && isFinite(HOLD_HELD_MS) && HOLD_HELD_MS > 0) ? HOLD_HELD_MS : 0; }, 0);
    if (start === null || target === null || !isFinite(start) || !isFinite(target) || target <= 0) return null;
    const end = start + Math.max(0, target * 1000 - heldMs);
    return end > Date.now() ? Math.round(end) : null;
  }

  function predictedHoldRestEnd(holdEnd) {
    if (holdEnd === null) return null;
    return safeGet(function () {
      if (typeof ST === 'undefined' || !ST || !Array.isArray(ST.sd)) return null;
      if (typeof CFG === 'undefined' || !CFG || !(CFG.prefRest > 0)) return null;
      const itemU = typeof HOLD_ITEM_U === 'string' ? HOLD_ITEM_U : null;
      const setU = typeof HOLD_SET_U === 'string' ? HOLD_SET_U : null;
      const pi = itemU ? ST.sd.findIndex(function (it) { return it && it.u === itemU; }) : ST.exi;
      const item = pi >= 0 ? ST.sd[pi] : null;
      const s = item && Array.isArray(item.sets) ? (setU ? item.sets.find(function (x) { return x && x.u === setU; }) : item.sets[typeof HOLD_IDX === 'number' ? HOLD_IDX : -1]) : null;
      if (!item || !s || s.done) return null;
      if (typeof woGroup === 'function') {
        const grp = woGroup(pi);
        if (grp && grp.size > 1) {
          for (let k = pi + 1; k <= grp.end; k++) {
            if (s.t === 'w' ? (typeof hasWarmupLeft === 'function' && hasWarmupLeft(ST.sd[k])) : (typeof hasWorkLeft === 'function' && hasWorkLeft(ST.sd[k]))) {
              return null;
            }
          }
        }
      }
      const restSecs = s.t === 'w' ? Math.round(CFG.prefRest * 0.67) : CFG.prefRest;
      if (!(restSecs > 0)) return null;
      const end = holdEnd + restSecs * 1000;
      return end > Date.now() ? Math.round(end) : null;
    }, null);
  }

  function currentFutureRestEnd() {
    if (isWoPaused()) return null;
    const restEnd = safeGet(function () { return (typeof ST !== 'undefined' && ST) ? ST.restEnd : null; }, null);
    if (typeof restEnd === 'number' && isFinite(restEnd) && restEnd > Date.now()) return Math.round(restEnd);
    return predictedHoldRestEnd(currentFutureHoldEnd());
  }

  let lastHoldEndSent = null;

  function syncHoldNotification() {
    try {
      const target = currentFutureHoldEnd();
      if (target === lastHoldEndSent) return;
      lastHoldEndSent = target;

      if (target !== null) {
        const title = safeGet(function () {
          return typeof t === 'function' ? t('hold_notification_title') : 'Hold finished';
        }, 'Hold finished');
        const body = safeGet(function () {
          return typeof t === 'function' ? t('hold_notification_body') : 'Your timed hold is done.';
        }, 'Your timed hold is done.');
        const sound = !!safeGet(function () {
          return typeof CFG !== 'undefined' && CFG ? CFG.restSound : false;
        }, false);
        post('gpNotify', { action: 'scheduleHold', at: target, title: title, body: body, sound: sound }).catch(function () {});
        maybePromptNotif(target, title, body, sound, 'hold');
      } else {
        post('gpNotify', { action: 'cancelHold' }).catch(function () {});
      }
    } catch (e) {}
  }

  function syncRestNotification() {
    try {
      const target = currentFutureRestEnd();
      if (target === lastRestEndSent) return;
      lastRestEndSent = target;

      if (target !== null) {
        const title = safeGet(function () {
          return typeof t === 'function' ? t('rest_notification_title') : 'Rest over, back to work';
        }, 'Rest over, back to work');
        const body = safeGet(function () {
          return typeof t === 'function' ? t('rest_notification_body') : 'Your rest timer is done.';
        }, 'Your rest timer is done.');
        const sound = !!safeGet(function () {
          return typeof CFG !== 'undefined' && CFG ? CFG.restSound : false;
        }, false);
        post('gpNotify', { action: 'schedule', at: target, title: title, body: body, sound: sound }).catch(function () {});
        maybePromptNotif(target, title, body, sound);
      } else {
        post('gpNotify', { action: 'cancel' }).catch(function () {});
      }
    } catch (e) {}
  }

  ['saveInProgress', 'clearInProgress', 'ss', 'clearHoldTimer', 'startHoldTimerInterval', 'applyWoPause', 'applyWoResume', 'completeRunningHold', 'pauseRunningHold', 'resumeRunningHold', 'resetRunningHold'].forEach(function (fnName) {
    try {
      const orig = window[fnName];
      if (typeof orig === 'function') {
        window[fnName] = function () {
          const res = orig.apply(this, arguments);
          syncRestNotification();
          syncHoldNotification();
          return res;
        };
      }
    } catch (e) {}
  });

  // 6. Automatic backup (debounced 1.5s after saveOK('data'|'cfg') when CFG.setup is true,
  //    plus on visibility hidden, with retry backoff: 5 s, 30 s, 2 min)
  const RETRY_DELAYS_MS = [5000, 30000, 120000];
  const BACKUP_FAIL_NOTICE = {
    en: 'Automatic backup could not save. Please back up in Settings.',
    ja: '自動バックアップを保存できませんでした。設定からバックアップしてください。',
    ko: '자동 백업을 저장하지 못했습니다. 설정에서 백업해 주세요.'
  };

  let backupTimer = null;
  let retryTimer = null;
  let backupDirty = false;
  // True until the launch check has compared the data with the last native backup: a save in the
  // first moments may hold older data, so it must keep the previous backup as a copy.
  let backupKeepPrevious = true;
  let backupInFlight = false;
  let backupVersion = 0;
  let backupFailures = 0;
  let backupNoticeShown = false;
  let resetSucceeded = false;
  let inResetApp = false;

  function showBackupFailNoticeOnce() {
    if (backupNoticeShown) return;
    backupNoticeShown = true;
    try {
      if (document.getElementById('gp-ios-bk-notice')) return;
      const bar = document.createElement('div');
      bar.id = 'gp-ios-bk-notice';
      bar.setAttribute('role', 'status');
      bar.style.cssText = 'position:fixed;left:12px;right:12px;bottom:84px;z-index:9999;background:#2a1f16;color:#f5c27b;border:1px solid #6a4c23;border-radius:10px;padding:10px 12px;font-size:13px;line-height:1.4;display:flex;align-items:center;gap:10px;box-shadow:0 6px 20px rgba(0,0,0,.45)';
      const text = document.createElement('span');
      text.style.flex = '1';
      text.textContent = BACKUP_FAIL_NOTICE[detectLang()];
      const close = document.createElement('button');
      close.type = 'button';
      close.textContent = 'OK';
      close.style.cssText = 'background:transparent;color:#f5c27b;border:1px solid #6a4c23;border-radius:6px;padding:4px 10px;font-size:12px;font-weight:600';
      close.onclick = function () { if (bar.parentNode) bar.parentNode.removeChild(bar); };
      bar.appendChild(text);
      bar.appendChild(close);
      if (document.body) document.body.appendChild(bar);
    } catch (e) {}
  }

  function clearBackupFailNotice() {
    try {
      const bar = document.getElementById('gp-ios-bk-notice');
      if (bar && bar.parentNode) bar.parentNode.removeChild(bar);
    } catch (e) {}
  }

  function cancelPendingBackup() {
    if (backupTimer) {
      clearTimeout(backupTimer);
      backupTimer = null;
    }
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    backupDirty = false;
    backupKeepPrevious = false;
  }

  function scheduleRetry() {
    if (resetSucceeded || inResetApp) return;
    if (retryTimer) clearTimeout(retryTimer);
    const idx = Math.min(Math.max(0, backupFailures - 1), RETRY_DELAYS_MS.length - 1);
    const delay = RETRY_DELAYS_MS[idx];
    retryTimer = setTimeout(function () {
      retryTimer = null;
      if (backupDirty && !resetSucceeded && !inResetApp) {
        flushAutoBackup();
      }
    }, delay);
  }

  function flushAutoBackup(opts) {
    if (resetSucceeded || inResetApp) return;
    if (backupTimer) {
      clearTimeout(backupTimer);
      backupTimer = null;
    }
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    const isSetup = safeGet(function () { return typeof CFG !== 'undefined' && CFG && CFG.setup === true; }, false);
    if (!isSetup || typeof backupPayload !== 'function') return;

    let json;
    let workouts = 0;
    try {
      const payload = backupPayload();
      json = JSON.stringify(payload);
      workouts = Array.isArray(payload && payload.history) ? payload.history.length : 0;
    } catch (e) {
      return;
    }

    if (opts && opts.keepPrevious) backupKeepPrevious = true;
    const useKeepPrevious = backupKeepPrevious;
    const myVersion = backupVersion;
    backupDirty = true;
    backupInFlight = true;

    const msg = { action: 'save', json: json, workouts: workouts };
    if (useKeepPrevious) msg.keepPrevious = true;

    post('gpBackup', msg)
      .then(function (reply) {
        backupInFlight = false;
        if (reply && reply.ok === true) {
          backupFailures = 0;
          backupKeepPrevious = false;
          clearBackupFailNotice();
          if (myVersion === backupVersion) {
            backupDirty = false;
          } else if (!resetSucceeded && !inResetApp) {
            scheduleAutoBackup();
          }
        } else {
          backupDirty = true;
          backupFailures++;
          if (backupFailures >= 3) showBackupFailNoticeOnce();
          scheduleRetry();
        }
      })
      .catch(function () {
        backupInFlight = false;
        backupDirty = true;
        backupFailures++;
        if (backupFailures >= 3) showBackupFailNoticeOnce();
        scheduleRetry();
      });
  }

  function scheduleAutoBackup() {
    if (resetSucceeded || inResetApp) return;
    const isSetup = safeGet(function () { return typeof CFG !== 'undefined' && CFG && CFG.setup === true; }, false);
    if (!isSetup) return;
    backupVersion++;
    backupDirty = true;
    if (backupTimer) clearTimeout(backupTimer);
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    backupTimer = setTimeout(flushAutoBackup, 1500);
  }

  try {
    const origSaveOK = window.saveOK;
    if (typeof origSaveOK === 'function') {
      window.saveOK = function (group) {
        const res = origSaveOK.apply(this, arguments);
        if (group === 'data' || group === 'cfg') {
          scheduleAutoBackup();
        }
        return res;
      };
    }
  } catch (e) {}

  try {
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden' && backupDirty && !resetSucceeded && !inResetApp) {
        flushAutoBackup();
      }
    });
  } catch (e) {}

  // Block app user-data saves and IndexedDB mirror writes while a reset is in flight or has succeeded.
  ['saveCFG', 'saveData', 'saveInProgress', 'idbMirror', 'idbMirrorDelete'].forEach(function (fnName) {
    try {
      const orig = window[fnName];
      if (typeof orig === 'function') {
        window[fnName] = function () {
          if (inResetApp || resetSucceeded) {
            return (fnName === 'saveCFG' || fnName === 'saveData') ? false : undefined;
          }
          return orig.apply(this, arguments);
        };
      }
    } catch (e) {}
  });

  // A photo still being imported must not be stored after Reset has cleared the photos.
  try {
    const origPhTx = window.phTx;
    if (typeof origPhTx === 'function') {
      window.phTx = function (stores, mode) {
        if (mode === 'readwrite' && (inResetApp || resetSucceeded)) return Promise.reject(new Error('reset'));
        return origPhTx.apply(this, arguments);
      };
    }
  } catch (e) {}

  // 8. Reset hook: await confirmed native erase BEFORE clearing localStorage or reloading.
  const RESETTING_MSG = {
    en: 'Resetting GainPath…',
    ja: 'GainPathをリセット中…',
    ko: 'GainPath 초기화 중…'
  };
  const RESET_INCOMPLETE_MSG = {
    en: 'The reset did not finish. Progress photos may already be gone. Your training data is still on this device — try Reset again.',
    ja: 'リセットが完了しませんでした。プログレス写真はすでに削除されている可能性があります。トレーニングデータはこの端末に残っています。もう一度リセットをお試しください。',
    ko: '초기화가 완료되지 않았습니다. 진행 사진은 이미 삭제되었을 수 있습니다. 운동 데이터는 이 기기에 남아 있습니다. 다시 초기화를 시도해 주세요.'
  };

  function showResetOverlay() {
    try {
      let ov = document.getElementById('gp-ios-reset-overlay');
      if (ov) return ov;
      ov = document.createElement('div');
      ov.id = 'gp-ios-reset-overlay';
      ov.setAttribute('role', 'status');
      ov.setAttribute('aria-live', 'polite');
      ov.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(12,21,18,.92);color:#F0EFE8;display:flex;align-items:center;justify-content:center;padding:24px;font-size:15px;font-weight:600;text-align:center;touch-action:none';
      ov.textContent = RESETTING_MSG[detectLang()];
      (document.body || document.documentElement).appendChild(ov);
      return ov;
    } catch (e) {
      return null;
    }
  }

  function hideResetOverlay() {
    try {
      const ov = document.getElementById('gp-ios-reset-overlay');
      if (ov && ov.parentNode) ov.parentNode.removeChild(ov);
    } catch (e) {}
  }

  try {
    const origResetApp = window.resetApp;
    if (typeof origResetApp === 'function') {
      window.resetApp = async function () {
        const ask = safeGet(function () { return typeof t === 'function' ? t('st_reset_confirm') : 'Reset all data?'; }, 'Reset all data?');
        if (!window.confirm(ask)) return;
        const say = function (m) {
          const el = typeof gid === 'function' ? gid('reset-st') : document.getElementById('reset-st');
          if (el) el.textContent = m;
        };
        say('');
        inResetApp = true;
        cancelPendingBackup();
        showResetOverlay();
        try {
          if (window.UPGRADE216) await window.UPGRADE216.catch(function () {});
          if (typeof idbErase === 'function' && !(await idbErase())) {
            say(typeof t === 'function' ? t('reset_failed') : 'Reset failed.');
            return;
          }
          if (typeof photoClear === 'function') {
            const ph = await photoClear();
            if (!ph || !ph.ok) {
              const key = ph && ph.reason === 'blocked' ? 'reset_blocked' : 'reset_partial';
              say(typeof t === 'function' ? t(key) : 'Reset incomplete.');
              return;
            }
          }
          cancelPendingBackup();
          let nativeRes = null;
          let timerId = null;
          try {
            nativeRes = await Promise.race([
              post('gpReset', { action: 'eraseAll' }),
              new Promise(function (resolve) {
                timerId = setTimeout(function () { resolve({ ok: false, timeout: true }); }, 5000);
              })
            ]);
          } catch (e) {
            nativeRes = { ok: false };
          } finally {
            if (timerId) clearTimeout(timerId);
          }
          if (!nativeRes || nativeRes.ok !== true) {
            say(RESET_INCOMPLETE_MSG[detectLang()]);
            return;
          }
          resetSucceeded = true;
          cancelPendingBackup();
          localStorage.clear();
          try {
            location.reload();
          } catch (e) {
            hideResetOverlay();
            throw e;
          }
        } finally {
          inResetApp = false;
          if (!resetSucceeded) hideResetOverlay();
        }
      };
    }
  } catch (e) {}

  // Safety net if anything else calls localStorage.clear() while inResetApp is active.
  try {
    const origClear = Storage.prototype.clear;
    Storage.prototype.clear = function () {
      const isLocal = this === window.localStorage;
      const res = origClear.apply(this, arguments);
      if (isLocal && inResetApp && !resetSucceeded) {
        resetSucceeded = true;
        cancelPendingBackup();
        post('gpReset', { action: 'eraseAll' }).catch(function () {});
      }
      return res;
    };
  } catch (e) {}

  // 7. Recovery offer (runs after idbRecover() / UPGRADE216 has had its turn)
  const RECOVERY_MSG = {
    en: 'GainPath found an automatic backup from {d} with {n} workout(s) on this iPhone. Restore it now?',
    ja: 'このiPhoneに{d}の自動バックアップ（{n}件のワークアウト）が見つかりました。今すぐ復元しますか？',
    ko: '이 iPhone에서 {d} 자동 백업(운동 기록 {n}개)을 찾았습니다. 지금 복원할까요?'
  };
  const RECOVERY_MSG_NODATE = {
    en: 'GainPath found an automatic backup with {n} workout(s) on this iPhone. Restore it now?',
    ja: 'このiPhoneに自動バックアップ（{n}件のワークアウト）が見つかりました。今すぐ復元しますか？',
    ko: '이 iPhone에서 운동 기록 {n}개가 포함된 자동 백업을 찾았습니다. 지금 복원할까요?'
  };
  const RECOVERY_MSG_CFG = {
    en: 'GainPath found an automatic backup on this iPhone. Restore it now?',
    ja: 'このiPhoneに自動バックアップが見つかりました。今すぐ復元しますか？',
    ko: '이 iPhone에서 자동 백업을 찾았습니다. 지금 복원할까요?'
  };
  const RECOVERY_FAIL_MSG = {
    en: 'The backup could not be restored and is still in the GainPath folder in Files.',
    ja: 'バックアップを復元できませんでした。バックアップは「ファイル」アプリのGainPathフォルダに残っています。',
    ko: '백업을 복원하지 못했습니다. 백업은 파일 앱의 GainPath 폴더에 그대로 남아 있습니다.'
  };

  const RECOVERY_CHOICE_TITLE = {
    en: 'Choose a backup to restore',
    ja: '復元するバックアップを選択',
    ko: '복원할 백업 선택'
  };
  const RECOVERY_CHOICE_DESC = {
    en: 'GainPath found a newer backup and an older backup with more workouts on this iPhone.',
    ja: 'このiPhoneに、新しいバックアップとワークアウト件数が多い古いバックアップが見つかりました。',
    ko: '이 iPhone에서 더 최신 백업과 운동 기록이 더 많은 이전 백업을 찾았습니다.'
  };
  const RECOVERY_CHOICE_NEWEST = {
    en: 'Newest: {d} ({n} workout(s))',
    ja: '最新: {d}（{n}件のワークアウト）',
    ko: '최신: {d} (운동 기록 {n}개)'
  };
  const RECOVERY_CHOICE_LARGER = {
    en: 'More workouts: {d} ({n} workout(s))',
    ja: '件数が多い: {d}（{n}件のワークアウト）',
    ko: '기록 많음: {d} (운동 기록 {n}개)'
  };
  const RECOVERY_CHOICE_LATER = {
    en: 'Not now',
    ja: '今はしない',
    ko: '나중에'
  };

  function stableSortForCompare(val) {
    if (Array.isArray(val)) return val.map(stableSortForCompare);
    if (val && typeof val === 'object') {
      const out = {};
      Object.keys(val).sort().forEach(function (k) {
        out[k] = stableSortForCompare(val[k]);
      });
      return out;
    }
    return val;
  }

  function canonicalBackupString(payload) {
    if (!payload || typeof payload !== 'object') return '';
    return JSON.stringify(stableSortForCompare({
      cfg: payload.cfg || {},
      history: Array.isArray(payload.history) ? payload.history : [],
      prs: payload.prs || {},
      mw: payload.mw || {},
      bw: Array.isArray(payload.bw) ? payload.bw : [],
      version: payload.version || '2.0'
    }));
  }

  function hasNonEmptyLocalData() {
    const isSetup = safeGet(function () { return typeof CFG !== 'undefined' && CFG && CFG.setup === true; }, false);
    if (isSetup) return true;
    const hLen = safeGet(function () { return (typeof ST !== 'undefined' && ST && Array.isArray(ST.history)) ? ST.history.length : 0; }, 0);
    return hLen > 0;
  }

  async function ensureLaunchBackup() {
    if (resetSucceeded) return;
    if (recoveryNeededMode() || isRecoveryBlocked()) return;
    if (!hasNonEmptyLocalData() || typeof backupPayload !== 'function') return;

    let currentPayload;
    let currentCanon;
    try {
      currentPayload = backupPayload();
      currentCanon = canonicalBackupString(currentPayload);
    } catch (e) {
      return;
    }
    if (!currentCanon) return;

    let needsWrite = true;
    try {
      const latest = await post('gpBackup', { action: 'getLatest' });
      if (latest && typeof latest.json === 'string' && latest.json) {
        const parsedLatest = JSON.parse(latest.json);
        if (canonicalBackupString(parsedLatest) === currentCanon) {
          needsWrite = false;
          backupKeepPrevious = false;
        }
      }
    } catch (e) {
      needsWrite = true;
    }

    if (needsWrite && !recoveryNeededMode() && !isRecoveryBlocked() && !resetSucceeded && !inResetApp) {
      flushAutoBackup({ keepPrevious: true });
    }
  }

  function askRecoveryChoice(newestInfo, largerInfo) {
    return new Promise(function (resolve) {
      const lang = detectLang();
      const existing = document.getElementById('gp-ios-recovery-choice');
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

      const overlay = document.createElement('div');
      overlay.id = 'gp-ios-recovery-choice';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-labelledby', 'gp-ios-recovery-title');
      overlay.setAttribute('aria-describedby', 'gp-ios-recovery-desc');
      overlay.style.cssText = 'position:fixed;inset:0;z-index:10000;background:rgba(0,0,0,.72);display:flex;align-items:center;justify-content:center;padding:16px';

      const card = document.createElement('div');
      card.style.cssText = 'width:100%;max-width:360px;background:#141F1A;color:#F0EFE8;border:1px solid #22332A;border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:10px;box-shadow:0 12px 32px rgba(0,0,0,.55)';

      const title = document.createElement('div');
      title.style.cssText = 'font-size:16px;font-weight:700';
      title.id = 'gp-ios-recovery-title';
      title.textContent = RECOVERY_CHOICE_TITLE[lang];

      const desc = document.createElement('div');
      desc.style.cssText = 'font-size:13px;line-height:1.45;color:#8FA39A';
      desc.id = 'gp-ios-recovery-desc';
      desc.textContent = RECOVERY_CHOICE_DESC[lang];

      function done(choice) {
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        resolve(choice);
      }

      const btnNewest = document.createElement('button');
      btnNewest.type = 'button';
      btnNewest.dataset.choice = 'newest';
      btnNewest.style.cssText = 'min-height:44px;padding:10px 12px;border-radius:10px;border:0;background:#C6F24E;color:#0C1512;font-size:13px;font-weight:700;text-align:left';
      btnNewest.textContent = RECOVERY_CHOICE_NEWEST[lang]
        .replace('{d}', newestInfo.dateStr || '—')
        .replace('{n}', String(newestInfo.workouts));
      btnNewest.onclick = function () { done('newest'); };

      const btnLarger = document.createElement('button');
      btnLarger.type = 'button';
      btnLarger.dataset.choice = 'larger';
      btnLarger.style.cssText = 'min-height:44px;padding:10px 12px;border-radius:10px;border:1px solid #355043;background:#1B2B23;color:#F0EFE8;font-size:13px;font-weight:600;text-align:left';
      btnLarger.textContent = RECOVERY_CHOICE_LARGER[lang]
        .replace('{d}', largerInfo.dateStr || '—')
        .replace('{n}', String(largerInfo.workouts));
      btnLarger.onclick = function () { done('larger'); };

      const btnLater = document.createElement('button');
      btnLater.type = 'button';
      btnLater.dataset.choice = 'none';
      btnLater.style.cssText = 'min-height:44px;padding:10px 12px;border-radius:10px;border:1px solid #22332A;background:transparent;color:#8FA39A;font-size:13px;font-weight:600';
      btnLater.textContent = RECOVERY_CHOICE_LATER[lang];
      btnLater.onclick = function () { done('none'); };

      card.appendChild(title);
      card.appendChild(desc);
      card.appendChild(btnNewest);
      card.appendChild(btnLarger);
      card.appendChild(btnLater);
      overlay.appendChild(card);
      (document.body || document.documentElement).appendChild(overlay);
      btnNewest.focus();
    });
  }

  function pickRecoveryText(workouts, dateStr) {
    const lang = detectLang();
    if (workouts > 0) {
      if (dateStr) {
        return RECOVERY_MSG[lang].replace('{d}', dateStr).replace('{n}', String(workouts));
      }
      return RECOVERY_MSG_NODATE[lang].replace('{n}', String(workouts));
    }
    return RECOVERY_MSG_CFG[lang];
  }

  function hasStoredKey(key) {
    try { return localStorage.getItem(key) !== null; } catch (e) { return true; }
  }

  function isHistoryEmptyNow() {
    try {
      const raw = localStorage.getItem('gp_h');
      if (raw === null || raw === '') return true;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) && parsed.length === 0;
    } catch (e) {
      return false;
    }
  }

  function recoveryNeededMode() {
    // Do not offer when gp_h already exists (even if it is "[]"),
    // unless gp_h was missing at document start while gp_cfg existed
    // and history is still empty after startup.
    if (!hasStoredKey('gp_cfg')) return 'missing_cfg';
    // The mark is stored because the next launch finds gp_h as "[]": without it,
    // choosing "Later" once would end the offer for good. A logged workout clears it.
    const boot = window.__gpBootStorage;
    const lost = !hasStoredKey('gp_h') || !!(boot && boot.hadCfg && !boot.hadH);
    if (!isHistoryEmptyNow()) {
      try { localStorage.removeItem('gp_ios_hist_missing'); } catch (e) {}
      return null;
    }
    if (lost) { try { localStorage.setItem('gp_ios_hist_missing', '1'); } catch (e) {} }
    let marked = false;
    try { marked = localStorage.getItem('gp_ios_hist_missing') === '1'; } catch (e) {}
    return lost || marked ? 'missing_h' : null;
  }

  function isRecoveryBlocked() {
    const badCount = safeGet(function () {
      return (typeof LOAD_BAD !== 'undefined' && LOAD_BAD) ? Object.keys(LOAD_BAD).length : 0;
    }, 0);
    if (badCount > 0) return true;
    const stuck = safeGet(function () {
      return typeof RESTORE_STUCK !== 'undefined' && !!RESTORE_STUCK;
    }, false);
    if (stuck) return true;
    return false;
  }

  function markRecoveryAsked() {
    try { sessionStorage.setItem('gp_ios_recovery_asked', '1'); } catch (e) {}
  }

  async function maybeOfferRecovery() {
    let alreadyAsked = false;
    try {
      alreadyAsked = sessionStorage.getItem('gp_ios_recovery_asked') === '1';
    } catch (e) {}

    // Wait briefly for window.UPGRADE216 (which chains after idbInit() / idbRecover())
    for (let i = 0; i < 40; i++) {
      if (window.UPGRADE216) break;
      await new Promise(function (r) { setTimeout(r, 100); });
    }
    if (window.UPGRADE216 && typeof window.UPGRADE216.then === 'function') {
      try {
        await Promise.race([window.UPGRADE216, new Promise(function (r) { setTimeout(r, 4000); })]);
      } catch (e) {}
    }
    // Reconcile rest and hold notification state on relaunch
    syncRestNotification();
    syncHoldNotification();

    const mode = recoveryNeededMode();
    if (!mode || isRecoveryBlocked()) {
      await ensureLaunchBackup();
      return;
    }
    if (alreadyAsked) return;

    let backup;
    try {
      backup = await post('gpBackup', { action: 'getRecovery' });
    } catch (e) {
      return;
    }
    if (!backup || !backup.json || typeof backup.json !== 'string') return;
    const modeAfter = recoveryNeededMode();
    if (!modeAfter || isRecoveryBlocked()) return;

    let parsed;
    try {
      parsed = JSON.parse(backup.json);
    } catch (e) {
      return;
    }
    const workouts = Array.isArray(parsed && parsed.history) ? parsed.history.length : 0;
    const dateStr = typeof backup.date === 'string' && backup.date
      ? backup.date
      : (typeof parsed.exported === 'string' ? parsed.exported.slice(0, 10) : '');

    let largerParsed = null;
    let largerWorkouts = 0;
    let largerDateStr = '';
    if (backup.larger && typeof backup.larger.json === 'string' && backup.larger.json) {
      try {
        const lp = JSON.parse(backup.larger.json);
        const lw = Array.isArray(lp && lp.history) ? lp.history.length : 0;
        if (lw > workouts) {
          largerParsed = lp;
          largerWorkouts = lw;
          largerDateStr = typeof backup.larger.date === 'string' && backup.larger.date
            ? backup.larger.date
            : (typeof lp.exported === 'string' ? lp.exported.slice(0, 10) : '');
        }
      } catch (e) {
        largerParsed = null;
      }
    }

    if (modeAfter === 'missing_h' && workouts <= 0 && largerWorkouts <= 0) return;
    const hasData = workouts > 0 || !!(parsed && parsed.cfg && parsed.cfg.setup);
    if (!hasData && largerWorkouts <= 0) return;

    let chosenParsed = null;
    if (largerParsed) {
      const choice = await askRecoveryChoice(
        { workouts: workouts, dateStr: dateStr },
        { workouts: largerWorkouts, dateStr: largerDateStr }
      );
      if (choice === 'newest') chosenParsed = parsed;
      else if (choice === 'larger') chosenParsed = largerParsed;
    } else {
      let accepted = false;
      try {
        accepted = window.confirm(pickRecoveryText(workouts, dateStr));
      } catch (e) {
        accepted = false;
      }
      if (accepted) chosenParsed = parsed;
    }

    if (!chosenParsed) {
      markRecoveryAsked();
      return;
    }

    if (!recoveryNeededMode() || isRecoveryBlocked()) return;

    let restoreErr = '';
    const say = function (msg) { restoreErr = String(msg || ''); };
    let restored = false;

    try {
      const clean = typeof sanitizeImport === 'function' ? sanitizeImport(chosenParsed) : chosenParsed;
      const valid = typeof validateBackup === 'function' ? validateBackup(clean) : clean;
      if (typeof restoreVerified === 'function') {
        restored = !!restoreVerified(valid, say);
      } else if (typeof applyBackup === 'function') {
        const hasExisting = safeGet(function () {
          return typeof hasMeaningfulData === 'function' && hasMeaningfulData();
        }, false);
        if (hasExisting) {
          localStorage.setItem('gp_pre_restore', JSON.stringify(backupPayload()));
        }
        applyBackup(valid, hasExisting);
        if (typeof restoreDone === 'function') restoreDone('');
        restored = true;
      } else {
        throw new Error('restore unavailable');
      }
    } catch (e) {
      restoreErr = e && e.message ? e.message : 'restore failed';
      restored = false;
    }

    if (restored) {
      markRecoveryAsked();
    } else if (restoreErr) {
      // Failed restore: tell the user and allow asking again at the next launch.
      try { window.alert(RECOVERY_FAIL_MSG[detectLang()]); } catch (e) {}
    } else {
      // User declined inside restoreVerified's replace confirmation.
      markRecoveryAsked();
    }
  }

  // Reconcile rest notification on relaunch and kick off recovery check
  setTimeout(function () {
    syncRestNotification();
    maybeOfferRecovery();
  }, 50);
})();
