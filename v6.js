/* 政策虾 V6.4 成果汇报版 —— 政策检索 / 依据查询 / 要点提取 / 溯源 / 对比 */
(function () {
  'use strict';
  var OFFLINE = location.protocol === 'file:' || /(?:^|[?&])offline=1/.test(location.search);
  var DATA_DATE = '2026-12-21';
  /* 云端动态数据基址：默认同源 data/；部署到 GitHub Pages 时同域读取。
     若网页与数据库分离托管，可在 index.html 中先设置 window.POLICY_DATA_BASE 指向
     https://raw.githubusercontent.com/<用户>/<仓库>/main/data/ （该域名返回 CORS 允许跨域）。 */
  var DATA_BASE = window.POLICY_DATA_BASE || './data/';
  var V6 = window.V6_DB || {};
  var SRC = window.SOURCE_DB || [];
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var LS = {
    get: function (k, d) { try { var v = localStorage.getItem('zc6_' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('zc6_' + k, JSON.stringify(v)); } catch (e) { } }
  };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function ico(name, cls) { return '<svg viewBox="0 0 24 24" class="ico ' + (cls || '') + '" aria-hidden="true"><use href="#' + name + '"/></svg>'; }
  function toast(msg) { var t = $('#toast'); if (!t) return; t.textContent = msg; t.classList.add('on'); clearTimeout(t._t); t._t = setTimeout(function () { t.classList.remove('on'); }, 2100); }
  function today() { return new Date().toISOString().slice(0, 10); }

  /* ================= 数据层 ================= */
  var GLOSS = {};
  Object.keys(V6.GLOSSARY || {}).forEach(function (k) { GLOSS[k] = V6.GLOSSARY[k].slice(); });
  /* 路线③ 概念词典增补：人工梳理的信用卡核心业务词族（非AI、可溯源）。
     作用：让「账单分期/信用卡取现」等长尾业务词扩展出政策原文常用表述，提升召回精准度。 */
  var GLOSS_EXTRA = {
    '账单分期': ['账单分期付款', '分期付款业务', '信用卡分期', '分期还款', '分期手续费', '账单分期还款'],
    '信用卡取现': ['预借现金', '取现', '透支取现', '现金提取', '取现额度', '取现手续费'],
    '现金分期': ['现金分期业务', '信用卡现金分期', '专项分期', '分期付款', '资金用途', '分期手续费'],
    '信用卡分期': ['账单分期', '现金分期', '分期付款业务', '专项分期', '分期手续费'],
    '消费金融': ['消费金融公司', '消费信贷', '个人消费贷款'],
    '个人消费贷款': ['消费贷款', '消费信贷', '个人贷款', '受托支付', '贷款用途'],
    '融资成本': ['综合融资成本', '息费', '收费项目', '年化利率', '明示']
  };
  Object.keys(GLOSS_EXTRA).forEach(function (k) {
    if (!GLOSS[k]) GLOSS[k] = [];
    GLOSS_EXTRA[k].forEach(function (w) { if (GLOSS[k].indexOf(w) < 0) GLOSS[k].push(w); });
  });
  /* V6.3 金融业务专业词库：概念族 / 概念隔离 / 原文表述，用于精准检索（人工梳理，非AI） */
  var LEX = window.BIZ_LEXICON || { concepts: [], familySynonyms: {} };
  var TOPICS = V6.TOPICS || [];
  var DOCS = [], BYID = {};

  function kindOf(org, cat, sid) {
    if (/协会/.test(org) || sid === 'cba') return '行业自律规范';
    if (/人民银行|财政部|金融监督管理总局|金融监管总局|银保监|银监会|国务院|中国政府网/.test(org)) return '监管政策';
    return '政策文件';
  }
  var REGIONS = [
    { k: '内蒙古自治区', re: /内蒙古/ }, { k: '广西壮族自治区', re: /广西/ }, { k: '西藏自治区', re: /西藏/ },
    { k: '宁夏回族自治区', re: /宁夏/ }, { k: '新疆维吾尔自治区', re: /新疆/ },
    { k: '北京市', re: /北京/ }, { k: '天津市', re: /天津/ }, { k: '上海市', re: /上海/ }, { k: '重庆市', re: /重庆/ },
    { k: '河北省', re: /河北/ }, { k: '山西省', re: /山西/ }, { k: '辽宁省', re: /辽宁/ }, { k: '吉林省', re: /吉林/ },
    { k: '黑龙江省', re: /黑龙江/ }, { k: '江苏省', re: /江苏/ }, { k: '浙江省', re: /浙江/ }, { k: '安徽省', re: /安徽/ },
    { k: '福建省', re: /福建/ }, { k: '江西省', re: /江西/ }, { k: '山东省', re: /山东/ }, { k: '河南省', re: /河南/ },
    { k: '湖北省', re: /湖北/ }, { k: '湖南省', re: /湖南/ }, { k: '广东省', re: /广东/ }, { k: '海南省', re: /海南/ },
    { k: '四川省', re: /四川/ }, { k: '贵州省', re: /贵州/ }, { k: '云南省', re: /云南/ }, { k: '陕西省', re: /陕西/ },
    { k: '甘肃省', re: /甘肃/ }, { k: '青海省', re: /青海/ }
  ];
  function detectRegion(text) {
    var s = String(text || '');
    for (var i = 0; i < REGIONS.length; i++) if (REGIONS[i].re.test(s)) return REGIONS[i].k;
    return '全国';
  }
  function orgKey(org, title) {
    org = (org && String(org).trim()) ? String(org) : String(title || '');
    if (/中国银行业协会|中银协/.test(org)) return '中国银行业协会';
    if (/发展和改革委员会|发改委/.test(org)) return '国家发展改革委';
    if (/商务部/.test(org)) return '商务部';
    var rg = detectRegion(org + ' ' + title);
    if (rg !== '全国' && /财政/.test(org)) return rg + '财政部门';
    if (/中国人民银行|人民银行/.test(org)) return '中国人民银行';
    if (/财政部/.test(org)) return '财政部';
    if (/金融监督管理总局|金融监管总局|银保监|银监会|保监会/.test(org)) return '国家金融监督管理总局';
    if (/国务院|中国政府网/.test(org)) return '中国政府网（国务院）';
    return '其他政策机构';
  }
  function addDoc(d) {
    if (!d.id) d.id = 'x' + Math.random().toString(36).slice(2, 10);
    if (BYID[d.id]) return;
    d.orgk = orgKey(d.org, d.title);
    if (d.sid === 'cba') d.orgk = '中国银行业协会';
    d.region = d.region || (String(d.applyRegion || '') !== '全国' ? d.applyRegion : detectRegion((d.org || '') + ' ' + (d.title || '')));
    if (d.sourceId && /^fin_/.test(d.sourceId)) d.orgk = (d.region || '全国') + '财政部门';
    d.applyRegion = d.applyRegion || d.region || '全国';
    d.policyLevel = d.policyLevel || (d.region === '全国' ? '国家级' : '地方级');
    d.bizCategory = d.bizCategory || '金融政策';
    d.docType = d.docType || d.cat || '政策文件';
    d.effectStatus = d.effectStatus || d.effect || '未标注';
    d.centralRef = d.centralRef || '';
    d.attachments = d.attachments || [];
    d.originalUrl = d.originalUrl || d.url || '';
    d._t = (d.title || '').toLowerCase();
    d._s = ((d.summary || '') + ' ' + (d.text || '')).toLowerCase();
    d._tag = (d.tags || []).join(' ');
    DOCS.push(d); BYID[d.id] = d;
  }
  // 1) 已核验政策库
  (window.POLICY_DB || []).forEach(function (p) {
    addDoc({
      id: p.id, title: p.title, wenhao: p.wenhao || '', org: p.org || '', date: p.publishDate || p.date || '',
      pubRaw: p.date || '', effectiveDate: p.effectiveDate || '', effect: p.effect || '', type: p.type || '',
      cat: '政策原文', kind: p.type === '自律规范' ? '行业自律规范' : (p.type === '研究报告' ? '研究报告' : '监管政策'),
      url: p.url || '', summary: p.abstract || '', text: p.text || '', clauses: p.clauses || [], tags: p.tags || [],
      level: 'L1 官方权威', source: '已核验政策库', qa: (V6.QA_FULL || {})[p.id] || null, note: (p.official && p.official.note) || '',
      related: p.related || []
    });
  });
  // 2) 采集条目（含正文补丁）
  var PATCH = V6.FEED_PATCH || {};
  (window.FEED_DB || []).forEach(function (f) {
    var pt = PATCH[f.id] || {};
    var cat = f.cat || '政策原文';
    var t = f.title || '';
    if (/答记者问/.test(t)) cat = '答记者问';
    else if (/解读|答问/.test(t)) cat = '官方解读';
    else if (f.sid === 'cba') cat = '行业自律文件';
    else if (f.sid === 'pbc_rule' || f.sid === 'mof' || f.sid === 'nfra' || f.sid === 'gov') cat = '政策原文';
    addDoc({
      id: f.id, title: t, wenhao: pt.wenhao || f.wenhao || '', org: f.org || '', date: f.date || '', cat: cat,
      kind: kindOf(f.org, cat, f.sid), url: f.url || '', summary: f.abstract || '', text: pt.text || '',
      tags: f.tags || [], level: f.authority || 'L1 官方权威', source: f.source || '', bank: f.bank || '',
      sid: f.sid, verify: f.verify || '', cat0: cat
    });
  });
  // 3) V6 新采集
  (V6.V6_DOCS || []).forEach(function (g) {
    addDoc({
      id: g.id, title: g.title, wenhao: g.wenhao || '', org: g.org || '', date: g.date || '', cat: g.cat || '政策原文',
      kind: '监管政策', url: g.url || '', summary: g.summary || '', text: g.text || '',
      tags: g.tags || [], level: g.level || 'L1 官方权威', source: g.source || '', bank: g.bank || '', sid: g.sid, verify: '官方栏目条目已核实'
    });
  });
  // 3.5) V7.0 新增权威信源与省级财政政策（独立采集，字段完整）
  (window.POLICY_V7_DB || []).forEach(function (v) {
    addDoc({
      id: v.id, title: v.title, wenhao: v.wenhao || '', org: v.org || '', date: v.date || '',
      effectiveDate: v.effectiveDate || '', effect: v.effect || v.effectStatus || '', type: v.docType || '政策文件',
      cat: /答记者问/.test(v.title) ? '答记者问' : (/解读/.test(v.title) ? '官方解读' : '政策原文'),
      kind: '监管政策', url: v.originalUrl || v.url || '', summary: String(v.text || '').replace(/\s+/g, ' ').slice(0, 220), text: v.text || '',
      tags: [v.bizCategory || '金融政策'], level: 'L1 官方权威', source: v.source || 'V7.0 公开栏目采集',
      sid: v.sid, verify: '官方栏目采集', policyLevel: v.level, region: v.region || detectRegion(v.org),
      applyRegion: v.applyRegion || v.region || '全国', centralRef: v.centralRef || '',
      bizCategory: v.bizCategory, docType: v.docType, effectStatus: v.effectStatus,
      sourceId: v.sourceId || v.sid || '', topicLevel: v.topicLevel || '', topicReason: v.topicReason || '', textState: v.textState || '',
      attachments: v.attachments || [], originalUrl: v.originalUrl || v.url || '', related: v.related || []
    });
  });
  // 2.5) 官方答记者问原文单独入库，并与对应政策互相挂链
  Object.keys(V6.QA_FULL || {}).forEach(function (pid) {
    var q = V6.QA_FULL[pid], p = BYID[pid]; if (!p || !q || !q.text) return;
    addDoc({
      id: pid + '_qa', title: q.title, org: p.org, date: p.date, cat: '答记者问', kind: '官方解读', url: q.url || '',
      summary: q.text.replace(/\s+/g, ' ').slice(0, 200), text: q.text, tags: p.tags || [], level: 'L1 官方权威',
      source: '中国政府网·政策解读', related: [pid], qaOf: pid
    });
    p.qaDocId = pid + '_qa';
    if (p.related.indexOf(pid + '_qa') < 0) p.related = (p.related || []).concat([pid + '_qa']);
  });
  DOCS.sort(function (a, b) { return String(b.date || '').localeCompare(String(a.date || '')); });

  /* 机构分组（用于信源范围多选） */
  var ORG_GROUPS = [
    { g: '政策监管机构', keys: ['中国人民银行', '财政部', '国家金融监督管理总局', '中国政府网（国务院）'] },
    { g: '行业自律机构', keys: ['中国银行业协会'] }
  ];
  function orgCount(k) { return DOCS.filter(function (d) { return d.orgk === k; }).length; }

  /* ================= 状态 ================= */
  var Q = { srcs: allKeys(), time: 'all', biz: 'all' };  // 默认全部已接入信源；范围由用户问题自动识别，不再手动选择
  function allKeys() { return Array.from(new Set(DOCS.map(function (d) { return d.orgk; }).filter(Boolean))); }
  var RECENT = LS.get('recent', []);      // [{q, n, at}]
  var CMP = LS.get('cmp', { a: null, b: null });
  /* V7.0 个人置顶：仅保存在当前浏览器 localStorage，不提供跨设备同步或管理员入口 */
  var PINS = (LS.get('pins', []) || []).filter(function (x) { return typeof x === 'string'; });
  var PIN_NOTES = LS.get('pinNotes', {}) || {};
  var PIN_EXPAND = false;
  function savePins() { LS.set('pins', PINS); LS.set('pinNotes', PIN_NOTES); }
  function isPinned(id) { return PINS.indexOf(String(id)) >= 0; }
  function togglePin(id) {
    id = String(id); var i = PINS.indexOf(id);
    if (i >= 0) { PINS.splice(i, 1); delete PIN_NOTES[id]; toast('已取消置顶'); }
    else { PINS.push(id); toast('已加入我的置顶（仅保存在当前浏览器）'); }
    savePins(); rerenderCurrent();
  }
  function movePin(id, dir) {
    var i = PINS.indexOf(String(id)); if (i < 0) return;
    var j = i + dir; if (j < 0 || j >= PINS.length) return;
    var t = PINS[i]; PINS[i] = PINS[j]; PINS[j] = t; savePins(); rerenderCurrent();
  }
  function rerenderCurrent() { render(); }
  function pinButton(d, small) {
    if (!d || !d.id) return '';
    return '<button class="pin-btn' + (isPinned(d.id) ? ' on' : '') + (small ? ' sm' : '')
      + '" data-act="pin" data-id="' + esc(d.id) + '" title="' + (isPinned(d.id) ? '取消置顶' : '置顶到首页')
      + '" aria-label="' + (isPinned(d.id) ? '取消置顶' : '置顶到首页') + '">' + ico('i-pin', 'ico-14') + (small ? '' : (isPinned(d.id) ? '已置顶' : '置顶')) + '</button>';
  }
  function updateInfo(d) {
    if (!d) return null;
    if (d.centralRef) {
      var ref = norm(d.centralRef);
      var linked = (typeof DOCS !== 'undefined' ? DOCS : []).filter(function (x) {
        return x.id !== d.id && norm(x.wenhao || '') === ref && String(x.date || '') > String(d.date || '');
      }).sort(function (a, b) { return String(b.date || '').localeCompare(String(a.date || '')); });
      if (linked.length) return { id: linked[0].id, title: linked[0].title, label: '已核验补充文件' };
    }
    if (!/废止|失效|已被后续文件调整|已修订|已替代|已有优化实施通知/.test(d.effect || '')) return null;
    var rel = (d.related || []).map(function (id) { return BYID[id]; }).filter(Boolean)
      .filter(function (x) { return String(x.date || '') > String(d.date || '') && /优化|修订|补充|废止|替代|通知/.test(x.title || ''); })
      .sort(function (a, b) { return String(b.date || '').localeCompare(String(a.date || '')); });
    return rel.length ? { id: rel[0].id, title: rel[0].title, label: /废止/.test(d.effect) ? '已废止' : (/已有优化实施通知/.test(d.effect) ? '已核验补充文件' : '后续文件') } : null;
  }
  var DISABLED = [];   // 停用列表（保留兼容；信源选择统一由搜索框「信源范围」控制）
  var LAST = { q: '', rows: [], brief: null, liveState: '', liveN: 0, tab: '全部', bankGroup: false };

  /* ================= 检索核心 ================= */
  var STOP = ['的', '了', '和', '与', '及', '在', '是', '有', '对', '请', '查询', '查一下', '相关', '政策', '规定', '要求', '如何', '什么', '哪些', '关于', '最新', '请问'];
  function norm(s) { return String(s || '').replace(/〔|\[|（|\(/g, '〔').replace(/〕|\]|）|\)/g, '〕').replace(/\s+/g, ''); }
  function detectWenhao(q) {
    var m = q.match(/[\u4e00-\u9fa5]{1,8}\s*〔\s*\d{4}\s*〕\s*第?\s*\d+\s*号/);
    if (m) return m[0];
    var m2 = q.match(/公告\s*〔\s*\d{4}\s*〕\s*第\s*\d+\s*号/);
    return m2 ? m2[0] : '';
  }
  function tokens(q) {
    var s = q.toLowerCase().replace(/[，。；、！？,.;!?"'“”()（）【】\[\]《》<>]/g, ' ');
    var parts = s.split(/\s+/).filter(Boolean), toks = [];
    parts.forEach(function (p) {
      var p2 = p; STOP.forEach(function (w) { if (p2.length > w.length) p2 = p2.split(w).join(' '); });
      p2.split(/\s+/).forEach(function (w) {
        if (w.length >= 2) toks.push(w);
        // V6.3：2-gram 只对含中文的词拆分；纯英文/数字串拆出的碎片（xy/no/is/12）会造成误召回
        if (w.length >= 4 && /[\u4e00-\u9fa5]/.test(w)) {
          for (var i = 0; i < w.length - 1; i++) {
            var g = w.substr(i, 2);
            if (/[\u4e00-\u9fa5]/.test(g)) toks.push(g); // 碎片须含中文
          }
        }
      });
    });
    // 过滤：长度≥2 且（含中文 或 为长度≥3的纯英文数字整词）；排除 no/is/xy 等无意义碎片
    return Array.from(new Set(toks)).filter(function (t) { return t.length >= 2 && (/[\u4e00-\u9fa5]/.test(t) || t.length >= 3); });
  }
  function primaries(q) {
    var s = q.toLowerCase().replace(/[，。；、！？,.;!?"'“”()（）【】\[\]《》<>]/g, ' ');
    var out = [];
    s.split(/\s+/).filter(Boolean).forEach(function (w) {
      STOP.forEach(function (st) { if (w.length > st.length) w = w.split(st).join(' '); });
      w.split(/\s+/).forEach(function (x) { if (x.length >= 2) out.push(x); });
    });
    return Array.from(new Set(out));
  }
  function expand(q) {
    var rel = [];
    Object.keys(GLOSS).forEach(function (k) {
      if (q.indexOf(k) >= 0) GLOSS[k].forEach(function (w) { if (q.indexOf(w) < 0) rel.push(w); });
    });
    return Array.from(new Set(rel));
  }

  /* ================= V6.3 检索意图与概念隔离 =================
     把用户输入解析为「命中的业务概念」，用于：
       - 区分「账单分期 / 现金分期 / 消费分期」等同属"分期"但互不等同的概念；
       - 完整业务词优先于泛词；
       - 命中原文片段可解释（为什么推荐这份文件）。
     纯规则匹配，不做语义理解。 */
  function analyzeIntent(q) {
    var raw = String(q || '');
    var it = { concepts: [], fullTerms: [], familyTerms: [], excludeTerms: [], level: 'keyword' };
    (LEX.concepts || []).forEach(function (c) {
      var fullHit = (c.full || []).filter(function (w) { return raw.indexOf(w) >= 0; });
      if (fullHit.length) {
        it.concepts.push(c);
        fullHit.forEach(function (w) { if (it.fullTerms.indexOf(w) < 0) it.fullTerms.push(w); });
        (c.original || []).forEach(function (w) { if (it.familyTerms.indexOf(w) < 0) it.familyTerms.push(w); });
        (c.exclude || []).forEach(function (w) { if (it.excludeTerms.indexOf(w) < 0) it.excludeTerms.push(w); });
      }
    });
    if (it.concepts.length) it.level = 'full';
    else if (primaries(q).length) it.level = 'keyword';
    return it;
  }
  /* 命中证据：在标题/标签/摘要/正文中找命中词，返回片段与字段，供结果卡片展示「命中依据」 */
  function matchEvidence(d, q, intent) {
    var hits = [], full = intent.fullTerms || [], fam = intent.familyTerms || [], toks = tokens(q);
    var fields = [
      { k: '标题', v: d.title || '', w: 12 },
      { k: '标签', v: d._tag || '', w: 6 },
      { k: '摘要', v: d.summary || '', w: 3 },
      { k: '正文', v: d.text || '', w: 2 }
    ];
    // 优先级：完整业务词 > 原文表述 > 相关词 > 分词
    var termSets = [
      { arr: full, w: 3 },
      { arr: fam, w: 1.6 },
      { arr: (expand(q) || []), w: 1 },
      { arr: toks, w: 0.8 }
    ];
    var fullList = intent.fullTerms || [];
    termSets.forEach(function (ts) {
      ts.arr.forEach(function (term) {
        if (!term || term.length < 2) return;
        // 屏蔽完整业务词内部的无意义碎片（如"账单分期"的"单分"），避免命中依据误导用户
        if (term.length === 2 && fullList.some(function (f) { return f.length > 2 && f.indexOf(term) >= 0; })) return;
        var tl = String(term).toLowerCase();
        for (var i = 0; i < fields.length; i++) {
          var f = fields[i], pos = f.v.toLowerCase().indexOf(tl);
          if (pos < 0) continue;
          var frag = f.v.slice(Math.max(0, pos - 18), Math.min(f.v.length, pos + term.length + 30)).replace(/\s+/g, ' ');
          hits.push({ term: term, field: f.k, frag: frag, w: f.w * ts.w });
          break; // 每个词只取最高优先级字段的一处片段
        }
      });
    });
    hits.sort(function (a, b) { return b.w - a.w; });
    return hits;
  }
  /* 概念隔离：命中某概念后，含其 exclude 词且不含自身完整词的头文件降权 */
  function isolationPenalty(d, intent) {
    if (!intent.excludeTerms || !intent.excludeTerms.length) return 0;
    if (!intent.fullTerms.length) return 0;
    var blob = d._t + ' ' + d._tag + ' ' + d._s;
    var selfHit = intent.fullTerms.some(function (w) { return blob.indexOf(String(w).toLowerCase()) >= 0; });
    if (selfHit) return 0;
    var exHit = intent.excludeTerms.some(function (w) { return blob.indexOf(String(w).toLowerCase()) >= 0; });
    return exHit ? -14 : 0; // 只命中排他概念词、未命中自身完整词 → 明确降权
  }
  /* ---- 自动识别检索范围（替代原三个下拉筛选，不新增任何按钮） ----
     机构同义词 -> orgk；时间表达 -> 起始日期/年份；业务词 -> 关键词维度。
     未识别到的维度即“全部已接入信源 / 不限时间 / 全部业务”。 */
  var ORG_ALIAS = [
    { k: '中国人民银行', re: /中国人民银行|人民银行|央行|pboc/i },
    { k: '财政部', re: /财政部/ },
    { k: '国家金融监督管理总局', re: /金融监督管理总局|金融监管总局|银保监|银监会|保监会/ },
    { k: '中国政府网（国务院）', re: /国务院|中国政府网|政府网/ },
    { k: '中国银行业协会', re: /中国银行业协会|中银协/ },
    { k: '国家发展改革委', re: /国家发展和改革委员会|国家发展改革委|发改委/ },
    { k: '商务部', re: /商务部/ }
  ];
  var BIZ_ALIAS = [
    { n: '个人消费贷款财政贴息', re: /个人消费贷款财政贴息|个人消费贷款/ },
    { n: '消费金融', re: /消费金融/ },
    { n: '信用卡现金分期', re: /现金分期|信用卡分期/ },
    { n: '预借现金', re: /预借现金|取现/ },
    { n: '综合融资成本', re: /综合融资成本|息费披露|息费|明示/ },
    { n: '利率管理', re: /年化利率|贷款利率|利率定价|利率/ },
    { n: '金融消费者保护', re: /消费者权益保护|金融消费者保护|消费者保护/ },
    { n: '金融产品营销', re: /金融营销|金融产品营销|营销活动|宣传/ },
    { n: '住房贷款贴息', re: /居民购房贷款贴息|住房贷款贴息|房贷贴息/ },
    { n: '经营性贷款贴息', re: /经营性贷款贴息|经营主体贷款贴息/ },
    { n: '设备更新贴息', re: /设备更新贷款财政贴息|设备更新贴息/ },
    { n: '个人贷款管理', re: /个人贷款|贷款管理/ },
    { n: '信用卡', re: /信用卡/ }
  ];
  function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0'); }
  function parseAuto(q) {
    var a = { srcs: null, from: '', year: '', biz: [], regions: [], labels: [] };
    var raw = String(q || '');
    var ss = [], k;
    ORG_ALIAS.forEach(function (o) { if (o.re.test(raw) && ss.indexOf(o.k) < 0) ss.push(o.k); });
    if (ss.length) { a.srcs = ss; a.labels.push(ss.length === 1 ? ss[0] : ss.length + ' 家机构'); }
    REGIONS.forEach(function (r) { if (r.re.test(raw) && a.regions.indexOf(r.k) < 0) a.regions.push(r.k); });
    if (a.regions.length) a.labels.push(a.regions.length === 1 ? a.regions[0] : a.regions.join('、'));
    a.regionOnly = a.regions.length > 0 && !ss.length;
    var now = new Date();
    function daysBack(n) { var d = new Date(now.getTime() - n*86400000); return ymd(d); }
    if (/近三个月|最近三个月|近3个月|最近3个月/.test(raw)) { a.from = daysBack(92); a.labels.push('近三个月'); }
    else if (/近一个月|最近一个月|近1个月/.test(raw)) { a.from = daysBack(31); a.labels.push('近一个月'); }
    else if (/近半年|最近半年|近6个月/.test(raw)) { a.from = daysBack(183); a.labels.push('近半年'); }
    else if (/近一年|最近一年|近1年/.test(raw)) { a.from = daysBack(366); a.labels.push('近一年'); }
    else if (/近三年|最近三年|近3年/.test(raw)) { a.from = daysBack(1096); a.labels.push('近三年'); }
    else if (/今年/.test(raw)) { a.year = String(now.getFullYear()); a.labels.push(a.year+'年'); }
    else if (/去年/.test(raw)) { a.year = String(now.getFullYear()-1); a.labels.push(a.year+'年'); }
    else { var ym = raw.match(/(20\d{2})\s*年/); if (ym) { a.year = ym[1]; a.labels.push(ym[1]+'年'); } }
    BIZ_ALIAS.forEach(function (b) { if (b.re.test(raw) && a.biz.indexOf(b.n) < 0) { a.biz.push(b.n); a.labels.push(b.n); } });
    if (!a.labels.length) a.labels.push('全部已接入信源');
    return a;
  }
  function applyAuto(q) {
    var a = parseAuto(q);
    Q.srcs = a.srcs || allKeys();
    Q.explicitSrc = !!a.srcs;
    LAST.explicitSrc = a.srcs || null;
    Q.time = 'all'; Q.biz = 'all';
    LAST.auto = a;
    LAST.autoNote = a.labels.join(' · ');
    return a;
  }
  function passTime(d) {
    var a = LAST.auto || {};
    if (LAST.auto && LAST.auto.regionOnly && String(d.cat || '') === '答记者问') return false;
    if (a.from && (!d.date || d.date < a.from)) return false;
    if (a.year && String(d.date || '').slice(0, 4) !== a.year) return false;
    return true;
  }
  function passBiz(d, q) {
    var a = LAST.auto || {};
    var rawQ = String(q || '');
    if (/个人消费贷款财政贴息/.test(rawQ)) {
      var title = String(d.title || '');
      if (/住房|购房|房贷|设备更新|经营性|助学|文旅体/.test(title)) return false;
      var ttl = String(d.title || ''), body = String(d.text || '').slice(0, 8000);
      if (/个人消费贷款财政贴息|个人消费贷款.*贴息|贴息.*个人消费贷款/.test(ttl)) return true;
      if (/个人消费贷款财政贴息/.test(body)) return true;
      return false;
    }
    if (!a.biz || !a.biz.length) return true;
    var blob = d._t + ' ' + d._tag + ' ' + d._s;
    var hit = false;
    a.biz.forEach(function (n) {
      if (hit) return;
      var b = BIZ_ALIAS.filter(function (x) { return x.n === n; })[0];
      if (b && b.re.test(blob)) hit = true;
    });
    return hit;
  }
  // 地区过滤（V7.0）：自然语言识别到的发布地区/适用地区，命中任一即通过；未指定地区不过滤
  function passRegion(d) {
    var a = LAST.auto || {};
    if (!a.regions || !a.regions.length) return true;
    var dr = d.region || '全国', ar = d.applyRegion || dr || '全国';
    var hit = a.regions.some(function (r) {
      var short = r.replace(/[省市自治区]/g, '');
      return (dr === r || ar === r || dr.indexOf(short) >= 0 || ar.indexOf(short) >= 0) && dr !== '全国' && ar !== '全国';
    });
    return hit;
  }
  function srcAliasHit(d, k) {
    var issuer = String(d.puborg || d.org || ''), title = String(d.title || ''), blob = issuer + ' ' + title;
    if (k === '国家发展改革委') return /国家发展和改革委员会|国家发展改革委|发展改革委|发改委/.test(blob);
    if (k === '商务部') return /商务部/.test(blob);
    if (k === '财政部') return /财政部/.test(blob);
    if (k === '中国人民银行') return /中国人民银行|人民银行|央行/.test(blob);
    if (k === '国家金融监督管理总局') return /金融监督管理总局|金融监管总局|银保监|银监会|保监会/.test(blob);
    return false;
  }
  function passSrc(d) {
    if (DISABLED.indexOf(d.orgk) >= 0) return false;
    return Q.srcs.some(function (k) { return k === d.orgk || srcAliasHit(d, k); });
  }
  /* 路线③ 降权：原先 L1=+2.2、近半年=+3 会让「标题带热词的高权威新文件」压过真正精准的老文件。
     下调后由业务词相关性主导排序，权威/时效只作轻微调节。 */
  function authorityBonus(d) { return d.level && /L1/.test(d.level) ? 0.8 : 0.4; }
  function recency(d) {
    if (!d.date) return 0;
    var days = (Date.now() - new Date(d.date).getTime()) / 86400000;
    if (days < 0) days = 0;
    return days < 180 ? 1 : days < 365 ? 0.7 : days < 1095 ? 0.3 : 0;
  }
  /* 路线③ 核心词硬过滤：查询明确命中某业务词族时，候选必须命中该词族的核心词之一，
     避免「预借现金」被泛词「取现/现金」带出「财政金融协同促内需」这类无关文件。
     仅对高区分度词族启用；低区分度词（如现金分期在库中无专文）不启用，避免误杀。 */
  var LOCK_GROUPS = [
    { trigger: /预借现金|信用卡取现|取现/, must: /预借现金|取现|信用卡.*(章程|合约|业务)|透支|现金提取/ },
    { trigger: /综合融资成本|息费披露/, must: /综合融资成本|融资成本|息费|收费项目|明示/ }
  ];
  function lockFor(q) {
    for (var i = 0; i < LOCK_GROUPS.length; i++) if (LOCK_GROUPS[i].trigger.test(q)) return LOCK_GROUPS[i];
    return null;
  }
  /* V6.3 五级检索优先级打分：
     ① 文号精确 ② 完整业务词 ③ 标题匹配 ④ 正文条款匹配 ⑤ 相关词扩展
     每一级权重递减，确保"完整业务词命中标题"胜过"泛词命中正文"，并叠加概念隔离降权。 */
  function score(d, toks, rel, wh, intent) {
    var s = 0, hit = 0;
    // ① 文号精确匹配（最高优先级）
    if (wh) {
      var dwh = norm(d.wenhao), qwh = norm(wh);
      if (dwh && dwh === qwh) s += 120;
      else if (dwh && dwh.replace(/第|号/g, '') === qwh.replace(/第|号/g, '')) s += 90;
      else return 0; // 文号精确检索不返回无关政策
    }
    // ② 完整业务关键词命中（第二优先级）
    if (intent && intent.fullTerms && intent.fullTerms.length) {
      intent.fullTerms.forEach(function (w) {
        var wl = String(w).toLowerCase();
        if (d._t.indexOf(wl) >= 0) { s += 26; hit++; }        // 完整业务词命中标题
        else if (d._tag.toLowerCase().indexOf(wl) >= 0) { s += 16; hit++; }
        else if (d._s.indexOf(wl) >= 0) { s += 6; hit++; }     // 命中正文条款
      });
      // 原文表述（familyTerms）命中：作为"正文条款匹配"计入，防止"提前结清"等同义表述被漏
      (intent.familyTerms || []).forEach(function (w) {
        var wl = String(w).toLowerCase();
        if (wl.length < 3) return;
        if (d._t.indexOf(wl) >= 0) { s += 12; hit++; }
        else if (d._s.indexOf(wl) >= 0) { s += 8; hit++; }
      });
    }
    // ③ 标题匹配 ④ 正文/标签匹配（泛词，权重低于完整业务词）
    // V6.3：完整业务词存在时，其内部拆出的 2-gram 碎片（如"账单分期"→"单分"）只加分、不计入 hit；
    // 这样"出单分支机构"这类纯碎片误召回因 hit=0 被过滤，而含真实业务词的文档仍正常命中。
    var fullList = (intent && intent.fullTerms) || [];
    toks.forEach(function (t) {
      var frag = t.length === 2 && fullList.some(function (f) { return f.length > 2 && f.indexOf(t) >= 0; });
      // 碎片仅在「正文」降权（正文最易出现跨词误命中，如"出单分支"含"单分"）；
      // 标题/标签里的碎片多为真实业务词（如"还款"），保持正常计分，避免"提前还款"被误杀。
      if (d._t.indexOf(t) >= 0) { s += t.length >= 3 ? 10 : 6; hit++; }
      if (d._tag.toLowerCase().indexOf(t) >= 0) { s += 5; hit++; }
      if (d._s.indexOf(t) >= 0) { s += frag ? 0.2 : 1.2; if (!frag) hit++; }
      if (d.wenhao && d.wenhao.indexOf(t) >= 0) { s += 3; hit++; }
    });
    if (!hit && !wh) return 0;
    // ⑤ 相关词扩展（最低优先级）
    if (rel.length) rel.forEach(function (w) {
      var wl = w.toLowerCase();
      if (d._t.indexOf(wl) >= 0) s += 2.6;
      if (d._tag.toLowerCase().indexOf(wl) >= 0) s += 1.6;
      if (d._s.indexOf(wl) >= 0) s += .4;
    });
    if (d.text && d.text.length > 400) s += 0.8;
    if (d.cat === '政策原文') s += 1.2;
    if (d.effect && /现行有效/.test(d.effect)) s += 0.8;
    s += authorityBonus(d) + recency(d);
    s += isolationPenalty(d, intent || { fullTerms: [], excludeTerms: [] });
    return s > 0 ? s : (wh ? s : 0);
  }
  /* V6.3：直接相关 / 延伸参考 分类依据
     直接相关 = 文号精确 或 完整业务词命中(标题/标签/正文) 或 高区分度词族硬命中
     延伸参考 = 仅靠泛词/相关词/正文弱命中（未命中完整业务词） */
  /* V6.4.1：用户给出完整政策标题（《》内或整句）时视为精准命中，不得再提示“未找到直接依据” */
  function plainTitle(s) {
    return String(s || '').toLowerCase().replace(/[\s《》〈〉\[\]【】（）()“”"'，。,.、：:；;!！？?—_\-]/g, '');
  }
  function queryTitle(q) {
    var m = String(q || '').match(/《([^》]{4,})》/);
    return plainTitle(m ? m[1] : q);
  }
  function relevanceTier(d, q, wh, intent) {
    if (wh && norm(d.wenhao) === norm(wh)) return 'direct';
    var qt = queryTitle(q), dt = plainTitle(d.title);
    if (qt.length >= 6 && dt && (dt === qt || dt.indexOf(qt) >= 0 || (qt.length >= 14 && qt.indexOf(dt) >= 0 && dt.length >= 6))) return 'direct';
    if (intent && intent.fullTerms && intent.fullTerms.length) {
      var blob = d._t + ' ' + d._tag + ' ' + d._s;
      var fullHit = (intent.fullTerms || []).concat(intent.familyTerms || []).some(function (w) { return w.length >= 3 && blob.indexOf(String(w).toLowerCase()) >= 0; });
      if (fullHit) return 'direct';
    }
    var lock = lockFor(q);
    if (lock && lock.must.test(d._t + ' ' + d._tag + ' ' + d._s)) return 'direct';
    return 'extended';
  }
  function localSearch(q, ignoreScope) {
    var wh = detectWenhao(q), toks = tokens(q), rel = expand(q), intent = analyzeIntent(q);
    var rows = [], lock = wh ? null : lockFor(q);
    DOCS.forEach(function (d) {
      var regionSpecified = !!(LAST.auto && LAST.auto.regions && LAST.auto.regions.length);
      var regionPass = passRegion(d);
      if (!ignoreScope && (!passSrc(d) || !passTime(d) || !passBiz(d, q))) return;
      var sc = score(d, toks, rel, wh, intent);
      if (Q.explicitSrc && Q.srcs.length === 1 && Q.srcs[0] === '国家发展改革委') {
        var iss = String(d.puborg || d.org || ''), ttl = String(d.title || '');
        if (!/国家发展改革委|发展改革委|发改委/.test(iss + ' ' + ttl)) sc = 0;
        if (/以旧换新|设备更新/.test(ttl)) sc = 0;
      }
      if (sc > 0) {
        d._reason = [];
        if (Q.explicitSrc) { var issuer = String(d.puborg || d.org || ''); var srcHit = Q.srcs.indexOf(d.orgk) >= 0 || Q.srcs.some(function(k){ return k === '国家发展改革委' ? /国家发展改革委|发展改革委|发改委/.test(issuer) : (k === '商务部' && /商务部/.test(issuer)); }); d._reason.push(srcHit ? '发布机构匹配' : '相关参考'); }
        if (LAST.auto && LAST.auto.regionOnly) {
          var localHit = regionPass && d.applyRegion && d.applyRegion !== '全国';
          var nationalHit = !regionPass && (d.region === '全国' || d.applyRegion === '全国');
          if (localHit) { d._tier = 'direct'; sc += 30; d._reason.push('地方直接相关'); }
          else { d._tier = 'extended'; sc = Math.min(sc, 1); d._reason.push('全国性适用（不纳入地方命中）'); }
          if (!regionPass && /优化实施个人消费贷款财政贴息政策有关事项的通知|关于印发《个人消费贷款财政贴息政策实施方案》的通知|财政部等三部门制定印发/.test(String(d.title||''))) sc = 8;
        }
        rows.push({ d: d, s: sc, local: !!(LAST.auto && LAST.auto.regionOnly && d.applyRegion && d.applyRegion !== '全国') });
      }
    });
    if (wh && rows.length) rows.sort(function (a, b) { return b.s - a.s; });
    else rows.sort(function (a, b) { return b.s - a.s || String(b.d.date || '').localeCompare(String(a.d.date || '')); });
    // 核心词硬过滤：仅对高区分度业务词族生效；若过滤后为空则软降级回退，避免零结果
    if (lock && rows.length) {
      var tight = rows.filter(function (r) {
        var d = r.d, blob = d._t + ' ' + d._tag + ' ' + d._s;
        return lock.must.test(blob);
      });
      if (tight.length) rows = tight;
    }
    // 分类 + 命中证据，挂到 LAST 供渲染使用
    var direct = [], extended = [], ev = {};
    rows.forEach(function (r) {
      if (!(LAST.auto && LAST.auto.regionOnly)) r.d._tier = relevanceTier(r.d, q, wh, intent);
      ev[r.d.id] = matchEvidence(r.d, q, intent);
      if (r.d._tier === 'direct') direct.push(r.d); else extended.push(r.d);
    });
    LAST.intent = intent; LAST.evidence = ev;
    LAST.direct = direct; LAST.extended = extended;
    return rows.map(function (r) { return r.d; });
  }
  /* 实时联网检索：中国政府网政策检索公开接口（实测支持跨域） */
  var liveCache = {};
  function fetchJSON(url, ms) {
    return new Promise(function (resolve) {
      var done = false, ctl = window.AbortController ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctl) ctl.abort(); if (!done) { done = true; resolve(null); } }, ms || 7000);
      fetch(url, ctl ? { signal: ctl.signal } : {}).then(function (r) { return r.json(); }).then(function (j) {
        if (done) return; done = true; clearTimeout(timer); resolve(j);
      }).catch(function () { if (!done) { done = true; clearTimeout(timer); resolve(null); } });
    });
  }
  function liveSearch(q) {
    var wh = detectWenhao(q);
    if (wh || !liveAllowed()) return Promise.resolve([]);
    var key = q + '|' + today();
    if (liveCache[key]) return Promise.resolve(liveCache[key]);
    var url = 'https://sousuo.www.gov.cn/search-gov/data?t=zhengce&q=' + encodeURIComponent(q) + '&p=1&n=10&timetype=timeqb&sort=score&sortType=1&type=gwyzcwjk';
    return fetchJSON(url, 7000).then(function (j) {
      if (!j || !j.searchVO) return [];
      var out = [], seen = {};
      var cm = j.searchVO.catMap || {};
      Object.keys(cm).forEach(function (k) {
        (cm[k].listVO || []).forEach(function (it) {
          var t = String(it.title || '').replace(/<[^>]+>/g, '').trim();
          var u = it.url || '';
          if (!t || !u || seen[u]) return; seen[u] = 1;
          var cat = /答记者问/.test(t) ? '答记者问' : (/解读/.test(t) ? '官方解读' : '政策原文');
          out.push({
            id: 'live_' + Math.abs(hash(u)), title: t, wenhao: it.wenhao || '', org: it.fwdw || '中国政府网', date: (it.pubtimeStr || '').replace(/\./g, '-'),
            cat: cat, kind: '监管政策', url: u, summary: String(it.summary || '').replace(/<[^>]+>/g, '').slice(0, 200), text: '', tags: [],
            level: 'L1 官方权威', source: '中国政府网·实时检索', live: true, orgk: '中国政府网（国务院）',
            _t: t.toLowerCase(), _s: (String(it.summary || '').replace(/<[^>]+>/g, '') + ' ' + t).toLowerCase(), _tag: ''
          });
        });
      });
      var pcs = primaries(q);
      if (pcs.length) out = out.filter(function (d) { var b = (d.title + ' ' + d.summary).toLowerCase(); return pcs.some(function (k) { return b.indexOf(k) >= 0; }); });
      liveCache[key] = out;
      return out;
    });
  }
  function hash(s) { var h = 0; for (var i = 0; i < s.length; i++) { h = (h * 31 + s.charCodeAt(i)) | 0; } return h; }
  function liveAllowed() { return Q.srcs.indexOf('中国政府网（国务院）') >= 0 && DISABLED.indexOf('中国政府网（国务院）') < 0; }
  function mergeLive(local, live, q) {
    var seenU = {}, seenT = {};
    var out = [];
    local.forEach(function (d) { seenU[d.url] = 1; seenT[(d.title || '').replace(/[^\u4e00-\u9fa5]/g, '').slice(0, 14)] = 1; out.push(d); });
    var added = 0;
    if (!liveAllowed()) return { rows: out, added: 0, skipped: true };
    live.forEach(function (d) {
      var k = (d.title || '').replace(/[^\u4e00-\u9fa5]/g, '').slice(0, 14);
      if (seenU[d.url] || seenT[k]) return;
      var a = LAST.auto || {};
      if (a.from && (!d.date || d.date < a.from)) return;
      if (a.year && String(d.date || '').slice(0, 4) !== a.year) return;
      seenU[d.url] = 1; seenT[k] = 1; if (!BYID[d.id]) BYID[d.id] = d; out.push(d); added++;
    });
    // 统一按相关度重新排序：本地与实时结果使用同一打分口径
    if (q) {
      var toks = tokens(q), rel = expand(q);
      var scored = out.map(function (d) { return { d: d, s: score(d, toks, rel, '') }; });
      scored.sort(function (a, b) { return b.s - a.s || String(b.d.date || '').localeCompare(String(a.d.date || '')); });
      out = scored.map(function (x) { return x.d; });
    }
    return { rows: out, added: added };
  }

  /* ================= 规则化提取（结果页展示已移除，保留供详情页用） ================= */
  function sents(txt) {
    if (!txt) return [];
    return String(txt).split(/[\n。；]/).map(function (s) { return s.replace(/\s+/g, ' ').trim(); }).filter(function (s) { return s.length >= 8; });
  }
  function pick(list, re, n) {
    var out = [];
    for (var i = 0; i < list.length && out.length < (n || 3); i++) if (re.test(list[i])) out.push(list[i]);
    return out;
  }
  function cite(doc, txt) {
    return '<span class="cite" data-cite="' + esc(doc.id) + '" data-txt="' + esc(txt.slice(0, 40)) + '">' + esc((doc.wenhao || '').replace(/〔\d{4}〕/, '').slice(0, 6) || '原文') + '</span>';
  }
  function buildBrief(q, rows) {
    var top = rows.slice(0, 5);
    if (!top.length) return null;
    var lead = '', basis = [], scope = [], keys = [], impact = [], todo = [];
    var d0 = top[0];
    var sum0 = (d0.summary || d0.text || '').split(/[。\n]/)[0];
    lead = '<b>' + esc(d0.title) + '</b>' + (d0.wenhao ? '（' + esc(d0.wenhao) + '）' : '') + '，' + esc(d0.org || '') + (d0.date ? '，' + esc(d0.date) + '发布' : '') + '。' + esc(sum0) + '。';
    top.slice(0, 4).forEach(function (d, i) {
      basis.push('<li><a href="#/doc/' + esc(d.id) + '" style="color:inherit">' + esc(d.title) + '</a> ' + (d.wenhao ? '<span class="tag">' + esc(d.wenhao) + '</span>' : '') + ' <span class="tag">' + esc(d.cat) + '</span></li>');
    });
    top.forEach(function (d) {
      var ss = sents((d.clauses && d.clauses.length ? d.clauses.map(function (c) { return c.text; }).join('\n') : d.text) || d.summary || '');
      pick(ss, /适用|对象|所称|针对|居民个人|借款人|持卡人|境内|个人消费贷款/, 2).forEach(function (s) { if (scope.length < 3) scope.push({ d: d, t: s }); });
      pick(ss, /自\s*\d{4}年|\d{4}年\d{1,2}月\d{1,2}日起|期限|上限|不得超过|不超过|比例|个百分点|\d+(\.\d+)?%|元/, 3).forEach(function (s) { if (keys.length < 5) keys.push({ d: d, t: s }); });
    });
    // 业务影响
    var blob = q + ' ' + top.map(function (d) { return d._t + d._tag; }).join(' ');
    if (/信用卡|分期|取现|预借/.test(blob)) impact.push('信用卡条线：分期与预借现金业务的授信额度、期限、息费展示口径需按依据文件逐条复核；存量协议在过渡期内按原约定执行，新增业务应按新口径改造系统与话术。');
    if (/财政贴息|贴息/.test(blob)) impact.push('消费信贷条线：贴息范围、比例与单户上限直接影响客户实际融资成本，需同步更新宣传口径、贴息台账及与财政/经办机构的对账流程。');
    if (/融资成本|息费|利率|年化/.test(blob)) impact.push('定价与披露：需在线下合同、APP 借款页、账单中同时展示年化利率与综合融资成本，确保息费计算方式、示例与实际一致。');
    if (/消费者|营销|催收/.test(blob)) impact.push('消保与营销：营销宣传、催收话术、投诉处理需与依据文件的禁止性规定对齐，留存可回溯的记录。');
    if (!impact.length) impact.push('与信用卡、消费金融条线关联度有限，建议由合规条线判断是否需要纳入制度对标清单。');
    // 待确认
    var noFull = top.filter(function (d) { return !d.text || d.text.length < 300; });
    if (noFull.length) todo.push('《' + noFull[0].title.slice(0, 24) + '》等 ' + noFull.length + ' 份文件未收录完整正文，结论以官网原文为准。');
    var hasQA = top.some(function (d) { return d.qa || d.qaDocId || d.cat === '答记者问'; }) || rows.slice(0, 12).some(function (d) { return d.cat === '答记者问'; });
    if (!hasQA) todo.push('本轮未检索到配套官方解读或答记者问原文，背景说明需人工核验。');
    todo.push('以上为对已收录原文的条款抽取与规则化归纳形成的政策要点（非大模型解读），不构成合规意见；具体适用请以发布机构正式文本为准。');
    return { lead: lead, basis: basis, scope: scope, keys: keys, impact: impact, todo: todo, d0: d0 };
  }

  /* ================= 路由与渲染 ================= */
  var ROUTES = ['/', '/search', '/feed', '/kb', '/compare', '/doc'];
  function parseHash() {
    var h = location.hash.replace(/^#/, '') || '/';
    var parts = h.split('?'), seg = (parts[0] || '/').split('/').filter(Boolean), qs = {};
    (parts[1] || '').split('&').filter(Boolean).forEach(function (kv) { var p = kv.split('='); qs[p[0]] = decodeURIComponent(p[1] || ''); });
    return { path: '/' + (seg[0] || ''), param: seg[1] ? decodeURIComponent(seg[1]) : '', qs: qs };
  }
  function go(hash) { location.hash = hash; }
  function navRender(path) {
    var items = [['#/search', '01', '政策检索', 'i-search'], ['#/feed', '02', '政策动态', 'i-bell'], ['#/kb', '03', '政策知识库', 'i-book'], ['#/compare', '04', '政策对比', 'i-compare']];
    var cur = path === '/' ? '/search' : path;
    $('#nav').innerHTML = items.map(function (it) {
      return '<a href="' + it[0] + '" class="' + (cur === it[0].slice(1) ? 'on' : '') + '"><span class="num">' + it[1] + '</span>' + ico(it[3]) + '<span>' + it[2] + '</span></a>';
    }).join('');
    $('#sideRecent').innerHTML = RECENT.length
      ? '<h5>最近检索</h5>' + RECENT.map(function (r) { return '<a class="recent-item" href="#/search?q=' + encodeURIComponent(r.q) + '" title="' + esc(r.q) + '">' + esc(r.q) + '</a>'; }).join('')
      : '<h5>最近检索</h5><div class="hint" style="padding:0 8px;font-size:12px">暂无记录</div>';
  }

  /* ---------- 首页 ---------- */
  function pinsHTML() {
    var list = PINS.map(function (id) { return BYID[id]; }).filter(Boolean);
    if (!list.length) return '';
    var show = PIN_EXPAND ? list : list.slice(0, 5);
    return '<div class="pin-sec"><h3>' + ico('i-pin') + '我的置顶'
      + '<span>仅保存在当前浏览器，不跨设备同步</span></h3>'
      + '<div class="pin-list">' + show.map(function (d, i) {
        var up = updateInfo(d);
        return '<div class="pin-card">'
          + '<div class="pin-main"><a href="#/doc/' + esc(d.id) + '" class="pin-title">' + esc(d.title) + '</a>'
          + '<div class="pin-meta"><span>' + esc(d.org || d.orgk || '—') + '</span><span>' + esc(d.date || '—') + '</span>'
          + '<span class="tag ' + (/有效|现行/.test(d.effect || '') ? '' : 'warn') + '">' + esc(d.effectStatus || d.effect || '效力未标注') + '</span></div>'
          + (PIN_NOTES[d.id] ? '<div class="pin-note">备注：' + esc(PIN_NOTES[d.id]) + '</div>' : '')
          + '<button class="pin-note-btn" data-act="pinnote" data-id="' + esc(d.id) + '">' + (PIN_NOTES[d.id] ? '编辑备注' : '添加备注') + '</button>'
          + (up ? '<div class="pin-update">' + ico('i-question', 'ico-14') + '<span>' + esc(up.label) + '：</span><a href="#/doc/' + esc(up.id) + '">' + esc(up.title) + '</a></div>' : '')
          + '</div>'
          + '<div class="pin-ops">'
          + (PIN_EXPAND ? '<button class="icon-btn" data-act="pinup" data-id="' + esc(d.id) + '" title="上移"' + (i === 0 ? ' disabled' : '') + '>↑</button>'
            + '<button class="icon-btn" data-act="pindown" data-id="' + esc(d.id) + '" title="下移"' + (i === list.length - 1 ? ' disabled' : '') + '>↓</button>' : '')
          + '<button class="pin-btn on sm" data-act="pin" data-id="' + esc(d.id) + '" title="取消置顶">' + ico('i-pin', 'ico-14') + '取消</button>'
          + '</div></div>';
      }).join('') + '</div>'
      + (list.length > 5 || PIN_EXPAND ? '<button class="pin-expand" data-act="pinexpand">' + (PIN_EXPAND ? '收起' : '展开全部 ' + list.length + ' 条并调整排序') + '</button>' : '')
      + '</div>';
  }
  var DEMOS = [
    { k: 'source', t: '查政策原文', d: '《关于进一步促进信用卡业务规范健康发展的通知》', q: '关于进一步促进信用卡业务规范健康发展的通知' },
    { k: 'interpret', t: '看政策解读', d: '个人消费贷款财政贴息政策：适用范围和要求', q: '个人消费贷款财政贴息政策 适用范围 政策要求' },
    { k: 'ask', t: '问业务规定', d: '信用卡现金分期资金用途有哪些限制？', q: '信用卡现金分期资金用途有哪些限制' },
    { k: 'compare', t: '比政策变化', d: '财政贴息政策实施方案 vs 优化实施通知', q: '' }
  ];
  function heroHTML() {
    var latest = DOCS.filter(function (d) { return d.kind !== '媒体资讯' && d.date; }).slice(0, 6);
    // V6.4.1：首页不展示数据规模指标；统计能力保留在后台与检索结果数量中
    return '<div class="page">'
      + '<div class="hero">'
      + '<img class="hero-ip" src="assets/小龙虾_IP_透明底.png" alt="政策虾">'
      + '<h1>今天想了解<em>什么政策</em>？</h1>'
      + '<p class="sub">政策精准检索 · 政策要点解读 · 政策原文溯源</p>'
      + (OFFLINE ? '<div class="offline-badge">' + ico('i-check', 'ico-14') + ' 离线演示版 · 数据更新 ' + DATA_DATE + '</div>' : '')
      + '<div class="searchbox">'
      + '<div class="sb-row">' + ico('i-search') + '<input id="q" type="text" autocomplete="off" placeholder="请输入政策名称、文号、关键词或具体业务问题" value="">'
      + '<button class="sb-send" id="goBtn" title="检索">' + ico('i-send', 'ico-16') + '</button></div>'
      + '</div>'
      + pinsHTML()
      + '<div class="demo-scenes"><h3>典型应用场景</h3><div class="demo-grid">'
      + DEMOS.map(function (x) {
        return '<button class="demo-card" data-act="demo" data-demo="' + x.k + '"><b>' + x.t + '</b><span>' + esc(x.d) + '</span></button>';
      }).join('') + '</div></div></div>'
      + '<div class="home-sec"><h3>' + ico('i-bell') + '最新政策动态<span>仅收录权威政策文件与正式行业自律规范</span></h3><div class="dyn-list">'
      + latest.map(function (d) {
        return '<a class="dyn-row" href="#/doc/' + d.id + '"><span class="tag ' + (d.cat === '政策原文' ? 'coral' : 'blue') + '">' + esc(d.cat) + '</span><span class="t">' + esc(d.title) + '</span><span class="d">' + esc(d.date || '') + '</span></a>';
      }).join('')
      + '</div></div></div>';
  }
  function renderHome(page) {
    page.innerHTML = heroHTML();
    bindHero();
  }
  function bindHero() {
    var btn = $('#goBtn'), inp = $('#q');
    if (!btn) return;
    function submit() { var v = (inp.value || '').trim(); if (!v) { toast('请输入要检索的政策名称、文号或业务问题'); return; } go('#/search?q=' + encodeURIComponent(v)); }
    btn.onclick = submit;
    inp.onkeydown = function (e) { if (e.key === 'Enter') submit(); };
    setTimeout(function () { try { inp.focus(); } catch (e) { } }, 60);
  }

  /* ---------- 检索结果页 ---------- */
  function renderSearch(page, qs) {
    var q = qs.q || '';
    if (!q) { renderHome(page); return; }
    LAST.q = q; LAST.tab = '全部';
    applyAuto(q);
    page.innerHTML = '<div class="page">'
      + '<div class="searchbar">'
      + '<button class="icon-btn" id="backHome" title="返回首页">' + ico('i-chevron', 'ico-16') + '</button>'
      + ico('i-search')
      + '<input id="q" type="text" value="' + esc(q) + '" placeholder="请输入政策名称、文号、关键词或具体业务问题">'
      + '<button class="btn pri sm" id="goBtn">' + ico('i-search', 'ico-14') + '检索</button>'
      + '</div>'
      + '<div class="sec-title" style="margin-top:4px"><i class="bar"></i>相关政策文件<span id="liveState"></span></div>'
      + '<div class="res-tabs" id="resTabs"></div>'
      + '<div class="res-list" id="resList"></div>'
      + '</div>';
    var inp = $('#q');
    function submit() { var v = (inp.value || '').trim(); if (v) go('#/search?q=' + encodeURIComponent(v)); }
    inp.onkeydown = function (e) { if (e.key === 'Enter') submit(); };
    $('#goBtn').onclick = submit;
    var bh = $('#backHome'); if (bh) bh.onclick = function () { go('#/'); };
    var rows = localSearch(q);
    if (LAST.explicitSrc && LAST.explicitSrc.length) {
      var from = [], ref = [];
      rows.forEach(function (d) { ((d._reason || []).indexOf('相关参考') >= 0 ? ref : from).push(d); });
      rows = from.concat(ref);
    }
    LAST.rows = rows; LAST.brief = buildBrief(q, rows); LAST.liveState = 'local';
    renderResults();
    // 记录最近检索
    if (!RECENT.length || RECENT[0].q !== q) {
      RECENT = [{ q: q, n: rows.length, at: today() }].concat(RECENT.filter(function (r) { return r.q !== q; })).slice(0, 8);
      LS.set('recent', RECENT); navRender('/search');
    }
    // 联网检索：离线演示版不发起任何外部请求
    if (!OFFLINE && !detectWenhao(q)) {
      $('#liveState').innerHTML = '<span class="live-dot"></span>本地索引 ' + rows.length + ' 条 · 正在联网检索中国政府网…';
      var token = q;
      liveSearch(q).then(function (live) {
        if (LAST.q !== token) return;
        var mr = mergeLive(rows, live, q);
        LAST.rows = mr.rows; LAST.liveN = mr.added;
        LAST.liveState = mr.skipped ? 'local' : (live.length ? 'ok' : 'fail');
        LAST.brief = buildBrief(q, mr.rows);
        renderResults();
      });
    } else {
      // V6.4.1：离线模式没有“文号精确检索”联网分支，不得把普通关键词误标为文号检索
      LAST.liveState = OFFLINE ? 'local' : 'wenhao';
      renderResults();
    }
  }
  function hitTitle(t, q) {
    var toks = tokens(q).filter(function (t) { return t.length >= 2; });
    var intent = LAST.intent || {};
    var terms = (intent.fullTerms || []).concat(toks);
    var out = esc(t);
    terms.slice(0, 8).forEach(function (k) {
      if (!k || k.length < 2) return;
      try { out = out.replace(new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), function (m) { return '<mark>' + m + '</mark>'; }); } catch (e) { }
    });
    return out;
  }
  /* 命中依据片段：展示命中的原文片段并高亮关键词，让用户知道为什么推荐 */
  function evidenceHTML(d) {
    var ev = (LAST.evidence || {})[d.id] || [];
    if (!ev.length) return '';
    var top = ev.slice(0, 2);
    return '<div class="res-hit"><span class="hit-label">' + ico('i-eye', 'ico-14') + '命中依据</span>'
      + top.map(function (x) {
        var frag = esc(x.frag);
        try { frag = frag.replace(new RegExp(x.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), function (m) { return '<mark>' + m + '</mark>'; }); } catch (e) { }
        return '<span class="hit-frag"><em>' + esc(x.field) + '</em>' + frag + '</span>';
      }).join('') + '</div>';
  }
  /* 政策提问：直接给出命中的真实条款依据，不做生成式回答 */
  function questionish(q) { return /[？?]/.test(q) || /(哪些|什么|如何|是否|吗|限制|要求|依据|怎么|规定)/.test(q); }
  function basisHTML(q, rows) {
    if (!questionish(q)) return '';
    var intent = LAST.intent || {};
    var uniq = function (a) { return a.filter(function (x, i) { return x && a.indexOf(x) === i; }); };
    var strong = uniq((intent.fullTerms || []).concat(intent.familyTerms || []))
      .filter(function (x) { return String(x).length >= 3; }).slice(0, 8);
    var weak = uniq(tokens(q).filter(function (x) { return String(x).length >= 2 && strong.indexOf(x) < 0; })).slice(0, 8);
    var keys = strong.concat(weak);
    if (!keys.length) return '';
    var hits = [];
    rows.slice(0, 10).forEach(function (d) {
      var list = (d.clauses && d.clauses.length) ? d.clauses : [{ label: '', text: d.text || d.summary || '' }];
      list.forEach(function (c) {
        var txt = String(c.text || '').replace(/\s+/g, ' ').trim();
        if (txt.length < 18) return;
        var hs = strong.filter(function (k) { return txt.indexOf(k) >= 0; });
        var hw = weak.filter(function (k) { return txt.indexOf(k) >= 0; });
        if (!hs.length && hw.length < 2) return;
        var score = hs.length * 12 + hw.reduce(function (s, k) { return s + (k.length >= 3 ? 3 : 1); }, 0);
        hits.push({ d: d, c: c, txt: txt, score: score, keys: hs.concat(hw) });
      });
    });
    if (!hits.length) return '';
    hits.sort(function (a, b) { return b.score - a.score; });
    hits = hits.slice(0, 6);
    return '<div class="basis-card"><div class="basis-head">' + ico('i-note', 'ico-16')
      + '<div><b>政策依据查询</b><span>以下为本地真实条款命中结果，非大模型回答；点击「定位原文」查看上下文。</span></div></div>'
      + hits.map(function (x) {
        var frag = x.txt.slice(0, 190) + (x.txt.length > 190 ? '…' : '');
        (x.keys || keys).slice(0, 8).forEach(function (k) {
          try { frag = frag.replace(new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), function (m) { return '<mark>' + m + '</mark>'; }); } catch (e) { }
        });
        return '<div class="basis-item"><p><span class="basis-label">' + esc(x.c.label || '相关条款') + '</span>' + frag + '</p>'
          + '<div class="basis-src"><a href="#/doc/' + esc(x.d.id) + '">' + esc(x.d.title) + '</a>'
          + '<button class="cite" data-cite="' + esc(x.d.id) + '" data-txt="' + esc(x.txt.slice(0, 36)) + '">定位原文</button></div></div>';
      }).join('') + '</div>';
  }
  function resCard(d) {
    var inCmp = CMP.a === d.id || CMP.b === d.id;
    var tierTag = d._tier === 'direct'
      ? '<span class="tag ok">直接相关</span>'
      : '<span class="tag">延伸参考</span>' + ((d._reason || []).some(function (x) { return x.indexOf('全国性适用') >= 0; }) ? '<span class="tag blue">全国性适用</span>' : '');
    return '<article class="res" data-id="' + esc(d.id) + '">'
      + '<div class="res-top"><a class="res-title" href="#/doc/' + esc(d.id) + '">' + hitTitle(d.title, LAST.q) + '</a>'
      + (d.live ? '<span class="badge-live">实时联网</span>' : '') + tierTag + '</div>'
      + '<div class="res-meta"><span>' + esc(d.org || '—') + '</span><i class="dot"></i>'
      + '<span>' + esc((d._reason || []).join('、') || (d.sourceId ? '采集编号 ' + esc(d.sourceId) : '政策发布机构')) + '</span><i class="dot"></i>'
      + (d.wenhao ? '<span>' + esc(d.wenhao) + '</span><i class="dot"></i>' : '')
      + '<span>' + esc(d.date || '—') + '</span><i class="dot"></i>'
      + '<span class="tag ' + (d.cat === '政策原文' ? 'coral' : d.cat === '官方解读' ? 'blue' : d.cat === '答记者问' ? 'ok' : '') + '">' + esc(d.cat) + '</span>'
      + '<span class="tag">' + esc(d.kind || '') + '</span>'
      + (d.applyRegion && d.applyRegion !== '全国' ? '<span class="tag">' + esc(d.applyRegion) + '</span>' : '')
      + ((d._reason || []).indexOf('相关参考') >= 0 ? '<span class="tag warn">相关参考</span>' : '')
      + (d.effect ? '<span class="tag ' + (/现行有效/.test(d.effect) ? 'ok' : 'warn') + '">' + esc(d.effect) + '</span>' : '')
      + '</div>'
      + evidenceHTML(d)
      + '<div class="res-sum">' + hitTitle(d.summary || (d.text || '').slice(0, 150) || '官方栏目条目，点击查看详情与官网原文。', LAST.q) + '</div>'
      + '<div class="res-acts">'
      + '<a class="act" href="#/doc/' + esc(d.id) + '">' + ico('i-file') + '查看原文</a>'
      + '<a class="act" href="#/doc/' + esc(d.id) + '?tab=ai">' + ico('i-note') + '要点提取</a>'
      + '<button class="act' + (inCmp ? ' on' : '') + '" data-act="cmp">' + ico('i-compare') + (inCmp ? '已加入对比' : '加入对比') + '</button>'
      + pinButton(d)
      + (d.url ? '<a class="act" href="' + esc(d.url) + '" target="_blank" rel="noopener">' + ico('i-external') + '官方原文</a>' : '')
      + '</div></article>';
  }
  function renderResults() {
    var list = $('#resList'), tabs = $('#resTabs'), st = $('#liveState');
    if (!list) return;
    var rows = LAST.rows;
    var basis = basisHTML(LAST.q, rows);
    // 状态行
    if (st) {
      var s = '';
      if (LAST.liveState === 'ok') s = '<span class="live-dot on"></span>本地索引 ' + (rows.length - LAST.liveN) + ' 条 + 中国政府网实时接口 ' + LAST.liveN + ' 条（已去重）';
      else if (LAST.liveState === 'fail') s = '<span class="live-dot"></span>本地索引 ' + rows.length + ' 条 · 中国政府网接口本轮未返回，已保留本地结果';
      else if (LAST.liveState === 'wenhao') s = '<span class="live-dot"></span>文号精确检索：本地索引 ' + rows.length + ' 条';
      else if (OFFLINE) {
        var rg = (LAST.auto && LAST.auto.regions || []).join('、');
        var localCount = rows.filter(function(d){return d.applyRegion && d.applyRegion !== '全国';}).length;
        s = '<span class="live-dot"></span>离线演示版：仅检索本地政策库 ' + rows.length + ' 条' + (rg ? ' · ' + rg + '地方文件 ' + localCount + ' 条' : '') + '，不请求外网';
      }
      else if (LAST.liveState === 'local') s = '<span class="live-dot"></span>当前信源范围不含中国政府网实时接口，仅检索本地索引 ' + rows.length + ' 条';
      else s = '<span class="live-dot"></span>本地索引 ' + rows.length + ' 条 · 正在联网检索…';
      st.innerHTML = '<span class="auto-range">已自动识别：' + esc(LAST.autoNote || '全部已接入信源') + '</span> · ' + s;
    }
    // tabs
    var cats = ['全部', '政策原文', '官方解读', '答记者问', '行业自律文件'];
    var cnt = {};
    rows.forEach(function (d) { cnt[d.cat] = (cnt[d.cat] || 0) + 1; });
    tabs.innerHTML = cats.map(function (c) {
      return '<button data-tab="' + c + '" class="' + (LAST.tab === c ? 'on' : '') + '">' + c + '<em>' + (c === '全部' ? rows.length : (cnt[c] || 0)) + '</em></button>';
    }).join('');
    // 列表
    var show = LAST.tab === '全部' ? rows : rows.filter(function (d) { return d.cat === LAST.tab; });
    if (!rows.length) {
      list.innerHTML = '<div class="empty"><b>暂未检索到相关政策依据</b>'
        + (detectWenhao(LAST.q) ? '未找到文号「' + esc(LAST.q) + '」对应的文件；文号检索不做模糊匹配，请核对文号格式（如 财金〔2026〕71号）。' : ((LAST.auto && LAST.auto.regions && LAST.auto.regions.length) ? '当前检索地区暂未收录直接相关政策；全国性文件不计入地方政策命中。' : '可尝试更换关键词，或放宽信源范围与时间筛选。'))
        + '</div>';
      return;
    }
    if (!show.length) { list.innerHTML = '<div class="empty">该类别下暂无真实收录内容，未做任何填充。</div>'; return; }
    {
      // V6.4：依据卡片 + 直接相关优先展示，延伸参考折叠在后
      var dr = show.filter(function (d) { return d._tier === 'direct'; });
      var ex = show.filter(function (d) { return d._tier !== 'direct'; });
      var html = basis;
      if (dr.length) {
        html += '<div class="tier-head"><i class="bar"></i>直接相关 <em>' + dr.length + ' 条</em></div>';
        html += dr.map(resCard).join('');
      } else if (LAST.auto && LAST.auto.regions && LAST.auto.regions.length) {
        html += '<div class="no-direct">' + ico('i-question', 'ico-16') + '<div><b>当前检索地区暂未收录直接相关政策</b><span>下列为适用于全国的正式政策、官方解读与延伸参考；全国性文件不计入地方政策命中，不代表当地未出台配套文件。</span></div></div>';
      } else {
        html += '<div class="no-direct">' + ico('i-question', 'ico-16') + '<div><b>未找到直接对应的政策依据</b><span>下列为可能相关的延伸参考，均未在标题/标签中命中完整业务词「' + esc((LAST.intent && LAST.intent.fullTerms || []).join('、') || LAST.q) + '」，请核对原文后使用。</span></div></div>';
      }
      if (ex.length) {
        html += '<div class="tier-head ext"><i class="bar"></i>延伸参考 <em>' + ex.length + ' 条 · 相关度较低</em></div>';
        html += ex.slice(0, 40).map(resCard).join('');
        if (ex.length > 40) html += '<div class="hint" style="text-align:center;padding:8px">延伸参考仅展示前 40 条</div>';
      }
      list.innerHTML = html;
    }
  }
  function briefHTML(b, n) {
    if (!b) return '';
    function cspan(x) { return '<span class="cite" data-cite="' + esc(x.d.id) + '" data-txt="' + esc(x.t.slice(0, 40)) + '">原文</span>'; }
    return '<div class="card summary-card"><div class="sec-title"><i class="bar"></i>政策要点提取<span>基于 ' + n + ' 条检索结果自动归纳</span></div>'
      + '<div class="disclaim">' + ico('i-question', 'ico-14') + '<span>政策要点提取（非大模型解读）：以下要点由已收录的官方原文与条款按规则抽取、归纳生成，每条均标注可定位的依据；不做推断性结论。</span></div>'
      + '<div class="sum-grid">'
      + '<div class="sum-block lead"><h4>' + ico('i-lightning') + '核心结论</h4><p>' + b.lead + '</p></div>'
      + '<div class="sum-block"><h4>' + ico('i-book') + '政策依据</h4><ul>' + b.basis.join('') + '</ul></div>'
      + '<div class="sum-block"><h4>' + ico('i-user') + '适用范围</h4>'
      + (b.scope.length ? '<ul>' + b.scope.map(function (x) { return '<li>' + esc(x.t) + cspan(x) + '</li>'; }).join('') + '</ul>' : '<p class="muted">检索到的原文未出现明确的适用范围表述，请查看各文件全文。</p>')
      + '</div>'
      + '<div class="sum-block"><h4>' + ico('i-clock') + '关键时间及金额要求</h4>'
      + (b.keys.length ? '<ul>' + b.keys.map(function (x) { return '<li>' + esc(x.t) + cspan(x) + '</li>'; }).join('') + '</ul>' : '<p class="muted">原文中未提取到明确的时间或金额条款。</p>')
      + '</div>'
      + '<div class="sum-block"><h4>' + ico('i-eye') + '相关业务影响</h4><ul>' + b.impact.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul></div>'
      + '<div class="sum-block"><h4>' + ico('i-question') + '待确认事项</h4><ul class="todo">' + b.todo.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul></div>'
      + '</div></div>';
  }

  /* ---------- 政策详情 ---------- */
  function paragraphs(d) {
    var tx = d.text || '';
    if (!tx) return [];
    var arr = tx.split(/\n+/).map(function (s) { return s.trim(); }).filter(function (s) { return s.length > 1; });
    if (arr.length < 2) {
      var s2 = tx.split(/(?<=。)/).map(function (s) { return s.trim(); }).filter(Boolean);
      // 每 2-3 句合并为段
      var out = [], buf = '';
      s2.forEach(function (s) { buf += s; if (buf.length > 90) { out.push(buf); buf = ''; } });
      if (buf) out.push(buf);
      if (out.length) return out;
    }
    return arr;
  }
  /* V6.3 正文状态：区分完整正文/部分正文/仅摘要/仅链接四种，不单纯按长度判断 */
  function textState(d) {
    if (d.textState === '完整正文') return { k: 'full', label: '完整正文' };
    if (d.textState === '部分正文') return { k: 'partial', label: '部分正文' };
    if (d.textState === '仅摘要') return { k: 'abstract', label: '仅摘要' };
    if (d.textState === '仅链接') return { k: 'link', label: '仅链接' };
    var n = (d.text || '').length, cc = (d.clauses || []).length;
    if (cc >= 3 || n >= 1500) return { k: 'full', label: '完整正文' };
    if (n >= 500 || cc >= 1) return { k: 'partial', label: '部分正文' };
    if ((d.summary || '').length >= 20) return { k: 'abstract', label: '仅摘要' };
    if (d.url) return { k: 'link', label: '仅链接' };
    return { k: 'abstract', label: '仅摘要' };
  }
  function hasFull(d) { return !!(d.text && d.text.length >= 300); }
  /* V6.3 政策要素抽取：全部来源于实际正文；抽取不到显示"原文未明确" */
  function policyElements(d) {
    var body = (d.clauses && d.clauses.length ? d.clauses.map(function (c) { return c.text; }).join('\n') : (d.text || '')) || '';
    var ss = sents(body || d.summary || '');
    function find(re, n) { return pick(ss, re, n || 1); }
    function val(arr) { return arr.length ? arr.join('；').slice(0, 160) : '原文未明确'; }
    function one(str) { return (str && str !== '—') ? String(str) : '原文未明确'; }
    var elems = [
      { k: '政策名称', v: one(d.title), src: d.title, loc: false },
      { k: '发文机构', v: one(d.org), src: d.org, loc: false },
      { k: '政策文号', v: one(d.wenhao), src: d.wenhao, loc: false },
      { k: '发布日期', v: one(d.date), src: d.date, loc: false },
      { k: '生效日期', v: one(d.effectiveDate), src: d.effectiveDate, loc: false },
      { k: '有效期限', v: val(find(/有效期|有效期限|施行之日起|至\d{4}年|长期有效/)), src: (find(/有效期|有效期限|施行之日起|至\d{4}年|长期有效/)[0] || ''), loc: true },
      { k: '适用对象', v: val(find(/适用|对象|所称|适用于|适用于本|借款人|持卡人|经办机构/, 2)), src: (find(/适用|对象|所称|适用于/)[0] || ''), loc: true },
      { k: '涉及产品', v: val(find(/信用卡|消费贷款|分期|预借现金|取现|个人贷款|贷款业务/, 2)), src: (find(/信用卡|消费贷款|分期|预借现金/)[0] || ''), loc: true },
      { k: '核心要求', v: val(find(/应当|必须|不得|要求|应|禁止/, 3)), src: (find(/应当|必须|不得|禁止/)[0] || ''), loc: true },
      { k: '限制条件', v: val(find(/不得|禁止|严禁|不得超过|限制|上限/, 2)), src: (find(/不得|禁止|严禁|不得超过/)[0] || ''), loc: true },
      { k: '相关政策依据', v: val(find(/根据|依据|依照|《[^》]+》/, 2)), src: (find(/根据|依据|依照/)[0] || ''), loc: true }
    ];
    return elems;
  }
  function elementsHTML(d) {
    var es = policyElements(d), canDocLocate = textState(d).k === 'full' || textState(d).k === 'partial';
    return '<div class="el-grid">' + es.map(function (e) {
      var canLocate = e.loc && canDocLocate && e.src && e.src !== '原文未明确' && e.src.length >= 4;
      var v = esc(e.v);
      if (canLocate) v = '<span class="el-loc" data-act="locate" data-txt="' + esc(e.src.slice(0, 30)) + '" title="点击定位原文">' + v + ico('i-pin', 'ico-14') + '</span>';
      else if (e.v === '原文未明确') v = '<span class="el-none">原文未明确</span>';
      return '<div class="el-item"><span class="el-k">' + esc(e.k) + '</span><div class="el-v">' + v + '</div></div>';
    }).join('') + '</div>';
  }
  function extractScope(d) {
    var ss = sents((d.clauses && d.clauses.length ? d.clauses.map(function (c) { return c.text; }).join('\n') : d.text) || d.summary || '');
    var r = pick(ss, /适用|对象|所称|针对|居民个人|借款人|持卡人|境内/, 3);
    return r;
  }
  function docAIHTML(d) {
    var sum = (d.summary || d.text || '').split(/[。\n]/)[0];
    var clauses = (d.clauses || []).filter(function (c) { return c.text && c.text.indexOf('未') < 0; });
    var ss = sents(d.text || '');
    var core = clauses.length ? clauses.map(function (c) { return c; }).slice(0, 5) : pick(ss, /应当|不得|禁止|必须|要求|应/, 5);
    var scope = extractScope(d);
    var changes = pick(ss, /调整|提高|降低|新增|扩大|取消|改为|由.{2,12}调整为/, 4);
    var qa = d.qa;
    var html = '<div class="disclaim" style="font-size:11.5px;color:#7C8798;background:#F1F4F8;border-radius:8px;padding:8px 10px;margin-bottom:14px">' + ico('i-question', 'ico-14') + ' 政策要点提取（非大模型解读）：由官方原文条款抽取与规则化归纳生成；标注「原文」可定位到对应条款。</div>';
    html += '<div class="ai-sec"><h4>' + ico('i-lightning') + '一句话概括</h4><p>' + esc(sum || '原文摘要暂缺') + (d.text ? ' <span class="cite" data-cite="' + esc(d.id) + '" data-txt="' + esc((d.text || '').slice(0, 30)) + '">原文</span>' : '') + '</p></div>';
    // 政策背景
    html += '<div class="ai-sec"><h4>' + ico('i-book') + '政策背景</h4>';
    if (qa && qa.text) {
      var qs = sents(qa.text).slice(0, 2);
      html += '<p>' + esc(qs.join('。')) + '。</p><p class="hint">来源：' + esc(qa.title) + '</p>';
    } else if (d.note) {
      html += '<p>' + esc(d.note) + '</p>';
    } else {
      html += '<p class="muted">暂未检索到该文件的官方解读或答记者问，背景信息未做推断。</p>';
    }
    html += '</div>';
    // 核心要求
    html += '<div class="ai-sec"><h4>' + ico('i-note') + '核心要求</h4>';
    if (core.length) {
      html += '<ul>' + core.map(function (c) {
        var t = c.text || c;
        return '<li>' + (c.label ? '<b>' + esc(c.label) + '</b> ' : '') + esc(t) + ' <span class="cite" data-cite="' + esc(d.id) + '" data-txt="' + esc(t.slice(0, 36)) + '">原文</span></li>';
      }).join('') + '</ul>';
    } else html += '<p class="muted">该条目为官方栏目发布信息，未收录逐条条款；请查看原文。</p>';
    html += '</div>';
    // 适用对象
    html += '<div class="ai-sec"><h4>' + ico('i-user') + '适用对象</h4>' + (scope.length ? '<ul>' + scope.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>' : '<p class="muted">原文未出现明确的适用对象表述。</p>') + '</div>';
    // 重要变化
    html += '<div class="ai-sec"><h4>' + ico('i-retry') + '重要变化</h4>' + (changes.length ? '<ul>' + changes.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>' : '<p class="muted">原文未出现调整、提高、新增等变化性表述。</p>') + '</div>';
    // 业务影响
    var imp = [];
    var blob = d._t + ' ' + d._tag + ' ' + (d.text || '');
    if (/信用卡|分期|取现|预借/.test(blob)) imp.push('信用卡业务：涉及分期、预借现金、透支利率与息费展示的，需复核授信额度、期限及合同条款是否一致。');
    if (/贴息/.test(blob)) imp.push('消费信贷：涉及财政贴息范围、比例与上限，需同步更新贴息台账、宣传口径与对账流程。');
    if (/综合融资成本|年化利率|息费|明示/.test(blob)) imp.push('定价披露：合同、借款页、账单需同时明示年化利率与综合融资成本，确保示例与实际一致。');
    if (/消费者|权益|催收|营销/.test(blob)) imp.push('消保与营销：宣传话术、催收行为、投诉处理流程需与禁止性规定对齐并留痕。');
    if (/征信|信用信息/.test(blob)) imp.push('征信管理：信用信息采集、查询、报送与异议处理需符合规定并取得授权。');
    html += '<div class="ai-sec"><h4>' + ico('i-eye') + '信用卡及消费金融业务影响</h4>' + (imp.length ? '<ul>' + imp.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>' : '<p class="muted">与信用卡、消费金融条线无直接关联表述。</p>') + '</div>';
    return html;
  }
  /* V6.3 政策关系链：按 7 类关系分组，纵向时间轴展示。
     判定依据仅限库内显式字段（related/qaDocId/official/QA_FULL），
     不凭标题相似推断修订或替代关系；无据可依的关系标注"原文未明确/未检索到"，绝不臆造。 */
  function chainHTML(d) {
    var rel = (d.related || []).map(function (id) { return BYID[id]; }).filter(Boolean);
    var groups = [
      { k: '原始政策', hint: '本文件', items: d.url ? [{ t: d.title, url: d.url, ext: d.date || '官方原文', self: true }] : [] },
      { k: '上位文件 / 政策依据', hint: '原文引用或明确依据', items: [] },
      { k: '配套实施细则', hint: '库内显式关联', items: [] },
      { k: '官方解读 / 答记者问', hint: '官方原文', items: [] },
      { k: '补充通知', hint: '库内显式关联', items: [] },
      { k: '后续修订文件', hint: '仅依据明确文号/说明', items: [] }
    ];
    // 官方解读 / 答记者问（显式关联：qaDocId / qa / official.url / QA_FULL）
    var qaItems = [];
    if (d.qaDocId && BYID[d.qaDocId]) qaItems.push({ t: BYID[d.qaDocId].title, hash: '#/doc/' + d.qaDocId, ext: BYID[d.qaDocId].date || '答记者问' });
    if (d.qa && d.qa.url) qaItems.push({ t: d.qa.title || '官方解读', url: d.qa.url, ext: '官方解读 ↗', qa: true });
    if (d.official && d.official.url) qaItems.push({ t: d.official.title || '官方发布说明', url: d.official.url, ext: '官方说明 ↗', qa: true });
    groups[3].items = qaItems;
    // 关联文件按日期/文号归入配套细则 / 补充通知 / 后续修订（仅在有明确字段时）
    rel.forEach(function (r) {
      var item = { t: r.title, hash: '#/doc/' + r.id, ext: r.wenhao || r.date || '' };
      var isLater = d.date && r.date && String(r.date).slice(0, 7) > String(d.date).slice(0, 7);
      if (/补充|通知/.test(r.title) && !isLater) groups[4].items.push(item);
      else if (/修改|修订|废止|替代/.test(r.title) && isLater) groups[5].items.push(item);
      else groups[2].items.push(item);
    });
    // 政策依据：从正文引用的《》或"根据…"提取，作为依据链接（若有本地对应则内链）
    var basis = sents(d.text || '').filter(function (s) { return /根据|依据|依照/.test(s); }).slice(0, 2);
    groups[1].items = basis.map(function (s) {
      var m = s.match(/《([^》]+)》/);
      return { t: m ? '《' + m[1] + '》' : s.slice(0, 40), ext: m ? '正文引用' : '依据表述', basis: true };
    });
    var timeline = '<div class="chain-tip">' + ico('i-question', 'ico-14') + ' 仅展示库内有原文引用、文号或官方说明作为依据的关系；标题相似不构成修订/替代关系。</div>';
    timeline += '<div class="chain">' + groups.map(function (g) {
      var body = g.items.length
        ? '<div class="chain-line">' + g.items.map(function (it) {
            var inner = it.hash
              ? '<a class="link" href="' + it.hash + '">' + ico('i-file') + '<span>' + esc(it.t) + '</span><span class="ext">' + esc(it.ext) + '</span></a>'
              : it.url
                ? '<a class="link" href="' + esc(it.url) + '" target="_blank" rel="noopener">' + ico(it.qa ? 'i-note' : 'i-link') + '<span>' + esc(it.t) + '</span><span class="ext">' + esc(it.ext) + '</span></a>'
                : '<div class="link basis"><span>' + esc(it.t) + '</span><span class="ext">' + esc(it.ext) + '</span></div>';
            return '<div class="chain-node">' + inner + '</div>';
          }).join('') + '</div>'
        : '<div class="none">未检索到有据可查的' + esc(g.k) + '</div>';
      return '<div class="chain-group"><b>' + g.k + '<small>' + esc(g.hint) + '</small></b>' + body + '</div>';
    }).join('') + '</div>';
    return timeline + (d.qa && d.qa.text ? '<div class="divider"></div><div class="ai-sec"><h4>' + ico('i-note') + '已关联的官方解读原文</h4><p class="hint" style="margin-bottom:6px">' + esc(d.qa.title) + '</p><div class="doc-body" style="padding:14px 16px">' + paragraphs({ text: d.qa.text }).slice(0, 8).map(function (p) { return '<p style="font-size:13.5px">' + esc(p) + '</p>'; }).join('') + '</div></div>' : '');
  }
  function renderDoc(page, qs, id) {
    var d = BYID[id];
    if (!d) { page.innerHTML = '<div class="page"><div class="empty"><b>未找到该文件</b>它可能来自实时联网检索，未收录到本地索引。</div></div>'; return; }
    // 云端增量政策：正文按需加载（打开详情才读取 details/<id>.json，不在首屏加载全部全文）
    if (d.detailFile && !d._detailLoaded && !(d.text && d.text.length >= 300)) {
      d._detailLoaded = true;
      var detailUrl = DATA_BASE + d.detailFile;
      fetch(detailUrl, { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (det) {
        if (det && det.text) {
          d.text = det.text;
          d.attachments = det.attachments || d.attachments || [];
          if (det.clauses && det.clauses.length) d.clauses = det.clauses;
          d._s = ((d.summary || '') + ' ' + (d.text || '')).toLowerCase();
          d.textState = textState(d);
          if (parseHash().path === '/doc' && parseHash().param === id) renderDoc(page, qs, id);
        }
      }).catch(function () { });
    }
    var ps = paragraphs(d);
    var hl = qs.hl || '';
    var ts = textState(d);
    var tsCls = { full: 'ok', partial: 'coral', abstract: 'warn', link: '' }[ts.k] || '';
    var meta = [
      ['发布机构', d.org || '—'], ['文号', d.wenhao || '—'], ['发布日期', d.date || '—'],
      ['生效时间', d.effectiveDate || '—'], ['效力状态', d.effect || '—'], ['类型', (d.cat || '') + (d.kind ? ' · ' + d.kind : '')]
    ];
    page.innerHTML = '<div class="page" style="padding-bottom:20px">'
      + '<div class="doc-wrap" data-mtab="src">'
      + '<div class="doc-src"><div class="doc-top">'
      + '<button class="btn sm" id="backBtn">' + ico('i-chevron', 'ico-14') + '返回</button>'
      + '<span class="tag coral">' + esc(d.cat) + '</span><span class="tag">' + esc(d.kind || '') + '</span>'
      + '<span class="tag ' + tsCls + '">' + ts.label + '</span>'
      + '<span style="flex:1"></span>'
      + '<button class="btn sm" data-act="cmp" data-id="' + esc(d.id) + '">' + ico('i-compare', 'ico-14') + '加入对比</button>'
      + pinButton(d)
      + '</div>'
      + '<h1 class="doc-h1">' + esc(d.title) + '</h1>'
      + '<div class="meta-grid">' + meta.map(function (m) { return '<div><span>' + m[0] + '</span>' + esc(m[1]) + '</div>'; }).join('') + '</div>'
      + '<div class="tabs-m" data-tabs><button class="on" data-t="src">原文</button><button data-t="el">要素卡片</button><button data-t="ai">要点提取</button><button data-t="trace">溯源</button></div>'
      + '<div class="tabpane on" data-pane="src">'
      + (hasFull(d) ? '<div class="doc-body" id="docBody">' + ps.map(function (p, i) { return '<p data-p="' + i + '"' + (hl && p.indexOf(hl) >= 0 ? ' class="hl"' : '') + '>' + esc(p) + '</p>'; }).join('') + '</div>'
        : '<div class="no-full">' + ico('i-question', 'ico-16') + '<span>该条目未获得完整正文：' + (d.summary ? '以下为已核验的摘要信息，' : '') + '结论请以官网原文为准。</span></div>'
        + '<div class="doc-body" id="docBody">' + (d.summary ? '<p>' + esc(d.summary) + '</p>' : '<p class="off">暂无摘要。</p>') + (d.text ? '<p>' + esc(d.text) + '</p>' : '') + '</div>')
      + '<div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">'
      + (d.url ? '<a class="btn sm pri" href="' + esc(d.url) + '" target="_blank" rel="noopener">' + ico('i-external', 'ico-14') + '打开官方原文</a>' : '<span class="hint">该条目无可用官方链接</span>')
      + '<span class="hint" style="align-self:center">来源：' + esc(d.source || '—') + (d.verify ? ' · ' + esc(d.verify) : '') + '</span>'
      + '</div></div></div>'
      + '<div class="doc-ai">'
      + '<div class="doc-top hide-m"><span class="sec-title" style="margin:0"><i class="bar"></i>政策要素与研究</span></div>'
      + '<div class="src-classify">' + ico('i-question', 'ico-14') + '<span>内容已分类标注：<b>官方原文</b>为发布机构正文；<b>官方解读</b>为官方发布；<b>政策要点提取</b>为规则化归纳（非大模型）；<b>AI辅助分析</b>当前未接入，不做展示。</span></div>'
      + '<div class="tabpane" data-pane="el"><div class="ai-sec"><h4>' + ico('i-text') + '政策要素卡片<span class="hint" style="margin-left:auto;font-weight:400">来源于实际正文，点击可定位原文</span></h4>' + elementsHTML(d) + '</div></div>'
      + '<div class="tabpane on" data-pane="ai">' + docAIHTML(d) + '</div>'
      + '<div class="tabpane" data-pane="trace"><div class="ai-sec"><h4>' + ico('i-link') + '政策溯源及关联文件</h4>' + chainHTML(d) + '</div></div>'
      + '</div></div></div>';
    var back = $('#backBtn');
    if (back) back.onclick = function () {
      // V6.3 返回保留搜索结果与浏览位置：记录来源与滚动位置后返回
      try { sessionStorage.setItem('zc6_backPos', String(window.scrollY || 0)); } catch (e) { }
      if (history.length > 1) history.back(); else go('#/search?q=' + encodeURIComponent(LAST.q || ''));
    };
    // 移动端标签
    $$('[data-tabs] button', page).forEach(function (b) {
      b.onclick = function () {
        $$('[data-tabs] button', page).forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
        var t = b.dataset.t;
        var wrap = $('.doc-wrap', page); if (wrap) wrap.setAttribute('data-mtab', t);
        $$('.tabpane', page).forEach(function (p) { p.classList.toggle('on', p.dataset.pane === t); });
        window.scrollTo({ top: 0, behavior: 'smooth' });
      };
    });
    if (hl) {
      var el = $('.doc-body p.hl', page);
      if (el) setTimeout(function () { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 80);
      else if (hasFull(d)) {
        var need = hl.replace(/\s/g, ''), hit2 = null;
        $$('#docBody p', page).forEach(function (p) { if (!hit2 && p.textContent.replace(/\s/g, '').indexOf(need.slice(0, 8)) >= 0) hit2 = p; });
        if (hit2) { hit2.classList.add('hl'); setTimeout(function () { hit2.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 80); }
        else toast('已打开对应文件，未定位到完全一致的段落，请查看原文全文');
      } else toast('该文件未收录完整正文，已展示已核验信息与官网入口');
    }
    window.__docTabs = function (t) { var b = $('[data-tabs] button[data-t="' + t + '"]', page); if (b) b.click(); };
  }
  function locateClause(docId, txt) {
    var d = BYID[docId]; if (!d) return;
    if (location.hash.indexOf('#/doc/' + docId) === 0) {
      // 已在本页：直接定位
      var ps = $$('#docBody p');
      var hit = null, need = txt ? txt.replace(/\s/g, '') : '';
      [14, 10, 8, 6].forEach(function (n) {
        if (hit || need.length < n) return;
        ps.forEach(function (p) { if (p.textContent.replace(/\s/g, '').indexOf(need.slice(0, n)) >= 0) hit = hit || p; });
      });
      $$('#docBody p.hl').forEach(function (p) { p.classList.remove('hl'); });
      if (hit) { hit.classList.add('hl'); hit.scrollIntoView({ block: 'center', behavior: 'smooth' }); if (window.__docTabs) window.__docTabs('src'); }
      else toast('已打开对应文件，未定位到完全一致的段落，请查看原文全文');
      return;
    }
    go('#/doc/' + docId + '?hl=' + encodeURIComponent(txt.slice(0, 24)));
  }

  /* ---------- 对比 ---------- */
  var DIMS = ['发布机构', '适用对象', '业务范围', '额度要求', '利率要求', '执行期限', '业务限制', '监管要求'];
  function clip2(a) { return a.map(function (x) { return x.length > 78 ? x.slice(0, 78) + '…' : x; }).join('；'); }
  function dimVal(d, dim) {
    var t = (d.clauses && d.clauses.length ? d.clauses.map(function (c) { return c.text; }).join('\n') : (d.text || '')) || d.summary || '';
    var ss = sents(t);
    if (dim === '发布机构') return d.org || '—';
    if (dim === '适用对象') { var a = pick(ss, /适用|对象|所称|借款人|持卡人|居民个人|经办机构/, 2); return a.length ? clip2(a) : '原文未明确'; }
    if (dim === '业务范围') { var b = pick(ss, /信用卡业务|消费贷款|个人贷款业务|分期业务|预借现金业务|透支业务/, 2); return b.length ? clip2(b) : '原文未明确'; }
    if (dim === '额度要求') { var c = pick(ss, /授信额度|额度上限|不得超过|不超过|最高|万元|单户/, 2); return c.length ? clip2(c) : '原文未明确'; }
    if (dim === '利率要求') { var e = pick(ss, /年化利率|利率|息费|手续费|综合融资成本|定价/, 2); return e.length ? clip2(e) : '原文未明确'; }
    if (dim === '执行期限') {
      var f = pick(ss, /自\s*\d{4}年|施行|执行|截止|有效期|期限/, 2);
      var dt = (d.effectiveDate ? '生效：' + d.effectiveDate + '；' : '') + f.join('；');
      return dt ? clip2([dt]) : (d.date ? '发布：' + d.date : '原文未明确');
    }
    if (dim === '业务限制') { var g = pick(ss, /不得|禁止|严禁|限制|不得超过/, 2); return g.length ? clip2(g) : '原文未明确'; }
    if (dim === '监管要求') { var h = pick(ss, /应当|必须|报送|披露|统一管理/, 2); return h.length ? clip2(h) : '原文未明确'; }
    return '原文未明确';
  }
  function clauseList(d) {
    if (d.clauses && d.clauses.length) return d.clauses.map(function (c) { return (c.label ? c.label + '：' : '') + c.text; }).filter(function (s) { return s.indexOf('未嵌入') < 0; });
    var t = d.text || d.summary || '';
    return sents(t).filter(function (s) { return s.length >= 12; }).slice(0, 14);
  }
  function bigrams(s) { var o = {}; var x = s.replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, ''); for (var i = 0; i < x.length - 1; i++) { var g = x.substr(i, 2); o[g] = (o[g] || 0) + 1; } return o; }
  function sim(a, b) {
    var A = bigrams(a), B = bigrams(b), inter = 0, na = 0, nb = 0, k;
    for (k in A) na += A[k]; for (k in B) nb += B[k];
    for (k in A) if (B[k]) inter += Math.min(A[k], B[k]);
    return (2 * inter) / Math.max(1, na + nb);
  }
  function wordDiff(a, b) {
    // 以 2 字滑窗比较，标记差异片段
    var A = a.replace(/\s/g, ''), B = b.replace(/\s/g, ''), outA = '', outB = '';
    var n = Math.min(A.length, B.length);
    // 前缀
    var p = 0; while (p < A.length && p < B.length && A[p] === B[p]) p++;
    var s = 0; while (s < A.length - p && s < B.length - p && A[A.length - 1 - s] === B[B.length - 1 - s]) s++;
    var pre = esc(A.slice(0, p)), midA = A.slice(p, A.length - s), midB = B.slice(p, B.length - s), suf = esc(A.slice(A.length - s));
    return { a: pre + (midA ? '<del>' + esc(midA) + '</del>' : '') + suf, b: pre + (midB ? '<ins>' + esc(midB) + '</ins>' : '') + suf };
  }
  function diffClauses(A, B) {
    var ca = clauseList(A), cb = clauseList(B);
    var res = [], usedB = {};
    ca.forEach(function (a) {
      var best = -1, bs = 0;
      cb.forEach(function (b, j) { if (usedB[j]) return; var s = sim(a, b); if (s > bs) { bs = s; best = j; } });
      if (best >= 0 && bs >= 0.72) {
        usedB[best] = 1;
        if (bs >= 0.985) res.push({ t: 'same', a: a });
        else res.push({ t: 'chg', a: a, b: cb[best] });
      } else res.push({ t: 'del', a: a });
    });
    cb.forEach(function (b, j) { if (!usedB[j]) res.push({ t: 'add', b: b }); });
    return res;
  }
  function cmpHTML() {
    var A = CMP.a ? BYID[CMP.a] : null, B = CMP.b ? BYID[CMP.b] : null;
    var h = '<div class="cmp-pick">';
    ['a', 'b'].forEach(function (k, i) {
      var d = k === 'a' ? A : B;
      h += '<div class="cmp-slot' + (d ? ' filled' : '') + '"><h5>' + (i === 0 ? '原政策（对照基准）' : '新政策（比较对象）') + (d ? '<button class="act" data-act="clearcmp" data-k="' + k + '">' + ico('i-close', 'ico-14') + '清除</button>' : '') + '</h5>'
        + (d ? '<div class="t">' + esc(d.title) + '</div><div class="m"><span>' + esc(d.org || '') + '</span><span>' + esc(d.wenhao || '') + '</span><span>' + esc(d.date || '') + '</span></div>'
          : '<button class="pick" data-act="pickcmp" data-k="' + k + '">' + ico('i-search', 'ico-14') + ' 搜索并选择一份政策…</button>')
        + '</div>';
    });
    h += '</div>';
    if (!A || !B) {
      h += '<div class="empty"><b>请选择两份政策进行对比</b>支持从检索结果点「加入对比」或直接在上方搜索选择；对比将逐条抽取适用对象、额度、利率、期限等条款，并做条款级文本差异比较。</div>';
      return h;
    }
    // V6.3 同一政策不同版本提示：仅在标题高度相似时提示"可能是版本关系"，不做主观修订判断
    var nameA = String(A.title || '').replace(/[《》\s第\d+号发印发关于的通知]/g, '').slice(0, 12);
    var nameB = String(B.title || '').replace(/[《》\s第\d+号发印发关于的通知]/g, '').slice(0, 12);
    if (nameA && nameB && (nameA === nameB || (sim(nameA, nameB) >= 0.7 && A.org === B.org))) {
      h += '<div class="version-tip">' + ico('i-history', 'ico-16') + '<div><b>两份文件可能属于同一政策的不同版本</b><span>标题与发文机构高度相似。下方仅展示原文差异，不对"修订/替代/放宽/收紧"作主观判断；版本关系请以官方说明为准。</span></div></div>';
    }
    // 维度表
    h += '<div class="sec-title"><i class="bar"></i>条款级对比<span>' + esc(A.title.slice(0, 20)) + ' ↔ ' + esc(B.title.slice(0, 20)) + '</span></div>';
    h += '<div class="cmp-legend"><span><i style="background:#F1FBF5"></i>新增</span><span><i style="background:#FDF3F1"></i>删除</span><span><i style="background:#FFFBF0"></i>修改</span></div>';
    h += '<table class="cmp-table"><thead><tr><th>对比维度</th><th>原政策</th><th>新政策</th><th>变化说明</th></tr></thead><tbody>';
    DIMS.forEach(function (dim) {
      var va = dimVal(A, dim), vb = dimVal(B, dim);
      var same = va === vb;
      var cls = same ? '' : 'chg';
      var note = same ? '两者表述一致（含均未明确）' : (va === '原文未明确' ? '新政策补充了该维度要求' : (vb === '原文未明确' ? '新政策文本未涉及该维度' : '表述存在差异，需逐条核对'));
      h += '<tr><td>' + dim + '</td><td>' + esc(va) + '</td><td class="' + cls + '">' + esc(vb) + '</td><td>' + note + '</td></tr>';
    });
    h += '</tbody></table>';
    // 条款差异
    var df = diffClauses(A, B);
    var nAdd = df.filter(function (x) { return x.t === 'add'; }).length, nDel = df.filter(function (x) { return x.t === 'del'; }).length, nChg = df.filter(function (x) { return x.t === 'chg'; }).length;
    h += '<div class="sec-title" style="margin:22px 0 10px"><i class="bar"></i>条款文本差异<span>修改 ' + nChg + ' · 新增 ' + nAdd + ' · 删除 ' + nDel + '</span></div>';
    if (!clauseList(A).length || !clauseList(B).length) {
      h += '<div class="empty">至少一份文件未收录可比较的条款文本，无法做条款级差异；请查看两份文件全文或官网原文。</div>';
      return h;
    }
    h += '<div class="clause-diff">';
    df.slice(0, 40).forEach(function (x) {
      if (x.t === 'chg') {
        var wd = wordDiff(x.a, x.b);
        h += '<div class="cl-item chg"><b>修改</b><div style="margin-bottom:4px">原：' + wd.a + '</div><div>新：' + wd.b + '</div></div>';
      } else if (x.t === 'del') h += '<div class="cl-item del"><b>删除</b>' + esc(x.a) + '</div>';
      else if (x.t === 'add') h += '<div class="cl-item add"><b>新增</b>' + esc(x.b) + '</div>';
      else h += '<div class="cl-item"><b style="color:#7C8798">一致</b>' + esc(x.a) + '</div>';
    });
    h += '</div>';
    h += '<div style="display:flex;gap:8px;margin-top:16px"><a class="btn sm" href="#/doc/' + A.id + '">' + ico('i-file', 'ico-14') + '查看原政策原文</a><a class="btn sm" href="#/doc/' + B.id + '">' + ico('i-file', 'ico-14') + '查看新政策原文</a></div>';
    return h;
  }
  function renderCompare(page, qs) {
    if (qs && qs.a && BYID[qs.a]) CMP.a = qs.a;
    if (qs && qs.b && BYID[qs.b]) CMP.b = qs.b;
    if (qs && (qs.a || qs.b)) LS.set('cmp', CMP);
    page.innerHTML = '<div class="page"><div class="page-head"><div><h1>政策对比</h1><p>支持新旧政策条款级差异比较：维度抽取 + 逐条文本比对，新增 / 删除 / 修改分色标注</p></div></div><div id="cmpBox"></div></div>';
    $('#cmpBox').innerHTML = cmpHTML();
  }
  function openPick(k) {
    var html = '<div class="hint" style="margin-bottom:10px">输入标题或文号关键词筛选已收录文件（含正文的文件对比效果最好）</div>'
      + '<input id="pickQ" class="pick-list" style="width:100%;height:38px;border:1px solid #E9EEF4;border-radius:10px;padding:0 12px;outline:0;margin-bottom:10px" placeholder="例如：财金、信用卡、现金分期、征信…">'
      + '<div class="pick-list" id="pickList"></div>';
    openModal('选择对比文件', html);
    function draw() {
      var q = ($('#pickQ').value || '').trim().toLowerCase();
      var list = DOCS.filter(function (d) { return !q || (d.title + ' ' + d.wenhao + ' ' + d.org).toLowerCase().indexOf(q) >= 0; })
        .sort(function (a, b) { return (hasFull(b) ? 1 : 0) - (hasFull(a) ? 1 : 0); }).slice(0, 40);
      $('#pickList').innerHTML = list.map(function (d) {
        return '<div class="src-row" style="cursor:pointer" data-pick="' + esc(d.id) + '"><div class="n"><b>' + esc(d.title.slice(0, 44)) + '</b><span>' + esc(d.org || '') + ' · ' + esc(d.wenhao || '') + ' · ' + esc(d.date || '') + (hasFull(d) ? ' · 含正文' : ' · 仅摘要') + '</span></div>' + ico('i-chevron', 'ico-14') + '</div>';
      }).join('') || '<div class="hint">无匹配文件</div>';
    }
    draw();
    $('#pickQ').oninput = draw;
    $('#pickList').onclick = function (e) {
      var r = e.target.closest('[data-pick]'); if (!r) return;
      CMP[k] = r.dataset.pick; LS.set('cmp', CMP); closeModal();
      if (parseHash().path === '/compare') renderCompare($('#main')); else go('#/compare');
    };
  }

  /* ---------- 动态 / 知识库 ---------- */
  var FEED_TAB = '全部', FEED_LIMIT = 30;
  function feedCategory(d) {
    var t = d.title || '', day = today();
    if (/征求意见|公开征求意见|意见反馈/.test(t)) return '征求意见';
    if (d.effectiveDate && String(d.effectiveDate).slice(0, 10) > day) return '即将生效';
    return '最新发布';
  }
  function renderFeed(page, keepScroll) {
    var rows = DOCS.filter(function (d) { return d.date; });
    var cats = ['全部', '最新发布', '征求意见', '即将生效'];
    var cnt = {}; rows.forEach(function (d) { var c = feedCategory(d); cnt[c] = (cnt[c] || 0) + 1; });
    var show = FEED_TAB === '全部' ? rows : rows.filter(function (d) { return feedCategory(d) === FEED_TAB; });
    show = show.slice().sort(function (a, b) { return String(b.date || '').localeCompare(String(a.date || '')); });
    var scy = keepScroll ? window.scrollY : 0;
    page.innerHTML = '<div class="page"><div class="page-head"><div><h1>政策动态</h1><p>来自已接入官方信源的公开发布条目，按文件属性与日期自动分类</p></div></div>'
      + '<div class="res-tabs">' + cats.map(function (t) { return '<button data-ftab="' + t + '" class="' + (FEED_TAB === t ? 'on' : '') + '">' + t + '<em>' + (t === '全部' ? rows.length : (cnt[t] || 0)) + '</em></button>'; }).join('') + '</div>'
      + '<div class="dyn-list" style="padding:6px">' + show.slice(0, FEED_LIMIT).map(function (d) {
        var fc = feedCategory(d);
        var fcTag = fc === '征求意见' ? '<span class="tag warn">' + fc + '</span>' : fc === '即将生效' ? '<span class="tag blue">' + fc + '</span>' : '';
        return '<div class="dyn-row"><a class="dyn-main" href="#/doc/' + esc(d.id) + '">' + fcTag + '<span class="tag ' + (d.cat === '政策原文' ? 'coral' : d.cat === '官方解读' ? 'blue' : '') + '">' + esc(d.cat) + '</span><span class="t">' + esc(d.title) + '</span><span class="d">' + esc(d.orgk) + '</span><span class="d">' + esc(d.date) + '</span></a>' + pinButton(d, true) + '</div>';
      }).join('') + '</div>'
      + (show.length > FEED_LIMIT ? '<button class="btn" id="moreFeed" style="display:flex;margin:14px auto">加载更多（已显示 ' + Math.min(FEED_LIMIT, show.length) + ' / ' + show.length + '）</button>' : '')
      + '</div>';
    $$('[data-ftab]', page).forEach(function (b) { b.onclick = function () { FEED_TAB = b.dataset.ftab; FEED_LIMIT = 30; renderFeed(page); }; });
    var mb = $('#moreFeed');
    if (mb) mb.onclick = function () { FEED_LIMIT += 30; renderFeed(page, true); if (scy) setTimeout(function () { window.scrollTo(0, scy); }, 0); };
  }
  var KB_ORG = null;
  function renderKB(page, qs) {
    var org = qs && qs.org ? decodeURIComponent(qs.org) : KB_ORG;
    KB_ORG = org || null;
    var byOrg = {};
    DOCS.forEach(function (d) { byOrg[d.orgk] = (byOrg[d.orgk] || 0) + 1; });
    if (org) {
      // 点击机构/领域后：直接列出该分组的全部已收录文件（真实按 orgk/领域过滤，非关键词搜索）
      var list = DOCS.filter(function (d) {
        if (org.indexOf('__biz:') === 0) { var f = org.slice(6); return f === '其他' ? true : (d.title + ' ' + (d.tags || []).join(' ')).indexOf(f) >= 0; }
        if (org.indexOf('__level:') === 0) { var l = org.slice(8); return (d.policyLevel || (d.region === '全国' ? '国家级' : '省级')) === l; }
        if (org.indexOf('__region:') === 0) { var r = org.slice(9); return (d.applyRegion || d.region || '全国') === r; }
        return d.orgk === org;
      }).sort(function (a, b) { return String(b.date || '').localeCompare(String(a.date || '')); });
      page.innerHTML = '<div class="page"><div class="page-head"><div><a class="btn sm" href="#/kb">' + ico('i-chevron', 'ico-14') + '返回知识库</a><h1 style="margin-top:8px">' + esc(org) + '</h1><p>该机构/领域的正式政策文件</p></div></div>'
        + '<div class="dyn-list" style="padding:6px">' + (list.length ? list.map(function (d) {
          var ts = textState(d);
          return '<div class="dyn-row"><a class="dyn-main" href="#/doc/' + esc(d.id) + '"><span class="tag ' + (d.cat === '政策原文' ? 'coral' : 'blue') + '">' + esc(d.cat) + '</span><span class="tag">' + ts.label + '</span><span class="t">' + esc(d.title) + '</span><span class="d">' + esc(d.date) + '</span></a>' + pinButton(d, true) + '</div>';
        }).join('') : '<div class="empty">该分类暂无真实收录内容，未做任何填充。</div>') + '</div></div>';
      return;
    }
    var order = Object.keys(byOrg).filter(function (k) { return k.indexOf('__') !== 0; }).sort(function (a, b) { return byOrg[b] - byOrg[a]; });
    function cardHTML(name, count, desc, key) {
      return '<a class="card kb-card" data-org="' + esc(key) + '" style="cursor:pointer"><h4>' + ico('i-folder', 'ico-16') + esc(name) + '</h4><p>' + esc(desc) + '</p><div class="stat"><div>' + count + ' 份政策文件</div></div></a>';
    }
    function orgCards() {
      return order.map(function (k) {
        var ds = DOCS.filter(function (d) { return d.orgk === k; });
        return cardHTML(k, ds.length, ds[0].source || '官方公开信源', k);
      }).join('');
    }
    page.innerHTML = '<div class="page"><div class="page-head"><div><h1>政策知识库</h1><p>按发布机构、政策层级、适用地区与业务领域浏览正式政策文件</p></div></div>'
      + '<div style="max-width:940px;margin:0 auto 12px"><a class="btn sm" href="#/topic" style="display:inline-flex;gap:6px">' + ico('i-link', 'ico-14') + '个人消费贷款财政贴息 · 中央地方政策专题</a></div>'
      + '<div class="kbtabs"><button class="on" data-kbtab="org">按发布机构</button><button data-kbtab="level">按政策层级</button><button data-kbtab="region">按适用地区</button><button data-kbtab="biz">按业务领域</button></div>'
      + '<div class="kb-grid" id="kbGrid">' + orgCards() + '</div></div>';
    function bindCards() {
      $$('#kbGrid [data-org]').forEach(function (card) { card.onclick = function () { go('#/kb?org=' + encodeURIComponent(card.dataset.org)); }; });
    }
    bindCards();
    $$('[data-kbtab]', page).forEach(function (b) {
      b.onclick = function () {
        $$('[data-kbtab]', page).forEach(function (x) { x.classList.remove('on'); }); b.classList.add('on');
        var grid = $('#kbGrid'), tab = b.dataset.kbtab;
        if (tab === 'org') { grid.innerHTML = orgCards(); bindCards(); return; }
        if (tab === 'level') {
          var groups = { '国家级': 0, '省级': 0 };
          DOCS.forEach(function (d) { var l = d.policyLevel || (d.region === '全国' ? '国家级' : '省级'); groups[l] = (groups[l] || 0) + 1; });
          grid.innerHTML = Object.keys(groups).filter(function (k) { return groups[k] > 0; }).map(function (k) {
            return cardHTML(k, groups[k], k === '国家级' ? '中央及国家部委发布' : '省级财政部门及地方发布', '__level:' + k);
          }).join('');
        } else if (tab === 'region') {
          var rg = {};
          DOCS.forEach(function (d) { var r = d.applyRegion || d.region || '全国'; rg[r] = (rg[r] || 0) + 1; });
          grid.innerHTML = Object.keys(rg).sort(function (a, b) { return rg[b] - rg[a]; }).map(function (k) {
            return cardHTML(k, rg[k], k === '全国' ? '全国适用' : '适用于该地区', '__region:' + k);
          }).join('');
        } else if (tab === 'biz') {
          var fields = (LEX.concepts || []).map(function (c) {
            var n = DOCS.filter(function (d) { var blob = d.title + ' ' + (d.tags || []).join(' '); return (c.full || []).concat(c.original || []).some(function (w) { return blob.indexOf(w) >= 0; }); }).length;
            return { name: c.name, n: n };
          }).filter(function (x) { return x.n > 0; });
          grid.innerHTML = fields.length ? fields.map(function (f) {
            return cardHTML(f.name, f.n, '按政策标题与标签中的业务表述归类', '__biz:' + f.name);
          }).join('') : '<div class="empty">暂无可归类业务领域</div>';
        }
        bindCards();
      };
    });
  }

  /* ---------- V7.1 个人消费贷款财政贴息专题：A/B/C 分级关联 ---------- */
  var PROVINCES = ['北京', '天津', '上海', '重庆', '河北', '山西', '辽宁', '吉林', '黑龙江', '江苏', '浙江', '安徽', '福建', '江西', '山东', '河南', '湖北', '湖南', '广东', '海南', '四川', '贵州', '云南', '陕西', '甘肃', '青海', '内蒙古', '广西', '西藏', '宁夏', '新疆'];
  function topicGrade(d) {
    if (d.topicLevel === 'A' || d.topicLevel === 'B' || d.topicLevel === 'C') return { g: d.topicLevel, why: d.topicReason || '已按文件正文与引用人工核验' };
    var t = String(d.title || ''), blob = String(d.title || '') + ' ' + String(d.text || '').slice(0, 4000);
    if (/个人消费贷款财政贴息|优化实施个人消费贷款财政贴息/.test(t)) return { g: 'A', why: '中央专项文件标题与专题一致' };
    if (/个人消费贷款|消费贷款财政贴息/.test(t) && !/住房|购房|设备更新|服务业经营主体|助学|文旅体/.test(t)) {
      if (/财金〔2025〕80号|财金〔2026〕1号|个人消费贷款财政贴息政策/.test(blob)) return { g: 'A', why: '正文明确引用中央专项文件文号或政策名称' };
      return { g: 'B', why: '业务对象与专题一致，未核验正式配套关系' };
    }
    if (/住房|购房|设备更新|经营性|服务业经营主体|助学|文旅体/.test(t) && /贴息|贷款/.test(t)) return { g: 'C', why: '其他贷款贴息细分领域，非个人消费贷款财政贴息' };
    if (/消费金融|提振消费|扩大消费|服务消费/.test(t)) return { g: 'C', why: '消费领域相关政策，非个人消费贷款贴息专项' };
    return { g: '', why: '' };
  }
  function renderTopic(page) {
    var central = [], gradeA = {}, gradeB = [], gradeC = [];
    DOCS.forEach(function (d) {
      var tg = topicGrade(d); if (!tg.g) return;
      d._topicGrade = tg.g; d._topicWhy = tg.why;
      if ((d.region || '全国') === '全国' && /个人消费贷款|消费贷款财政贴息/.test(d.title || '')) central.push(d);
      if (tg.g === 'A' && d.region && d.region !== '全国') {
        var key = d.region.replace(/(省|市|自治区)/g, ''); (gradeA[key] = gradeA[key] || []).push(d);
      }
      if (tg.g === 'B' && d.region && d.region !== '全国') gradeB.push(d);
      if (tg.g === 'C') gradeC.push(d);
    });
    central.sort(function (a, b) { return String(b.date || '').localeCompare(String(a.date || '')); });
    var h = '<div class="page"><div class="page-head"><div><h1>个人消费贷款财政贴息 · 政策专题</h1><p>关联分为 A 级（正式配套文件）、B 级（直接相关）、C 级（延伸参考）。地方配套表仅展示 A 级；住房贷款、经营性贷款、设备更新、企业贷款及一般消费补贴不混入本专题。</p></div><a class="btn sm" href="#/kb">' + ico('i-chevron', 'ico-14') + '返回知识库</a></div>';
    h += '<div class="sec-title"><i class="bar"></i>中央专项文件（' + central.length + '）</div>';
    h += central.length ? '<div class="dyn-list" style="padding:6px">' + central.map(function (d) {
      return '<div class="dyn-row"><a class="dyn-main" href="#/doc/' + esc(d.id) + '"><span class="tag coral">A 级</span><span class="t">' + esc(d.title) + '</span><span class="d">' + esc(d.wenhao || '') + '</span><span class="d">' + esc(d.date) + '</span></a>' + pinButton(d, true) + '</div>';
    }).join('') + '</div>' : '<div class="empty">暂未收录中央专项文件</div>';
    h += '<div class="sec-title" style="margin-top:22px"><i class="bar"></i>地方正式配套（A 级）<span>已核验 ' + Object.keys(gradeA).length + ' / ' + PROVINCES.length + ' 个地区</span></div>';
    h += '<table class="cmp-table"><thead><tr><th>地区</th><th>政策名称</th><th>发文机构</th><th>发布日期</th><th>关联依据</th></tr></thead><tbody>';
    PROVINCES.forEach(function (pv) {
      var rows = gradeA[pv] || [];
      if (!rows.length) h += '<tr><td>' + pv + '</td><td colspan="4" style="color:#9AA5B4">暂未收录 A 级正式配套文件（不代表当地未出台）</td></tr>';
      else rows.forEach(function (d, i) {
        h += '<tr><td>' + (i === 0 ? pv : '') + '</td><td><a href="#/doc/' + esc(d.id) + '" style="color:var(--coral-d)">' + esc(d.title) + '</a></td><td>' + esc(d.org || '') + '</td><td>' + esc(d.date || '—') + '</td><td>' + esc(d._topicWhy) + '</td></tr>';
      });
    });
    h += '</tbody></table>';
    function listRows(arr, tag) { return arr.length ? '<div class="dyn-list" style="padding:6px">' + arr.map(function (d) { return '<div class="dyn-row"><a class="dyn-main" href="#/doc/' + esc(d.id) + '"><span class="tag ' + tag + '">' + (tag === 'blue' ? 'B 级' : 'C 级') + '</span><span class="t">' + esc(d.title) + '</span><span class="d">' + esc(d.org || '') + '</span><span class="d">' + esc(d.date || '—') + '</span></a></div>'; }).join('') + '</div>' : '<div class="empty">暂无此类文件</div>'; }
    h += '<div class="sec-title" style="margin-top:22px"><i class="bar"></i>直接相关（B 级 · 非配套，单独展示）</div>' + listRows(gradeB, 'blue');
    h += '<div class="sec-title" style="margin-top:22px"><i class="bar"></i>延伸参考（C 级 · 不混入配套）</div>' + listRows(gradeC, '');
    h += '<div class="hint" style="margin-top:12px">说明：A 级须有明确中央文件文号、政策名称引用或官方配套关系说明；B 级为业务对象与主题一致但未确认正式配套关系；C 级仅存在部分关键词或相关业务联系，不认定为配套文件。未收录地区显示“暂未收录”，不表示当地没有出台政策。</div></div>';
    page.innerHTML = h;
  }

  /* ---------- 弹窗 ---------- */
  function openModal(title, html) {
    var m = $('#modalTitle'); if (m) m.textContent = title;
    $('#modalBody').innerHTML = html;
    $('#overlay').classList.add('on');
  }
  function closeModal() { $('#overlay').classList.remove('on'); }

  /* ---------- 事件委托 ---------- */
  document.addEventListener('click', function (e) {
    // 离线模式：阻止任何外部官网请求，优先引导查看本地内嵌原文
    if (OFFLINE && e.target.closest('a[target="_blank"]')) {
      e.preventDefault(); toast('离线演示版不访问外网，请查看本地已保存的政策原文'); return;
    }
    // 引用角标
    var c = e.target.closest('.cite');
    if (c) { e.preventDefault(); locateClause(c.dataset.cite, c.dataset.txt || ''); return; }
    // 结果页 tab
    var tb = e.target.closest('[data-tab]');
    if (tb) { LAST.tab = tb.dataset.tab; renderResults(); return; }
    // 通用操作
    var act = e.target.closest('[data-act]');
    if (act) {
      var a = act.dataset.act;
      if (a === 'pin') { togglePin(act.dataset.id); return; }
      if (a === 'pinnote') {
        var pid = act.dataset.id, cur = PIN_NOTES[pid] || '';
        var v = window.prompt('个人置顶备注（仅保存在当前浏览器）', cur);
        if (v !== null) { if (String(v).trim()) PIN_NOTES[pid] = String(v).trim().slice(0, 120); else delete PIN_NOTES[pid]; savePins(); rerenderCurrent(); }
        return;
      }
      if (a === 'pinexpand') { PIN_EXPAND = !PIN_EXPAND; render(); return; }
      if (a === 'pinup') { movePin(act.dataset.id, -1); return; }
      if (a === 'pindown') { movePin(act.dataset.id, 1); return; }
      if (a === 'demo') {
        var demo = DEMOS.filter(function (x) { return x.k === act.dataset.demo; })[0];
        if (!demo) return;
        go(demo.k === 'compare' ? '#/compare?a=p80&b=p1' : '#/search?q=' + encodeURIComponent(demo.q));
        return;
      }
      if (a === 'cmp') {
        var id2 = act.dataset.id || (act.closest('.res') && act.closest('.res').dataset.id);
        if (!id2) return;
        if (CMP.a === id2) { CMP.a = null; toast('已从对比中移除'); }
        else if (CMP.b === id2) { CMP.b = null; toast('已从对比中移除'); }
        else if (!CMP.a) { CMP.a = id2; toast('已设为对比「原政策」，请再选一份'); }
        else if (!CMP.b) { CMP.b = id2; toast('已加入对比，正在打开对比页'); }
        else { CMP.b = id2; toast('已替换「新政策」对比对象'); }
        LS.set('cmp', CMP);
        if (parseHash().path === '/compare') { renderCompare($('#main')); return; }
        if (CMP.a && CMP.b) { go('#/compare'); return; }
        if (parseHash().path === '/doc') { var inC = CMP.a === id2 || CMP.b === id2; act.classList.toggle('on', inC); }
        else renderResults();
        return;
      }
      if (a === 'pickcmp') { openPick(act.dataset.k); return; }
      if (a === 'clearcmp') { CMP[act.dataset.k] = null; LS.set('cmp', CMP); renderCompare($('#main')); return; }
      if (a === 'locate') {
        // V6.3 要素卡片点击定位原文：切到原文 tab 并高亮对应段落
        if (window.__docTabs) window.__docTabs('src');
        var docId = parseHash().param || (LAST.doc && LAST.doc.id);
        locateClause(docId, act.dataset.txt || '');
        return;
      }
      if (a === 'closeModal') { closeModal(); return; }
    }
    if (e.target.id === 'overlay') { closeModal(); return; }
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { closeModal(); } });

  /* ---------- 路由 ---------- */
  var _lastPath = '';
  function render() {
    var p = parseHash(), page = $('#main');
    navRender(p.path);
    // V6.3 从详情页返回搜索结果时恢复浏览位置；其余场景滚动到顶
    if (p.path === '/search' && _lastPath === '/doc') {
      var pos = 0;
      try { pos = parseInt(sessionStorage.getItem('zc6_backPos') || '0', 10) || 0; } catch (e) { }
      window.scrollTo(0, pos);
    } else window.scrollTo(0, 0);
    _lastPath = p.path;
    LAST.doc && (LAST.doc = null);
    if (p.path === '/' || (p.path === '/search' && !p.qs.q)) renderHome(page);
    else if (p.path === '/search') renderSearch(page, p.qs);
    else if (p.path === '/doc') renderDoc(page, p.qs, p.param);
    else if (p.path === '/compare') renderCompare(page, p.qs);
    else if (p.path === '/feed') renderFeed(page);
    else if (p.path === '/kb') renderKB(page, p.qs);
    else if (p.path === '/topic') renderTopic(page);
    else renderHome(page);
  }
  window.addEventListener('hashchange', render);
  window.addEventListener('DOMContentLoaded', render);
  if (document.readyState !== 'loading') render();
  if (OFFLINE) {
    var sf = document.querySelector('.side-foot span');
    if (sf) sf.textContent = 'V7.1 · 离线演示版';
  }

  // 二维码/管理入口 & Service Worker
  if (!OFFLINE && 'serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () { });
    });
  }
  /* ---------- 云端动态数据注入接口（供 live-data.js 调用） ----------
     把 policies.json 中的增量政策转换为 v6 内部文档结构并加入检索/分类/溯源/对比。
     导入走与 V7 库相同的 addDoc()，因此新政策自动参与现有全部功能。 */
  function ingestRemotePolicies(list) {
    var added = 0;
    (list || []).forEach(function (v) {
      if (!v || !v.id || BYID[v.id]) return;   // 已存在（含静态兜底库）则跳过，避免重复
      addDoc({
        id: v.id, title: v.title, wenhao: v.wenhao || '', org: v.org || '', date: v.date || '',
        effectiveDate: v.effectiveDate || '', effect: v.effectStatus || v.effect || '',
        type: v.docType || '', cat: /答记者问/.test(v.title || '') ? '答记者问' : (/解读/.test(v.title || '') ? '官方解读' : '政策原文'),
        kind: kindOf(v.org, v.docType, v.sid),
        url: v.originalUrl || v.url || '', summary: v.summary || '', text: v.text || '',
        tags: v.tags || (v.bizCategory ? [v.bizCategory] : []), level: 'L1 官方权威',
        source: v.source || '云端自动采集', sid: v.sid || v.sourceId || '', verify: '官方渠道自动采集',
        policyLevel: v.level, region: v.region || detectRegion(v.org + ' ' + v.title),
        applyRegion: v.applyRegion || v.region || '全国', centralRef: v.centralRef || '',
        bizCategory: v.bizCategory, docType: v.docType, effectStatus: v.effectStatus,
        sourceId: v.sourceId || v.sid || '', topicLevel: v.topicLevel || '', topicReason: v.topicReason || '',
        textState: v.textState || '仅摘要', attachments: v.attachments || [],
        originalUrl: v.originalUrl || v.url || '', related: v.related || [],
        detailFile: v.detailFile || '', origin: v.origin || ''
      });
      added++;
    });
    if (added) {
      DOCS.sort(function (a, b) { return String(b.date || '').localeCompare(String(a.date || '')); });
      try { render(); } catch (e) { }
    }
    return added;
  }
  window.__V6 = {
    docs: DOCS, search: localSearch, live: liveSearch,
    ingest: ingestRemotePolicies,
    get DATA_BASE(){ return DATA_BASE; },
    get LAST(){return LAST;}, get evidence(){return LAST.evidence;}
  };
})();
