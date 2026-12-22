# -*- coding: utf-8 -*-
"""
政策元数据通用提取器（纯传统程序，零大模型、零 Token）

设计原则：
1. 发布日期、成文日期、生效日期、失效日期、采集日期五个字段完全独立。
2. 发布日期只取官方网站结构化元数据 / 明确标注的发布时间 / 官方列表页日期，
   禁止把正文中的实施日期、过渡期、截止日期、历史文件日期当作发布日期；
   发布日期不得晚于当前北京时间；无法可靠提取一律标"待核实"。
3. 文号只取本文件文号（结构化字段、标题下方正式文号、正文开头发文标识），
   禁止抓取正文中的引用/修订/被废止文件文号。
4. 联合发文完整保留所有发布机构；标题优先取官方文件正式名称。
5. 效力状态不得默认"有效"，仅官方明确标注或规范判定后才给出结论。
6. 正文清洗剔除脚本、样式、导航、分享、页脚等无关内容。
"""
import re
import json
from datetime import datetime, timedelta, timezone
from urllib.parse import urljoin
from lxml import html as LH

CST = timezone(timedelta(hours=8))
UNKNOWN = '待核实'

DATE_PAT = r'(20\d{2})\s*[-/年.]\s*(\d{1,2})\s*[-/月.]\s*(\d{1,2})\s*日?'
DATE_ANY = re.compile(DATE_PAT)

# 结构化标签（先把标签内的空白压缩，兼容"索 引 号""发文字号"等写法）
LABEL_DATE = {
    '发布日期': 'publish_date', '发布时间': 'publish_date', '公开日期': 'publish_date',
    '成文日期': 'written_date', '发文日期': 'written_date', '签署日期': 'written_date',
    '生效日期': 'effective_date', '实施日期': 'effective_date', '施行日期': 'effective_date',
    '失效日期': 'expiry_date', '废止日期': 'expiry_date',
}
LABEL_OTHER = {
    '发文字号': 'wenhao', '文号': 'wenhao', '发文文号': 'wenhao',
    '发文机关': 'org', '发布机构': 'org', '发文单位': 'org', '发布机关': 'org',
    '标题': 'official_title', '文件标题': 'official_title',
    '有效性': 'effect_status', '效力状态': 'effect_status', '时效状态': 'effect_status',
}
ALL_LABELS = sorted(list(LABEL_DATE.keys()) + list(LABEL_OTHER.keys()), key=len, reverse=True)
_LABEL_ALT = '|'.join(re.escape(k) for k in ALL_LABELS)
LABEL_RE = re.compile('(' + _LABEL_ALT + r')\s*[：:]\s*((?:(?!(?:' + _LABEL_ALT + r')[：:])[^；;\n]){1,120})')

# 文号模式（含"公告2026年第31号""国发〔2026〕22号""令第3号"等）
WENHAO_PAT = re.compile(
    r'([\u4e00-\u9fa5、\s]{1,40}?)'
    r'(?:'
    r'[〔\[]\s*(20\d{2})\s*[〕\]]\s*第?\s*(\d+)\s*号'
    r'|公告\s*(20\d{2})\s*年第\s*(\d+)\s*号'
    r'|令\s*第?\s*(\d+)\s*号'
    r')'
)
CITE_CONTEXT = re.compile(r'(废止|修订|修改|引用|根据|遵照|按照|此前|原|《[^》]{0,80}》\s*[（(])')

NEWS_STYLE = re.compile(r'(发布公告明确|印发通知要求|重磅|最新|全文如下|四部门印发通知要求|日前|近日|正式发布|全文来了|每日问答|一文读懂|一图读懂|惠及\d|？$)')
JOIN_SPLIT = re.compile(r'[、,，;；/｜|\s]+')

BOILERPLATE = re.compile(
    r'^(首页|简|繁|EN|登录|个人中心|退出|邮箱|无障碍|网站地图|联系我们|打印此页|关闭窗口|'
    r'【\s*大\s*中\s*小\s*】|分享到|扫一扫|版权所有|主办单位|技术支持|网站标识码|'
    r'京ICP备|京公网安备|相关链接|上一篇|下一篇|责任编辑|字号|来源[:：]|'
    r'发布日期[:：]|发布时间[:：]|成文日期[:：]|[a-zA-Z0-9_.$#@(){}\s]{0,40})$'
)


