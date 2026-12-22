/* 政策虾 · 云端动态数据加载器（零大模型 / 零付费）
 * ------------------------------------------------------------------
 * 职责：
 * 1. 页面打开时读取 policies.json（轻量索引，不含全文），把增量政策注入现有检索体系。
 * 2. 数据缓存到 localStorage，网络异常时用缓存兜底；再失败则用页面内静态数据兜底。
 * 3. 正文不随首屏加载，点击详情时由 v6.js 按需读取 details/<id>.json。
 * 4. 不改动任何视觉与交互；仅追加数据能力。
 * 说明：GitHub Actions 每次采集后把 data/ 提交回仓库，GitHub Pages 自动发布，
 *       本加载器通过同源相对路径读取（若分离托管可设置 window.POLICY_DATA_BASE）。
 */
(function () {
  'use strict';
  var BASE = window.POLICY_DATA_BASE || './data/';
  var CACHE_KEY = 'zc_live_policies_v1';
  var CACHE_AT_KEY = 'zc_live_policies_at_v1';
  var STATE_KEY = 'zc_live_state_v1';

  function setStatus(text, cls) {
    var el = document.getElementById('liveDataStatus');
    if (!el) return;
    el.textContent = text;
    el.className = 'live-data-status ' + (cls || '');
    el.style.display = 'block';
  }

  function applyList(list, source) {
    if (!window.__V6 || typeof window.__V6.ingest !== 'function') return false;
    var added = window.__V6.ingest(list || []);
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(list || []));
      localStorage.setItem(CACHE_AT_KEY, new Date().toISOString());
      localStorage.setItem(STATE_KEY, JSON.stringify({
        source: source, count: (list || []).length, added: added,
        at: new Date().toISOString(), ok: true
      }));
    } catch (e) { }
    setStatus('云端数据已同步（' + (list || []).length + ' 条，新增 ' + added + '）· 来源：' + source, 'ok');
    return true;
  }

  function loadCache() {
    try {
      var raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      var list = JSON.parse(raw);
      return Array.isArray(list) ? list : null;
    } catch (e) { return null; }
  }

  function boot() {
    var url = BASE.replace(/\/?$/, '/') + 'policies.json?t=' + Date.now();
    fetch(url, { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (obj) {
        var list = (obj && obj.policies) || [];
        if (!list.length) throw new Error('empty index');
        applyList(list, '云端 JSON');
      })
      .catch(function () {
        // 网络异常 / file:// 离线：使用本地缓存
        var cached = loadCache();
        if (cached && cached.length) {
          applyList(cached, '本地缓存');
          setStatus('离线：已载入本地缓存（' + cached.length + ' 条）', 'warn');
        } else {
          // 无缓存：页面内静态库仍然是完整兜底，数据不丢失
          var st = { source: 'static', count: 0, at: new Date().toISOString(), ok: true };
          try { localStorage.setItem(STATE_KEY, JSON.stringify(st)); } catch (e) { }
          setStatus('离线演示：使用内置静态政策库', 'warn');
        }
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { setTimeout(boot, 0); });
  } else {
    setTimeout(boot, 0);
  }
})();
