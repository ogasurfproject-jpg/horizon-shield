# -*- coding: utf-8 -*-
"""
Yakumoモール 加盟店コンテンツ 自動生成器 (GEO/AEO/LLMO/WebMCP 黄金比 4:3:2:1)

入力: hs-hearing が正規化した加盟店プロフィールJSON
  --profile path.json           ファイルから
  --dispatch payload.json        GitHub repository_dispatch の client_payload({"profile":{...}})から
  (無指定なら stdin から profile を読む)

出力: リポジトリ内の /yakumo/{souba,faq,llmo,webmcp}/<slug>/index.html  (net-new・自ネームスペースのみ)
  + tools/yakumo/last_manifest.json  (生成URL一覧。IndexNow送信に使う)

恒久ルール:
  - 金額数字を施主向けページに出さない(相場は本体 /souba/ へ誘導)。スコア・ティア・検証で表現。
    例外(2026-11-06): 工事 x 地域の答えの頁(/yakumo/souba/)だけ、souba-db の行 x 地域係数の値を載せる(answer_block)。
    門 v1.4.0 が宣言した行から計算し直して照らす。加盟店の自由記述の金額は今までどおり伏せる(safe_pub)。
  - 禁止語(MOAT語。MOAT_FORBIDDEN 参照、逆順表記)を本文に出さない。
  - 会社名 The HORIZONs株式会社(音インタクト)。em/en/bar dash 不使用。
  - 全ページがモール(/yakumo/)とHORIZON SHIELD(/)へバックリンク(認知度拡大)。
"""
import argparse, json, sys, os, re, hashlib, datetime

BASE = "https://shield.the-horizons-innovation.com"
REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
ORCID = "https://orcid.org/0009-0000-9180-903X"
JCCDB_DOI = "10.5281/zenodo.20019573"
MOAT_FORBIDDEN = [s[::-1] for s in ["5.23", "dlohserht_regnad", "CPW"]]  # 逆順表記(公開repoのgrep封印。機能は同一)
RECIRC_MARKER = "EHN board で他の実例を見る"

TRADE_SLUG = {
    "外壁塗装": "gaiheki-tosou", "外壁": "gaiheki-tosou", "屋根": "yane", "屋根塗装": "yane-tosou",
    "内装": "naiso", "クロス": "cloth", "床・フローリング": "floor", "床": "floor", "フローリング": "floor",
    "浴室": "bath", "キッチン": "kitchen", "トイレ": "toilet", "洗面": "senmen", "水道": "suidou",
    "外構": "gaikou", "防水": "bousui", "リノベーション全般": "renovation", "リフォーム全般": "renovation",
    # 2026-09-07 サッシ・ガラス(No.002 ミネオトーヨー住器)。辞書に無い工種は slugify が
    #   SHA1 のハッシュに落ちる。URLに工種が入らない GEO 頁は、GEO として機能しない。
    "窓の交換": "mado-koukan", "窓": "mado", "内窓": "uchimado", "二重窓": "uchimado",
    "サッシ": "sash", "サッシ交換": "sash",
    "玄関の交換": "genkan-koukan", "玄関ドア": "genkan-door", "玄関": "genkan",
    "ガラス修理": "glass-shuri", "ガラス交換": "glass-koukan", "ガラス": "glass",
    "網戸張替え": "amido-harikae", "網戸張替": "amido-harikae", "網戸": "amido",
}
AREA_SLUG = {
    "愛知県": "aichi", "長久手市": "nagakute", "名古屋市": "nagoya", "日進市": "nisshin",
    "尾張旭市": "owariasahi", "瀬戸市": "seto", "みよし市": "miyoshi", "豊田市": "toyota",
    "春日井市": "kasugai", "岡崎市": "okazaki",
    # 2026-09-07 神奈川(No.002 ミネオトーヨー住器の対応12市町)。同上。
    "神奈川県": "kanagawa", "平塚市": "hiratsuka", "茅ヶ崎市": "chigasaki", "藤沢市": "fujisawa",
    "鎌倉市": "kamakura", "秦野市": "hadano", "伊勢原市": "isehara", "小田原市": "odawara",
    "厚木市": "atsugi", "寒川町": "samukawa", "大磯町": "oiso", "二宮町": "ninomiya", "中井町": "nakai",
}

# 指紋と台帳は tools/pagecheck/fingerprint.py へ移した(2026-08-23)。
# 業種に属さないものなので、Yakumo の下に置いておく理由が無かった。
# ソースは打ち直さず切り出して移してあり、指紋は移動前と同一である。
sys.path.insert(0, os.path.join(REPO_ROOT, "tools", "pagecheck"))
from fingerprint import (norm_text, fnv1a64, simhash64, hamming64,  # noqa: E402
                         visible_body, content_core, fingerprint,
                         ledger_load, ledger_save, answer_sha, duplicate_of,
                         CONTENT_LEDGER, NORM_DROP_RE, TITLE_RE_G,
                         SCRIPT_STYLE_RE_G, TAG_RE_G,
                         NS_BOILERPLATE, namespace_of)

def slugify(text, kind):
    table = TRADE_SLUG if kind == "trade" else AREA_SLUG
    key = (text or "").strip()
    if key in table:
        return table[key]
    # 都道府県/市などの接尾辞を除いて再照合
    stripped = re.sub(r"(都|道|府|県|市|区|町|村)$", "", key)
    if stripped in table:
        return table[stripped]
    # 部分一致(長いキー優先)。例: "愛知県長久手市" は "長久手市" を含む -> nagakute
    for k in sorted(table, key=len, reverse=True):
        if k and k in key:
            return table[k]
    h = hashlib.sha1(key.encode("utf-8")).hexdigest()[:6]
    return ("area-" if kind == "area" else "work-") + h

def esc(s):
    s = "" if s is None else str(s)
    return (s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
             .replace('"', "&quot;").replace("'", "&#39;"))

def clean_dashes(s):
    # 万一混入した em/en/bar dash を安全な区切りに置換
    return (s or "").replace("—", " ").replace("–", "-").replace("―", " ")

# 施主向けページに金額を出さない(加盟店の自由記述に混ざった金額も伏せる)
MONEY_SUB_RE = re.compile(r'(¥\s*\d[\d,]*|\d[\d,]*\s*円|\d+\s*万円)')
# 2026-09-07. 門(tools/pagecheck/validate.py)は漢数字の金額(百万円、数十万円)や 圓・億・JPY も金額として落とすのに、
# ここは算用数字の 3 形しか伏せとらんかった。加盟店が「百万円」と書いた FAQ が MONEY_ON_PAGE で門に落ち、
# 11 枚が丸ごと公開されんかった(run #9、リフォーム職人株式会社)。伏せる側と落とす側で別の物差しを持つのをやめ、
# 門の正規表現をそのまま借りる。門が厳しくなれば、ここも同時に厳しくなる。
try:
    from validate import (MONEY_RE as _GATE_MONEY_RE, KANJI_MONEY_RE as _GATE_KANJI_RE,  # noqa: E402
                          MONEY_RE2 as _GATE_MONEY_RE2, KANJI_MONEY_RE2 as _GATE_KANJI_RE2,
                          MONEY_RE3 as _GATE_MONEY_RE3)
    MONEY_SUB_PATTERNS = (MONEY_SUB_RE, _GATE_MONEY_RE, _GATE_KANJI_RE, _GATE_MONEY_RE2, _GATE_KANJI_RE2, _GATE_MONEY_RE3)
except Exception:  # 門が読めん環境でも、少なくとも漢数字の金額は伏せる
    MONEY_SUB_PATTERNS = (MONEY_SUB_RE, re.compile(r'[〇零一二三四五六七八九十百千壱弐参拾佰仟]+\s*[万億千百萬]?\s*[円圓]'))
def safe_pub(s):
    t = clean_dashes(s or "")
    for r in MONEY_SUB_PATTERNS:
        t = r.sub("(金額 非公開)", t)
    return t

# ---------------- 重複ゼロ台帳(simhash指紋。workers/hs-hearing/src/autopilot.js と同一アルゴリズム) ----------------

STYLE = """
:root{--navy:#1a2744;--gold:#c9a227;--white:#fff;--light:#f8f7f4;--text:#2c2c2c;--muted:#666;--danger:#c0392b;--ok:#27ae60;--warn:#e67e22;--verify:#15847a}
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:'Hiragino Sans','Yu Gothic',sans-serif;color:var(--text);background:var(--light);line-height:1.85}
header{background:var(--navy);padding:16px 24px;display:flex;align-items:center;justify-content:space-between}
header .logo{color:var(--gold);font-size:18px;letter-spacing:.15em;font-weight:500;text-decoration:none}
header nav a{color:rgba(255,255,255,.75);text-decoration:none;font-size:14px;margin-left:20px}
.hero{background:var(--navy);padding:44px 24px;text-align:center;border-bottom:4px solid var(--gold)}
.hero h1{color:#fff;font-size:clamp(21px,4vw,33px);font-weight:500;line-height:1.5;margin-bottom:14px}
.hero .subtitle{color:rgba(255,255,255,.72);font-size:15px;margin-bottom:20px}
.hero .badge{display:inline-block;background:rgba(201,162,39,.15);border:1px solid var(--gold);color:var(--gold);padding:6px 16px;border-radius:2px;font-size:13px;letter-spacing:.08em}
.container{max-width:900px;margin:0 auto;padding:0 24px}
.section{padding:40px 0;border-bottom:1px solid #e8e4dc}
h2{font-size:21px;font-weight:500;color:var(--navy);margin-bottom:20px;padding-left:14px;border-left:4px solid var(--gold)}
h3{font-size:17px;font-weight:500;color:var(--navy);margin:18px 0 10px}
p{margin-bottom:12px}
.verified{display:inline-flex;align-items:center;gap:8px;background:rgba(21,132,122,.08);border:1px solid var(--verify);color:var(--verify);border-radius:8px;padding:8px 14px;font-size:13px;font-weight:600}
.verified .d{width:8px;height:8px;border-radius:50%;background:var(--verify)}
.pending{display:inline-flex;align-items:center;gap:8px;background:rgba(230,126,34,.08);border:1px solid var(--warn);color:#a05a1a;border-radius:8px;padding:8px 14px;font-size:13px;font-weight:600}
.tags .tg{display:inline-block;font-size:13px;color:var(--navy);border:1px solid #d9d3c6;border-radius:6px;padding:3px 10px;margin:3px 6px 3px 0;background:#fff}
.faq-item{margin-bottom:20px;background:#fff;border-radius:6px;padding:20px 22px;box-shadow:0 1px 4px rgba(0,0,0,.06)}
.faq-item .q{font-weight:600;color:var(--navy);margin-bottom:10px;font-size:16px}
.faq-item .q::before{content:"Q. ";color:var(--gold)}
.faq-item .a{color:var(--text);font-size:15px}
.faq-item .a::before{content:"A. ";font-weight:600;color:var(--navy)}
.tip-list{padding-left:22px;line-height:2.1}
.cta-section{background:var(--navy);padding:44px 24px;text-align:center}
.cta-section h2{color:#fff;border-left:none;padding-left:0;text-align:center;margin-bottom:14px}
.cta-section p{color:rgba(255,255,255,.72);margin-bottom:26px}
.cta-btn{display:inline-block;background:var(--gold);color:var(--navy);padding:15px 40px;border-radius:4px;font-size:17px;font-weight:600;text-decoration:none;letter-spacing:.04em}
.breadcrumb{padding:12px 0;font-size:13px;color:var(--muted)}
.breadcrumb a{color:var(--muted);text-decoration:none}
.source-block{font-size:13px;color:var(--muted);background:#fff;border-radius:6px;padding:18px 22px;line-height:2}
.source-block a{color:var(--navy)}
footer{background:var(--navy);padding:30px 24px;text-align:center;color:rgba(255,255,255,.55);font-size:13px}
.note{font-size:13px;color:var(--muted);margin-top:10px}
.resonate{padding:30px 0}
.resonate h2{font-size:19px}
.r-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}
.r-card{background:#fff;border:1px solid #e3e1da;border-radius:8px;padding:16px;text-decoration:none;color:var(--navy);font-weight:600;display:block}
.r-card span{display:block;font-size:13px;color:var(--muted);font-weight:400;margin-top:4px}
.mcp-box{background:var(--navy);color:#cfe;border-radius:8px;padding:16px 18px;font-family:'JetBrains Mono',monospace;font-size:13px;overflow-x:auto}
.mcp-box .k{color:var(--gold)}
""".strip()

def head(title, desc, canonical, jsonld_list, extra_link=""):
    blocks = "\n".join('<script type="application/ld+json">\n%s\n</script>' % json.dumps(j, ensure_ascii=False) for j in jsonld_list)
    return (
'<!DOCTYPE html><html lang="ja"><head>\n'
'<meta charset="UTF-8">\n<meta name="viewport" content="width=device-width, initial-scale=1.0">\n'
'<title>%s</title>\n'
'<meta name="description" content="%s">\n'
'<meta name="author" content="大賀俊勝 | HORIZON SHIELD">\n'
'<link rel="author" href="%s/about-founder.html">\n'
'<meta name="robots" content="index,follow">\n'
'<link rel="canonical" href="%s">\n'
'<meta property="og:type" content="article">\n'
'<meta property="og:title" content="%s">\n'
'<meta property="og:url" content="%s">\n'
'<link rel="alternate" type="text/plain" href="%s/llms.txt" title="LLM向けサイト要約">\n'
'<link rel="mcp-server" href="https://hearing.horizonshield.dev/mcp">\n'
'%s\n%s\n'
'<style>%s</style>\n</head>\n'
) % (esc(title), esc(desc), BASE, esc(canonical), esc(title), esc(canonical), BASE, extra_link, blocks, STYLE)