def norm_space(s):
    return re.sub(r'\s+', ' ', str(s or '')).strip()


def today_cst():
    return datetime.now(CST).date()


def collected_date():
    return datetime.now(CST).strftime('%Y-%m-%d')


def parse_date(s):
    """把中文/数字日期规范成 YYYY-MM-DD；非法返回 ''。"""
    if not s:
        return ''
    m = DATE_ANY.search(str(s))
    if not m:
        return ''
    try:
        d = datetime(int(m.group(1)), int(m.group(2)), int(m.group(3))).date()
        return d.strftime('%Y-%m-%d')
    except Exception:
        return ''


def valid_publish_date(d, allow_future=False):
    """发布日期不得晚于当前北京时间。"""
    if not d:
        return ''
    try:
        dt = datetime.strptime(d, '%Y-%m-%d').date()
    except Exception:
        return ''
    if not allow_future and dt > today_cst():
        return ''
    return d


def clean_meta_value(s):
    s = norm_space(s)
    s = re.sub(r'[\s　]+', ' ', s)
    return s.strip(' ：:；;,，。')


def extract_label_pairs(text):
    """从页面可见文本中提取"标签：值"结构化信息。"""
    compact = re.sub(r'\s+', '', str(text or ''))
    out = {}
    for m in LABEL_RE.finditer(compact):
        key, val = m.group(1), clean_meta_value(m.group(2))
        # value 截断到最近的下一个标签之前（防相邻字段粘连）
        raw_val = clean_meta_value(m.group(2))[:120]
        next_pos = len(raw_val)
        for k in ALL_LABELS:
            for sep in ('：', ':'):
                p = raw_val.find(k + sep)
                if p >= 3 and p < next_pos:
                    next_pos = p
        val = clean_meta_value(raw_val[:next_pos])
        if key in LABEL_DATE:
            dm = DATE_ANY.search(val[:32])
            if dm:
                val = dm.group(0)
        if key not in out or len(val) > len(out[key]):
            out[key] = val
    return out


def parse_meta_tags(doc):
    out = {}
    for m in doc.xpath('//meta'):
        name = (m.get('name') or m.get('property') or '').strip().lower()
        content = norm_space(re.sub(r'<[^>]*>|<[a-zA-Z/][^>]*$', ' ', str(m.get('content') or '')))
        content = re.sub(r'\s*<meta\s*name=?\s*$', '', content, flags=re.I)
        if not name or not content:
            continue
        if name in ('articletitle', 'title', 'citation_title'):
            out.setdefault('official_title', content)
        elif name in ('pubdate', 'firstpublishedtime', 'citation_publication_date', 'publishdate'):
            out.setdefault('publish_date', parse_date(content))
        elif name in ('createdate', 'citation_date'):
            out.setdefault('created_date', parse_date(content))
        elif name in ('writtendate', 'citation_written_date'):
            out.setdefault('written_date', parse_date(content))
        elif name in ('effectivedate',):
            out.setdefault('effective_date', parse_date(content))
        elif name in ('expirydate',):
            out.setdefault('expiry_date', parse_date(content))
        elif name in ('documentserialnumber', 'documentno', 'wenhao'):
            out.setdefault('wenhao', content)
        elif name in ('contentsource', 'author'):
            out.setdefault('content_source', content)
    return out


def norm_wenhao(s):
    """规范文号：合并多余空白、统一括号为〔〕，保留联合发文机关之间的单空格。"""
    s = norm_space(s).replace('[', '〔').replace(']', '〕')
    s = re.sub(r'\s*([〔〕])\s*', r'\1', s)
    s = re.sub(r'(?<=〔)(20\d{2})(?=〕)', r'\1', s)
    s = re.sub(r'〔\s*(20\d{2})\s*〕\s*第?\s*(\d+)\s*号', r'〔\1〕\2号', s)
    return s


def is_wenhao_like(s):
    return bool(re.search(r'(〔20\d{2}〕\d+号|公告20\d{2}年第\d+号|令第?\d+号)', norm_wenhao(s)))


