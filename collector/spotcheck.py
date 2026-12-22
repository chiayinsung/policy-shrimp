#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""随机抽取 20 条政策，重新访问官方网站逐一对照元数据（真实抽检，可复现）。"""
import json
import random
import re
import sys
from pathlib import Path

import requests

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
DATA = ROOT / 'data'
sys.path.insert(0, str(HERE))
import meta as M
from remediate import fetch_url, host_org

SEED = 20261222
N = 20
UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36'}


def evidence_of(url, doc):
    """保留官网可追溯证据片段。"""
    if doc is None:
        return ''
    parts = [doc.text_content()]
    for sib in doc.itersiblings():
        if isinstance(sib.tag, str):
            parts.append(sib.text_content())
    text = ' '.join(' '.join(parts).split())
    out = []
    for kw in ('发布日期', '成文日期', '发文机关', '发文字号', '标题', 'PubDate', 'ArticleTitle'):
        i = text.find(kw)
        if i >= 0:
            out.append(text[max(0, i - 20):i + 90])
    return ' || '.join(out[:4])[:600]


def main():
    policies = json.loads((DATA / 'policies.json').read_text(encoding='utf8'))['policies']
    candidates = [p for p in policies if p.get('url', '').startswith('http')]
    rng = random.Random(SEED)
    sample = rng.sample(candidates, N)

    rows = []
    for p in sample:
        url = p['url']
        m = re.search(r'nfra\.gov\.cn/cn/view/pages/ItemDetail\.html\?docId=(\d+)', url)
        if m:
            r = fetch_url('https://www.nfra.gov.cn/cbircweb/DocInfo/SelectByDocId?docId=' + m.group(1))
            live = M.extract_metadata(url, api_data=(r.json().get('data') or {}) if r else None,
                                      fallback_org=host_org(url))
            ev = '金融监管总局官方 JSON 接口'
        else:
            r = fetch_url(url)
            live = M.extract_metadata(url, response=r, fallback_org=host_org(url)) if r else None
            ev = evidence_of(url, live and None)
        if not live:
            rows.append({'id': p['id'], 'url': url, 'title': p['title'], 'fetchOk': False,
                         'result': '官网访问失败'})
            continue
        checks = {
            '标题': (p.get('officialTitle') or p.get('title'), live['officialTitle']),
            '发布日期': (p.get('publishDate'), live['publishDate']),
            '成文日期': (p.get('writtenDate'), live['writtenDate']),
            '文号': (p.get('wenhao'), live['wenhao']),
            '机构': (p.get('org'), live['org']),
            '生效日期': (p.get('effectiveDate'), live['effectiveDate']),
            '类型': (p.get('docType'), live['docType']),
        }
        def norm(v):
            s = str(v or '').strip()
            return '' if s in ('待核实', 'None') else s
        mismatches = [k for k, (a, b) in checks.items() if norm(a) != norm(b)]
        # 重新抓取官网证据片段
        if not m:
            rr = fetch_url(url)
            if rr:
                try:
                    d = M.LH.fromstring(rr.content)
                    ev = evidence_of(url, d)
                except Exception:
                    pass
        rows.append({
            'id': p['id'], 'url': url, 'title': p.get('title'), 'fetchOk': True,
            'remediated': {k: str(v or '') for k, (a, b) in checks.items() for v in [a]},
            'official_live': {k: str(b or '') for k, (a, b) in checks.items()},
            'mismatches': mismatches,
            'evidence': ev,
        })

    matched = sum(1 for r in rows if r.get('fetchOk') and not r.get('mismatches'))
    report = {
        'seed': SEED, 'sampleSize': N, 'checkedAt': M.collected_date(),
        'matchedCount': matched, 'mismatchCount': N - matched, 'rows': rows,
    }
    (DATA / 'spotcheck-20.json').write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding='utf8')

    lines = ['# 随机 20 条政策官网对照抽检', '',
             '随机种子：%d；抽检时间：%s；一致：%d/%d' % (SEED, M.collected_date(), matched, N), '',
             '| # | 标题 | 发布日期（整改/官网实时） | 文号（整改/官网实时） | 机构 | 结果 |',
             '|---|---|---|---|---|---|']
    for i, r in enumerate(rows, 1):
        if not r.get('fetchOk'):
            lines.append('| %d | %s | - | - | - | 官网访问失败 |' % (i, r['title'][:30]))
            continue
        a, b = r['remediated'], r['official_live']
        lines.append('| %d | %s | %s / %s | %s / %s | %s | %s |' % (
            i, r['title'][:30], a['发布日期'], b['发布日期'],
            a['文号'][:22], b['文号'][:22], b['机构'][:18],
            '一致' if not r['mismatches'] else '差异:' + ','.join(r['mismatches'])))
    (DATA / 'spotcheck-20.md').write_text('\n'.join(lines), encoding='utf8')
    print(json.dumps({'matched': matched, 'mismatch': N - matched,
                      'rows': [{'title': r['title'][:30], 'diff': r.get('mismatches', [])} for r in rows]},
                     ensure_ascii=False, indent=1))


if __name__ == '__main__':
    main()