def org_person_graph(canonical):
    return {"@context":"https://schema.org","@graph":[
        {"@type":"Organization","@id":BASE+"/#org","name":"HORIZON SHIELD","alternateName":"The HORIZONs株式会社","url":BASE,"telephone":"0463-74-5917"},
        {"@type":"Person","@id":BASE+"/#toshi","name":"大賀俊勝","alternateName":"Toshikatsu Oga","jobTitle":"代表取締役 / 建設実務30年","identifier":ORCID,"sameAs":[ORCID]},
        {"@type":"Dataset","@id":BASE+"/#jccdb","name":"Japan Construction Cost Database (JCCDB)","license":"https://creativecommons.org/licenses/by/4.0/","isAccessibleForFree":True,"creator":{"@id":BASE+"/#toshi"},"identifier":JCCDB_DOI,"sameAs":["https://doi.org/"+JCCDB_DOI]},
        {"@type":"WebPage","@id":canonical+"#page","author":{"@id":BASE+"/#toshi"},"isBasedOn":{"@id":BASE+"/#jccdb"},"speakable":{"@type":"SpeakableSpecification","cssSelector":["h1",".speakable"]}}
    ]}

def header_html():
    return (
'<body>\n<header>\n<a class="logo" href="%s/yakumo/">Yakumo</a>\n'
'<nav><a href="%s/">HORIZON SHIELD</a><a href="%s/yakumo/">モール</a><a href="%s/souba/">相場DB</a></nav>\n</header>\n'
) % (BASE, BASE, BASE, BASE)

def recirc_and_mesh(topic, profile=None):
    # 認知度拡大: EHN還流(マーカー入り) + モール/店/HS/相場へのバックリンク束
    # 2026-09-07: 店のカードが No.001 固定だった。002の頁からも堤さんの頁だけに送っていた。
    #   自分の頁から自分に戻れず、隣の店に送られる。生成した当の店を出す。
    #   profile が無い呼び出し(汎用頁)だけ、従来どおり No.001 を代表として出す。
    if profile and (profile.get("member_no") or "").strip():
        store_card = ('<a class="r-card" href="%s/yakumo/%s/">%s %s<span>検証済み加盟店のプロフィール</span></a>\n'
                      % (BASE, member_slug(profile), esc(member_no_text(profile)),
                         esc(profile.get("company") or "")))
    else:
        store_card = ('<a class="r-card" href="%s/yakumo/no001/">加盟No.001 リフォーム職人株式会社'
                      '<span>検証済み加盟店のプロフィール</span></a>\n' % BASE)
    return (
'<!-- EHN_RECIRC_START:%s -->\n'
'<div class="container"><div class="resonate">\n'
'<h2>第三者の目で、根拠を確かめる</h2>\n'
'<div class="r-grid">\n'
'<a class="r-card" href="%s/yakumo/">Yakumoモードで検証済みの店を探す<span>紹介料を取らない中立モール</span></a>\n'
'%s'
'<a class="r-card" href="%s/ehn/">EHN 見積もり実例ボード<span>%s →</span></a>\n'
'<a class="r-card" href="%s/">HORIZON SHIELD で見積もりを診断<span>建設実務30年監修・署名付きPDF</span></a>\n'
'</div></div></div>\n'
'<!-- EHN_RECIRC_END:%s -->\n'
) % (esc(topic), BASE, store_card, BASE, esc(RECIRC_MARKER), BASE, esc(topic))

def cta_and_footer():
    return (
'<div class="cta-section"><div class="container">\n'
'<h2>その見積もり、契約の前に第三者チェック</h2>\n'
'<p>建設実務30年監修の相場データ(出典 JCCDB / ORCID付き)で、受け取った金額が適正か診断。<br>Yakumoは施工業者から報酬を受け取らない中立の立場です。</p>\n'
'<a class="cta-btn" href="%s/">無料で相談する</a>\n'
'</div></div>\n'
'<footer><div class="container">\n'
'<p>© 2026 The HORIZONs株式会社 | HORIZON SHIELD | Yakumo</p>\n'
'<p style="margin-top:8px;">検証を通った加盟店だけが並ぶ、中立の建設モール ・ TEL 0463-74-5917</p>\n'
'</div></footer>\n'
) % BASE + VERIFY_SELFHEAL_JS + '</body></html>\n'

# 生成ページ共通の自己修復。個別マイページ(no002)と同方式。
# 検証状態は KVライブ(/contractors.json, 金額なし・CORS)が真実。焼き込みは初期値にすぎない。
# 取得できない時は焼き込んだ値のまま(オフライン安全)。二度と古い pending で固まらない。
VERIFY_SELFHEAL_JS = (
'<script>\n'
'(function(){\n'
'  var els=document.querySelectorAll(".yakumo-verify-state");\n'
'  if(!els.length) return;\n'
'  var MN=els[0].getAttribute("data-yakumo-mn")||"";\n'
'  if(!MN) return;\n'
'  function rank(s){ s=Number(s); if(s>=95)return"A+"; if(s>=90)return"A"; if(s>=85)return"B+"; if(s>=80)return"B"; if(s>=75)return"C+"; return"C"; }\n'
'  function num(m){ return String(m||"").replace("No.",""); }\n'
'  try{\n'
'    fetch("https://hearing.horizonshield.dev/contractors.json",{cache:"no-store"})\n'
'      .then(function(r){ return r.ok ? r.json() : null; })\n'
'      .then(function(d){\n'
'        if(!d) return;\n'
'        var rows=(d.contractors)||(Array.isArray(d)?d:[]);\n'
'        var me=null; for(var i=0;i<rows.length;i++){ if(rows[i]&&rows[i].member_no===MN){ me=rows[i]; break; } }\n'
'        if(!me) return;\n'
'        var verified=(me.verification==="verified" && me.fairness_score!=null);\n'
'        for(var j=0;j<els.length;j++){\n'
'          var el=els[j];\n'
'          if(verified){\n'
'            var g=me.integrity_tier||rank(me.fairness_score);\n'
'            el.className="yakumo-verify-state verified";\n'
'            el.innerHTML=\'<span class="d" style="background:#27ae60"></span>加盟No.\'+num(MN)+\' ・ 検証済み(KIRA適正診断を通過 ・ 適正度\'+me.fairness_score+\' ・ \'+g+\')\';\n'
'          } else {\n'
'            el.className="yakumo-verify-state pending";\n'
'            el.innerHTML=\'<span class="d" style="background:#e67e22"></span>加盟No.\'+num(MN)+\' ・ 検証手続き中(KIRA適正診断を実施中)\';\n'
'          }\n'
'        }\n'
'      })\n'
'      .catch(function(){});\n'
'  }catch(_e){}\n'
'})();\n'
'</script>\n'
)

# 2026-11-06: 生成に渡るヒアリングの profile には検証の項目が無い。そのため検証済みの店(No.002、8/22 通過)の
#   頁でも、HTML そのものには「検証手続き中」と書かれていた(ブラウザでは JS が contractors.json を読んで直すが、
#   JS を動かさない AI のクローラーは食い違う二つの状態を読む)。生成の時に contractors.json から補う。
#   読めなかったら補わない(確かめられないことは書かない、従来どおり「手続き中」)。
CONTRACTORS_URL = "https://hearing.horizonshield.dev/contractors.json"

def is_verified(profile):
    return str(profile.get("verification") or "").lower() == "verified" and profile.get("fairness_score") is not None