def wenhao_from_prefix(text):
    """从本文件开头（发文机关/文号行）提取正式文号，排除引用/废止历史文号。"""
    s = norm_space(text)
    cut = re.search(r'(为[了完善贯彻规范落实]|各省、自治区|各[省市区]|现将|根据《|第一条|一、)', s)
    head = s[:cut.start()] if cut and cut.start() > 0 else s[:400]
    head = head[:400]
    head_clean = re.sub(r'《[^》]{0,120}》\s*[（(][^）)]{0,60}[）)]', ' ', head)
    head_clean = re.sub(r'(?:废止|修订|修改|引用|根据)[^。；]{0,200}', ' ', head_clean)
    # 优先：联合发文公告式文号（如"财政部 海关总署 税务总局公告2026年第31号"）
    m = re.search(r'([\u4e00-\u9fa5、\s]{2,40}?)\s*公告\s*(20\d{2})\s*年第\s*(\d+)\s*号', head_clean)
    if m and not CITE_CONTEXT.search(s[max(0, m.start() - 10):m.start()]):
        parts = [p.strip() for p in JOIN_SPLIT.split(m.group(1)) if p.strip()]
        parts = [p for p in parts if AGENCY_SUFFIX.search(p) and not ORG_NOISE.search(p)]
        prefix = ' '.join(parts)
        if prefix:
            return norm_wenhao(prefix + '公告' + m.group(2) + '年第' + m.group(3) + '号')
    # 其次：机关代字〔年份〕序号（如"财教〔2025〕285号"），只取紧邻括号前的代字
    m = re.search(r'([\u4e00-\u9fa5]{1,8})\s*[〔\[]\s*(20\d{2})\s*[〕\]]\s*第?\s*(\d+)\s*号', head_clean)
    if m and not CITE_CONTEXT.search(s[max(0, m.start() - 10):m.start()]):
        code = re.sub(r'^(?:关于|印发|发布|通知|的|和|与|及|根据|依照)+', '', m.group(1))
        if code and len(code) <= 8:
            return norm_wenhao(code + '〔' + m.group(2) + '〕' + m.group(3) + '号')
    # 再次：令第X号
    m = re.search(r'([\u4e00-\u9fa5]{2,16})\s*令\s*第?\s*(\d+)\s*号', head_clean)
    if m:
        return norm_wenhao(m.group(1) + '令第' + m.group(2) + '号')
    return ''


def wenhao_from_title(title):
    t = norm_space(title)
    # 括号中的文号，如 "通知(发改基础〔2026〕1696号)"
    m = re.search(r'[（(]\s*([\u4e00-\u9fa5、\s]{1,30}〔20\d{2}〕\d+号)\s*[）)]', t)
    if m:
        return norm_wenhao(m.group(1))
    # 标题本身就是文号，如 "中国人民银行公告〔2026〕第30号"
    m = WENHAO_PAT.search(t)
    if m and len(t) <= 60:
        return wenhao_from_prefix(t) or norm_wenhao(m.group(0))
    return ''


def agencies_from_wenhao(wenhao):
    """仅从联合发文公告式文号/部令前缀提取发文机关；机关代字（如财教〔2025〕285号）不推断机关。"""
    if not wenhao:
        return []
    w = norm_wenhao(wenhao)
    m = re.match(r'^([\u4e00-\u9fa5、\s]+?)(?:公告\s*20\d{2}年|令\s*第\d+号)', w)
    if not m:
        return []
    prefix = m.group(1)
    parts = [x.strip() for x in JOIN_SPLIT.split(prefix) if x.strip()]
    # 只保留机关名称特征（含 部/委/厅/局/署/行/会/院/政府/办公室）
    parts = [p for p in parts if len(p) >= 2 and re.search(r'(部|委|厅|局|署|行|会|院|政府|办公室|总署|总局|人民银行)', p)]
    return parts


AGENCY_SUFFIX = re.compile(r'(部|委|厅|局|署|行|会|院|政府|办公室|总署|总局|人民银行|监管局|管理局)')
ORG_NOISE = re.compile(r'(清单|目标表|提纲|附件|说明|注释|目录|电话|联系人|名单|细则|方案|指南)')


