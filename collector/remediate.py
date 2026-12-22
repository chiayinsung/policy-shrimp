#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
政策虾全量历史数据质量整改（纯传统程序，零大模型）

对 data/policies.json、data/details/*.json 及静态 JS 数据库中的全部政策，
逐一重新访问官方原文，按 collector/meta.py 的结构化规则重新核验：
  - 发布日期 / 成文日期 / 生效日期 / 失效日期 / 采集日期（独立字段）
  - 本文件文号（排除引用/修订/废止历史文号）
  - 联合发文完整机构、官方正式标题、四类文档类型、效力状态
  - 正文清洗（剔除脚本/样式/导航/页脚）
保留原始字段 rawFields 与来源链接，无法确认者写入 quality-exceptions.json。

用法：
    python3 remediate.py                 # 全量核验并整改
    python3 remediate.py --workers 12    # 指定并发数
"""
import argparse
import hashlib
import json
import os
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import requests

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
DATA = ROOT / 'data'
sys.path.insert(0, str(HERE))
import meta as M

UA = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9',
}
CACHE_FILE = DATA / 'verified-cache.json'
EXCEPT_FILE = DATA / 'quality-exceptions.json'
REPORT_FILE = DATA / 'quality-report.json'
STATIC_JS = ['政策数据V7.js', 'v6-db.js', 'policy-db.js', 'feed-db.js']


def log(s):
    print('[%s] %s' % (time.strftime('%H:%M:%S'), s), flush=True)


def fetch_url(url, tries=2, timeout=18):
    for i in range(tries):
        try:
            r = requests.get(url, headers=UA, timeout=timeout)
            if r.status_code == 200:
                return r
            if r.status_code in (403, 404, 410):
                return None
        except Exception:
            pass
        if i < tries - 1:
            time.sleep(0.5)
    return None


HOST_ORG = [
    ('szs.mof.gov.cn', '财政部'), ('jrs.mof.gov.cn', '财政部'), ('jkw.mof.gov.cn', '财政部'),
    ('www.mof.gov.cn', '财政部'), ('mof.gov.cn', '财政部'),
    ('pbc.gov.cn', '中国人民银行'), ('ndrc.gov.cn', '国家发展改革委'),
    ('nfra.gov.cn', '国家金融监督管理总局'), ('www.gov.cn', '国务院'),
]


def host_org(url):
    for host, org in HOST_ORG:
        if host in (url or ''):
            return org
    return ''


def verify_one(url, fallback_org=''):
    """访问官方原文并按通用规则提取元数据。"""
    fb = fallback_org or host_org(url)
    m = re.search(r'nfra\.gov\.cn/cn/view/pages/ItemDetail\.html\?docId=(\d+)', url or '')
    if m:
        api_url = 'https://www.nfra.gov.cn/cbircweb/DocInfo/SelectByDocId?docId=' + m.group(1)
        r = fetch_url(api_url)
        if not r:
            return {'url': url, 'fetchOk': False, 'reason': '金融监管总局官方接口访问失败'}
        try:
            j = r.json()
            d = j.get('data') or {}
            if not d:
                return {'url': url, 'fetchOk': False, 'reason': '官方接口返回空数据'}
            res = M.extract_metadata(url, api_data=d, list_hint={
                'date': d.get('publishDate'), 'title': d.get('docTitle'),
                'wenhao': d.get('documentNo')}, fallback_org=fb)
        except Exception as e:
            return {'url': url, 'fetchOk': False, 'reason': '接口解析失败: ' + str(e)[:120]}
    else:
        r = fetch_url(url)
        if not r:
            return {'url': url, 'fetchOk': False, 'reason': '官方原文访问失败'}
        res = M.extract_metadata(url, response=r, fallback_org=fb)
    res['url'] = url
    res['fetchOk'] = True
    res['verifiedAt'] = M.collected_date()
    return res


def load_cache():
    if CACHE_FILE.exists():
        try:
            return json.loads(CACHE_FILE.read_text(encoding='utf8'))
        except Exception:
            pass
    return {}


def save_cache(cache):
    tmp = CACHE_FILE.with_suffix('.json.tmp')
    tmp.write_text(json.dumps(cache, ensure_ascii=False), encoding='utf8')
    os.replace(str(tmp), str(CACHE_FILE))


def collect_all_urls():
    urls = set()
    policies = json.loads((DATA / 'policies.json').read_text(encoding='utf8'))['policies']
    for p in policies:
        for k in ('url', 'originalUrl'):
            if p.get(k):
                urls.add(p[k])
    for fn in STATIC_JS:
        fp = ROOT / fn
        if fp.exists():
            for u in re.findall(r'https?://[^"\\\s<>]+', fp.read_text(encoding='utf8')):
                urls.add(u)
    return policies, sorted(u for u in urls if u.startswith('http'))


def apply_to_index(p, v, stats):
    """整改单条索引记录，保留原始字段。"""
    if 'rawFields' not in p:
        p['rawFields'] = {k: p.get(k, '') for k in
                          ('title', 'date', 'wenhao', 'org', 'effectStatus', 'docType', 'publishDate', 'effectiveDate')}
    raw = p['rawFields']
    flags = list(v.get('qualityFlags') or [])

    if not v.get('fetchOk'):
        flags.append('官方原文访问失败：' + v.get('reason', ''))
        p['qualityStatus'] = 'unverified'
        p['qualityFlags'] = flags
        return False

    # 标题：官方正式名称
    if v['officialTitle'] != M.UNKNOWN:
        p['officialTitle'] = v['officialTitle']
        if (raw.get('title') or '') != v['officialTitle']:
            stats['title_fixed'] += 1
            flags.append('标题已按官方正式名称修正')
        p['title'] = v['officialTitle']
    else:
        flags.append('官方正式标题待核实')

    # 发布日期（不晚于当前北京时间）
    pub = v['publishDate']
    p['publishDate'] = pub
    if pub != M.UNKNOWN:
        if (raw.get('date') or '') != pub:
            stats['date_fixed'] += 1
            flags.append('发布日期已按官方结构化信息修正')
        p['date'] = pub
    else:
        p['date'] = M.UNKNOWN
        flags.append('发布日期待核实')

    # 独立日期字段
    p['writtenDate'] = v['writtenDate']
    p['effectiveDate'] = v['effectiveDate']
    p['expiryDate'] = v['expiryDate']
    p['collectedDate'] = v['collectedDate']
    if v['effectiveDate'] != M.UNKNOWN:
        stats['effective_date_found'] += 1

    # 文号（本文件）
    wh = '' if v['wenhao'] == M.UNKNOWN else v['wenhao']
    p['wenhao'] = wh
    if wh != (raw.get('wenhao') or ''):
        stats['wenhao_fixed'] += 1
        flags.append('文号已按本文件正式文号修正')
    if v['wenhao'] == M.UNKNOWN:
        flags.append('文号待核实')

    # 发布机构
    p['org'] = v['org']
    if v['org'] != (raw.get('org') or ''):
        stats['org_fixed'] += 1
        flags.append('发布机构已按联合发文/官方标注修正')
    if v['org'] == M.UNKNOWN:
        flags.append('发布机构待核实')

    # 类型与效力
    p['docType'] = v['docType']
    p['docSubType'] = v['docSubType']
    if v['docType'] != (raw.get('docType') or ''):
        stats['doctype_fixed'] += 1
    p['effectStatus'] = v['effectStatus']
    if v['effectStatus'] != (raw.get('effectStatus') or ''):
        stats['effect_fixed'] += 1
    p['metaSources'] = v['metaSources']
    p['qualityFlags'] = flags
    p['qualityStatus'] = 'verified' if not any('待核实' in f or '访问失败' in f for f in flags) else 'unverified'
    p['fingerprint'] = hashlib.md5(
        '|'.join([re.sub(r'[^\u4e00-\u9fa5A-Za-z0-9]', '', p['title']).lower(),
                  re.sub(r'\s', '', str(p.get('org') or '')), re.sub(r'\s', '', wh),
                  str(p.get('date') or ''), str(p.get('url') or '')]).encode('utf8')).hexdigest()
    return p['qualityStatus'] == 'verified'


def patch_static_js(verified):
    """按 URL 同步修正静态 JS 库中的元数据（保持原有 JS 封装与结构）。"""
    changed_files = {}
    for fn in STATIC_JS:
        fp = ROOT / fn
        if not fp.exists():
            continue
        s = fp.read_text(encoding='utf8')
        m = re.search(r'(window\.[A-Za-z0-9_]+\s*=\s*)([\s\S]*?)(;?\s*)$', s)
        if not m:
            continue
        prefix, body, suffix = m.group(1), m.group(2).strip(), m.group(3)
        try:
            obj = json.loads(body)
        except Exception:
            log('static JS parse failed: ' + fn)
            continue
        cnt = [0]

        def walk(o):
            if isinstance(o, dict):
                u = o.get('url') or o.get('originalUrl') or ''
                v = verified.get(u)
                if v and v.get('fetchOk'):
                    if v['officialTitle'] != M.UNKNOWN and 'title' in o:
                        o['title'] = v['officialTitle']
                        cnt[0] += 1
                    if v['publishDate'] != M.UNKNOWN and ('date' in o or 'publishDate' in o):
                        o['date'] = v['publishDate']
                        o['publishDate'] = v['publishDate']
                        cnt[0] += 1
                    if v['wenhao'] != M.UNKNOWN and 'wenhao' in o:
                        o['wenhao'] = v['wenhao']
                        cnt[0] += 1
                    if v['org'] != M.UNKNOWN and 'org' in o:
                        o['org'] = v['org']
                        cnt[0] += 1
                    if v['effectiveDate'] != M.UNKNOWN and 'effectiveDate' in o:
                        o['effectiveDate'] = v['effectiveDate']
                    if v['effectStatus'] != M.UNKNOWN and 'effectStatus' in o:
                        o['effectStatus'] = v['effectStatus']
                    if 'docType' in o:
                        o['docType'] = v['docType']
                for val in o.values():
                    walk(val)
            elif isinstance(o, list):
                for val in o:
                    walk(val)

        walk(obj)
        if cnt[0]:
            compact = fn in ('政策数据V7.js', 'sources-v7.js')
            new_body = json.dumps(obj, ensure_ascii=False, separators=(',', ':') if compact else None,
                                  indent=None if compact else 1)
            header = s[:s.find(prefix)]
            fp.write_text(header + prefix + new_body + suffix, encoding='utf8')
            changed_files[fn] = cnt[0]
            log('static patched %s: %d fields' % (fn, cnt[0]))
    return changed_files


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--workers', type=int, default=12)
    ap.add_argument('--force', action='store_true', help='忽略缓存重新核验')
    args = ap.parse_args()

    policies, urls = collect_all_urls()
    cache = {} if args.force else load_cache()
    todo = [u for u in urls if u not in cache]
    log('total policies=%d unique urls=%d cached=%d todo=%d' % (len(policies), len(urls), len(cache), len(todo)))

    done = 0
    with ThreadPoolExecutor(max_workers=args.workers) as ex:
        futs = {ex.submit(verify_one, u): u for u in todo}
        for fut in as_completed(futs):
            u = futs[fut]
            try:
                cache[u] = fut.result()
            except Exception as e:
                cache[u] = {'url': u, 'fetchOk': False, 'reason': str(e)[:120]}
            done += 1
            if done % 50 == 0:
                log('verified %d/%d' % (done, len(todo)))
                save_cache(cache)
    save_cache(cache)

    stats = {
        'total_policies': len(policies), 'unique_urls': len(urls),
        'fetch_ok': sum(1 for v in cache.values() if v.get('fetchOk')),
        'fetch_failed': sum(1 for v in cache.values() if not v.get('fetchOk')),
        'date_fixed': 0, 'wenhao_fixed': 0, 'org_fixed': 0, 'title_fixed': 0,
        'effect_fixed': 0, 'doctype_fixed': 0, 'effective_date_found': 0,
        'text_cleaned': 0, 'verified_policies': 0, 'unverified_policies': 0,
    }

    # 整改动态库索引
    for p in policies:
        v = cache.get(p.get('url') or p.get('originalUrl') or '')
        if v:
            if apply_to_index(p, v, stats):
                stats['verified_policies'] += 1
            else:
                stats['unverified_policies'] += 1
        else:
            p['qualityStatus'] = 'unverified'
            stats['unverified_policies'] += 1

    # 整改详情正文
    for p in policies:
        df = p.get('detailFile')
        if not df:
            continue
        fp = DATA / df
        v = cache.get(p.get('url') or p.get('originalUrl') or '')
        if not fp.exists() or not v or not v.get('fetchOk'):
            continue
        try:
            det = json.loads(fp.read_text(encoding='utf8'))
        except Exception:
            continue
        old = det.get('text', '')
        new = M.clean_body_text(v.get('text', '')) or M.clean_body_text(old)
        if new != old:
            det['text'] = new
            det['attachments'] = v.get('attachments', det.get('attachments', []))
            det['cleanedAt'] = M.collected_date()
            tmp = fp.with_suffix('.json.tmp')
            tmp.write_text(json.dumps(det, ensure_ascii=False), encoding='utf8')
            os.replace(str(tmp), str(fp))
            stats['text_cleaned'] += 1
        elif not new:
            p['qualityFlags'] = list(p.get('qualityFlags') or []) + ['正文为空或仅附件，待核实']

    payload = {
        'schema': 'policyshrimp-index-v2',
        'generatedAt': M.collected_date(),
        'count': len(policies),
        'lastRun': time.strftime('%Y-%m-%d %H:%M:%S'),
        'remediated': True,
        'policies': policies,
    }
    tmp = DATA / 'policies.json.tmp'
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding='utf8')
    os.replace(str(tmp), str(DATA / 'policies.json'))

    # 静态 JS 同步
    stats['static_patched'] = patch_static_js(cache)

    # 异常清单（保留原始字段与来源链接；区分"关键字段待核实"与"仅效力状态未标注"）
    exceptions = []
    tier_cnt = {'critical': 0, 'wenhao_unknown': 0, 'effect_unknown': 0}
    for p in policies:
        flags = list(p.get('qualityFlags') or [])
        missing = [k for k in ('publishDate', 'wenhao', 'org', 'officialTitle', 'effectStatus')
                   if p.get(k) in ('', M.UNKNOWN, None)]
        if missing:
            flags.append('待核实字段: ' + ', '.join(missing))
        core_missing = [k for k in ('publishDate', 'org', 'officialTitle') if k in missing]
        hard_other = [f for f in flags if ('访问失败' in f or '疑似新闻式' in f or '晚于当前' in f)]
        if not core_missing and not hard_other and 'wenhao' not in missing and 'effectStatus' not in missing:
            continue
        if core_missing or hard_other:
            tier = 'critical'
        elif 'wenhao' in missing:
            tier = 'wenhao_unknown'
        else:
            tier = 'effect_unknown'
        tier_cnt[tier] += 1
        exceptions.append({
            'id': p.get('id'), 'title': p.get('title'), 'sourceUrl': p.get('url') or p.get('originalUrl'),
            'sourceId': p.get('sourceId'), 'tier': tier, 'qualityStatus': p.get('qualityStatus'),
            'reasons': flags,
            'currentFields': {k: p.get(k) for k in
                              ('title', 'officialTitle', 'date', 'publishDate', 'writtenDate',
                               'effectiveDate', 'expiryDate', 'wenhao', 'org', 'docType', 'effectStatus')},
            'rawFields': p.get('rawFields', {}),
        })
    EXCEPT_FILE.write_text(json.dumps({
        'generatedAt': M.collected_date(), 'total': len(exceptions),
        'criticalCount': tier_cnt['critical'], 'wenhaoUnknownCount': tier_cnt['wenhao_unknown'],
        'effectUnknownCount': tier_cnt['effect_unknown'],
        'items': exceptions
    }, ensure_ascii=False, indent=1), encoding='utf8')

    REPORT_FILE.write_text(json.dumps({
        'generatedAt': M.collected_date(), 'stats': stats,
        'exceptionCount': len(exceptions),
    }, ensure_ascii=False, indent=1), encoding='utf8')

    log('DONE ' + json.dumps(stats, ensure_ascii=False))
    log('exceptions=%d' % len(exceptions))
    return 0


if __name__ == '__main__':
    sys.exit(main())