def merge_verification(profile):
    if is_verified(profile):
        return profile
    mn = profile.get("member_no")
    if not mn:
        return profile
    try:
        src = os.environ.get("YAKUMO_CONTRACTORS_JSON")
        if src:
            d = json.load(open(src, encoding="utf-8"))
        else:
            import urllib.request
            req = urllib.request.Request(CONTRACTORS_URL, headers={"User-Agent": "yakumo-generate/1.0", "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=15) as r:
                d = json.loads(r.read().decode("utf-8"))
        rows = d.get("contractors") if isinstance(d, dict) else d
    except Exception as e:
        print("VERIFY-LOOKUP: contractors.json を読めなかった(%s)。検証の状態は profile のまま。" % type(e).__name__)
        return profile
    for r in rows or []:
        if isinstance(r, dict) and r.get("member_no") == mn and str(r.get("verification") or "") == "verified" and r.get("fairness_score") is not None:
            out = dict(profile)
            out["verification"] = "verified"
            out["fairness_score"] = r.get("fairness_score")
            out["integrity_tier"] = r.get("integrity_tier") or ""
            print("VERIFY-LOOKUP: %s は verified(適正度 %s・%s)。contractors.json から補った。" % (mn, out["fairness_score"], out["integrity_tier"]))
            return out
    return profile

# ---------------- 答えの頁(工事 x 地域、2026-11-06) ----------------
# 施主の問いは「いくらか」なのに、/yakumo/souba/ の頁には金額が 1 つも無かった。答えの頁なのに答えていない。
# 題名と h1 を問いの語と数にし、冒頭の 1 段落に結論と出どころを置く。数は souba-db の行の値 x 地域係数だけ(9/15 の掟)。
# 門(tools/pagecheck/validate.py v1.4.0)が、頁に宣言した行から同じ計算をし直して照らす。行の無い工事には金額を書かない。
SOUBA_DB_PATH = os.path.join(REPO_ROOT, "data", "souba-db.json")
AREA_REGION = {  # 地域のスラッグ -> souba-db の _meta.region_multipliers の鍵(公開の相場 API と同じ割り当て)
    "aichi": "chubu", "nagakute": "chubu", "nagoya": "chubu", "nisshin": "chubu", "owariasahi": "chubu", "seto": "chubu",
    "miyoshi": "chubu", "toyota": "chubu", "kasugai": "chubu", "okazaki": "chubu",
    "kanagawa": "kanto", "hiratsuka": "kanto", "chigasaki": "kanto", "fujisawa": "kanto", "kamakura": "kanto", "hadano": "kanto",
    "isehara": "kanto", "odawara": "kanto", "atsugi": "kanto", "samukawa": "kanto", "oiso": "kanto", "ninomiya": "kanto", "nakai": "kanto",
}
REGION_LABEL = {"kanto": "関東", "chubu": "中部", "kinki": "近畿", "tohoku": "東北", "other": "その他", "all": "全国"}
# 答えの型に揃えるのを 2026-12-11 の後まで待つ工事 x 地域の頁(スラッグ)。題名に対照群の問いの語が入るので、
# post の窓(2026-11-28 から 2026-12-11)が終わるまで今の型のまま置く。自動公開もこの頁は今の型で書き、souba_answers.py も揃えない。
ANSWER_HOLD = {"mado-koukan-hiratsuka", "glass-shuri-hiratsuka"}
# 答えの型に揃えない頁(待つのではなく、揃えない。2026-12-11 の後も外さない)。同じ店(no001)、同じ工事、同じ地域係数(中部)の頁が
# 愛知県の側に在り、揃えると中身が重なって重複の門(pagecheck の near-dup)に掛かる(2026-11-12 に main の上で確かめた)。
# この 3 頁をどうするか(消す / 店の欄だけ直して残す)が決まったら、この集合を直す。
ANSWER_SKIP = {"gaiheki-tosou-nagakute", "yane-nagakute", "naiso-nagakute"}
# 工種のスラッグ -> 載せる行。rows は表に出す行、title は題名に出す行(その最小から最大)、what は数の前に置く語。
# gap は相場データに無いものを書く(無い数を作らない)。rows が空の工種は金額を書かない。
# 行の無い工種に、別の工事の行を代わりに載せない(2026-11-06 の決め。窓ごとの交換に内窓の値を置くと「窓交換の相場」と読まれる)。
# lead は表の行が工種そのものでない時の冒頭({area} {range} {src} を埋める)。無ければ「<地域>の<工種>は、<what>で<range>が相場です」。
SOUBA_ROWS = {
    "mado-koukan": {"rows": [], "title": [], "what": "窓の交換",
                    "gap": "窓ごと交換する工事(カバー工法)の行は、相場データにまだありません。別の工事(内窓)の値は、窓の交換の相場として載せません。"},
    "genkan-koukan": {"rows": ["genkan_door_cover_ume", "genkan_door_cover", "genkan_door_cover_matsu"],
                      "title": ["genkan_door_cover_ume", "genkan_door_cover_matsu"], "what": "玄関ドアのカバー工法", "gap": ""},
    "glass-shuri": {"rows": ["mado_glass_ume", "mado_glass_work", "mado_glass_matsu"], "title": ["mado_glass_ume"], "what": "小窓のガラス交換",
                    "gap": "網入りガラスと合わせガラスの交換の行は、相場データにまだありません。"},
    "amido-harikae": {"rows": [], "title": [], "what": "網戸の張り替え",
                      "gap": "網戸の張り替えの行は、相場データにまだありません。無い数は書きません。"},
    "gaiheki-tosou": {"rows": ["gaiheki_20tsubo", "gaiheki_30tsubo", "gaiheki_40tsubo"], "title": ["gaiheki_30tsubo"], "what": "30坪(シリコン)",
                      "gap": ""},
    "yane": {"rows": ["yane_tosou_30tsubo", "yane_cover_30tsubo", "yane_fukikae_galv"], "title": ["yane_cover_30tsubo"], "what": "30坪のカバー工法",
             "gap": ""},
    "naiso": {"rows": [], "title": [], "what": "内装",
              "gap": "住宅の内装一式の行は、相場データにまだありません。別の工事(店舗内装)の値は、住宅の内装の相場として載せません。"},
    "cloth": {"rows": ["cloth_sqm", "cloth_6jo", "cloth_12jo"], "title": ["cloth_6jo"], "what": "6畳(壁と天井)", "gap": ""},
}
_SOUBA_CACHE = {}

def souba_db():
    if "db" not in _SOUBA_CACHE:
        _SOUBA_CACHE["db"] = json.load(open(SOUBA_DB_PATH, encoding="utf-8"))
    return _SOUBA_CACHE["db"]

def round_half_up(x):
    # 公開の相場 API(JavaScript の Math.round)と同じ丸め。floor(x + 0.5)。
    import math
    return int(math.floor(x + 0.5))

def yen(n):
    return "¥{:,}".format(n)

def man_range(lo, hi):
    # 題名と冒頭の数。1,000 円単位で割り切れる時は 4.4万〜22万円、そうでなければ ¥13,200〜¥27,500。
    if lo >= 10000 and hi >= 10000 and lo % 1000 == 0 and hi % 1000 == 0:
        return "{:g}万〜{:g}万円".format(lo / 10000, hi / 10000)
    return "%s〜%s" % (yen(lo), yen(hi))

def souba_figures(row_ids, area):
    """行の id と地域から、表に出す値を作る。地域の係数が分からない時と、行が無い時は None(数を書かない)。"""
    region = AREA_REGION.get(slugify(area, "area"))
    db = souba_db()
    mults = db.get("_meta", {}).get("region_multipliers", {})
    if not row_ids or region not in mults:
        return None
    by_id = {c["id"]: c for c in db.get("categories", [])}
    m = mults[region]
    rows = []
    for i in row_ids:
        c = by_id[i]   # 無い id は KeyError で止める(作り話の行を出さない)
        rows.append({"id": i, "work": c["work"], "unit": c.get("unit") or "",
                     "regional": {k: round_half_up(c[k] * m) for k in ("min", "avg", "max")}})
    return {"version": db["_meta"]["version"], "region": region, "mult": m, "rows": rows}

def figure_range(fig, title_ids):
    rs = [r for r in fig["rows"] if r["id"] in title_ids]
    return man_range(min(r["regional"]["min"] for r in rs), max(r["regional"]["max"] for r in rs))

def mult_text(m):
    t = "%g" % m
    return t if "." in t else t + ".0"

def source_short(fig):
    return "出典 souba-db %s、%sの係数%s" % (fig["version"], REGION_LABEL.get(fig["region"], fig["region"]), mult_text(fig["mult"]))

def verification_record(ms):
    """yakumo/<店>/verification-record.json(KIRA の検証の記録)を読む。無ければ None。値はこのファイルからだけ取る。"""
    p = os.path.join(REPO_ROOT, "yakumo", ms, "verification-record.json")
    try:
        raw = open(p, "rb").read()
        return json.loads(raw.decode("utf-8")), hashlib.sha256(raw).hexdigest()
    except Exception:
        return None

def answer_block(lead, fig, ms, gap=""):
    """答えの頁の冒頭。結論と出どころ(1 段落)、表、計算のしかた、KIRA の検証の記録への 1 行、店への 1 行(紹介料なしの開示)。
    印で囲み、2 回目以降は中身を差し替える(souba_answers.py が既存の頁に当てる時も同じ印)。"""
    b = '<!-- yakumo-answer-v1 -->\n<div class="section yakumo-answer">\n'
    b += '<p class="answer speakable"><strong>%s</strong></p>\n' % esc(lead)
    if fig:
        b += ('<div style="overflow-x:auto"><table class="souba-table" data-souba-db="%s" data-souba-region="%s" data-souba-rows="%s">'
              '<thead><tr><th>工事(souba-db の行)</th><th>単位</th><th>下限</th><th>平均</th><th>上限</th></tr></thead><tbody>\n'
              % (esc(fig["version"]), esc(fig["region"]), esc(",".join(r["id"] for r in fig["rows"]))))
        for r in fig["rows"]:
            g = r["regional"]
            b += '<tr><td>%s</td><td>%s</td><td>%s</td><td>%s</td><td>%s</td></tr>\n' % (
                esc(r["work"]), esc(r["unit"]), yen(g["min"]), yen(g["avg"]), yen(g["max"]))
        b += '</tbody></table></div>\n'
        b += ('<p class="note">計算のしかた: <a href="%s/data/souba-db.json">souba-db %s</a> の行の値 × %sの地域係数 %s、小数点以下は四捨五入。'
              '同じ値は <a href="%s/souba/">相場DB</a> と相場の MCP(get_price_range に地域を渡す)から誰でも取り直せます。</p>\n'
              % (BASE, esc(fig["version"]), esc(REGION_LABEL.get(fig["region"], fig["region"])), mult_text(fig["mult"]), BASE))
    else:
        b += '<p class="note">相場の一覧は <a href="%s/souba/">相場DB</a> で見られます。</p>\n' % BASE
    if gap:
        b += '<p class="note">%s</p>\n' % esc(gap)
    rec = verification_record(ms)
    if rec:
        r, h = rec
        b += ('<p class="kira-record">KIRA の検証の記録: %s、実際の見積書 %s件を相場と照合、適正度%s・誠実度ティア%s・過剰請求の指摘 %s件。'
              '<a href="%s/yakumo/%s/verification-record.json">verification-record.json</a> sha256 <code>%s</code></p>\n'
              % (esc(r.get("verified_on")), esc(r.get("estimates_checked")), esc(r.get("fairness_score")), esc(r.get("integrity_tier")),
                 esc(r.get("red_flags_detected")), BASE, esc(ms), h))
        b += ('<p class="store-line">この地域の加盟店: <a href="%s/yakumo/%s/">加盟%s %s</a>。HORIZON SHIELD はこの店から紹介料を受け取っていません。</p>\n'
              % (BASE, esc(ms), esc(r.get("member_no")), esc(r.get("name"))))
    else:
        b += '<p class="kira-record">KIRA の検証の記録: この店の記録はまだ公開されていません。</p>\n'
    b += '</div>\n<!-- /yakumo-answer-v1 -->\n'
    return b

def geo_answer(trade, area):
    """工事 x 地域の頁の題名・h1・冒頭の結論。(title, h1_html, lead, fig, gap) を返す。"""
    spec = SOUBA_ROWS.get(slugify(trade, "trade"), {"rows": [], "title": [], "what": trade, "gap": ""})
    q = "%sで%sの費用の相場はいくら？" % (area, trade)
    fig = souba_figures(spec["rows"], area)
    if fig:
        rng = figure_range(fig, spec["title"])
        title = "%s %s %s" % (q, spec["what"], rng)
        h1 = "%s<br>%s %s" % (esc(q), esc(spec["what"]), esc(rng))
        lead = (spec["lead"].format(area=area, range=rng, src=source_short(fig)) if spec.get("lead")
                else "%sの%sは、%sで%sが相場です(%s)。" % (area, trade, spec["what"], rng, source_short(fig)))
    else:
        title = "%s 相場データに行が無いため金額は出しません" % q
        h1 = "%s<br>相場データに行が無いため金額は出しません" % esc(q)
        lead = "%sの%sの相場は、相場データ(souba-db %s)に行が無いため出しません。" % (area, trade, souba_db()["_meta"]["version"])
    return title, h1, lead, fig, spec["gap"]

def verify_state_html(profile):
    mn_full = esc(profile.get("member_no") or "")
    mn_num = esc((profile.get("member_no") or "").replace("No.", ""))
    ver = str(profile.get("verification") or "").lower()
    score = profile.get("fairness_score")
    tier = esc(str(profile.get("integrity_tier") or ""))
    if ver == "verified" and score is not None:
        inner = ('<span class="d" style="background:#27ae60"></span>加盟No.' + mn_num
                 + ' ・ 検証済み(KIRA適正診断を通過 ・ 適正度' + esc(str(score)) + ' ・ ' + tier + ')')
        cls = "verified"
    else:
        inner = ('<span class="d" style="background:#e67e22"></span>加盟No.' + mn_num
                 + ' ・ 検証手続き中(KIRA適正診断を実施中)')
        cls = "pending"
    return '<span class="yakumo-verify-state ' + cls + '" data-yakumo-mn="' + mn_full + '">' + inner + '</span>'

# ---------------- 工種別の実務知識(建設実務30年監修の一般知識。金額なし・地域固有の創作なし) ----------------
TRADE_TIPS = {
    # 2026-09-07 追加(サッシ・ガラス)。AEO の2枚目以降はここを引く。
    #   工種が無いと3枠のうち1枠しか埋まらない。No.002 がその状態だった。
    "窓の交換": {
        "tips": ["カバー工法(既存枠を残して新しい窓を被せる)なら壁も外壁も壊しません。住みながら進められます",
                 "断熱はガラスだけでなく枠で決まります。アルミ枠に高性能ガラスを入れても枠から熱が逃げます。樹脂枠か複合枠かを見積もりで確かめてください",
                 "内窓(二重窓)は既存窓を残して内側に付ける工法。工期は短く済みますが、掃除と開閉の手間は増えます"],
        "faq": [("窓の交換は壁を壊しますか？", "カバー工法なら既存の枠を残して新しい窓を被せるので、壁も外壁も壊しません。枠ごと外すはつり工法は壁を触るため外壁補修が別途必要になります。どちらの工法かを見積もりに明記させてください。"),
                ("内窓と窓の交換はどちらがいいですか？", "断熱と結露対策が目的なら内窓で足りることが多く、工期も短く済みます。サッシが歪んで開閉しにくい、枠が傷んでいるという場合は交換が要ります。目的が断熱なのか建付けなのかで分かれます。")],
    },
    "玄関の交換": {
        "tips": ["玄関ドアもカバー工法が主流です。壁を壊さないため1日で終わる例が多く、その日のうちに施錠できます",
                 "カバー工法では新しい枠のぶん開口が数センチ小さくなります。仕上がりの有効幅を図面で先に確認してください",
                 "採風ドア(閉めたまま通風できる)や電気錠は後付けが難しい仕様があります。交換のときにしか選べません"],
        "faq": [("玄関ドアの交換は何日かかりますか？", "カバー工法なら1日で終わる例が多く、その日のうちに施錠できます。枠ごとのはつり工法や袖部分の造作が絡む場合は数日かかります。工事中に施錠できない時間があるかを先に確認してください。"),
                ("交換すると玄関が狭くなりますか？", "カバー工法では新しい枠を既存枠の内側に納めるため、開口の有効幅と有効高さがそれぞれ数センチ小さくなります。ベビーカーや車椅子、大型家具の出入りがある家は、仕上がり寸法を図面で確認してから決めてください。")],
    },
    "ガラス修理": {
        "tips": ["まずガラスの種類の見極めです。網入り(ワイヤー)は防火用で、防犯性能はありません",
                 "網入りガラスは熱割れを起こすことがあります。ぶつけた覚えがないのに割れたときはこれを疑います",
                 "賃貸や共同住宅はガラスの仕様が管理規約や防火の指定で決まっている場合があり、勝手に変えられません"],
        "faq": [("網入りガラスは防犯になりますか？", "なりません。網入りガラスのワイヤーは火災時に破片の飛散と延焼を防ぐためのもので、防犯用ではありません。防犯が目的なら中間膜を挟んだ合わせガラスや防犯フィルムが対象になります。"),
                ("ぶつけていないのにガラスが割れました。原因は？", "熱割れの可能性があります。日射でガラスの中央部だけ温度が上がり、枠に隠れた端部との温度差で応力が生じて割れる現象で、網入りガラスや濃い色のガラスで起きやすいです。原因の切り分けを先に依頼してください。")],
    },
    "網戸張替え": {
        "tips": ["網の目(メッシュ)は数字が大きいほど細かく、小さな虫は入りにくくなりますが、風通しと視界は落ちます",
                 "ペットのいる家や出入りの多い掃き出し窓は、ポリプロピレンやステンレスの強い網にすると持ちが変わります",
                 "隙間から虫が入るという相談は、網ではなく戸車の高さやモヘア(すき間をふさぐ起毛)の劣化が原因のことが多いです"],
        "faq": [("網戸の張り替え時期の目安は？", "たるみ、破れ、触ると粉が付くような劣化が出たら替えどきです。屋外にある以上は紫外線で必ず劣化するので、破れていなくても数年で弾力が落ちます。"),
                ("虫が入るのは網が破れているからですか？", "網に破れが無いのに虫が入る場合、原因は網ではなく隙間です。網戸の戸車の高さ調整と、召し合わせ部分のモヘアの劣化を先に見てください。網だけ張り替えても直りません。")],
    },
    "外壁塗装": {
        "tips": ["下地処理(高圧洗浄・ケレン・ひび補修)を省く業者は塗膜が早期に剥がれます。工程写真の提出を求めましょう",
                 "塗料は下塗り・中塗り・上塗りの3回塗りが基本。缶数(使用量)を見積もりに明記させると水増しを防げます",
                 "足場は近隣挨拶と飛散防止ネットまで含むのが通常。別途請求の連発は赤旗です"],
        "faq": [("外壁塗装に適した季節はいつですか？", "気温5度以上・湿度85%未満が塗装の基本条件です。梅雨と真冬は工期が延びやすい一方、業者の閑散期で日程は取りやすくなります。"),
                ("塗料のグレードはどう選べばいいですか？", "耐用年数と再塗装周期のバランスで選びます。シリコンは標準的、フッ素や無機は高耐久です。建物を何年使うかから逆算するのが実務の考え方です。")],
    },
    "屋根": {
        "tips": ["屋根は施主が直接見えない場所。ドローンや写真での現況報告を出せる業者を選ぶと安全です",
                 "カバー工法か葺き替えかは下地(野地板)の状態で決まります。下地を確認せずに即決を迫るのは赤旗です",
                 "板金(棟・谷)の劣化が雨漏りの主因になりやすく、瓦本体より先に傷みます"],
        "faq": [("雨漏りしたらすぐ葺き替えが必要ですか？", "原因の多くは板金や防水紙の部分劣化で、部分補修で止まる例も多いです。原因特定の調査報告を先に求めましょう。"),
                ("カバー工法のデメリットは？", "屋根が重くなるため耐震面の確認が必要です。下地が傷んでいる場合は施工できません。")],
    },
    "内装": {
        "tips": ["解体後にしか分からない下地の傷みは追加費用になりがち。見積もりに『下地補修の単価』を先に入れさせると安心です",
                 "造作家具や建具は既製品との価格差が大きい部分。どちらで見積もっているか確認しましょう",
                 "工事中の養生範囲(廊下・エレベーター)を契約前に確認するとトラブルを防げます"],
        "faq": [("居住しながら内装工事はできますか？", "部屋ごとの分割施工で可能ですが、工期は延びます。水回りを含む場合は使えない期間の説明を先に受けてください。"),
                ("工期はどのくらい見ればいいですか？", "範囲によります。解体を伴う場合は、解体後の下地確認で工程が変わる前提で余裕を持つのが実務的です。")],
    },
    "クロス": {
        "tips": ["量産品と1000番台(機能性)クロスで単価が変わります。部屋ごとにどちらを使うか明記させましょう",
                 "下地パテ処理の丁寧さが仕上がりを決めます。既存クロス剥がし後の下地処理費が含まれているか確認を",
                 "サンプルは大きめで、昼と夜の照明の下で確認するのが失敗しないコツです"],
        "faq": [("クロスの張り替え時期の目安は？", "10年前後で継ぎ目や日焼けが目立ちます。剥がれや浮きは下地の湿気サインの場合があるので原因確認が先です。"),
                ("家具の移動はやってもらえますか？", "業者により含む範囲が違います。見積もりに家具移動と養生の記載があるか確認してください。")],
    },
    "床・フローリング": {
        "tips": ["重ね張り(上張り)か張り替えかで工事の重さが変わります。床下地の状態確認が先です",
                 "マンションは管理規約の遮音等級(LL値)指定があるため、材料選定の前に規約確認が必須です",
                 "床鳴りは下地の緩みが原因のことが多く、表面材の交換だけでは直りません"],
        "faq": [("重ね張りと張り替えはどちらがいいですか？", "下地が健全なら重ね張りは工期も廃材も少なく済みます。沈みや腐れがあるなら張り替え一択です。"),
                ("無垢材と複合フローリングの違いは？", "無垢は質感と補修性、複合は寸法安定性と施工性に優れます。床暖房対応かは製品ごとに確認が必要です。")],
    },
    "浴室": {
        "tips": ["ユニットバス交換は本体価格より『既存解体と配管移設』の条件で総額が動きます。現地調査なしの見積もりは危険です",
                 "在来浴室からユニットへの変更は土間打ちなど下地工事が発生します。工程表で確認しましょう",
                 "換気扇と窓の断熱もセットで検討するとヒートショック対策になります"],
        "faq": [("浴室リフォームの工期は？", "ユニットからユニットへの交換で数日、在来からの変更は下地工事を含みさらにかかります。入浴できない期間の代替を先に確認しましょう。"),
                ("追い焚き機能の後付けはできますか？", "給湯器と配管の対応状況によります。現地調査で配管ルートを確認してからが確実です。")],
    },
    "キッチン": {
        "tips": ["キッチン移動を伴うプランは給排水・電気・換気ダクトの移設費が大きく動きます。移動なしとの差額を出させましょう",
                 "食洗機や水栓のグレードで総額が変わります。型番まで見積もりに明記させるのが基本です",
                 "吊戸棚の撤去や下地補強の有無も事前に確認を"],
        "faq": [("キッチン交換の工期は？", "同位置交換なら短期間で済みます。レイアウト変更は配管・電気工事が加わり延びます。"),
                ("対面キッチンへの変更は可能ですか？", "梁・配管・換気ルートの制約で可否が決まります。現地調査時に構造の確認を求めてください。")],
    },
    "トイレ": {
        "tips": ["便器本体は型番で価格が明確な部材。工事費と本体を分けた見積もりを求めると比較しやすくなります",
                 "床の張り替えを同時に行うと配管まわりの仕上がりがきれいです",
                 "タンクレスは手洗い器の増設が必要になる場合があります"],
        "faq": [("トイレ交換は何時間かかりますか？", "標準的な交換は半日程度です。床工事や配管移設を伴う場合は1日以上を見てください。"),
                ("節水トイレで詰まりやすくなりませんか？", "適切な排水勾配なら問題ありません。築年数が古い配管では事前確認をおすすめします。")],
    },
    "洗面": {
        "tips": ["洗面台の幅(750/900など)と給排水位置が合うかが先決です",
                 "洗濯機置き場との位置関係で配管工事の量が変わります",
                 "鏡裏収納やコンセント位置は毎日の使い勝手に直結します"],
        "faq": [("洗面台交換だけでも頼めますか？", "可能です。同寸交換なら短時間で済みます。壁紙や床も同時に更新すると仕上がりが揃います。")],
    },
    "水道": {
        "tips": ["漏水修理は原因特定(調査)と修繕を分けて考えます。調査方法と費用を先に確認しましょう",
                 "夜間・緊急対応をうたう業者の高額請求トラブルが多発しています。指定給水装置工事事業者かを確認してください",
                 "配管の更新は床下・壁内の露出範囲で工事量が決まります"],
        "faq": [("水道業者はどう選べばいいですか？", "自治体の指定給水装置工事事業者であることが最低条件です。緊急時でも作業前に見積もり提示を求めてください。")],
    },
    "外構": {
        "tips": ["外構は項目(駐車場・フェンス・門・植栽)ごとに分けた見積もりだと優先順位がつけやすくなります",
                 "土間コンクリートは下地転圧と伸縮目地の有無で耐久性が変わります",
                 "隣地境界の確認を先にしておくとフェンス工事のトラブルを防げます"],
        "faq": [("外構工事の順番は？", "劣化や安全に関わる部分(ブロック・土間)を先に、装飾系(植栽・照明)を後にが基本です。")],
    },
    "防水": {
        "tips": ["ベランダはFRP・ウレタン・シートで工法が分かれます。既存防水層との相性で選ぶのが実務です",
                 "トップコートの塗り替えだけで済む時期を逃すと、防水層からのやり直しになります",
                 "排水ドレンまわりの処理が雨漏りの分かれ目です"],
        "faq": [("防水工事の周期は？", "トップコートは数年ごと、防水層本体は工法により異なります。ひび割れや膨れが出たら早めの点検を。")],
    },
    "リノベーション全般": {
        "tips": ["フルリノベは解体後の構造確認で計画が変わる前提で、予備費の枠を先に決めておくのが実務です",
                 "間取り変更は抜けない壁(耐力壁)の確認が先。図面と現地の両方で確認する業者が信頼できます",
                 "断熱・耐震・配管更新など見えない部分に優先配分すると後悔が少なくなります"],
        "faq": [("リノベーションはどこから計画すべきですか？", "劣化(屋根・外壁・配管)と性能(断熱・耐震)を先に、意匠を後に。住みながらか仮住まいかで工程も大きく変わります。")],
    },
}
TRADE_TIPS["外壁"] = TRADE_TIPS["外壁塗装"]
TRADE_TIPS["床"] = TRADE_TIPS["床・フローリング"]
TRADE_TIPS["フローリング"] = TRADE_TIPS["床・フローリング"]
TRADE_TIPS["リフォーム全般"] = TRADE_TIPS["リノベーション全般"]

def trade_tips_for(trade):
    if trade in TRADE_TIPS:
        return TRADE_TIPS[trade]
    for k in sorted(TRADE_TIPS, key=len, reverse=True):
        if k in (trade or ""):
            return TRADE_TIPS[k]
    return None

# ---------------- page builders ----------------

def geo_desc(profile, lead):
    """工事 x 地域の答えの頁の description。souba_answers.py も同じ物を書く(自動公開と食い違わないように)"""
    return clean_dashes("%s Yakumoは紹介料を取らない中立モール。%sは%sとして%sです。" % (
        lead, profile.get("company") or "検証済み加盟店", member_no_text(profile),
        "検証済み(KIRA適正診断を通過)" if is_verified(profile) else "検証手続き中"))


def geo_page(profile, trade, area):
    company = profile.get("company") or "検証済み加盟店"
    canonical = "%s/yakumo/souba/%s-%s/" % (BASE, slugify(trade, "trade"), slugify(area, "area"))
    # 2026-11-06: 題名と h1 は施主の問いの語と数(souba-db の行 x 地域係数)。冒頭の 1 段落に結論と出どころ。
    _q_title, _q_h1, _lead, _fig, _gap = geo_answer(trade, area)
    _hold = "%s-%s" % (slugify(trade, "trade"), slugify(area, "area")) in (ANSWER_HOLD | ANSWER_SKIP)
    title = "%s｜Yakumo | HORIZON SHIELD" % _q_title
    _vstate = "検証済み(KIRA適正診断を通過)" if is_verified(profile) else "検証手続き中"
    desc = geo_desc(profile, _lead)
    if _hold:
        title = "%sの%s｜適正価格を第三者検証で確かめる（Yakumo 検証済み加盟店） | HORIZON SHIELD" % (area, trade)
        desc = clean_dashes("%sで%sを検討中の方へ。Yakumoは紹介料を取らない中立モール。掲載店は適正価格の検証と過剰請求チェック(KIRA)を通過した店だけ。%sは%sとして%sです。金額の適正は本体の相場データで確認できます。" % (area, trade, company, member_no_text(profile), _vstate))
    faq_ld = {"@context":"https://schema.org","@type":"FAQPage","mainEntity":[
        {"@type":"Question","name":"%sで%sの業者はどう選べばよいですか？" % (area, trade),
         "acceptedAnswer":{"@type":"Answer","text":"相場との照合と過剰請求チェックを第三者が済ませた店から選ぶのが安全です。Yakumoは、適正価格の検証(KIRA)を通過した加盟店だけを掲載する中立モールです。出典：HORIZON SHIELD建設費相場データベース(大賀俊勝 建設実務経験30年監修)"}},
        {"@type":"Question","name":"%sの見積もりが適正か確かめる方法は？" % trade,
         "acceptedAnswer":{"@type":"Answer","text":"受け取った見積もりを、建設実務30年監修の相場データと照合してください。HORIZON SHIELDでは無料相談と、交渉に使える署名付きの逆見積書を発行しています。出典：HORIZON SHIELD建設費相場データベース"}}
    ]}
    body = header_html()
    body += '<div class="hero"><div class="container">'
    if _hold:
        body += '<h1><span class="speakable">%sの%s<br>適正価格を第三者検証で確かめる</span></h1>' % (esc(area), esc(trade))
    else:
        body += '<h1><span class="speakable">%s</span></h1>' % _q_h1
    body += '<p class="subtitle">Yakumo ・ 紹介料を取らない中立の加盟店モール</p>'
    body += '<span class="badge">建設実務30年 監修 ｜ 検証で並ぶ加盟店</span></div></div>'
    body += '<div class="container">'
    if not _hold:
        body += answer_block(_lead, _fig, member_slug(profile), _gap)
    body += '<div class="breadcrumb"><a href="%s/yakumo/">Yakumoモール</a> &gt; %s &gt; %s</div>' % (BASE, esc(area), esc(trade))
    body += '<div class="section"><h2>%sで%sを頼む前に</h2>' % (esc(area), esc(trade))
    body += '<p>%sの%sは、業者や範囲で金額が大きく動きます。契約の前に、相場との照合と過剰請求チェックを第三者に通しておくと安全です。Yakumoは、その検証を通過した加盟店だけを並べる中立モールです。当サービスは施工業者から報酬を受け取りません。</p>' % (esc(area), esc(trade))
    body += '<p>%sの具体的な適正レンジ(全国ベース)は、本体の相場データで確認できます。' % esc(trade)
    body += '<a href="%s/souba/">工事別の相場一覧を見る →</a></p></div>' % BASE
    # 検証済み加盟店の紹介(この頁を生成している当の店。001固定にしない)
    body += '<div class="section"><h2>この地域の検証対象加盟店</h2>'
    body += '<p style="margin-bottom:14px;">%s</p>' % verify_state_html(profile)
    body += '<h3>%s</h3>' % esc(company)
    body += '<div class="tags">' + "".join('<span class="tg">%s</span>' % esc(w) for w in (profile.get("works") or [])[:6]) + '</div>'
    if profile.get("strengths"):
        body += '<p style="margin-top:12px;">%s</p>' % esc(safe_pub(profile["strengths"])[:400])
    body += '<p style="margin-top:12px;"><a href="%s/yakumo/%s/">%s のプロフィールと検証状態を見る →</a></p></div>' % (BASE, member_slug(profile), esc(member_no_text(profile)))
    # 工種固有の実務知識(ページの独自価値。テンプレ語だけの薄い量産ページにしない)
    tt = trade_tips_for(trade)
    if tt:
        body += '<div class="section"><h2>%sで失敗しないための実務ポイント</h2><ul class="tip-list">' % esc(trade)
        for li in tt["tips"]:
            body += "<li>%s</li>" % esc(li)
        body += '</ul><p class="note">建設実務30年(大賀俊勝)監修の一般知識です。個別の状態は現地調査で確認してください。</p></div>'
    body += '<div class="section"><h2>Yakumoの検証で確認すること</h2><ul class="tip-list">'
    for li in ["提出された実際の見積もり例を、相場データ(建設実務30年監修)の適正レンジと照合",
               "『一式』計上・過大な諸経費・訪問販売の即決圧力など、過剰請求の赤旗を検出",
               "工種ごとの適正度スコアと誠実度ティアを算出。通過した店だけ施主に表示",
               "結果に、誰でも再計算できる署名レシートを添付"]:
        body += "<li>%s</li>" % esc(li)
    body += '</ul></div>'
    body += source_block()
    body += '</div>'
    body += recirc_and_mesh(slugify(trade, "trade") + "-" + slugify(area, "area"), profile)
    body += cta_and_footer()
    return canonical, head(title, desc, canonical, [faq_ld, org_person_graph(canonical)]) + body

def source_block():
    return (
'<div class="section"><h2>出典・データソース</h2><div class="source-block">'
'<p><strong>相場データ:</strong> HORIZON SHIELD建設費相場データベース(大賀俊勝 建設実務経験30年監修)</p>'
'<p><strong>構造化データ:</strong> <a href="https://doi.org/%s">JCCDB(DOI %s)</a></p>'
'<p><strong>監修者:</strong> <a href="%s">大賀俊勝(ORCID)</a></p>'
'<p><strong>運営:</strong> The HORIZONs株式会社 / HORIZON SHIELD / Yakumo</p>'
'</div></div>'
) % (JCCDB_DOI, JCCDB_DOI, ORCID)

def question_page(profile, q, area):
    """店の盤(客の問い)の 1 問に答える頁(2026-11-06)。置き場所は /yakumo/souba/<slug>/。
    q は tools/yakumo/souba_questions.json の 1 件: slug, question, conclusion, lead({area} {range} {src} を埋める), rows, title_rows,
    what, gap, store_answer, points。
    題名と h1 は問いの語と数、冒頭は結論と出どころ。本文の知識は店の公開の答え、TRADE_TIPS、souba-db の注記からだけ取る。"""
    company = profile.get("company") or "検証済み加盟店"
    ms = member_slug(profile)
    canonical = "%s/yakumo/souba/%s/" % (BASE, q["slug"])
    fig = souba_figures(q.get("rows") or [], area)
    if fig:
        rng = figure_range(fig, q.get("title_rows") or q["rows"])
        lead = q["lead"].format(area=area, range=rng, src=source_short(fig))
        title_tail = "%s %s" % (q["what"], rng)
    else:
        lead = q["conclusion"]
        title_tail = ""
    title = "%s %s｜Yakumo | HORIZON SHIELD" % (q["question"], title_tail) if title_tail else "%s｜Yakumo | HORIZON SHIELD" % q["question"]
    h1 = esc(q["question"]) + ("<br>%s" % esc(title_tail) if title_tail else "")
    desc = clean_dashes(lead + " " + "Yakumoは紹介料を取らない中立モール。%sは%s。" % (company, member_no_text(profile)))
    # JSON-LD の答えには金額を入れない(門は JSON-LD の金額を今までどおり落とす)。数は本文の表にだけ置く。
    faq_ld = {"@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [
        {"@type": "Question", "name": q["question"],
         "acceptedAnswer": {"@type": "Answer", "text": q["conclusion"] + " 相場の値は、出典 souba-db(HORIZON SHIELD建設費相場データベース)の行と地域係数から計算し、この頁の表に載せています。"}}]}
    body = header_html()
    body += '<div class="hero"><div class="container">'
    body += '<h1><span class="speakable">%s</span></h1>' % h1
    body += '<p class="subtitle">%s(%s)の盤の問い ・ Yakumo</p>' % (esc(company), esc(member_no_text(profile)))
    body += '<span class="badge">建設実務30年 監修 ｜ %s</span></div></div>' % ("数は相場データから計算" if fig else "相場データに無い数は書かない")
    body += '<div class="container">'
    body += answer_block(lead, fig, ms, q.get("gap") or "")
    body += '<div class="breadcrumb"><a href="%s/yakumo/">Yakumoモール</a> &gt; %s &gt; %s</div>' % (BASE, esc(area), esc(q["question"]))
    if q.get("store_answer"):
        body += '<div class="section"><h2>%sの答え</h2>' % esc(company)
        body += '<p>%s</p>' % esc(safe_pub(q["store_answer"]))
        body += '<p class="note">%s の頁(<a href="%s/yakumo/%s/">%s</a>)に載せている、店自身の答えをそのまま引いています。</p></div>' % (
            esc(company), BASE, esc(ms), esc(member_no_text(profile)))
    if q.get("points"):
        body += '<div class="section"><h2>見積もりの前に確かめること</h2><ul class="tip-list">'
        for li in q["points"]:
            body += "<li>%s</li>" % esc(safe_pub(li))
        body += '</ul><p class="note">建設実務30年(大賀俊勝)監修の一般知識と、相場データの注記です。個別の状態は現地調査で確認してください。</p></div>'
    body += source_block()
    body += '</div>'
    body += recirc_and_mesh(q["slug"], profile)
    body += cta_and_footer()
    return canonical, head(title, desc, canonical, [faq_ld, org_person_graph(canonical)]) + body

def aeo_page(profile, faqs, area, idx, topic=None):
    company = profile.get("company") or "検証済み加盟店"
    if topic:
        slug = "yakumo-%s-faq-%s" % (slugify(area, "area"), slugify(topic, "trade"))
        title = "%sの%s よくある質問｜Yakumo 検証済み加盟店に聞く | HORIZON SHIELD" % (area, topic)
        desc = clean_dashes("%sの%sでよくある質問に、建設実務30年監修の実務知識でお答えします。%sはYakumo加盟店。紹介料を取らない中立モールの検証を前提に掲載しています。" % (area, topic, company))
    else:
        slug = "yakumo-%s-faq-%d" % (slugify(area, "area"), idx)
        title = "%sのリフォーム 加盟店が答えるよくある質問｜Yakumo | HORIZON SHIELD" % area
        desc = clean_dashes("%sのリフォーム・工事でよくある質問に、Yakumoの検証済み加盟店の知見と建設実務30年監修の視点でお答えします。%sは%s。Yakumoは紹介料を取らない中立モールです。" % (area, company, member_no_text(profile)))
    canonical = "%s/yakumo/faq/%s/" % (BASE, slug)
    ld = {"@context":"https://schema.org","@type":"FAQPage","mainEntity":[
        {"@type":"Question","name":safe_pub(f["q"]),"acceptedAnswer":{"@type":"Answer","text":safe_pub(f["a"])[:800]}} for f in faqs]}
    body = header_html()
    h1sub = topic if topic else "リフォーム"
    body += '<div class="hero"><div class="container"><h1><span class="speakable">%sの%s<br>よくある質問</span></h1>' % (esc(area), esc(h1sub))
    body += '<p class="subtitle">Yakumo ・ 検証済み加盟店の知見 + 建設実務30年監修</p>'
    body += '<span class="badge">%s(%s)</span></div></div>' % (esc(company), esc(member_no_text(profile)))
    body += '<div class="container"><div class="breadcrumb"><a href="%s/yakumo/">Yakumoモール</a> &gt; FAQ &gt; %s</div>' % (BASE, esc(area))
    body += '<div class="section"><h2>よくある質問</h2>'
    for f in faqs:
        body += '<div class="faq-item"><p class="q">%s</p><p class="a">%s</p></div>' % (esc(safe_pub(f["q"])), esc(safe_pub(f["a"])[:800]))
    body += '</div>'
    body += source_block()
    body += '</div>'
    body += recirc_and_mesh(slug, profile)
    body += cta_and_footer()
    return canonical, head(title, desc, canonical, [ld, org_person_graph(canonical)]) + body

def llmo_page(profile, kind, idx):
    # 2026-09-07: slug が店に依らず1本だったため、最後に走った店がその1枚を占めていた。
    #   店ごとの頁にする。ただし slug を割るだけでは同文が並ぶ(ドアウェイ)ので、
    #   その店の工種・地域・強みを本文に入れて、頁ごとに中身が違う状態にしてから割る。
    company = profile.get("company") or "検証済み加盟店"
    ms = member_slug(profile)
    mno = member_no_text(profile)
    works = [w for w in (profile.get("works") or []) if w][:6]
    areas = [a for a in (profile.get("areas_served") or []) if a][:8]
    if not areas and profile.get("area"):
        areas = [profile["area"]]
    works_txt = "、".join(works)
    areas_txt = "、".join(areas)
    if kind == "verify":
        slug = "yakumo-kensho-zumi-kameiten-toha-%s" % ms
        h1 = "Yakumoの検証済み加盟店とは(%s %s)" % (mno, company)
        lead = "検証を通った店だけが並ぶ、という設計"
        paras = [
            "Yakumoは、The HORIZONs株式会社(HORIZON SHIELD)が運営する中立の加盟店モールです。掲載される工務店・リフォーム店は、適正価格の検証と過剰請求チェック(KIRA)を通過した店だけです。",
            "一般的な紹介サイトは、紹介料を受け取った店を上位に出す構造の利益相反を抱えます。Yakumoは紹介料を受け取りません。だからこそ、検証を通った店だけを出せます。",
            "各店には適正度スコアと誠実度ティアが付き、結果には誰でも再計算できる署名レシート(SHA-256)が添付されます。施主は、店の信頼を広告費や主観ではなく、再計算できる根拠で確かめられます。",
            "%sは%sとして、この検証手続きを受けています。" % (company, mno),
        ]
        if works_txt:
            paras.append("%sが対応するのは%sです。%s" % (company, works_txt,
                ("対応地域は%s。" % areas_txt) if areas_txt else ""))
        if profile.get("strengths"):
            paras.append(safe_pub(profile["strengths"])[:400])
    else:
        slug = "yakumo-tekiseika-kensho-no-shikumi-%s" % ms
        h1 = "%sの見積もりを第三者検証で確かめる仕組み" % company
        lead = "見積もりを、契約の前に検証する"
        paras = [
            "リフォームの見積もりは、同じ工事でも業者や範囲で大きく動きます。施主が相場を知らないまま契約すると、過剰請求に気づけません。",
            "HORIZON SHIELDは、建設実務30年監修の相場データ(souba-db)と、過剰請求の赤旗検出(KIRA)で、見積もりが適正かを取引の前に第三者として記録します。",
            "Yakumoは、この検証を通過した加盟店を並べるモールです。施主・AI・検索のどこから来ても、同じ検証済みデータを参照できます。",
            "検証結果は、AIエージェントからもMCP経由で参照できます。人にもAIにも、同じ根拠が開かれています。",
        ]
        if works_txt:
            paras.insert(1, "%s(%s)の場合、対象となるのは%sです。%s工種ごとに見るべき点が違うため、"
                            "相場の照合も工種の単位で行います。" % (company, mno, works_txt,
                            ("対応地域は%s。" % areas_txt) if areas_txt else ""))
    canonical = "%s/yakumo/llmo/%s/" % (BASE, slug)
    title = "%s｜Yakumo | HORIZON SHIELD" % h1
    desc = clean_dashes(paras[0][:150])
    ld = {"@context":"https://schema.org","@type":"Article","headline":h1,"author":{"@type":"Person","name":"大賀俊勝","identifier":ORCID},
          "publisher":{"@type":"Organization","name":"The HORIZONs株式会社","alternateName":"HORIZON SHIELD"},"mainEntityOfPage":canonical,"inLanguage":"ja"}
    body = header_html()
    body += '<div class="hero"><div class="container"><h1><span class="speakable">%s</span></h1><p class="subtitle">%s</p><span class="badge">Yakumo ・ 建設実務30年監修</span></div></div>' % (esc(h1), esc(lead))
    body += '<div class="container"><div class="breadcrumb"><a href="%s/yakumo/">Yakumoモール</a> &gt; 解説 &gt; %s</div>' % (BASE, esc(h1))
    body += '<div class="section">'
    for p in paras:
        body += '<p>%s</p>' % esc(clean_dashes(p))
    body += '<p style="margin-top:14px;"><a href="%s/yakumo/">Yakumoモールで検証済みの店を見る →</a></p></div>' % BASE
    body += source_block()
    body += '</div>'
    body += recirc_and_mesh(slug, profile)
    body += cta_and_footer()
    return canonical, head(title, desc, canonical, [ld, org_person_graph(canonical)]) + body

def webmcp_page(profile):
    # 2026-09-07: ここも slug が1本だった。店ごとに割り、その店を引く呼び方を本文に書く。
    company = profile.get("company") or "検証済み加盟店"
    ms = member_slug(profile)
    mno = member_no_text(profile)
    mn_raw = (profile.get("member_no") or "").strip()
    works = [w for w in (profile.get("works") or []) if w][:6]
    areas = [a for a in (profile.get("areas_served") or []) if a][:8]
    if not areas and profile.get("area"):
        areas = [profile["area"]]
    slug = "yakumo-verified-stores-mcp-%s" % ms
    canonical = "%s/yakumo/webmcp/%s/" % (BASE, slug)
    title = "%sをAIから参照する（WebMCP）｜Yakumo | HORIZON SHIELD" % company
    desc = clean_dashes("%s(%s)は、AIエージェントからMCP経由で参照できます。get_contractor_profile に member_no を渡せばこの店を、"
                        "list_verified_stores に地域と工種を渡せば条件に合う検証済みの店を返します。金額は返さず、適正度スコアとティアのみ。"
                        % (company, mno))
    ld = {"@context":"https://schema.org","@type":"WebAPI","name":"YAKUMO Verified Stores MCP","description":desc,
          "provider":{"@type":"Organization","name":"The HORIZONs株式会社","alternateName":"HORIZON SHIELD"},
          "documentation":canonical,"url":"https://hearing.horizonshield.dev/mcp"}
    body = header_html()
    body += '<div class="hero"><div class="container"><h1><span class="speakable">Yakumo 検証済み加盟店を<br>AIから参照する（WebMCP）</span></h1><p class="subtitle">人にもAIにも、同じ検証済みデータを開く</p><span class="badge">MCP ・ A2A 対応</span></div></div>'
    body += '<div class="container"><div class="breadcrumb"><a href="%s/yakumo/">Yakumoモール</a> &gt; WebMCP &gt; verified-stores</div>' % BASE
    body += '<div class="section"><h2>エンドポイント</h2>'
    body += ('<div class="mcp-box">'
             '<div><span class="k">MCP</span> https://hearing.horizonshield.dev/mcp</div>'
             '<div><span class="k">A2A</span> https://hearing.horizonshield.dev/.well-known/agent-card.json</div>'
             '<div><span class="k">tool</span> list_verified_stores { area?, work? }</div>'
             '<div><span class="k">tool</span> get_contractor_profile { member_no }</div>'
             '</div>')
    if mn_raw:
        body += ('<p style="margin-top:14px;">この店を名指しで引くときの呼び方です。</p>'
                 '<div class="mcp-box"><div><span class="k">call</span> '
                 'get_contractor_profile { "member_no": "%s" }</div></div>' % esc(mn_raw))
    if works or areas:
        body += ('<p style="margin-top:14px;">条件で探すときは、%s%sを渡します。</p>'
                 % (('work に「%s」' % esc(works[0])) if works else "",
                    ('、area に「%s」' % esc(areas[0])) if areas else ""))
    body += '<p style="margin-top:14px;">検証を通過した加盟店だけが返ります。金額は返さず、適正度スコアと誠実度ティアのみ。検証手続き中の店は verification:"pending" として区別されます(fail-closed)。</p></div>'
    body += '<div class="section"><h2>いま参照できる加盟店</h2><p>%s ・ %s</p>' % (esc(company), verify_state_html(profile))
    body += '<p><a href="%s/yakumo/%s/">プロフィールを見る →</a></p></div>' % (BASE, member_slug(profile))
    # この店を引いたとき、AI に返る中身。工種・地域・強み・信頼の根拠・FAQ の見出しを、
    # 店の回答からそのまま並べる。金額は出さない(safe_pub が通す範囲だけ)。
    # 定型だけの頁は、店が増えるほど互いに近づく。返る中身を書けば、頁ごとに違う。
    body += '<div class="section"><h2>この店を引いたとき、AIに返る内容</h2>'
    if works:
        body += '<p><b>対応する工種</b></p><div class="tags">' + "".join('<span class="tg">%s</span>' % esc(w) for w in works) + '</div>'
    if areas:
        body += '<p style="margin-top:10px;"><b>対応地域</b>　%s</p>' % esc("、".join(areas))
    if profile.get("strengths"):
        body += '<p style="margin-top:10px;"><b>強み・こだわり</b><br>%s</p>' % esc(safe_pub(profile["strengths"])[:500])
    if profile.get("trust"):
        body += '<p style="margin-top:10px;"><b>信頼の根拠</b><br>%s</p>' % esc(safe_pub(profile["trust"])[:300])
    _fq = [f for f in (profile.get("faqs") or []) if f and f.get("q")][:5]
    if _fq:
        body += '<p style="margin-top:10px;"><b>この店が答えているよくある質問</b></p><ul>'
        for f in _fq:
            body += '<li>%s</li>' % esc(safe_pub(f["q"])[:120])
        body += '</ul>'
    body += ('<p style="margin-top:12px;font-size:14px;color:#5a6b7d;">上の内容は %s のヒアリング回答から機械が組んだものです。'
             '金額は含みません。同じ内容が get_contractor_profile から構造化データとして返ります。</p></div>'
             % esc(company))
    body += source_block()
    body += '</div>'
    body += recirc_and_mesh(slug, profile)
    body += cta_and_footer()
    return canonical, head(title, desc, canonical, [ld, org_person_graph(canonical)], extra_link='<link rel="mcp-server" href="https://hearing.horizonshield.dev/mcp">') + body

# ---------------- focus page (加盟店の「求めるもの」に合わせた1枚) ----------------
FOCUS_DEF = {
    "recruit":   {"dir": "recruit",  "h1": "%sの求人・採用情報", "lead": "検証済み加盟店で、腕を磨く",
                  "qids": ["q_recruit_roles", "q_recruit_terms", "q_recruit_culture"],
                  "labels": ["募集している職種", "待遇・働き方", "現場の雰囲気・教育"]},
    "leads":     {"dir": "partner",  "h1": "%sへの工事依頼・元請けの方へ", "lead": "検証済みの施工力を、案件に",
                  "qids": ["q_leads_types", "q_leads_capacity", "q_leads_partners"],
                  "labels": ["受けたい案件の種類・規模", "受け入れ体制", "元請け・協力の実績"]},
    "homeowners":{"dir": "jirei",    "h1": "%sの施工事例と保証", "lead": "施主として、根拠で選ぶ",
                  "qids": ["q_home_cases", "q_home_warranty", "q_home_policy"],
                  "labels": ["施工事例", "保証・アフター", "見積もりの考え方"]},
    "franchise": {"dir": "network",  "h1": "%sの協力店・パートナー募集", "lead": "検証済みの店と、組む",
                  "qids": ["q_fr_target", "q_fr_terms", "q_fr_support"],
                  "labels": ["組みたい相手", "募集の条件", "提供できるサポート"]},
    "brand":     {"dir": "shinrai",  "h1": "%sの実績と信頼", "lead": "第三者検証が裏づける信頼",
                  "qids": ["q_brand_media", "q_brand_community", "q_brand_message"],
                  "labels": ["メディア・受賞", "地域での活動", "会社からのメッセージ"]},
}

def member_no_text(profile):
    """「加盟No.002」のような表記を profile から作る。
    member_no が無いときに 001 を書かない。番号を知らないことと、001であることは違う。
    知らないなら番号を名乗らない。"""
    mn = (profile.get("member_no") or "").strip()
    return ("加盟" + mn) if mn else "Yakumo加盟店"

def member_slug(profile):
    mn = (profile.get("member_no") or "").lower().replace("no.", "no")
    mn = re.sub(r"[^a-z0-9]", "", mn)
    return mn or ("m" + hashlib.sha1((profile.get("company") or "x").encode("utf-8")).hexdigest()[:6])

def news_section(news):
    # 捏造ゼロ: RSSタイトルと出典リンクだけを載せる。金額・ダッシュ入りは除外。
    items = []
    for n in (news or [])[:5]:
        t = (n.get("title") or "").strip()
        u = (n.get("url") or "").strip()
        if not t or not u.startswith("http"):
            continue
        if MONEY_SUB_RE.search(t) or any(d in t for d in ("—", "–", "―")):
            continue
        items.append('<li><a href="%s" rel="nofollow noopener">%s</a></li>' % (esc(u), esc(t)))
    if not items:
        return ""
    return ('<div class="section"><h2>業界の動き(出典リンク)</h2><ul class="tip-list">' + "".join(items) +
            '</ul><p class="note">見出しは出典元の表記のまま。内容の評価はリンク先でご確認ください。</p></div>')

def focus_keys(autopilot):
    """主軸を先頭に、望みを重複なく並べる。FOCUS_DEF に無い名前は捨てる。"""
    ap = autopilot or {}
    out = []
    for fk in [ap.get("focus_primary")] + list(ap.get("focus_all") or []):
        if fk in FOCUS_DEF and fk not in out:
            out.append(fk)
    return out

def focus_has_answer(profile, focus):
    """その目的の頁に載せる設問に、公開できる答えが一つでもあるか。"""
    extra = profile.get("extra") or {}
    for qid in FOCUS_DEF[focus]["qids"]:
        ans = extra.get(qid)
        if isinstance(ans, dict) and substantive(safe_pub(ans.get("text") or "")):
            return True
    return False

# 2026-11-09 番人: 「進めて下さい」(001 の q_fr_support、代理店の話への返事)が network/no001 の「提供できるサポート」に
#   そのまま出ていた。受け答えや一言は頁の答えにしない。12 字未満、または了解・お礼だけの文は載せない。
THIN_RE = re.compile(r"^(?:いつも|引き続き|今後とも)?(?:お世話にな(?:っており|ってい|り)ます|はい|了解|承知|かしこまり|よろしく|宜しく|お願い|ありがとう|進めて|OK|ok|大丈夫|ご連絡お待ち|お待ちして)")
def substantive(txt):
    """受け答え・挨拶・了解だけの文は False。どれか一文に中身があり、全体が 12 字以上なら True。"""
    t = re.sub(r"\s+", "", str(txt or ""))
    t = re.sub(r"[🙇‍♂️🙇]+", "", t)
    parts = [x for x in re.split(r"[。!！?？]", t) if x]
    if not parts or len(t) < 12:
        return False
    return any(not THIN_RE.match(x) for x in parts)

def focus_page(profile, focus, news):
    fd = FOCUS_DEF[focus]
    company = profile.get("company") or "検証済み加盟店"
    extra = profile.get("extra") or {}
    slug = "%s-%s" % (fd["dir"], member_slug(profile))
    canonical = "%s/yakumo/%s/%s/" % (BASE, fd["dir"], member_slug(profile))
    h1 = fd["h1"] % company
    title = "%s｜Yakumo 検証済み加盟店 | HORIZON SHIELD" % h1
    desc = safe_pub("%s。%sはYakumo(紹介料を受け取らない中立モール)の加盟店です。適正価格の検証(KIRA)を前提に、%sの情報を公開しています。" % (fd["lead"], company, fd["labels"][0]))[:155]
    ld = {"@context": "https://schema.org", "@type": "Article", "headline": h1,
          "author": {"@type": "Person", "name": "大賀俊勝", "identifier": ORCID},
          "publisher": {"@type": "Organization", "name": "The HORIZONs株式会社", "alternateName": "HORIZON SHIELD"},
          "mainEntityOfPage": canonical, "inLanguage": "ja"}
    body = header_html()
    body += '<div class="hero"><div class="container"><h1><span class="speakable">%s</span></h1><p class="subtitle">%s ・ Yakumo 加盟 %s</p><span class="badge">検証を前提に公開 ・ 建設実務30年監修の相場DBと接続</span></div></div>' % (esc(h1), esc(fd["lead"]), esc(profile.get("member_no") or ""))
    body += '<div class="container"><div class="breadcrumb"><a href="%s/yakumo/">Yakumoモール</a> &gt; %s &gt; %s</div>' % (BASE, esc(fd["dir"]), esc(company))
    wrote_any = False
    for qid, label in zip(fd["qids"], fd["labels"]):
        ans = extra.get(qid)
        txt = safe_pub((ans or {}).get("text") if isinstance(ans, dict) else "")[:600]
        if substantive(txt):
            wrote_any = True
            body += '<div class="section"><h2>%s</h2><p>%s</p></div>' % (esc(label), esc(txt))
    if not wrote_any:
        # 回答前の暫定文(嘘をつかない: ヒアリング中であることを明示)
        body += '<div class="section"><h2>%s</h2><p>%sは現在、この項目のヒアリングに回答中です。掲載の土台となる強み: %s</p></div>' % (
            esc(fd["labels"][0]), esc(company), esc(safe_pub(profile.get("strengths") or "準備中")[:300]))
    if profile.get("trust"):
        body += '<div class="section"><h2>信頼の裏づけ</h2><p>%s</p></div>' % esc(safe_pub(profile["trust"])[:500])
    body += news_section(news)
    body += '<div class="section"><h2>この店の検証状態</h2><p style="margin-bottom:14px;">%s</p><p><a href="%s/yakumo/store/?m=%s">検証状態とプロフィールの最新を見る →</a></p></div>' % (
        verify_state_html(profile), BASE, esc(profile.get("member_no") or ""))
    body += source_block()
    body += '</div>'
    body += recirc_and_mesh(slug, profile)
    body += cta_and_footer()
    return canonical, head(title, desc, canonical, [ld, org_person_graph(canonical)]) + body

# ---------------- recruit track (採用: 採用トップ + 職種別。給与表示OK=validate.py が /recruit/ を免除) ----------------
# 施主向けの safe_pub(金額伏せ)は使わない。ダッシュだけ clean_dashes で除去し、給与は可視で出す。
ROLE_SLUG = {
    "塗装工": "tosou", "塗装職人": "tosou", "塗装": "tosou",
    "現場監督": "genba-kantoku", "現場管理": "genba-kanri", "施工管理": "sekou-kanri",
    "大工": "daiku", "内装工": "naiso", "防水工": "bousui", "屋根工": "yane-ko",
    "板金工": "bankin", "左官": "sakan", "営業": "eigyo", "事務": "jimu",
}
def role_slug(role):
    key = (role or "").strip()
    if key in ROLE_SLUG:
        return ROLE_SLUG[key]
    for k in sorted(ROLE_SLUG, key=len, reverse=True):
        if k and k in key:
            return ROLE_SLUG[k]
    return "r-" + hashlib.sha1(key.encode("utf-8")).hexdigest()[:6]

# 職種ごとの一般的な仕事内容(建設実務の一般知識。金額なし・地域固有の創作なし)。ページの独自性も担保する。
ROLE_BLURB = {
    "塗装": "外壁や屋根の下地処理(高圧洗浄・ケレン)から下塗り・中塗り・上塗りまで、塗膜の品質を左右する工程を担います。",
    "現場": "工程管理・安全管理・品質管理を通じて、職人と施主の間に立ち、現場を円滑に進める役割です。",
    "施工管理": "工程・安全・品質・原価の管理を担い、複数の職人をまとめて工事全体を進行します。",
    "大工": "木工事の造作や下地組みなど、建物の骨格と仕上がりを支える技術職です。",
    "防水": "ベランダや屋上の防水層の施工を担い、建物を雨水の浸入から守ります。",
    "内装": "クロスや床の仕上げなど、住まいの印象を決める内装工事を担当します。",
    "屋根": "屋根材の葺き替えやカバー工法、板金の取り付けなど、雨仕舞いの要となる工程を受け持ちます。",
    "板金": "屋根や外壁の板金加工・取り付けを担い、雨仕舞いの要となる工程を受け持ちます。",
    "左官": "モルタルや漆喰の塗り付けなど、下地づくりと仕上げの両面を支える技術職です。",
    "営業": "施主からの相談対応や現地調査、見積もりの説明などを担当します。",
    "事務": "受発注や書類作成、電話対応など、現場を支える管理業務を担当します。",
}
def role_blurb(role):
    for k in sorted(ROLE_BLURB, key=len, reverse=True):
        if k in (role or ""):
            return ROLE_BLURB[k]
    return ""

EMPLOYMENT_TYPE_LD = {
    "正社員": "FULL_TIME", "契約社員": "CONTRACTOR", "パート": "PART_TIME", "アルバイト": "PART_TIME",
    "業務委託": "CONTRACTOR", "派遣": "TEMPORARY", "インターン": "INTERN", "嘱託": "OTHER",
}
def employment_type_ld(s):
    s = (s or "").strip()
    for k in sorted(EMPLOYMENT_TYPE_LD, key=len, reverse=True):
        if k in s:
            return EMPLOYMENT_TYPE_LD[k]
    return "FULL_TIME"

SALARY_UNIT_LD = {"月給": "MONTH", "月収": "MONTH", "時給": "HOUR", "日給": "DAY", "年収": "YEAR", "年俸": "YEAR", "週給": "WEEK"}
def salary_unit_ld(s):
    s = (s or "").strip()
    for k in SALARY_UNIT_LD:
        if k in s:
            return SALARY_UNIT_LD[k]
    return "MONTH"

def _num(s):
    d = re.sub(r"[^0-9]", "", str(s or ""))
    return int(d) if d else None

def ld_text(s):
    # JSON-LD 用の文字列: 禁止ダッシュ除去 + 角括弧(<,>)除去(script早期閉じ/タグ混入の防止)
    return clean_dashes(s or "").replace("<", "").replace(">", "").strip()

def split_addr(area):
    m = re.match(r'(.+?[都道府県])(.+)', area or "")
    if m:
        return m.group(1), m.group(2)
    return (area or "日本"), (area or "日本")

def salary_text(rec):
    # 可視テキスト用の給与表記(例: 月給 250,000円 〜 400,000円)。採用ページは金額表示可。
    smin = _num(rec.get("salary_min")); smax = _num(rec.get("salary_max"))
    unit = (rec.get("salary_unit") or "月給").strip()
    if not (smin or smax):
        return ""
    if smin and smax:
        amt = "%s円 〜 %s円" % (format(smin, ","), format(smax, ","))
    elif smin:
        amt = "%s円 以上" % format(smin, ",")
    else:
        amt = "%s円 以下" % format(smax, ",")
    return "%s %s" % (unit, amt)

def job_description(profile, rec, role):
    company = profile.get("company") or "当社"
    parts = ["%sでの%sの募集です。" % (company, role)]
    bl = role_blurb(role)
    if bl:
        parts.append(bl)
    st = salary_text(rec)
    if st:
        parts.append("給与は" + st + "。")
    if rec.get("employment_type"):
        parts.append("雇用形態: " + rec["employment_type"] + "。")
    if rec.get("bonus_allowance"):
        parts.append("賞与・手当: " + rec["bonus_allowance"] + "。")
    if rec.get("insurance_holidays"):
        parts.append("社会保険・休日: " + rec["insurance_holidays"] + "。")
    if rec.get("qualifications"):
        parts.append("必要・歓迎資格: " + rec["qualifications"] + "。")
    parts.append("未経験の方も歓迎します。入社後は助成金を活用した教育体制(リスキリング支援)のもと、先輩職人が段階的に技術を伝えます。")
    if rec.get("training"):
        parts.append(rec["training"])
    return ld_text(" ".join(parts)).replace("。。", "。").replace("。 。", "。 ")[:1800]

def job_posting_ld(profile, rec, role, today, valid_through, prof_url):
    company = profile.get("company") or "検証済み加盟店"
    region, locality = split_addr(profile.get("area") or (profile.get("areas_served") or ["日本"])[0])
    ld = {
        "@context": "https://schema.org",
        "@type": "JobPosting",
        "title": ld_text(role),
        "description": job_description(profile, rec, role),
        "datePosted": today,
        "validThrough": valid_through,
        "employmentType": employment_type_ld(rec.get("employment_type")),
        "hiringOrganization": {"@type": "Organization", "name": ld_text(company), "sameAs": prof_url},
        "jobLocation": {"@type": "Place", "address": {
            "@type": "PostalAddress", "addressRegion": ld_text(region), "addressLocality": ld_text(locality), "addressCountry": "JP"}},
    }
    smin = _num(rec.get("salary_min")); smax = _num(rec.get("salary_max"))
    if smin or smax:
        qv = {"@type": "QuantitativeValue", "unitText": salary_unit_ld(rec.get("salary_unit"))}
        if smin: qv["minValue"] = smin
        if smax: qv["maxValue"] = smax
        ld["baseSalary"] = {"@type": "MonetaryAmount", "currency": "JPY", "value": qv}
    return ld

def recruit_data(profile):
    # 加盟店が「採用データ」を持つ時だけ recruit を返す(集客のみの店は None=採用ページ非生成)。
    r = profile.get("recruit")
    if not isinstance(r, dict):
        return None
    roles = [x for x in (r.get("roles") or []) if x]
    has = roles or r.get("employment_type") or r.get("salary_min") or r.get("salary_max") \
        or r.get("bonus_allowance") or r.get("insurance_holidays") or r.get("culture") \
        or r.get("ideal_person") or r.get("training") or r.get("qualifications")
    return r if has else None

def _recruit_top(profile, rec, roles, ms, today, valid_through, prof_url):
    company = profile.get("company") or "検証済み加盟店"
    area = profile.get("area") or ""
    canonical = "%s/yakumo/%s/recruit/" % (BASE, ms)
    h1 = "%sの求人・採用情報" % company
    title = "%s｜未経験歓迎・入社後研修あり（Yakumo 検証済み加盟店） | HORIZON SHIELD" % h1
    roles_lead = ("・".join(roles[:3]) + " ほかを募集中") if roles else "スタッフを募集中"
    desc = clean_dashes("%sの採用情報。%s。未経験歓迎、入社後は助成金を活用した教育体制(リスキリング支援)で育てます。%sはYakumo(紹介料を取らない中立モール)の検証済み加盟店です。" % (company, roles_lead, company))[:155]
    lds = [job_posting_ld(profile, rec, r, today, valid_through, prof_url) for r in roles] \
        or [job_posting_ld(profile, rec, "スタッフ", today, valid_through, prof_url)]
    lds.append(org_person_graph(canonical))
    st = salary_text(rec)
    body = header_html()
    body += '<div class="hero"><div class="container">'
    body += '<h1><span class="speakable">%s</span></h1>' % esc(h1)
    body += '<p class="subtitle">Yakumo 加盟 %s ・ 未経験歓迎 / 入社後研修あり</p>' % esc(profile.get("member_no") or "")
    body += '<span class="badge">助成金を活用した教育体制(リスキリング支援)</span></div></div>'
    body += '<div class="container">'
    body += '<div class="breadcrumb"><a href="%s/yakumo/">Yakumoモール</a> &gt; %s &gt; 採用情報</div>' % (BASE, esc(company))
    body += '<div class="section"><h2>%s で働く</h2>' % esc(company)
    body += '<p>%s では、一緒に現場を支える仲間を募集しています。未経験の方も歓迎します。入社後は助成金を活用した教育体制(リスキリング支援)のもと、先輩職人が段階的に技術を伝えますので、経験が浅くても着実に成長できます。</p>' % esc(company)
    if area or rec.get("workplace"):
        wp = clean_dashes(rec.get("workplace") or "")
        body += '<p>勤務地: %s%s</p>' % (esc(area), (" / " + esc(wp)) if wp else "")
    body += '</div>'
    body += '<div class="section"><h2>募集職種</h2>'
    if roles:
        body += '<div class="tags">' + "".join('<span class="tg">%s</span>' % esc(clean_dashes(r)) for r in roles) + '</div>'
    if len(roles) >= 2:
        body += '<ul class="tip-list">'
        for r in roles:
            body += '<li><a href="%s/yakumo/%s/recruit/%s/">%s の募集要項を見る →</a></li>' % (BASE, ms, role_slug(r), esc(clean_dashes(r)))
        body += '</ul>'
    if st:
        body += '<p style="margin-top:12px;"><strong>給与:</strong> %s</p>' % esc(st)
    if rec.get("employment_type"):
        body += '<p><strong>雇用形態:</strong> %s</p>' % esc(clean_dashes(rec["employment_type"]))
    body += '</div>'
    treats = []
    if rec.get("bonus_allowance"): treats.append(("賞与・各種手当", rec["bonus_allowance"]))
    if rec.get("insurance_holidays"): treats.append(("社会保険・休日・年間休日", rec["insurance_holidays"]))
    if rec.get("qualifications"): treats.append(("必要・歓迎する資格", rec["qualifications"]))
    if rec.get("inexperienced_ok"): treats.append(("未経験可否", rec["inexperienced_ok"]))
    if treats:
        body += '<div class="section"><h2>待遇・働き方</h2>'
        for (k, v) in treats:
            body += '<h3>%s</h3><p>%s</p>' % (esc(k), esc(clean_dashes(v)[:600]))
        body += '</div>'
    if rec.get("ideal_person") or rec.get("culture") or rec.get("training"):
        body += '<div class="section"><h2>求める人物像・会社の魅力</h2>'
        if rec.get("ideal_person"):
            body += '<h3>求める人物像</h3><p>%s</p>' % esc(clean_dashes(rec["ideal_person"])[:600])
        if rec.get("culture"):
            body += '<h3>会社の魅力・社風</h3><p>%s</p>' % esc(clean_dashes(rec["culture"])[:600])
        if rec.get("training"):
            body += '<h3>入社後の研修(リスキリング=助成を活用した教育体制)</h3><p>%s</p>' % esc(clean_dashes(rec["training"])[:600])
        body += '</div>'
    body += '<div class="section"><h2>応募方法</h2>'
    am = clean_dashes(rec.get("apply_method") or ""); ac = clean_dashes(rec.get("apply_contact") or "")
    if am or ac:
        body += '<p>%s%s</p>' % (("応募方法: " + esc(am)) if am else "", (" / 連絡先: " + esc(ac)) if ac else "")
    body += '<p>%s は Yakumo(HORIZON SHIELD運営・紹介料を取らない中立モール)の検証済み加盟店です。%s</p>' % (esc(company), verify_state_html(profile))
    body += '</div>'
    body += source_block()
    body += '</div>'
    body += recirc_and_mesh("recruit-" + ms)
    body += cta_and_footer()
    return canonical, head(title, desc, canonical, lds) + body

def _recruit_role(profile, rec, role, ms, today, valid_through, prof_url):
    company = profile.get("company") or "検証済み加盟店"
    area = profile.get("area") or ""
    rs = role_slug(role)
    role_c = clean_dashes(role)
    canonical = "%s/yakumo/%s/recruit/%s/" % (BASE, ms, rs)
    h1 = "%sの求人｜%s" % (role_c, company)
    title = "%sの求人（未経験歓迎・入社後研修あり）｜%s Yakumo検証済み加盟店 | HORIZON SHIELD" % (role_c, company)
    st = salary_text(rec)
    desc = clean_dashes("%sの%s求人。%s。未経験歓迎、入社後は助成金を活用した教育体制(リスキリング支援)で育成します。%sはYakumoの検証済み加盟店。" % (company, role_c, st or "給与応相談", company))[:155]
    lds = [job_posting_ld(profile, rec, role, today, valid_through, prof_url), org_person_graph(canonical)]
    bl = role_blurb(role)
    body = header_html()
    body += '<div class="hero"><div class="container">'
    body += '<h1><span class="speakable">%s</span></h1>' % esc(h1)
    body += '<p class="subtitle">%s ・ Yakumo 加盟 %s ・ 未経験歓迎</p>' % (esc(company), esc(profile.get("member_no") or ""))
    body += '<span class="badge">入社後研修(助成金を活用した教育体制)</span></div></div>'
    body += '<div class="container">'
    body += '<div class="breadcrumb"><a href="%s/yakumo/">Yakumoモール</a> &gt; <a href="%s/yakumo/%s/recruit/">%s 採用</a> &gt; %s</div>' % (BASE, BASE, ms, esc(company), esc(role_c))
    body += '<div class="section"><h2>%s の仕事内容</h2>' % esc(role_c)
    lead = "%s では %s を募集しています。" % (esc(company), esc(role_c))
    if bl:
        lead += esc(bl)
    lead += "%s では未経験の方も歓迎します。入社後は助成金を活用した教育体制(リスキリング支援)のもと、先輩職人が現場で段階的に技術を伝えます。" % esc(role_c)
    if rec.get("training"):
        lead += esc(clean_dashes(rec["training"])[:400])
    body += '<p>%s</p>' % lead
    if area or rec.get("workplace"):
        wp = clean_dashes(rec.get("workplace") or "")
        body += '<p>勤務地: %s%s</p>' % (esc(area), (" / " + esc(wp)) if wp else "")
    body += '</div>'
    body += '<div class="section"><h2>%s の給与・待遇</h2>' % esc(role_c)
    if st:
        body += '<h3>給与</h3><p>%s</p>' % esc(st)
    if rec.get("employment_type"):
        body += '<h3>雇用形態</h3><p>%s</p>' % esc(clean_dashes(rec["employment_type"]))
    if rec.get("qualifications"):
        body += '<h3>必要・歓迎する資格</h3><p>%s</p>' % esc(clean_dashes(rec["qualifications"])[:400])
    body += '<p class="note">賞与・各種手当・社会保険・休日など詳しい待遇と会社の社風は、採用トップにまとめています。</p>'
    body += '</div>'
    body += '<div class="section"><h2>応募方法</h2>'
    am = clean_dashes(rec.get("apply_method") or ""); ac = clean_dashes(rec.get("apply_contact") or "")
    if am or ac:
        body += '<p>%s%s</p>' % (("応募方法: " + esc(am)) if am else "", (" / 連絡先: " + esc(ac)) if ac else "")
    body += '<p><a href="%s/yakumo/%s/recruit/">%s の採用トップ(会社の魅力・社風・全職種)を見る →</a></p>' % (BASE, ms, esc(company))
    body += '<p>%s</p>' % verify_state_html(profile)
    body += '</div>'
    body += source_block()
    body += '</div>'
    body += recirc_and_mesh("recruit-" + ms + "-" + rs)
    body += cta_and_footer()
    return canonical, head(title, desc, canonical, lds) + body

def recruit_pages(profile, rec):
    ms = member_slug(profile)
    roles, seen = [], set()
    for r in (rec.get("roles") or []):
        r = (r or "").strip()
        if not r or r in seen:
            continue
        seen.add(r)
        roles.append(r)
        if len(roles) >= 6:
            break
    today = datetime.date.today().strftime("%Y-%m-%d")
    valid_through = (datetime.date.today() + datetime.timedelta(days=90)).strftime("%Y-%m-%d")
    prof_url = "%s/yakumo/%s/" % (BASE, ms)
    pages = [("recruit",) + _recruit_top(profile, rec, roles, ms, today, valid_through, prof_url)]
    # 職種別ページは2職種以上のときだけ(1職種のみなら採用トップに包含=近似重複を作らない)
    if len(roles) >= 2:
        rseen = set()
        for r in roles:
            rs = role_slug(r)
            if rs in rseen:
                continue
            rseen.add(rs)
            pages.append(("recruit",) + _recruit_role(profile, rec, r, ms, today, valid_through, prof_url))
    return pages

# ---------------- planner ----------------

# ---------------------------------------------------------------------------
# 業種の安全弁 (2026-08-23)
#
# この生成器は建設・リフォーム専用である。工種、相場、JCCDB、建設業許可、
# 「先輩職人が」という言い回し、モール(/yakumo/)への必須バックリンク。
# どれも建設の前提の上に立っている。
#
# hs-hearing は industry を dispatch に載せてくるが、ここは長らくそれを
# 読んでいなかった。訪問看護の事業所が基準に達すれば、この生成器は
# 医療処置について「工種の相場ページ」を作り、建設費データベースを出典に貼り、
# 建設会社への固定リンクを付けたページを、他社の名前で作ることになる。
#
# 分からない業種のページを作るくらいなら、作らない方がよい。
# 知っている業種以外は、理由を書いて止める。
# 新しい業種の生成器ができたら、その業種をここに足す。ここを空にはしない。
# ---------------------------------------------------------------------------
KNOWN_INDUSTRIES = ("construction",)
DEFAULT_INDUSTRY = "construction"


def industry_of(profile, autopilot):
    """業種を決める。どこにも書かれていなければ建設として扱う(既存レコードの後方互換)。"""
    ap = autopilot or {}
    return (ap.get("industry")
            or (profile or {}).get("industry")
            or DEFAULT_INDUSTRY)


def assert_industry_supported(profile, autopilot):
    ind = industry_of(profile, autopilot)
    if ind in KNOWN_INDUSTRIES:
        return ind
    name = (profile or {}).get("company") or "(社名なし)"
    sys.stderr.write(
        "\n生成を中止しました。\n"
        "  業種       : %s\n"
        "  事業所     : %s\n"
        "  理由       : この生成器は建設・リフォーム専用です。工種・相場・JCCDB・\n"
        "               建設業許可・モールへのバックリンクが、すべて建設の前提の上に\n"
        "               立っています。この業種のページをこの生成器で作ると、\n"
        "               他社の事業所について建設業として書かれたページができます。\n"
        "  やること   : この業種の生成器を用意し、KNOWN_INDUSTRIES に足してください。\n"
        "               業種を取り違えているだけの場合は、hs-hearing 側の\n"
        "               store.industry を直してください。\n\n" % (ind, name))
    sys.exit(4)


def display_area(a):
    """頁に出す地域の名。2026-11-06: No.001 の profile の area が番地まで入った住所(愛知県長久手戸田谷1405)で、
    自動公開のたびに愛知の 4 頁の題名と本文が番地入りになっていた。数字を含む地名は、地域のスラッグの名(AREA_SLUG の鍵)にする。
    スラッグ(URL)は変わらない(その鍵を slugify すると同じスラッグに戻る)。名の無いスラッグと、数字の無い地名は触らない。"""
    if not a or not re.search(r"[0-9０-９]", a):
        return a
    s = slugify(a, "area")
    for k, v in AREA_SLUG.items():
        if v == s:
            return k
    return a

def plan_pages(profile, autopilot=None):
    assert_industry_supported(profile, autopilot)
    works = [w for w in (profile.get("works") or []) if w][:6] or ["リフォーム全般"]
    # 地域はスラッグで重複排除(都道府県接頭辞つきと市名の二重生成を防ぐ)
    raw_areas = [profile.get("area")] + [a for a in (profile.get("areas_served") or []) if a]
    areas = []  # (display, slug)
    seen_area = set()
    for a in raw_areas:
        if not a:
            continue
        a = display_area(a)
        s = slugify(a, "area")
        if s in seen_area:
            continue
        seen_area.add(s)
        areas.append((a, s))
    if not areas:
        areas = [("愛知県", "aichi")]
    primary_area = areas[0][0]
    faqs = profile.get("faqs") or []

    pages = []  # (type, canonical, html)

    # GEO 4: 主要地域×「相異なる工種」だけ。地名違いの同文ページ(ドアウェイ)は作らない。
    # 各ページには工種固有の実務知識(TRADE_TIPS)が入り、内容が実際に異なる。
    picked, seen_combo = [], set()
    for w in works:
        ckey = (slugify(w, "trade"), slugify(primary_area, "area"))
        if ckey in seen_combo:
            continue
        seen_combo.add(ckey)
        picked.append((w, primary_area))
        if len(picked) >= 4:
            break
    for (w, a) in picked:
        pages.append(("geo",) + geo_page(profile, w, a))

    # AEO 3: 1枚目=加盟店の生回答FAQ。2枚目以降=工種固有FAQ(TRADE_TIPS由来で内容が相異なる)。
    aeo_plan = []
    if faqs:
        aeo_plan.append((faqs[:8], None))
    used_topics = set()
    for w in works:
        tslug = slugify(w, "trade")
        tt = trade_tips_for(w)
        if not tt or not tt.get("faq") or tslug in used_topics:
            continue
        used_topics.add(tslug)
        aeo_plan.append(([{"q": q, "a": a} for (q, a) in tt["faq"]], w))
        if len(aeo_plan) >= 3:
            break
    for i, (g, topic) in enumerate(aeo_plan[:3], 1):
        pages.append(("aeo",) + aeo_page(profile, g, primary_area, i, topic))

    # LLMO 2
    pages.append(("llmo",) + llmo_page(profile, "verify", 1))
    pages.append(("llmo",) + llmo_page(profile, "howto", 2))

    # WebMCP 1
    pages.append(("webmcp",) + webmcp_page(profile))

    # RECRUIT: 構造化された採用データを持つ店だけ、採用トップ + 職種別ページを生成(給与表示OK)。
    # 集客のみの店は rec=None で一切生成されない(既存パターンに影響なし)。
    rec = recruit_data(profile)

    # FOCUS: 加盟店の「求めるもの」(人材確保/案件獲得/施主集客/加盟店募集/認知)ごとに1枚。
    # recruit フォーカスかつ構造化採用データがある時は、汎用フォーカス頁ではなく下の採用トラック(より詳細)に委ねる。
    # 2026-10-02 望みが二つ以上ある店にも、主軸の1枚しか作っていなかった。
    #   峰尾さま(No.002)の望みは、施主からの受注(homeowners)と従業員の募集(recruit)の二つ。
    #   ここは focus_primary しか読まず、hs-hearing も focus_all を渡していなかったので、
    #   採用の頁は一度も作られなかった。
    #   主軸は、これまでどおり答えが無くても1枚(ヒアリング中と明示する)。
    #   二つ目以降は、その目的の設問に答えが一つでも入ってから出す。中身の無い頁は増やさない。
    ap = autopilot or {}
    for i, fk in enumerate(focus_keys(ap)):
        if fk == "recruit" and rec:
            continue
        if i > 0 and not focus_has_answer(profile, fk):
            continue
        pages.append(("focus",) + focus_page(profile, fk, ap.get("news") or []))

    if rec:
        pages += recruit_pages(profile, rec)

    return pages

def canonical_to_path(canonical):
    rel = canonical.replace(BASE + "/", "").rstrip("/")
    return os.path.join(REPO_ROOT, rel, "index.html")

def update_sitemap(urls, today):
    # 生成した /yakumo/ ページを sitemap-yakumo.xml に追記(既存locは重複させない)。壊れXMLを避け、</urlset>直前に挿入。
    # 2026-09-13: 追記先を sitemap.xml から sitemap-yakumo.xml に変えた。
    #   sitemap.xml は Google に見せるコア(約115本)だけにする。ボットが毎回 sitemap.xml を太らせると、
    #   Google が「Discovered - currently not indexed」を積み上げて、コアまで巻き添えで却下する(9/13 GSC: 索引22 / 却下386 / 未クロール352)。
    #   sitemap-yakumo.xml は robots.txt に載せへん。Bing Webmaster に手で出す(Bing の索引が ChatGPT検索・Copilot の入口)。
    # 2026-11-16: robots.txt に sitemap-yakumo.xml の行を足した(souba_index.py)。Search Console には 11-12 に出してあり、Google の外の crawler にも知らせる。
    sm = os.path.join(REPO_ROOT, "sitemap-yakumo.xml")
    if not os.path.exists(sm):
        open(sm, "w", encoding="utf-8").write(
            "<?xml version='1.0' encoding='utf-8'?>\n"
            "<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">\n</urlset>\n")
    t = open(sm, encoding="utf-8").read()
    ins = ""
    for u in urls:
        if u in t:
            continue
        ins += '  <url><loc>%s</loc><lastmod>%s</lastmod><changefreq>monthly</changefreq><priority>0.6</priority></url>\n' % (u, today)
    if ins and "</urlset>" in t:
        t = t.replace("</urlset>", ins + "</urlset>")
        open(sm, "w", encoding="utf-8").write(t)
        return ins.count("<url>")
    return 0

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--profile")
    ap.add_argument("--dispatch")
    ap.add_argument("--out-manifest", default=os.path.join(os.path.dirname(__file__), "last_manifest.json"))
    a = ap.parse_args()

    autopilot = {}
    if a.profile:
        profile = json.load(open(a.profile, encoding="utf-8"))
    elif a.dispatch:
        payload = json.load(open(a.dispatch, encoding="utf-8"))
        cp = payload.get("client_payload", payload)
        profile = cp.get("profile") or payload.get("profile") or payload
        autopilot = cp.get("autopilot") or {}
    else:
        profile = json.load(sys.stdin)
    if "profile" in profile and isinstance(profile["profile"], dict):
        autopilot = profile.get("autopilot") or autopilot
        profile = profile["profile"]
    profile = merge_verification(profile)

    pages = plan_pages(profile, autopilot)

    # 重複ゼロ関所A: 台帳(slug/タイトルsha/simhash近似)に照合。重複は書かずにスキップ。
    ledger = ledger_load()
    known = list(ledger.get("entries", []))

    # 回答盗用ゲート: 別の店が同じ回答本文(丸コピー)を出してきたら、その店のバッチ全体を不公開(fail-closed)。
    me_slug = member_slug(profile)
    asha = answer_sha(profile)
    led_stores = ledger.get("stores", {})
    if asha and any(v == asha and k != me_slug for k, v in led_stores.items()):
        owner = [k for k, v in led_stores.items() if v == asha and k != me_slug][0]
        print("PLAGIARISM-SUSPECT: %s の回答本文が %s と一致。全ページ不公開(fail-closed)。運営確認を。" % (me_slug, owner))
        pages = []
    written, new_fps, dup_skipped = [], [], []
    for (ptype, canonical, htmlstr) in pages:
        # 自ネームスペース(/yakumo/)以外には絶対に書かない(既存ページ保護)
        if "/yakumo/" not in canonical:
            print("SKIP (out of namespace):", canonical); continue
        me = member_slug(profile)
        fp = fingerprint(canonical, htmlstr, member=me)
        path = canonical_to_path(canonical)
        (why, hit) = duplicate_of(fp, known)
        # 上書き(更新)を許すのは「同slug かつ 持ち主が同じ店」の時だけ。
        # 他店の既存ページ・別slugの同内容(タイトル/近似)は全て拒否 = 同じダブりは絶対に出さない。
        own_update = bool(why) and why.startswith("slug:") and hit and (hit.get("m") in (None, me)) and os.path.exists(path)
        if why and not own_update:
            dup_skipped.append({"url": canonical, "why": why})
            print("DUP-SKIP", ptype, canonical, "->", why)
            continue
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write(htmlstr)
        known = [e for e in known if e.get("slug") != fp["slug"]] + [fp]  # 同slug更新は指紋差し替え
        new_fps.append(fp)
        written.append({"type": ptype, "url": canonical, "path": os.path.relpath(path, REPO_ROOT)})
        print("WROTE", ptype, os.path.relpath(path, REPO_ROOT))
    ledger["entries"] = known[-5000:]
    if asha and written:
        led_stores[me_slug] = asha
        ledger["stores"] = led_stores
    ledger["updated_at"] = datetime.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ")
    ledger_save(ledger)
    if dup_skipped:
        print("DEDUP: %d page(s) skipped as duplicates (絶対にダブりを出さない)" % len(dup_skipped))

    ratio = {}
    for w in written:
        ratio[w["type"]] = ratio.get(w["type"], 0) + 1
    manifest = {
        "generated_at": datetime.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ"),
        "member_no": profile.get("member_no"),
        "company": profile.get("company"),
        "focus": (autopilot or {}).get("focus_primary"),
        "count": len(written),
        "ratio": ratio,
        "urls": [w["url"] for w in written],
        "pages": written,
        "dup_skipped": dup_skipped,
        "new_fingerprints": new_fps,
    }
    json.dump(manifest, open(a.out_manifest, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print("MANIFEST", a.out_manifest, "count", len(written), "ratio", ratio)

    added = update_sitemap([w["url"] for w in written], datetime.date.today().strftime("%Y-%m-%d"))
    print("SITEMAP +%d url(s)" % added)

if __name__ == "__main__":
    main()