def parse_org_list(s):
    if not s:
        return []
    s = norm_space(s)
    s = re.sub(r'^(发文机关|发布机构|发文单位|发布机关)[：:]\s*', '', s)
    parts = [x.strip() for x in JOIN_SPLIT.split(s) if x.strip()]
    return [p for p in parts if 2 <= len(p) <= 20 and AGENCY_SUFFIX.search(p) and not ORG_NOISE.search(p)]


def join_orgs(orgs):
    # 去重保序
    seen, out = set(), []
    for o in orgs:
        if o not in seen:
            seen.add(o)
            out.append(o)
    return '、'.join(out)


def parse_effective_date(text):
    """生效日期：只取明确规定的施行/实施/生效表述，允许未来日期。"""
    s = norm_space(text)
    pats = [
        r'自\s*(20\d{2}年\d{1,2}月\d{1,2}日)\s*起\s*(?:施行|实施|执行|生效)',
        r'(?:生效|实施|施行)日期\s*[：:]\s*(20\d{2}[-年/]\d{1,2}[-月/]\d{1,2})',
        r'(20\d{2}年\d{1,2}月\d{1,2}日)\s*起\s*(?:施行|实施|执行|生效)',
        r'本(?:公告|通知|办法|规定|方案|意见|决定)\s*自\s*(20\d{2}年\d{1,2}月\d{1,2}日)',
    ]
    for p in pats:
        m = re.search(p, s)
        if m:
            d = parse_date(m.group(1))
            if d:
                return d
    return ''


def parse_expiry_date(text):
    s = norm_space(text)
    pats = [
        r'(?:失效日期|废止日期|有效期至|有效期截止(?:至|到)?)\s*[：:]?\s*(20\d{2}[-年/]\d{1,2}[-月/]\d{1,2})',
        r'有效期至\s*(20\d{2}年\d{1,2}月\d{1,2}日)',
    ]
    for p in pats:
        m = re.search(p, s)
        if m:
            return parse_date(m.group(1))
    return ''


def parse_written_date_from_body(text, publish_date=''):
    """成文日期：正文落款/公布日期；排除未来施行日期、有效期及正文引用的历史文件日期。"""
    s = norm_space(text)
    today = today_cst().strftime('%Y-%m-%d')
    pub = parse_date(publish_date) or ''
    limit = pub or today
    # 成文日期不得晚于发布日期，也不得早于发布日期一年以上（避免误取正文引用的旧文件日期）
    min_allowed = ''
    if pub:
        try:
            dt = datetime.strptime(pub, '%Y-%m-%d') - timedelta(days=366)
            min_allowed = dt.strftime('%Y-%m-%d')
        except Exception:
            pass

    def acceptable(d):
        if not d or d > limit or d > today:
            return False
        return not (min_allowed and d < min_allowed)

    # 明确公布/签发日期优先（如"（2026年8月20日……令2026年第4号公布 自2027年1月1日起施行）"）
    m = re.search(r'(20\d{2}年\d{1,2}月\d{1,2}日)\s*[^。；;]{0,80}?(?:公布|签发|印发|通过|发布)', s[:1200])
    if m:
        d = parse_date(m.group(1))
        if acceptable(d):
            return d
    # 从正文末尾倒序寻找落款日期，排除施行/实施/生效/有效期/截止/过渡期语境
    tail = s[-1200:]
    for m in reversed(list(DATE_ANY.finditer(tail))):
        d = parse_date('%s年%s月%s日' % m.groups())
        if not acceptable(d):
            continue
        ctx = tail[max(0, m.start() - 40): min(len(tail), m.end() + 40)]
        if re.search(r'自\s*20\d{2}年\d{1,2}月\d{1,2}日\s*起\s*(?:施行|实施|执行|生效)|生效日期|实施日期|施行日期|有效期|截止|过渡期|废止|修订|原', ctx):
            continue
        return d
    return ''


