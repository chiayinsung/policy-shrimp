#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""一次性迁移：把现有 V7 静态政策库转换为 JSON 轻量数据库格式。
- policies.json：索引字段（不含正文全文），供网页首屏加载
- details/<id>.json：单篇正文与条款，供点击后按需读取
- 不修改任何源文件，只写入 data/ 目录。可重复执行（幂等）。
"""
import json, re, hashlib, subprocess, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
DATA = ROOT / 'data'
DETAILS = DATA / 'details'
# 目录由部署包结构保证存在（仓库内 data/ 与 data/details/ 已随包提供）


def load_js_var(file, varname):
    """用 node 读取 JS 中的 window.<varname> 变量，避免重复实现 JS 解析。"""
    expr = """
const fs=require('fs'),vm=require('vm');
const s={window:{}};
try{vm.runInNewContext(fs.readFileSync(process.argv[1],'utf8'),s)}catch(e){}
process.stdout.write(JSON.stringify(s.window[process.argv[2]]||[]));
"""
    try:
        raw = subprocess.check_output(['node', '-e', expr, str(file), varname], text=True, timeout=60)
        return json.loads(raw)
    except Exception as e:
        print('WARN load', varname, e)
        return []


def norm_title(t):
    return re.sub(r'[^\u4e00-\u9fa5A-Za-z0-9]', '', str(t or '')).lower()


def fingerprint(title, org, wenhao, date, url):
    base = '|'.join([norm_title(title), norm_title(org), re.sub(r'\s', '', str(wenhao or '')), str(date or ''), str(url or '')])
    return hashlib.md5(base.encode()).hexdigest()


def text_state(text, attachments):
    n = len(str(text or ''))
    if n >= 1500 or (attachments and len(attachments) > 0):
        return '完整正文'
    if n >= 300:
        return '部分正文'
    if n > 0:
        return '仅摘要'
    return '仅链接'


def main():
    # V7 合并库是 V7.1 全量权威增量（含正文），作为迁移主来源
    v7 = load_js_var(ROOT / '政策数据V7.js', 'POLICY_V7_DB')
    policies = []
    seen = set()
    for d in v7:
        url = str(d.get('originalUrl') or d.get('url') or '').strip()
        title = str(d.get('title') or '').strip()
        if not title:
            continue
        key = norm_title(title) or url
        if key in seen:
            continue
        seen.add(key)
        pid = str(d.get('id') or ('m' + hashlib.md5((url or title).encode()).hexdigest()[:10]))
        text = str(d.get('text') or '')
        atts = d.get('attachments') or []
        summary = re.sub(r'\s+', ' ', str(d.get('summary') or text[:220])).strip()[:260]
        fp = fingerprint(title, d.get('org'), d.get('wenhao'), d.get('date'), url)
        idx = {
            'id': pid,
            'title': title,
            'wenhao': str(d.get('wenhao') or ''),
            'org': str(d.get('org') or ''),
            'date': str(d.get('date') or ''),
            'source': str(d.get('source') or ''),
            'sourceId': str(d.get('sourceId') or d.get('sid') or ''),
            'sid': str(d.get('sid') or ''),
            'level': str(d.get('level') or ''),
            'region': str(d.get('region') or ''),
            'applyRegion': str(d.get('applyRegion') or d.get('region') or '全国'),
            'bizCategory': str(d.get('bizCategory') or ''),
            'docType': str(d.get('docType') or d.get('type') or ''),
            'effectStatus': str(d.get('effectStatus') or d.get('effect') or ''),
            'topicLevel': str(d.get('topicLevel') or ''),
            'topicReason': str(d.get('topicReason') or ''),
            'centralRef': str(d.get('centralRef') or ''),
            'related': d.get('related') or [],
            'originalUrl': url,
            'url': url,
            'summary': summary,
            'textState': d.get('textState') or text_state(text, atts),
            'fingerprint': fp,
            'hasDetail': True,
            'detailFile': 'details/%s.json' % pid,
            'origin': 'migrated_static',
            'builtAt': time.strftime('%Y-%m-%d %H:%M:%S'),
        }
        policies.append(idx)
        detail = {
            'id': pid,
            'title': title,
            'text': text,
            'attachments': atts,
            'clauses': d.get('clauses') or [],
            'updatedAt': time.strftime('%Y-%m-%d %H:%M:%S'),
        }
        (DETAILS / (pid + '.json')).write_text(json.dumps(detail, ensure_ascii=False), encoding='utf8')

    policies.sort(key=lambda x: str(x.get('date') or ''), reverse=True)
    (DATA / 'policies.json').write_text(
        json.dumps({'schema': 'policyshrimp-index-v1', 'generatedAt': time.strftime('%Y-%m-%d %H:%M:%S'),
                    'count': len(policies), 'policies': policies}, ensure_ascii=False, indent=1), encoding='utf8')
    print('migrated policies:', len(policies), 'details:', len(list(DETAILS.glob('*.json'))))


if __name__ == '__main__':
    main()
