/* eslint-disable */
/**
 * 柏宝绘相册 · 热更新加载器（粘贴到「酒馆助手 → 脚本 → 全局脚本」里启用一次即可）
 *
 * 设计：
 * 1. 先用 IndexedDB 里的上一份好 bundle 秒开，掉线/被墙也能用；
 * 2. 后台解析最新 commit SHA（GitHub API，失败则用 ungh 镜像），按 SHA 从多 CDN
 *    拉 version.json 与 bundle，彻底绕开 jsDelivr 分支地址 12 小时的边缘缓存；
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
    var bust = '?t=' + Date.now();
    return [
      'https://fastly.jsdelivr.net/gh/' + OWNER + '/' + REPO + '@' + ref + '/' + path + bust,
      'https://gcore.jsdelivr.net/gh/' + OWNER + '/' + REPO + '@' + ref + '/' + path + bust,
      'https://testingcf.jsdelivr.net/gh/' + OWNER + '/' + REPO + '@' + ref + '/' + path + bust,
      'https://cdn.jsdelivr.net/gh/' + OWNER + '/' + REPO + '@' + ref + '/' + path + bust,
      'https://raw.githubusercontent.com/' + OWNER + '/' + REPO + '/' + ref + '/' + path + bust,
    ];
  }

  /**
   * CDN 新鲜度是这里最大的坑：raw.githubusercontent 的 Fastly 边缘会在 push 后几分钟内
   * 继续吐旧文件，jsDelivr 的 @main 也可能滞后。所以并行取「jsDelivr 组」和 raw，
   * 按 builtAt 选最新的一份，而不是谁先到用谁。
   */
  async function fetchVersionManifest(sha) {
    if (sha) return JSON.parse(await fetchRemote(VERSION_PATH, sha));

    var jsd = assetUrls(VERSION_PATH, null).slice(0, 4);
    var raw = assetUrls(VERSION_PATH, null)[4];
    var settled = await Promise.allSettled([
      firstFulfilled(
        jsd.map(function (u) {
          return fetchText(u, 6000);
        }),
      ),
      fetchText(raw, 6000),
    ]);
    var best = null;
    settled.forEach(function (s) {
      if (s.status !== 'fulfilled') return;
      try {
        var v = JSON.parse(s.value);
        if (v && typeof v.buildHash === 'string' && (!best || (v.builtAt || 0) > (best.builtAt || 0))) best = v;
      } catch (e) {}
    });
    if (!best) throw new Error('version.json 拉取失败');
    return best;
  }

  /** 按 hash 校验着下载 bundle：谁家先给出正确字节就用谁，避免下到 CDN 旧版。 */
  async function fetchBundle(sha, expectHash) {
    var urls = assetUrls(BUNDLE_PATH, sha);
    for (var round = 0; round < 2; round++) {
      for (var i = 0; i < urls.length; i++) {
        try {
          var code = await fetchText(urls[i], 8000);
          if (code && code.length > 1000 && buildHashOf(code) === expectHash) return code;
        } catch (e) {}
      }
      // 第二轮前催一下 jsDelivr 刷新（同 URL 加新时间戳已经能绕开浏览器缓存）
      if (round === 0) {
        try {
          await fetchText('https://purge.jsdelivr.net/gh/' + OWNER + '/' + REPO + '@' + BRANCH + '/' + BUNDLE_PATH, 3000);
        } catch (e) {}
        urls = assetUrls(BUNDLE_PATH, sha);
      }
    }
    throw new Error('远端 bundle 校验失败');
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
    for (var attempt = 0; attempt < 2; attempt++) {
      try {
        var text = await fetchText(
          'https://api.github.com/repos/' + OWNER + '/' + REPO + '/commits/' + BRANCH,
          8000,
        );
        var data = JSON.parse(text);
        if (data && typeof data.sha === 'string' && data.sha.length >= 7) return data.sha;
      } catch (e) {}
    }
    // GitHub API 在国内常被限流/拦截；ungh.cc 是带 CORS 的只读元数据镜像，
    // 只用来拿一个 commit sha，真正的内容仍然走 jsDelivr/raw 的 immutable 地址。
    // 用 /files/<branch> 的 meta.sha：/branches 那份缓存很旧（实测落后几十个 commit）。
    try {
      var filesText = await fetchText('https://ungh.cc/repos/' + OWNER + '/' + REPO + '/files/' + BRANCH, 5000);
      var filesData = JSON.parse(filesText);
      var headSha = filesData && filesData.meta && filesData.meta.sha;
      if (typeof headSha === 'string' && /^[0-9a-f]{7,40}$/i.test(headSha)) return headSha;
    } catch (e) {}
    try {
      var text2 = await fetchText('https://ungh.cc/repos/' + OWNER + '/' + REPO + '/branches', 4500);
      var data2 = JSON.parse(text2);
      var list = (data2 && data2.branches) || [];
      for (var i = 0; i < list.length; i++) {
        if (list[i] && list[i].name === BRANCH && list[i].commit && /^[0-9a-f]{7,40}$/i.test(list[i].commit.sha)) {
          return list[i].commit.sha;
        }
      }
    } catch (e) {}
    return null;
  }

  function compareVersion(a, b) {
    var pa = String(a || '').split('.').map(function (n) { return parseInt(n, 10) || 0; });
    var pb = String(b || '').split('.').map(function (n) { return parseInt(n, 10) || 0; });
    for (var i = 0; i < Math.max(pa.length, pb.length); i++) {
      var d = (pa[i] || 0) - (pb[i] || 0);
      if (d !== 0) return d > 0 ? 1 : -1;
    }
    return 0;
  }

  async function check(manual) {
    if (inFlight) return { checked: false, updated: false, message: '正在检查…' };
    inFlight = true;
    try {
      var sha = await resolveSha();
      var version = await fetchVersionManifest(sha);
      var remoteHash = String(version && version.buildHash ? version.buildHash : '').toLowerCase();
      var localHash = currentHashFromWindow() || String((await dbGet(KEY_HASH)) || '').toLowerCase();
      var remoteVersion = String((version && version.version) || '');
      var localVersion = String((host.STBaiBaiAlbum && host.STBaiBaiAlbum.version) || '');

      if (!remoteHash) throw new Error('version.json 缺少 buildHash');
      // 镜像的 commit 可能滞后（ungh/githack 都遇到过）。宁可暂不更新，也不能把用户降级回旧版。
      if (remoteVersion && localVersion && compareVersion(remoteVersion, localVersion) < 0) {
        if (manual) notify('info', '远端版本较旧，已忽略');
        return { checked: true, updated: false, message: '远端版本较旧，已忽略', build: localHash };
      }
      if (remoteHash === localHash || (host.STBaiBaiAlbum && host.STBaiBaiAlbum.build === remoteHash)) {
        if (manual) notify('info', '已是最新版本');
        return { checked: true, updated: false, message: '已是最新', build: localHash };
      }

      var code = await fetchBundle(sha, remoteHash);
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
      var cachedHash = buildHashOf(cached);
      // 全局脚本可能被重复执行；同一个 build 已经在跑就不再重挂一次。
      if (!(host.STBaiBaiAlbum && host.STBaiBaiAlbum.build === cachedHash)) {
        try {
          run(cached);
        } catch (e) {
          log('cached bundle failed', e);
        }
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