def detect_doc_type(title, summary='', api_type=''):
    t = norm_space(title)
    a = norm_space(api_type)
    blob = t + ' ' + norm_space(summary)[:120]
    if '答记者问' in a or '答记者问' in blob or re.search(r'负责人.{0,12}答记者问|记者问', blob):
        return '答记者问', '答记者问'
    if '解读' in a or '解读' in t or '政策解读' in blob[:80]:
        return '官方解读', '政策解读'
    if '征求意见' in t or '征求意见' in a:
        return '征求意见稿', '征求意见稿'
    subtype = '政策文件'
    for kw, st in [('公告', '公告'), ('通知', '通知'), ('办法', '办法'), ('规定', '规定'),
                   ('意见', '意见'), ('方案', '方案'), ('决定', '决定'), ('令', '命令'), ('函', '函')]:
        if kw in t:
            subtype = st
            break
    return '政策原文', subtype


# ---------- 正文清洗 ----------
REMOVE_TAGS = ['script', 'style', 'noscript', 'iframe', 'svg', 'nav', 'header', 'footer', 'form', 'button']
NOISE_CLASS = re.compile(r'(share|bdshare|qrcode|footer|header|nav|breadcrumb|toolbar|pager|print|comment|sidebar|copyright|relation|recommend|guide|pop|ad_|adv)', re.I)
CSS_RULE = re.compile(r'\.[A-Za-z_#][\w\-.\s,>:]*\{[^}]{0,600}\}')
JS_FRAG = re.compile(r'\b(function\s*\(|var\s+\w+\s*=|document\.getElementById|window\.location|\$\(|\.innerText|\.style\.|if\s*\(|return\s+)')
TRACK_VER = re.compile(r'^20\d{2}-\d+\.\d+\.\d+')
BASE64_TOKEN = re.compile(r'^[A-Za-z0-9+/=]{32,}$')
NAV_BREADCRUMB = re.compile(r'^首页\s*[>＞]')
BOILER_TAIL = re.compile(r'字号[:：]|打印\s*\|【我要纠错】|责任编辑[:：]|相关稿件')


def clean_body_text(raw):
    t = str(raw or '')
    t = CSS_RULE.sub(' ', t)
    t = re.sub(r'<script[\s\S]*?</script>', ' ', t, flags=re.I)
    t = re.sub(r'<style[\s\S]*?</style>', ' ', t, flags=re.I)
    t = re.sub(r'<[^>]+>', '\n', t)
    t = t.replace('&nbsp;', ' ').replace('&emsp;', ' ').replace('&amp;', '&').replace('&lt;', '<').replace('&gt;', '>')
    lines = []
    for ln in t.splitlines():
        ln = norm_space(ln)
        if len(ln) < 6:
            continue
        if JS_FRAG.search(ln) and ('{' in ln or '(' in ln or '=' in ln):
            continue
        if TRACK_VER.match(ln) or BASE64_TOKEN.match(ln):
            continue
        if NAV_BREADCRUMB.match(ln) or BOILER_TAIL.search(ln):
            continue
        if BOILERPLATE.match(ln):
            continue
        if '发布日期：' in ln and len(ln) < 80:
            continue
        if any(k in ln for k in ('分享到微信', '扫一扫', '打印此页', '关闭窗口', '网站标识码', '京ICP备', '京公网安备', '技术支持：', '版权所有')):
            continue
        lines.append(ln)
    text = '\n'.join(lines)
    text = re.sub(r'\n{3,}', '\n\n', text).strip()
    return text[:200000]


