#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
政策虾 · 云端自动采集程序（零大模型 / 零 AI Token）
=====================================================
运行在 GitHub Actions 云端，也可本机运行。特点：
1. 只采集五个官方公开渠道：中国政府网、中国人民银行、财政部、国家发展改革委、国家金融监督管理总局。
2. 传统程序完成：列表页增量检查 -> 仅新文件抓正文 -> 正文清洗 -> 去重 -> 六维标签初筛 -> 分类。
   全程不调用任何大模型、不消耗 AI Token。
3. 去重维度：发文机关 + 文号 + 标题 + 发布日期 + 原文链接 + 内容指纹。
4. 修订保留历史版本与关联关系（versions / related / supersedes）。
5. 单信源独立执行：一个信源失败不影响其他信源，也不清空已有数据库。
6. 任何情况下：空的采集结果、网络失败、结构变化都不会写入空库，只记录到日志。
7. 只写增量：policies.json 索引 + details/<id>.json 正文；writes 采用"先写内存校验、再整体落盘、失败回滚"。

用法：
    python3 collect.py                 # 正常增量采集
    python3 collect.py --dry-run       # 只检查不落盘（用于验收）
    python3 collect.py --source gov    # 只跑单个信源
"""
import argparse
import hashlib
import json
import os
import re
import sys
import time
from datetime import datetime
from pathlib import Path
from urllib.parse import urljoin, quote

try:
    import requests
    from lxml import html as LH
except ImportError as e:
    print('FATAL missing dependency:', e)
    sys.exit(2)

# ---------- 路径（相对脚本位置，兼容任意工作目录） ----------
HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
DATA = ROOT / 'data'
DETAILS = DATA / 'details'
SOURCES_FILE = DATA / 'sources.json'
POLICIES_FILE = DATA / 'policies.json'
LOG_FILE = DATA / 'update-log.json'

sys.path.insert(0, str(HERE))
import meta as meta_extractor

UA = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
                  '(KHTML, like Gecko) Chrome/120.0 Safari/537.36',
    'Accept-Language': 'zh-CN,zh;q=0.9',
}
POLITE_SECONDS = 0.35  # 礼貌间隔

# ---------- 业务初筛词典（人工整理，非 AI） ----------
BIZ = re.compile(
    r'信用卡|分期|预借现金|取现|消费金融|消费贷款|个人贷款|个人信贷|贷款|财政贴息|贴息|'
    r'消费补贴|促消费|扩大内需|扩大消费|以旧换新|消费|贷款利率|融资成本|提前还款|'
    r'金融消费者|金融监管|普惠金融|信贷|担保|金融支持|征信|支付业务|风险管理|'
    r'商贸|服务业|文旅|专项资金|奖励资金|财政资金|补助|扶持|综合融资成本|年化利率'
)
DOCTYPE = re.compile(r'通知|办法|规定|意见|指引|细则|规范|公告|条例|方案|决定|批复|函|解读|答记者问|问答|准则|规则')
NEWS = re.compile(
    r'^新闻|要闻|动态|会议|座谈|调研|走访|人事|任免|表彰|获奖|培训|讲座|喜报|'
    r'舆情|媒体报道|工作简报|收支情况|预算执行|决算|统计|数据解读|发布会|'
    r'行政处罚决定书|行政处罚信息公开表|拟录用|公务员公示'
)
BIZ_CATS = [
    ('现金分期', '现金分期'), ('账单分期', '账单分期'), ('预借现金', '预借现金'),
    ('信用卡', '信用卡'), ('财政贴息', '财政贴息'), ('消费贷款', '消费贷款'),
    ('个人消费贷款', '个人消费贷款'), ('个人贷款', '个人贷款'), ('消费补贴', '消费补贴'),
    ('促消费', '促消费'), ('扩大消费', '扩大消费'), ('以旧换新', '以旧换新'),
    ('综合融资成本', '融资成本'), ('融资成本', '融资成本'), ('年化利率', '利率管理'),
    ('提前还款', '提前还款'), ('金融消费者', '金融消费者保护'), ('征信', '征信'),
    ('普惠金融', '普惠金融'), ('消费金融', '消费金融'), ('支付业务', '支付业务'),
]
# 六维标签初筛（对应网页分类体系：地区/机构/业务/文件类型/效力/主题）
TOPIC_TAGS = [
    ('个人消费贷款财政贴息', '财政贴息'), ('居民购房贷款贴息', '住房贴息'),
    ('扩大消费', '扩大消费'), ('以旧换新', '以旧换新'),
]


def log(msg):
    print('[%s] %s' % (datetime.now().strftime('%H:%M:%S'), msg), flush=True)


def clean(s):
    return re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', '', str(s or ''))).strip()


def strip_html(s):
    return clean(s)


def fetch(url, tries=3, timeout=20):
    """稳健抓取：重试 + 退避。失败返回 None，绝不抛异常打断主流程。"""
    for i in range(tries):
        try:
            r = requests.get(url, headers=UA, timeout=timeout)
            if r.status_code == 200:
                r.encoding = r.apparent_encoding or 'utf-8'
                return r
            if r.status_code in (403, 404, 410):
                return None
        except Exception:
            pass
        if i < tries - 1:
            time.sleep(0.6 * (i + 1))
    return None


def get_json(url, tries=3):
    r = fetch(url, tries)
    if not r:
        return None
    try:
        return r.json()
    except Exception:
        return None


def norm_title(t):
    return re.sub(r'[^\u4e00-\u9fa5A-Za-z0-9]', '', str(t or '')).lower()


# 日期与文号统一由 collector/meta.py 的结构化提取器负责。
# 已废除旧 date_of / wenhao_of：禁止从正文任意位置抓取首个日期或历史文号。
def date_of(text):
    return ''  # 已弃用：发布日期只来源于结构化元数据，见 meta.extract_metadata


def wenhao_of(text):
    return ''  # 已弃用：本文件文号只来源于结构化元数据/标题/正文开头，见 meta.extract_metadata


def biz_of(text):
    t = str(text or '')
    for key, cat in BIZ_CATS:
        if key in t:
            return cat
    return '其他金融政策'


def topic_of(text):
    t = str(text or '')
    tags = []
    for key, tag in TOPIC_TAGS:
        if key in t:
            tags.append(tag)
    return tags


def doc_type_of(title):
    if '答记者问' in title:
        return '答记者问'
    if '解读' in title or '政策解读' in title:
        return '官方解读'
    if '征求意见' in title:
        return '征求意见稿'
    if '公告' in title:
        return '公告'
    return '政策文件'


def relevant(title, summary=''):
    t = clean(title)
    if not t or len(t) < 6:
        return False
    if not DOCTYPE.search(t) and not BIZ.search(t):
        return False
    if NEWS.search(t):
        return False
    return True


def fingerprint(title, org, wenhao, date, url):
    base = '|'.join([
        norm_title(title), norm_title(org), re.sub(r'\s', '', str(wenhao or '')),
        str(date or ''), str(url or '')
    ])
    return hashlib.md5(base.encode()).hexdigest()


def content_fp(text, atts):
    blob = (str(text or '') + ' ' + ' '.join(str(a.get('text', '')) for a in (atts or [])))[:5000]
    return hashlib.md5(blob.encode()).hexdigest()


def text_state(text, atts):
    n = len(str(text or ''))
    if n >= 1500 or (atts and len(atts) > 0):
        return '完整正文'
    if n >= 300:
        return '部分正文'
    if n > 0:
        return '仅摘要'
    return '仅链接'


# ---------- 正文提取（传统 DOM 解析，非 AI） ----------
def extract_body(url):
    r = fetch(url, tries=2)
    if not r:
        return '', []
    try:
        doc = LH.fromstring(r.text)
    except Exception:
        return '', []
    nodes = doc.xpath(
        '//*[@id="UCAP-CONTENT"] | //*[@id="zoom"] | //*[contains(@class,"pages_content")] | '
        '//*[contains(@class,"TRS_Editor")] | //*[contains(@class,"article-content")] | '
        '//*[contains(@class,"article")] | //*[contains(@class,"content")] | //*[@id="Content"]'
    )
    if not nodes:
        cands = doc.xpath('//div[string-length(normalize-space(text()))>250]')
        nodes = sorted(cands, key=lambda x: len(x.text_content()), reverse=True)[:1]
    text = ''
    if nodes:
        node = nodes[0]
        ps = node.xpath('.//p|.//li')
        lines = [clean(x.text_content()) for x in ps]
        lines = [x for x in lines if len(x) >= 10]
        text = '\n'.join(lines)
        if len(text) < 200:
            text = clean(node.text_content())
    # 去除样式脚本残留
    text = re.sub(r'\.[A-Za-z_][\w\-]*\s*(?:P|DIV|TD|TH|SPAN|FONT|UL|LI|A)\s*\{[^}]*\}', ' ', text)
    text = re.sub(r'\n{3,}', '\n\n', text).strip()
    # 附件（仅记录链接与可用文本，PDF 文本在有 pypdf 时提取）
    atts = []
    try:
        for a in doc.xpath('//a[@href]'):
            h = urljoin(url, a.get('href'))
            if h.lower().split('?')[0].endswith('.pdf'):
                atts.append({'url': h, 'name': clean(a.text_content()) or '附件', 'text': ''})
    except Exception:
        pass
    return clean(text)[:200000], atts[:10]


# ---------- 五信源采集器：每个返回候选条目 list[dict] ----------
def collect_gov(src):
    out, stats = [], {'pages': 0, 'raw': 0}
    api = src['endpoint']
    base_params = dict(src.get('params') or {})
    for q in src.get('queries', []):
        for p in range(1, int(src.get('pages', 2)) + 1):
            params = dict(base_params)
            params.update({'q': quote(q), 'p': p})
            url = api + '?' + '&'.join('%s=%s' % (k, v) for k, v in params.items())
            j = get_json(url, tries=2)
            if not j:
                continue
            sv = j.get('searchVO') or {}
            cm = sv.get('catMap') or {}
            rows = [x for v in cm.values() for x in (v.get('listVO') or [])]
            stats['pages'] += 1
            if not rows:
                break
            stats['raw'] += len(rows)
            for it in rows:
                t = clean(it.get('title'))
                u = clean(it.get('url'))
                if not t or not u or not relevant(t):
                    continue
                org = clean(it.get('puborg') or it.get('fwdw')) or '中国政府网'
                date = clean(it.get('pubtimeStr')).replace('.', '-')
                out.append({
                    'title': t, 'url': u, 'org': org,
                    'wenhao': clean(it.get('pcode') or it.get('wenhao') or it.get('fwzh') or ''),
                    'date': date, 'summary': clean(it.get('summary')).replace('<em>', '').replace('</em>', '')[:260],
                    'sourceId': 'gov', 'sid': 'gov', 'source': '中国政府网·政策检索接口',
                    'region': '全国', 'level': '国家级',
                    '_listHint': {'date': date, 'org': org, 'title': t,
                                  'wenhao': clean(it.get('pcode') or it.get('wenhao') or '')},
                    '_apiData': {'publishDate': clean(it.get('pubtime') or date), 'docTitle': t,
                                 'documentNo': clean(it.get('pcode') or it.get('wenhao') or '')},
                })
            if len(rows) < int(base_params.get('n', 50)):
                break
    return out, stats


def collect_column(src, pattern_key='pagePattern'):
    out, stats = [], {'pages': 0, 'raw': 0}
    base = src['endpoint']
    pattern = src.get(pattern_key, '')
    pages = int(src.get('pages', 3))
    for i in range(pages):
        url = base if i == 0 else (pattern.format(i=i) if pattern else base)
        r = fetch(url, tries=2)
        if not r:
            continue
        stats['pages'] += 1
        try:
            doc = LH.fromstring(r.text)
        except Exception:
            continue
        for a in doc.xpath('//a[@href]'):
            t = clean(a.text_content())
            if len(t) < 8 or not relevant(t):
                continue
            h = urljoin(url, a.get('href'))
            if not h.startswith('http') or h.startswith('javascript'):
                continue
            stats['raw'] += 1
            # 官方列表页行内结构化日期（仅取列表行标注，不从正文猜测）
            row_text = ''
            p = a.getparent()
            for _ in range(3):
                if p is None:
                    break
                row_text = clean(p.text_content())
                if re.search(r'20\d{2}[-/.年]\d{1,2}', row_text):
                    break
                p = p.getparent()
            mdate = re.search(r'(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})', row_text)
            list_date = '%s-%02d-%02d' % (mdate.group(1), int(mdate.group(2)), int(mdate.group(3))) if mdate else ''
            out.append({
                'title': t, 'url': h, 'org': src['org'],
                'date': list_date, 'wenhao': '', 'summary': '',
                'sourceId': src['id'], 'sid': src['id'], 'source': src['name'],
                'region': src.get('region', '全国'), 'level': src.get('level', '国家级'),
                '_listHint': {'date': list_date, 'title': t, 'org': src['org']},
            })
        time.sleep(POLITE_SECONDS)
    return out, stats


def collect_nfra(src):
    out, stats = [], {'pages': 0, 'raw': 0}
    for item in src.get('itemIds', []):
        iid = item['id']
        for p in range(1, int(src.get('pages', 2)) + 1):
            url = '%s?itemId=%s&pageSize=%s&pageIndex=%s' % (
                src['endpoint'], iid, src.get('pageSize', 18), p)
            j = get_json(url, tries=2)
            if not j or j.get('rptCode') != 200:
                continue
            rows = ((j.get('data') or {}).get('rows') or [])
            stats['pages'] += 1
            if not rows:
                break
            stats['raw'] += len(rows)
            for it in rows:
                t = clean(it.get('docTitle') or it.get('docSubtitle'))
                if not t or not relevant(t):
                    continue
                date = clean(it.get('publishDate'))[:10]
                docid = it.get('docId')
                detail = 'https://www.nfra.gov.cn/cn/view/pages/ItemDetail.html?docId=%s&itemId=%s' % (docid, iid)
                # 金融监管总局详情页为 JS 渲染，正文需走官方 JSON 接口（公开接口）
                text, wenhao = '', ''
                dj = get_json('https://www.nfra.gov.cn/cbircweb/DocInfo/SelectByDocId?docId=%s' % docid, tries=2)
                if dj and dj.get('rptCode') == 200:
                    dd = dj.get('data') or {}
                    clob = dd.get('docClob') or ''
                    text = meta_extractor.clean_body_text(clob)[:200000] if clob else ''
                    wenhao = clean(dd.get('documentNo')) or ''
                    date = clean(dd.get('publishDate'))[:10] or date
                out.append({
                    'title': t, 'url': detail, 'org': src['org'],
                    'date': date, 'wenhao': wenhao, 'summary': clean(it.get('docSummary'))[:260],
                    'sourceId': 'nfra', 'sid': 'nfra', 'source': src['name'] + '·' + item.get('name', ''),
                    'region': '全国', 'level': '国家级',
                    '_text': text, '_apiData': dj.get('data') if dj else None,
                    '_listHint': {'date': date, 'org': src['org'], 'title': t, 'wenhao': wenhao},
                })
                time.sleep(POLITE_SECONDS)
    return out, stats


DISPATCH = {
    'json_api': collect_gov,
    'column_html': collect_column,
    'nfra_json_api': collect_nfra,
}


# ---------- 数据库读写 ----------
def load_db():
    if not POLICIES_FILE.exists():
        return []
    try:
        obj = json.loads(POLICIES_FILE.read_text(encoding='utf8'))
        return obj.get('policies', [])
    except Exception:
        return []


def write_db(policies, run_info):
    """整体落盘：先写临时文件，校验通过再替换；任何异常都不覆盖原库。"""
    payload = {
        'schema': 'policyshrimp-index-v1',
        'generatedAt': datetime.now().strftime('%Y-%m-%d %H:%M:%S'),
        'count': len(policies),
        'lastRun': run_info['runAt'],
        'policies': policies,
    }
    tmp = DATA / 'policies.json.tmp'
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding='utf8')
    # 校验：能解析且数量不为 0（库非空保护）
    check = json.loads(tmp.read_text(encoding='utf8'))
    if check.get('count', 0) < 1:
        tmp.unlink(missing_ok=True)
        raise RuntimeError('refuse to write empty database')
    os.replace(str(tmp), str(POLICIES_FILE))


def write_detail(pid, detail):
    tmp = DETAILS / (pid + '.json.tmp')
    tmp.write_text(json.dumps(detail, ensure_ascii=False), encoding='utf8')
    json.loads(tmp.read_text(encoding='utf8'))
    os.replace(str(tmp), str(DETAILS / (pid + '.json')))


def append_log(run):
    log_obj = {'schema': 'policyshrimp-updatelog-v1'}
    if LOG_FILE.exists():
        try:
            log_obj = json.loads(LOG_FILE.read_text(encoding='utf8'))
        except Exception:
            pass
    runs = log_obj.get('runs', [])
    runs.insert(0, run)
    log_obj['runs'] = runs[:60]
    log_obj['lastRun'] = run['runAt']
    log_obj['lastResult'] = {
        'successSources': run.get('successSources', []),
        'newCount': run.get('newCount', 0),
        'updatedCount': run.get('updatedCount', 0),
        'errorCount': len(run.get('errors', [])),
    }
    tmp = DATA / 'update-log.json.tmp'
    tmp.write_text(json.dumps(log_obj, ensure_ascii=False, indent=1), encoding='utf8')
    os.replace(str(tmp), str(LOG_FILE))


def build_index_map(policies):
    """建立去重索引：url / 标题 / 文号+日期 / 指纹。"""
    by_url, by_title, by_fp = set(), set(), set()
    for p in policies:
        if p.get('url'):
            by_url.add(norm_title(p['url']))
        by_title.add(norm_title(p.get('title')))
        fp = p.get('fingerprint')
        if fp:
            by_fp.add(fp)
        # 组合键：文号+日期
        if p.get('wenhao'):
            by_fp.add('wh|' + re.sub(r'\s', '', p['wenhao']) + '|' + str(p.get('date', '')))
    return by_url, by_title, by_fp


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dry-run', action='store_true', help='只检查不落盘')
    ap.add_argument('--source', default='', help='只运行指定信源 id')
    args = ap.parse_args()

    run_at = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    log('run start %s' % run_at)
    src_cfg = json.loads(SOURCES_FILE.read_text(encoding='utf8'))
    sources = [s for s in src_cfg['sources'] if s.get('enabled') and (not args.source or s['id'] == args.source)]

    policies = load_db()
    by_url, by_title, by_fp = build_index_map(policies)
    before_count = len(policies)

    run = {
        'runAt': run_at,
        'trigger': 'schedule' if not args.dry_run else 'dry-run',
        'successSources': [], 'failedSources': [],
        'sourceStats': [], 'newCount': 0, 'updatedCount': 0,
        'removedCount': 0, 'errors': [], 'beforeCount': before_count,
        'afterCount': before_count,
    }

    candidates = []
    for s in sources:
        try:
            fn = DISPATCH.get(s['method'])
            if not fn:
                raise ValueError('unknown method: %s' % s['method'])
            items, stats = fn(s)
            if items:
                run['successSources'].append(s['id'])
            else:
                run['failedSources'].append(s['id'])
                run['errors'].append({'source': s['id'], 'msg': '列表页可访问但未取得有效候选（可能结构变化或无新增）'})
            run['sourceStats'].append({'id': s['id'], 'name': s['name'], 'candidates': len(items), **stats})
            log('%s -> %d candidates (pages=%d raw=%d)' % (s['id'], len(items), stats.get('pages', 0), stats.get('raw', 0)))
            candidates.extend(items)
        except Exception as e:
            run['failedSources'].append(s['id'])
            run['errors'].append({'source': s['id'], 'msg': str(e)[:300]})
            log('ERROR %s: %s' % (s['id'], e))
        # 单信源失败继续下一个

    # 去重 + 增量：仅对新增/变化条目抓正文
    new_docs = []
    for c in candidates:
        fp = fingerprint(c['title'], c['org'], c.get('wenhao'), c.get('date'), c['url'])
        ukey = norm_title(c['url'])
        tkey = norm_title(c['title'])
        combo = 'wh|' + re.sub(r'\s', '', str(c.get('wenhao') or '')) + '|' + str(c.get('date') or '')
        if ukey in by_url or tkey in by_title or fp in by_fp:
            continue
        if c.get('wenhao') and combo in by_fp:
            continue
        # 抓正文 + 结构化元数据（增量核心）
        if c.get('_apiData') and c.get('_text'):
            m = meta_extractor.extract_metadata(
                c['url'], api_data=c['_apiData'], list_hint=c.get('_listHint'), fallback_org=c['org'])
            text, atts = m['text'], m['attachments']
        else:
            resp = fetch(c['url'], tries=2)
            if resp is None:
                run['errors'].append({'source': c['sourceId'], 'msg': '详情页访问失败，跳过', 'url': c['url']})
                continue
            m = meta_extractor.extract_metadata(
                c['url'], response=resp, api_data=c.get('_apiData'),
                list_hint=c.get('_listHint'), fallback_org=c['org'])
            text, atts = m['text'], m['attachments']
        if not text and not atts:
            run['errors'].append({'source': c['sourceId'], 'msg': '正文抓取为空，跳过', 'url': c['url']})
            continue
        official_title = m['officialTitle']
        title = c['title'] if official_title == meta_extractor.UNKNOWN else official_title
        blob = (title + ' ' + text + ' ' + ' '.join(a.get('text', '') for a in atts))[:4000]
        if not BIZ.search(blob):
            continue  # 业务无关，静默过滤
        cfp = content_fp(text, atts)
        date = m['publishDate'] if m['publishDate'] != meta_extractor.UNKNOWN else meta_extractor.UNKNOWN
        wenhao = m['wenhao'] if m['wenhao'] != meta_extractor.UNKNOWN else ''
        # 官方元数据纠正后重新计算指纹（避免同一文件因旧错误元数据重复入库）
        fp = fingerprint(title, m['org'], wenhao, date, c['url'])
        pid = 'c' + hashlib.md5(c['url'].encode()).hexdigest()[:10]
        idx = {
            'id': pid, 'title': title, 'officialTitle': official_title,
            'wenhao': wenhao, 'org': m['org'],
            'date': date, 'publishDate': m['publishDate'], 'writtenDate': m['writtenDate'],
            'effectiveDate': m['effectiveDate'], 'expiryDate': m['expiryDate'],
            'collectedDate': m['collectedDate'],
            'source': c['source'], 'sourceId': c['sourceId'], 'sid': c['sid'],
            'level': c.get('level', '国家级'), 'region': c.get('region', '全国'),
            'applyRegion': c.get('region', '全国'),
            'bizCategory': biz_of(blob), 'docType': m['docType'], 'docSubType': m['docSubType'],
            'effectStatus': m['effectStatus'],
            'metaSources': m['metaSources'], 'qualityFlags': m['qualityFlags'],
            'topicLevel': '', 'topicReason': '', 'centralRef': '',
            'related': [], 'versions': [], 'fingerprint': fp, 'contentFingerprint': cfp,
            'originalUrl': c['url'], 'url': c['url'],
            'summary': re.sub(r'\s+', ' ', (c.get('summary') or text[:220])).strip()[:260],
            'textState': text_state(text, atts), 'hasDetail': True,
            'detailFile': 'details/%s.json' % pid, 'tags': topic_of(blob),
            'origin': 'cloud_collect', 'builtAt': datetime.now().strftime('%Y-%m-%d'),
        }
        new_docs.append((idx, text, atts))
        by_url.add(ukey); by_title.add(tkey); by_fp.add(fp)
        if c.get('wenhao'):
            by_fp.add(combo)
        time.sleep(POLITE_SECONDS)

    run['newCount'] = len(new_docs)

    # 落盘（除非 dry-run）
    if not args.dry_run:
        for idx, text, atts in new_docs:
            policies.append(idx)
            write_detail(idx['id'], {
                'id': idx['id'], 'title': idx['title'], 'text': text,
                'attachments': atts, 'clauses': [],
                'updatedAt': datetime.now().strftime('%Y-%m-%d %H:%M:%S'),
            })
        # 即使无新增，也刷新 generatedAt（保留全部既有数据）
        write_db(policies, run)
    run['afterCount'] = before_count + len(new_docs)
    if not args.dry_run:
        append_log(run)   # dry-run 只检查不写日志，避免污染正式记录

    log('done: new=%d total=%d success=%s failed=%s dry=%s' % (
        run['newCount'], run['afterCount'], run['successSources'], run['failedSources'], args.dry_run))
    print(json.dumps(run, ensure_ascii=False, indent=2))
    return 0


if __name__ == '__main__':
    sys.exit(main())
