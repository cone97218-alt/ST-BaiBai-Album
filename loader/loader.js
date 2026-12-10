/* eslint-disable */
/**
 * 柏宝绘相册 · 热更新加载器（粘贴到「酒馆助手 → 脚本 → 全局脚本」里启用一次即可）
 *
 * 设计：
 * 1. 先用 IndexedDB 里的上一份好 bundle 秒开，掉线/被墙也能用；
 * 2. 后台用 GitHub Commits API 拿最新 SHA，再按 SHA 从多 CDN 拉 version.json 与 bundle，
 *    彻底绕开 jsDelivr 边缘缓存；
 * 3. 校验 bundle 首行 buildHash 与 version.json 完全一致，不一致拒绝执行；
 * 4. 新 bundle 成功运行后才写缓存，失败不覆盖上一份好代码。
 */
(function () {
  'use strict';

  var OWNER = 'cone97218-alt';
  var REPO = 'ST-BaiBai-Album';
  var BRANCH = 'main';
  var BUNDLE_PATH = 'dist/st-baibai-album.js';
  var VERSION_PATH = 'dist/version.json';
  var DB_NAME = 'st-baibai-album-loader';
  var STORE = 'cache';
  var KEY_CODE = 'bundle_code';
  var KEY_HASH = 'bundle_hash';

  var host = window.parent && window.parent !== window ? window.parent : window;

  function log() {
    try {
      console.log.apply(console, ['[柏宝绘相册 loader]'].concat([].slice.call(arguments)));
    } catch (e) {}
  }

  function withTimeout(promise, ms) {
    return new Promise(function (resolve, reject) {
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        reject(new Error('timeout'));
      }, ms);
      Promise.resolve(promise).then(
        function (v) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(v);
        },
        function (e) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(e);
        },
      );
    });
  }

  function fetchText(url, ms) {
    return withTimeout(
      fetch(url, { cache: 'no-store' }).then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.text();
      }),
      ms || 8000,
    );
  }

  function firstFulfilled(promises) {
    return new Promise(function (resolve, reject) {
      var pending = promises.length;
      var errors = [];
      if (!pending) return reject(new Error('empty'));
      promises.forEach(function (p, i) {
        Promise.resolve(p).then(resolve, function (err) {
          errors[i] = err;
          if (--pending === 0) reject(errors[0] || new Error('all failed'));
        });
      });
    });
  }

  function openDb() {
    return new Promise(function (resolve) {
      try {
        var req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = function () {
          if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
        };
        req.onsuccess = function () {
          resolve(req.result);
        };
        req.onerror = function () {
          resolve(null);
        };
      } catch (e) {
        resolve(null);
      }
    });
  }

  function dbGet(key) {
    return openDb().then(function (db) {
      return new Promise(function (resolve) {
        if (!db) return resolve(null);
        try {
          var t = db.transaction(STORE, 'readonly');
          var r = t.objectStore(STORE).get(key);
          r.onsuccess = function () {
            resolve(r.result == null ? null : r.result);
          };
          r.onerror = function () {
            resolve(null);
          };
        } catch (e) {
          resolve(null);
        }
      });
    });
  }

  function dbSet(key, value) {
    return openDb().then(function (db) {
      return new Promise(function (resolve) {
        if (!db) return resolve(false);
        try {
          var t = db.transaction(STORE, 'readwrite');
          t.objectStore(STORE).put(value, key);
          t.oncomplete = function () {
            resolve(true);
          };
          t.onerror = function () {
            resolve(false);
          };
        } catch (e) {
          resolve(false);
        }
      });
    });
  }

  function buildHashOf(code) {
    var head = String(code || '').slice(0, 260);
    var m = /ST-BaiBai-Album Bundle[^|]*\|\s*build\s+([0-9a-f]{6,40})/i.exec(head);
    return m ? m[1].toLowerCase() : '';
  }

  function assetUrls(path, sha) {
    var ref = sha || BRANCH;
    var bust = sha ? '' : '?t=' + Date.now();
    return [
      'https://fastly.jsdelivr.net/gh/' + OWNER + '/' + REPO + '@' + ref + '/' + path + bust,
      'https://gcore.jsdelivr.net/gh/' + OWNER + '/' + REPO + '@' + ref + '/' + path + bust,
      'https://testingcf.jsdelivr.net/gh/' + OWNER + '/' + REPO + '@' + ref + '/' + path + bust,
      'https://cdn.jsdelivr.net/gh/' + OWNER + '/' + REPO + '@' + ref + '/' + path + bust,
      'https://raw.githubusercontent.com/' + OWNER + '/' + REPO + '/' + ref + '/' + path + bust,
    ];
  }

  function fetchRemote(path, sha) {
    if (sha) {
      return firstFulfilled(
        assetUrls(path, sha).map(function (u) {
          return fetchText(u, 7000);
        }),
      );
    }
    return fetchText(
      'https://raw.githubusercontent.com/' + OWNER + '/' + REPO + '/' + BRANCH + '/' + path + '?t=' + Date.now(),
      5000,
    ).catch(function () {
      return firstFulfilled(
        assetUrls(path, null)
          .slice(0, 4)
          .map(function (u) {
            return fetchText(u, 7000);
          }),
      );
    });
  }

  var running = null;
  var inFlight = false;

  function run(code) {
    // 新 bundle 自己会 dispose 掉上一个实例，这里不需要先拆。
    new Function(code)();
  }

  function currentHashFromWindow() {
    try {
      return (host.STBaiBaiAlbum && host.STBaiBaiAlbum.build) || '';
    } catch (e) {
      return '';
    }
  }

  async function resolveSha() {
    try {
      var text = await fetchText(
        'https://api.github.com/repos/' + OWNER + '/' + REPO + '/commits/' + BRANCH,
        4500,
      );
      var data = JSON.parse(text);
      if (data && typeof data.sha === 'string' && data.sha.length >= 7) return data.sha;
    } catch (e) {}
    return null;
  }

  async function check(manual) {
    if (inFlight) return { checked: false, updated: false, message: '正在检查…' };
    inFlight = true;
    try {
      var sha = await resolveSha();
      var versionRaw = await fetchRemote(VERSION_PATH, sha);
      var version = JSON.parse(versionRaw);
      var remoteHash = String(version && version.buildHash ? version.buildHash : '').toLowerCase();
      var localHash = currentHashFromWindow() || String((await dbGet(KEY_HASH)) || '').toLowerCase();

      if (!remoteHash) throw new Error('version.json 缺少 buildHash');
      if (remoteHash === localHash) {
        if (manual) notify('info', '已是最新版本');
        return { checked: true, updated: false, message: '已是最新', build: localHash };
      }

      var code = await fetchRemote(BUNDLE_PATH, sha);
      if (!code || code.length < 1000) throw new Error('远端脚本为空');
      if (buildHashOf(code) !== remoteHash) throw new Error('远端脚本与版本号不匹配，已拒绝');

      run(code);
      await dbSet(KEY_CODE, code);
      await dbSet(KEY_HASH, remoteHash);
      notify('success', '相册已更新到 ' + remoteHash);
      return { checked: true, updated: true, message: '已更新', build: remoteHash };
    } catch (e) {
      if (manual) notify('warning', '检查更新失败：' + (e && e.message ? e.message : e));
      log('check failed', e);
      return { checked: true, updated: false, message: (e && e.message) || '检查更新失败' };
    } finally {
      inFlight = false;
    }
  }

  function notify(kind, message) {
    try {
      if (host.toastr && typeof host.toastr[kind] === 'function') {
        host.toastr[kind](message);
        return;
      }
    } catch (e) {}
    log(message);
  }

  async function boot() {
    var cached = await dbGet(KEY_CODE);
    if (cached) {
      try {
        run(cached);
      } catch (e) {
        log('cached bundle failed', e);
      }
    }
    // 给首屏一点时间，再静默检查更新。
    setTimeout(function () {
      check(false);
    }, cached ? 2500 : 600);
  }

  host.STBaiBaiAlbumLoader = {
    check: check,
    boot: boot,
    version: '1.0.0',
  };

  boot();
})();