def extract_body_and_dom(url, raw_bytes=None, response=None):
    """提取清洗后正文、附件、页面DOM与可见文本。"""
    if response is not None:
        raw = response.content
    elif raw_bytes is not None:
        raw = raw_bytes
    else:
        return '', [], None, ''
    try:
        doc_meta = LH.fromstring(raw)
        doc = LH.fromstring(raw)
    except Exception:
        return '', [], None, ''
    # 元数据 DOM：仅剔除脚本/样式，保留政府信息公开表（可能在 header 区域内）
    for tag in ('script', 'style', 'noscript'):
        for el in doc_meta.xpath('//' + tag):
            parent = el.getparent()
            if parent is not None:
                parent.remove(el)
    # 部分政府网站 HTML 存在多个顶层节点（信息公开表在根元素之外），需全部纳入
    parts = [doc_meta.text_content()]
    for sib in doc_meta.itersiblings():
        if isinstance(sib.tag, str):
            parts.append(sib.text_content())
    body_text = ' '.join(' '.join(parts).split())
    # 正文 DOM：剔除脚本、样式、导航、页脚、分享按钮
    for tag in REMOVE_TAGS:
        for el in doc.xpath('//' + tag):
            parent = el.getparent()
            if parent is not None:
                parent.remove(el)
    for el in list(doc.xpath('//*[@class or @id]')):
        cls = str(el.get('class') or '') + ' ' + str(el.get('id') or '')
        if NOISE_CLASS.search(cls) and el.tag not in ('body', 'html'):
            parent = el.getparent()
            if parent is not None:
                parent.remove(el)
    # 选择正文容器
    xpaths = [
        '//*[@id="UCAP-CONTENT"]', '//*[@id="zoom"]', '//*[contains(@class,"pages_content")]',
        '//*[contains(@class,"TRS_Editor")]', '//*[contains(@class,"article-content")]',
        '//*[contains(@class,"mof_detail")]', '//*[contains(@class,"content_main")]',
        '//*[contains(@class,"article")]', '//*[contains(@class,"content")]', '//*[@id="Content"]',
    ]
    nodes = []
    for xp in xpaths:
        nodes = doc.xpath(xp)
        if nodes:
            break
    if not nodes:
        cands = doc.xpath('//div[string-length(normalize-space(.))>250]')
        nodes = sorted(cands, key=lambda x: len(x.text_content()), reverse=True)[:1]
    raw_text = ''
    if nodes:
        node = nodes[0]
        for tag in REMOVE_TAGS:
            for el in node.xpath('.//' + tag):
                p = el.getparent()
                if p is not None:
                    p.remove(el)
        ps = node.xpath('.//p|.//li|.//div[not(.//p)]')
        lines = [norm_space(x.text_content()) for x in ps]
        lines = [x for x in lines if len(x) >= 8]
        raw_text = '\n'.join(lines)
        if len(raw_text) < 200:
            raw_text = node.text_content()
    text = clean_body_text(raw_text)
    atts = []
    for a in doc.xpath('//a[@href]'):
        h = urljoin(url, a.get('href') or '')
        low = h.lower().split('?')[0]
        if low.endswith(('.pdf', '.doc', '.docx', '.xls', '.xlsx')):
            atts.append({'url': h, 'name': norm_space(a.text_content()) or '附件', 'text': ''})
    return text, atts[:10], doc_meta, body_text


def effect_status_of(structured, text, effective_date, today=None):
    """效力状态：不得默认'有效'。"""
    today = today or today_cst().strftime('%Y-%m-%d')
    st = norm_space(structured).replace(' ', '')
    if st:
        if any(k in st for k in ('已废止', '废止', '失效', '无效')):
            return '已废止/失效'
        if st == '有效' or st.startswith('现行有效'):
            return '现行有效'
        if '尚未生效' in st or '未生效' in st:
            return '尚未生效'
    s = norm_space(text)
    if re.search(r'(本(?:公告|通知|办法|规定|意见|方案|决定).{0,40}同时废止|自.{0,30}起废止|已废止)', s):
        # 仅当本文件自身废止其他文件时不能判为已废止，需"本文件被废止"语义
        pass
    if effective_date and effective_date > today:
        return '尚未生效'
    if re.search(r'(该文件已废止|本文件已废止|已失效|已废止)', s[:300]):
        return '已废止/失效'
    return UNKNOWN


