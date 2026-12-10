/* eslint-disable */
/**
 * 柏宝绘相册 · 热更新加载器 v1.1.0
 *
 * 这次修复的核心：
 * 1. 不再只信一个 commit SHA / 一个 CDN。并行读取 bootstrap、main、最新 SHA 的
 *    version.json，按「版本号最高、同版本取 builtAt 最新」选，避免 gcore 之类的
 *    镜像把 0.1.1 缓存当成最新版；
 * 2. 下载 bundle 时所有镜像并行校验 buildHash，谁先给出正确字节就用谁；
 * 3. 内置一个固定 commit 的 bootstrap（0.6.4），即使分支缓存全旧也能先救回来；
 * 4. 强制更新 / 修复入口：STBaiBaiAlbumLoader.forceUpdate() / repair()。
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
  var KEY_VERSION = 'bundle_version';
  var LOADER_VERSION = '1.1.0';
  var BOOTSTRAP_SHA = '07f0dfc6fb4efc3f67fcfa70582f7dfcb29369ca';
  var BOOTSTRAP_VERSION = '0.6.5';

  var host = window.parent && window.parent !== window ? window.parent : window;
  var state = { busy: false, last: null };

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
        function (value) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(value);
        },
        function (error) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(error);
        },
      );
    });
  }

  function fetchText(url, ms) {
    return withTimeout(
      fetch(url, { cache: 'no-store', credentials: 'omit' }).then(function (res) {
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
      promises.forEach(function (promise, index) {
        Promise.resolve(promise).then(resolve, function (error) {
          errors[index] = error;
          if (--pending === 0) reject(errors[0] || new Error('all failed'));
        });
      });
    });
  }

  function unique(list) {
    var seen = {};
    return list.filter(function (item) {
      if (!item || seen[item]) return false;
      seen[item] = true;
      return true;
    });
  }

  function compareVersion(a, b) {
    var pa = String(a || '0').split('.').map(function (part) {
      return parseInt(part, 10) || 0;
    });
    var pb = String(b || '0').split('.').map(function (part) {
      return parseInt(part, 10) || 0;
    });
    for (var i = 0; i < Math.max(pa.length, pb.length); i += 1) {
      var diff = (pa[i] || 0) - (pb[i] || 0);
      if (diff !== 0) return diff > 0 ? 1 : -1;
    }
    return 0;
  }

  function builtAtOf(manifest) {
    var value = manifest && manifest.builtAt ? Date.parse(manifest.builtAt) : 0;
    return Number.isFinite(value) ? value : 0;
  }

  function buildHashOf(code) {
    var head = String(code || '').slice(0, 360);
    var match = /ST-BaiBai-Album Bundle[^|]*\|\s*build\s+([0-9a-f]{6,40})/i.exec(head);
    return match ? match[1].toLowerCase() : '';
  }

  function versionOf(code) {
    var head = String(code || '').slice(0, 360);
    var match = /ST-BaiBai-Album Bundle[^|]*\|\s*build\s+[0-9a-f]{6,40}\s*\|\s*v([0-9.]+)/i.exec(head);
    if (match) return match[1];
    // 兼容旧 banner：从运行时常量里捞版本号（只读前 40KB，避免扫整份 bundle）。
    var body = String(code || '').slice(0, 40000);
    var fallback = /(?:VERSION|version)\s*[:=]\s*["'](\d+\.\d+\.\d+)["']/.exec(body);
    return fallback ? fallback[1] : '';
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
        req.onblocked = function () {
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
          var tx = db.transaction(STORE, 'readonly');
          var req = tx.objectStore(STORE).get(key);
          req.onsuccess = function () {
            resolve(req.result == null ? null : req.result);
          };
          req.onerror = function () {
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
          var tx = db.transaction(STORE, 'readwrite');
          tx.objectStore(STORE).put(value, key);
          tx.oncomplete = function () {
            resolve(true);
          };
          tx.onerror = function () {
            resolve(false);
          };
        } catch (e) {
          resolve(false);
        }
      });
    });
  }

  function baseUrl(base, path, ref) {
    if (base === 'raw') {
      return 'https://raw.githubusercontent.com/' + OWNER + '/' + REPO + '/' + ref + '/' + path;
    }
    if (base === 'githack') {
      return 'https://raw.githack.com/' + OWNER + '/' + REPO + '/' + ref + '/' + path;
    }
    if (base === 'statically') {
      return 'https://cdn.statically.io/gh/' + OWNER + '/' + REPO + '/' + ref + '/' + path;
    }
    if (base === 'ghfast') {
      return (
        'https://ghfast.top/https://raw.githubusercontent.com/' +
        OWNER +
        '/' +
        REPO +
        '/' +
        ref +
        '/' +
        path
      );
    }
    if (base === 'ghproxy') {
      return (
        'https://gh-proxy.com/https://raw.githubusercontent.com/' +
        OWNER +
        '/' +
        REPO +
        '/' +
        ref +
        '/' +
        path
      );
    }
    return 'https://' + base + '.jsdelivr.net/gh/' + OWNER + '/' + REPO + '@' + ref + '/' + path;
  }

  var JSD = ['fastly', 'gcore', 'testingcf', 'cdn'];
  var MIRRORS = ['raw', 'githack', 'statically', 'ghfast', 'ghproxy'];

  function urlsFor(path, refs) {
    var urls = [];
    unique(refs.filter(Boolean)).forEach(function (ref) {
      JSD.concat(MIRRORS).forEach(function (base) {
        urls.push(baseUrl(base, path, ref) + '?t=' + Date.now());
      });
    });
    return urls;
  }

  function parseManifest(text) {
    var value = JSON.parse(text);
    if (!value || typeof value.buildHash !== 'string' || !value.buildHash) {
      throw new Error('version.json 缺少 buildHash');
    }
    value.buildHash = value.buildHash.toLowerCase();
    return value;
  }

  function pickBest(manifests) {
    var best = null;
    manifests.forEach(function (item) {
      if (!item) return;
      if (!best) {
        best = item;
        return;
      }
      var cmp = compareVersion(item.version, best.version);
      if (cmp > 0 || (cmp === 0 && builtAtOf(item) > builtAtOf(best))) best = item;
    });
    return best;
  }

  /**
   * 并行读多个 ref 的 version.json，每个 ref 又同时问多家镜像。
   * 关键：不是“谁先回信用谁”，而是全部回来后按版本号选最高。
   */
  async function fetchBestManifest(refs) {
    var entries = [];
    unique(refs.filter(Boolean)).forEach(function (ref) {
      urlsFor(VERSION_PATH, [ref]).forEach(function (url) {
        entries.push({ url: url, ref: ref });
      });
    });
    var results = await Promise.all(
      entries.map(function (entry) {
        return fetchText(entry.url, 6000)
          .then(function (text) {
            var manifest = parseManifest(text);
            manifest._ref = entry.ref;
            manifest._url = entry.url;
            return manifest;
          })
          .catch(function () {
            return null;
          });
      }),
    );
    return pickBest(results);
  }

  async function resolveSha() {
    var jobs = [
      fetchText('https://api.github.com/repos/' + OWNER + '/' + REPO + '/commits/' + BRANCH, 5000)
        .then(function (text) {
          var data = JSON.parse(text);
          if (!data || typeof data.sha !== 'string' || data.sha.length < 7) throw new Error('bad sha');
          return data.sha;
        })
        .catch(function () {
          return null;
        }),
      fetchText('https://ungh.cc/repos/' + OWNER + '/' + REPO + '/files/' + BRANCH, 5000)
        .then(function (text) {
          var data = JSON.parse(text);
          var sha = data && data.meta && data.meta.sha;
          if (typeof sha !== 'string' || sha.length < 7) throw new Error('bad sha');
          return sha;
        })
        .catch(function () {
          return null;
        }),
      fetchText(
        'https://gh-proxy.com/https://api.github.com/repos/' +
          OWNER +
          '/' +
          REPO +
          '/commits/' +
          BRANCH,
        6000,
      )
        .then(function (text) {
          var data = JSON.parse(text);
          if (!data || typeof data.sha !== 'string' || data.sha.length < 7) throw new Error('bad sha');
          return data.sha;
        })
        .catch(function () {
          return null;
        }),
    ];
    var results = await Promise.all(jobs);
    return results.find(Boolean) || null;
  }

  function bundleUrls(refs) {
    var urls = [];
    unique(refs.filter(Boolean)).forEach(function (ref) {
      urls = urls.concat(urlsFor(BUNDLE_PATH, [ref]));
    });
    return urls;
  }

  async function fetchBundle(refs, expectHash) {
    var urls = bundleUrls(refs);
    function attempt(list) {
      return firstFulfilled(
        list.map(function (url) {
          return fetchText(url, 8000).then(function (code) {
            if (!code || code.length < 1000 || buildHashOf(code) !== expectHash) {
              throw new Error('hash mismatch');
            }
            return code;
          });
        }),
      );
    }
    try {
      return await attempt(urls);
    } catch (firstError) {
      // jsDelivr 的 @main 可能被边缘节点缓存 12 小时；催一次再试。
      try {
        await fetchText(
          'https://purge.jsdelivr.net/gh/' + OWNER + '/' + REPO + '@' + BRANCH + '/' + BUNDLE_PATH,
          4000,
        );
      } catch (e) {}
      return attempt(bundleUrls(refs));
    }
  }

  function currentHash() {
    try {
      return String((host.STBaiBaiAlbum && host.STBaiBaiAlbum.build) || '').toLowerCase();
    } catch (e) {
      return '';
    }
  }

  function currentVersion() {
    try {
      return String((host.STBaiBaiAlbum && host.STBaiBaiAlbum.version) || '');
    } catch (e) {
      return '';
    }
  }

  function run(code, expectHash) {
    new Function(code)();
    var api = host.STBaiBaiAlbum;
    if (!api) throw new Error('bundle 执行后没有注册界面');
    if (expectHash && String(api.build || '').toLowerCase() !== expectHash) {
      throw new Error('bundle 执行后 build 不一致');
    }
    return api;
  }

  async function check(manual, force) {
    if (state.busy) return { checked: false, updated: false, message: '正在检查…' };
    state.busy = true;
    var localVersion = currentVersion();
    var localHash = currentHash();
    try {
      var shaPromise = resolveSha().catch(function () {
        return null;
      });
      var mainManifestPromise = fetchBestManifest([BOOTSTRAP_SHA, BRANCH]);
      var sha = await shaPromise;
      var best = await mainManifestPromise;
      if (sha) {
        var shaManifest = await fetchBestManifest([sha]);
        best = pickBest([best, shaManifest]);
      }

      if (!best) throw new Error('所有更新源都没拿到 version.json');
      var remoteVersion = String(best.version || '');
      var remoteHash = String(best.buildHash || '').toLowerCase();
      if (!remoteVersion) throw new Error('version.json 缺少 version');

      // 不允许被旧镜像降级；强制更新也不能把用户降回旧版。
      if (localVersion && compareVersion(remoteVersion, localVersion) < 0) {
        var oldMessage = '远端较旧（v' + remoteVersion + '），已忽略';
        if (manual) notify('info', oldMessage);
        return finish({ checked: true, updated: false, message: oldMessage, build: localHash });
      }

      if (remoteHash && remoteHash === localHash) {
        var latestMessage = '已是最新 v' + (localVersion || remoteVersion);
        if (manual) notify('info', latestMessage);
        return finish({
          checked: true,
          updated: false,
          message: latestMessage,
          version: localVersion || remoteVersion,
          build: localHash,
        });
      }

      var refs = [best._ref, sha, BRANCH];
      if (remoteVersion === BOOTSTRAP_VERSION) refs.push(BOOTSTRAP_SHA);
      var code = await fetchBundle(refs, remoteHash);
      run(code, remoteHash);
      await dbSet(KEY_CODE, code);
      await dbSet(KEY_HASH, remoteHash);
      await dbSet(KEY_VERSION, remoteVersion);
      var message = '相册已更新到 v' + remoteVersion;
      notify('success', message);
      return finish({
        checked: true,
        updated: true,
        message: message,
        version: remoteVersion,
        build: remoteHash,
      });
    } catch (error) {
      var reason = error && error.message ? error.message : String(error);
      var local = localVersion || '未知';
      var failMessage = '更新失败：' + reason + '（当前 v' + local + '）';
      if (manual) notify('warning', failMessage);
      log('check failed', reason);
      return finish({ checked: true, updated: false, message: failMessage, build: localHash });
    } finally {
      state.busy = false;
    }
  }

  function finish(result) {
    state.last = result;
    return result;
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
    var cachedHash = buildHashOf(cached);
    var cachedVersion = versionOf(cached) || String((await dbGet(KEY_VERSION)) || '');
    if (cached) {
      if (currentHash() !== cachedHash) {
        try {
          run(cached, cachedHash);
        } catch (e) {
          log('cached bundle failed', e);
        }
      }
    }
    var tooOld = !cachedVersion || compareVersion(cachedVersion, BOOTSTRAP_VERSION) < 0;
    var delay = cached ? (tooOld ? 500 : 2500) : 400;
    setTimeout(function () {
      check(false, false);
    }, delay);
  }

  host.STBaiBaiAlbumLoader = {
    version: LOADER_VERSION,
    bootstrap: BOOTSTRAP_VERSION,
    check: function (manual) {
      return check(Boolean(manual), false);
    },
    forceUpdate: function () {
      return check(true, true);
    },
    repair: function () {
      return check(true, true);
    },
    last: function () {
      return state.last;
    },
    boot: boot,
  };

  boot();
})();