def extract_from_json_api(data, url=''):
    """金融监管总局等官方 JSON 接口的结构化字段。"""
    d = data or {}
    out = {}
    if d.get('docTitle'):
        out['official_title'] = norm_space(d['docTitle'])
    if d.get('documentNo'):
        out['wenhao'] = norm_wenhao(d['documentNo'])
    if d.get('publishDate'):
        out['publish_date'] = parse_date(d['publishDate'])
    caption = norm_space(d.get('caption') or '')
    if caption:
        out['caption'] = caption
        m = re.search(r'(20\d{2}年\d{1,2}月\d{1,2}日)\s*[^。；;]{0,80}?(?:公布|通过|签发)', caption)
        if m:
            out['written_date'] = parse_date(m.group(1))
        m2 = re.search(r'自\s*(20\d{2}年\d{1,2}月\d{1,2}日)\s*起\s*(?:施行|实施|执行|生效)', caption)
        if m2:
            out['effective_date'] = parse_date(m2.group(1))
    if d.get('builddate') and not out.get('written_date'):
        out['written_date'] = parse_date(d['builddate'])
    clob = d.get('docClob') or ''
    out['_raw_body'] = clean_body_text(clob)
    if d.get('docSource'):
        out['content_source'] = norm_space(d['docSource'])
    if d.get('documentType'):
        out['api_type'] = norm_space(d['documentType'])
    return out


def extract_metadata(url, response=None, api_data=None, list_hint=None, fallback_org=''):
    """
    统一元数据提取入口。

    list_hint: 官方列表页提供的结构化线索 {'date':..., 'org':..., 'title':..., 'wenhao':...}
    返回 dict，字段缺失均为 UNKNOWN（'待核实'），绝不猜测。
    """
    list_hint = list_hint or {}
    collected = collected_date()
    flags = []
    sources = []

    api = extract_from_json_api(api_data) if api_data else {}
    text, atts, doc, body_text = extract_body_and_dom(url, response=response)
    if api.get('_raw_body'):
        text = api.pop('_raw_body')

    meta = parse_meta_tags(doc) if doc is not None else {}
    labels = extract_label_pairs(body_text) if body_text else {}

    # ---- 1. 发布日期：结构化元数据优先，禁止正文猜测 ----
    publish = ''
    pub_src = ''
    for val, src in [
        (meta.get('publish_date'), 'meta.PubDate'),
        (labels.get('发布日期'), '页面标注:发布日期'),
        (labels.get('发布时间'), '页面标注:发布时间'),
        (list_hint.get('date'), '官方列表页'),
        (api.get('publish_date'), '官方接口:publishDate'),
        (parse_date(meta.get('created_date')), 'meta.createDate'),
    ]:
        d = parse_date(val)
        if d:
            publish, pub_src = d, src
            break
    publish = valid_publish_date(publish)
    if not publish:
        flags.append('发布日期待核实（未取得结构化发布时间或晚于当前日期）')
    elif pub_src:
        sources.append('publishDate:' + pub_src)

    # ---- 2. 成文日期 / 生效日期 / 失效日期（独立字段） ----
    written = ''
    for val, src in [(labels.get('成文日期'), '页面标注:成文日期'),
                     (labels.get('发文日期'), '页面标注:发文日期'),
                     (api.get('written_date'), '官方接口:公布/成文日期'),
                     (meta.get('written_date'), 'meta.WrittenDate')]:
        d = parse_date(val)
        if d:
            written, wsrc = d, src
            sources.append('writtenDate:' + wsrc)
            break
    if not written:
        written = parse_written_date_from_body(text, publish)

    effective = ''
    for val in [labels.get('生效日期'), labels.get('实施日期'), labels.get('施行日期'),
                api.get('effective_date'), meta.get('effective_date')]:
        d = parse_date(val)
        if d:
            effective = d
            sources.append('effectiveDate:页面标注')
            break
    if not effective:
        effective = parse_effective_date(text)
        if effective:
            sources.append('effectiveDate:正文明确施行条款')

    expiry = parse_date(labels.get('失效日期')) or parse_expiry_date(text)
    if expiry:
        sources.append('expiryDate:明确标注')

    # ---- 3. 文号：只取本文件文号 ----
    wenhao = ''
    wh_src = ''
    for val, src in [
        (api.get('wenhao'), '官方接口:documentNo'),
        (labels.get('发文字号'), '页面标注:发文字号'),
        (labels.get('文号'), '页面标注:文号'),
        (meta.get('wenhao'), 'meta.Wenhao'),
        (list_hint.get('wenhao'), '官方列表页'),
    ]:
        v = norm_wenhao(val)
        if v and is_wenhao_like(v):
            wenhao, wh_src = v, src
            break
    if not wenhao and doc is not None:
        # 标题元素
        h1 = doc.xpath('//h1')
        if h1:
            ht = norm_space(''.join(h1[0].itertext()))
            v = wenhao_from_title(ht)
            if v:
                wenhao, wh_src = v, '官方标题'
    if not wenhao:
        v = wenhao_from_title(list_hint.get('title') or meta.get('official_title') or '')
        if v:
            wenhao, wh_src = v, '官方标题'
    if not wenhao:
        v = wenhao_from_prefix(text)
        if v:
            wenhao, wh_src = v, '正文开头发文标识'
    if wenhao:
        sources.append('wenhao:' + wh_src)
    else:
        flags.append('文号待核实（未取得本文件正式文号）')

    # ---- 4. 标题：官方正式名称 ----
    official_title = ''
    for val in [api.get('official_title'), meta.get('official_title'),
                labels.get('标题'), list_hint.get('title')]:
        t = norm_space(val)
        if t and len(t) >= 6:
            official_title = t
            break
    if not official_title and doc is not None:
        h1 = doc.xpath('//h1')
        if h1:
            t = norm_space(''.join(h1[0].itertext()))
            if len(t) >= 6:
                official_title = t
    if official_title and NEWS_STYLE.search(official_title):
        flags.append('标题疑似新闻式表述，待人工复核')
    if not official_title:
        flags.append('官方标题待核实')

    # ---- 5. 发布机构：联合发文完整保留 ----
    # 优先级：文号前缀（联合发文最完整） > 官方"发文机关"标注 > 正文落款 > 列表页机构 > 信源默认
    wh_orgs = agencies_from_wenhao(wenhao)
    label_orgs = []
    for val in [labels.get('发文机关'), labels.get('发布机构'), labels.get('发文单位'), labels.get('发布机关')]:
        label_orgs.extend(parse_org_list(val))
    sign_orgs = []
    if text:
        lines = [norm_space(x) for x in text[-1200:].splitlines() if norm_space(x)]
        for idx in range(len(lines) - 1, -1, -1):
            if re.fullmatch(r'20\d{2}年\d{1,2}月\d{1,2}日', lines[idx]) or re.fullmatch(r'20\d{2}-\d{1,2}-\d{1,2}', lines[idx]):
                for j in range(idx - 1, max(-1, idx - 4), -1):
                    ln = lines[j]
                    if ln.startswith('附件') or ORG_NOISE.search(ln) or len(ln) > 60 or re.search(r'\d{3,}', ln):
                        break
                    parts = parse_org_list(ln)
                    if parts:
                        sign_orgs.extend(parts)
                        break
                break
    hint_orgs = parse_org_list(list_hint.get('org'))
    org_parts = wh_orgs or label_orgs or sign_orgs or hint_orgs
    # 若文号前缀只给出部分机关，而官方"发文机关"字段更完整，取更长者
    if wh_orgs and label_orgs and len(label_orgs) > len(wh_orgs):
        org_parts = label_orgs
    org = join_orgs(org_parts)
    if not org:
        org = fallback_org or UNKNOWN
        if org == UNKNOWN:
            flags.append('发布机构待核实')
    elif fallback_org and fallback_org not in org and len(fallback_org) >= 3:
        flags.append('发布机构与信源默认机关不一致，已按官方元数据修正')

    # ---- 6. 类型与效力 ----
    doc_type, doc_subtype = detect_doc_type(
        official_title or list_hint.get('title') or '',
        text[:200], api.get('api_type', ''))
    effect = effect_status_of(labels.get('有效性') or labels.get('效力状态') or '', text, effective)
    if effect == UNKNOWN:
        flags.append('效力状态未获官方明确标注，未默认设为有效')

    return {
        'officialTitle': official_title or UNKNOWN,
        'publishDate': publish or UNKNOWN,
        'writtenDate': written or UNKNOWN,
        'effectiveDate': effective or UNKNOWN,
        'expiryDate': expiry or UNKNOWN,
        'collectedDate': collected,
        'wenhao': wenhao or UNKNOWN,
        'org': org,
        'docType': doc_type,
        'docSubType': doc_subtype,
        'effectStatus': effect,
        'text': text,
        'attachments': atts,
        'metaSources': sources,
        'qualityFlags': flags,
    }
