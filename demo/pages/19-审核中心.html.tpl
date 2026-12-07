<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,">
<title>审核中心 Demo · 智能工艺系统</title>
<style>
:root{
  --primary:#1677ff;--primary-ink:#0958d9;--bg:#f5f7fa;--line:#e5eaf0;
  --text:#17253a;--muted:#526178;--subtle:#6d7b90;--nav:232px;--head:56px;--r:8px;
  --o:#c57000;--o-bg:#fff5e5;--o-bd:#f6dfb9;
  --g:#13623c;--g-bg:#edf8f1;--g-bd:#d3eadb;
  --red:#ad2b1d;--red-bg:#fff0ec;--red-bd:#fedcd5;
  --b-bg:#edf5ff;--b-bd:#d3e6ff;--n-bg:#f1f4f8;--n-bd:#e1e8f0;
}
*{box-sizing:border-box}
html,body{margin:0}
body{background:var(--bg);color:var(--text);font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased}
button,input,select,textarea{font:inherit;color:inherit}
button{cursor:pointer}
h1,h2,h3,h4{margin:0}
:focus-visible{outline:2px solid var(--primary);outline-offset:2px}

.side{position:fixed;inset:0 auto 0 0;width:var(--nav);background:#fff;border-right:1px solid var(--line);display:flex;flex-direction:column;z-index:20}
.brand{height:var(--head);display:flex;align-items:center;gap:10px;padding:0 18px;border-bottom:1px solid var(--line);font-size:15.5px;font-weight:650;white-space:nowrap}
.brand-mark{width:26px;height:26px;border-radius:7px;background:var(--primary);color:#fff;display:grid;place-items:center;font-size:13px;font-weight:600;flex:0 0 auto}
.nav{flex:1;overflow:auto;padding:9px 10px 18px}
.nav-group{padding:13px 10px 6px;font-size:12px;color:var(--subtle);letter-spacing:.03em}
.nav-link{display:flex;align-items:center;gap:9px;height:36px;padding:0 10px;border-radius:6px;color:#35455c;font-size:13.5px;white-space:nowrap}
.nav-link:hover{background:#f4f6f9}
.nav-link.on{background:#eaf3ff;color:var(--primary-ink);font-weight:600}
.nav-link svg{width:15px;height:15px;flex:0 0 auto;opacity:.85}
.nav-badge{margin-left:auto;min-width:20px;height:18px;padding:0 5px;border-radius:9px;background:#fff1d8;color:#824600;font-size:11px;display:grid;place-items:center;font-weight:600}
.side-foot{border-top:1px solid var(--line);padding:11px 18px;font-size:11.5px;color:var(--subtle);line-height:1.7}
.side-foot b{display:block;color:#4a5a70;font-weight:600;font-size:12px}

.top{position:sticky;top:0;height:var(--head);margin-left:var(--nav);background:#fff;border-bottom:1px solid var(--line);display:flex;align-items:center;justify-content:space-between;gap:16px;padding:0 24px;z-index:15}
.crumb{display:flex;align-items:center;gap:8px;color:var(--muted);font-size:13px}
.crumb .sep{color:#bcc7d4}
.crumb b{color:var(--text);font-weight:600}
.top-end{display:flex;align-items:center;gap:14px;flex:0 0 auto}
.demo-flag{font-size:12px;color:#824600;background:#fff8e8;border:1px solid var(--o-bd);padding:2px 8px;border-radius:4px;white-space:nowrap}
.user{display:flex;align-items:center;gap:8px;font-size:13px;color:#35455c}
.avatar{width:26px;height:26px;border-radius:50%;background:#e8f1ff;color:var(--primary-ink);display:grid;place-items:center;font-size:12px;font-weight:600}

.main{margin-left:var(--nav);padding:16px 24px 28px;max-width:1660px}
.head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;margin-bottom:14px;flex-wrap:wrap}
.head h1{font-size:20px;font-weight:650;line-height:1.3}
.head .meta{margin:5px 0 0;color:var(--muted);font-size:13px;display:flex;gap:14px;flex-wrap:wrap}
.head .meta b{color:#35455c;font-weight:600}
.head .actions{display:flex;gap:8px;align-items:center}

.btn{height:32px;padding:0 12px;border:1px solid #d9e1eb;background:#fff;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap;font-size:13.5px;transition:border-color .15s,color .15s,background .15s}
.btn:hover{border-color:var(--primary);color:var(--primary-ink)}
.btn.pri{background:var(--primary);border-color:var(--primary);color:#fff;font-weight:500}
.btn.pri:hover{background:#0958d9;border-color:#0958d9;color:#fff}
.btn:disabled,.btn.pri:disabled{opacity:.45;cursor:not-allowed;border-color:#dfe5ec;color:#9aa7b6;background:#fff}
.btn.pri:disabled{background:#c9dcf8;border-color:#c9dcf8;color:#fff}
.btn.sm{height:27px;padding:0 9px;font-size:12.5px}
.btn.ghost{border-color:transparent;background:transparent;color:var(--primary-ink);padding:0 7px}

.stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-bottom:16px}
.stat{background:#fff;border:1px solid var(--line);border-radius:var(--r);padding:11px 14px}
.stat .lb{font-size:12px;color:var(--subtle)}
.stat .v{font-size:24px;font-weight:650;line-height:1.3;margin-top:1px}
.stat .v small{font-size:12px;font-weight:400;color:var(--subtle);margin-left:4px}

.tabs{display:flex;gap:24px;border-bottom:1px solid var(--line);padding:0 2px}
.tab{background:none;border:0;padding:0 0 9px;font-size:13.5px;color:var(--subtle);border-bottom:2px solid transparent;margin-bottom:-1px}
.tab:hover{color:var(--primary-ink)}
.tab.on{color:var(--text);font-weight:600;border-bottom-color:var(--primary)}
.tab .c{color:var(--subtle);font-weight:400;margin-left:5px;font-variant-numeric:tabular-nums}
.tab.on .c{color:var(--primary-ink)}

.panel{background:#fff;border:1px solid var(--line);border-radius:var(--r);margin-top:12px;min-width:0;overflow:hidden}
.p-h{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:11px 14px;border-bottom:1px solid var(--line);flex-wrap:wrap}
.p-h h2{font-size:15px;font-weight:600}
.p-h .sub{color:var(--subtle);font-size:12.5px;font-weight:400;margin-left:8px}
.p-h-r{display:flex;align-items:center;gap:8px;flex-wrap:wrap}

.rt{min-width:0}
.rt-row{display:grid;grid-template-columns:22px 56px minmax(0,1fr) 128px 54px 76px 50px;gap:10px;align-items:center;padding:9px 14px;border-bottom:1px solid #f0f3f7;font-size:13px}
.rt-row.head{padding:8px 14px;font-size:11.5px;color:var(--subtle);background:#fafbfd;border-bottom:1px solid var(--line)}
.rt-row:not(.head):hover{background:#f9fbfe}
.rt-row.clk{cursor:pointer}
.rt-row .ttl{font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rt-row .sub2{font-size:11.5px;color:var(--subtle);margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rt-row .mono{font-variant-numeric:tabular-nums;letter-spacing:.02em;color:var(--muted);font-size:12.5px}
.rt-empty{padding:38px 14px;text-align:center;color:var(--subtle);font-size:13px}

.tag{display:inline-flex;align-items:center;height:21px;padding:0 8px;border-radius:4px;font-size:11.5px;border:1px solid var(--n-bd);background:var(--n-bg);color:#4a5a70;font-weight:500;white-space:nowrap}
.tag.b{background:var(--b-bg);border-color:var(--b-bd);color:var(--primary-ink)}
.tag.g{background:var(--g-bg);border-color:var(--g-bd);color:var(--g)}
.tag.o{background:var(--o-bg);border-color:var(--o-bd);color:var(--o)}
.tag.r{background:var(--red-bg);border-color:var(--red-bd);color:var(--red)}
.tag.plain{background:#fff;border-color:var(--line);color:var(--muted)}

.link{background:none;border:0;padding:0;color:var(--primary-ink);font-size:12.5px}
.link:hover{text-decoration:underline}

.rside{display:grid;grid-template-columns:174px minmax(0,1fr);align-items:start}
.rnav{border-right:1px solid var(--line);padding:7px 0 16px;min-height:430px}
.rnav-t{font-size:11.5px;color:var(--subtle);padding:4px 13px 7px}
.rnav-item{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 13px;font-size:13.5px;color:#35455c;border-left:2px solid transparent;background:none;border-top:0;border-right:0;border-bottom:0;width:100%;text-align:left}
.rnav-item:hover{background:#f6f8fb}
.rnav-item.on{background:var(--b-bg);border-left-color:var(--primary);color:var(--primary-ink);font-weight:600}
.rnav-item .n{font-size:11.5px;color:var(--subtle);font-weight:500;font-variant-numeric:tabular-nums}
.rnav-item.on .n{color:var(--primary-ink)}
.rnav-item .n.ok{color:var(--g)}
.rnav-note{padding:12px 13px 0;margin-top:8px;border-top:1px solid var(--line);font-size:11.5px;color:var(--subtle);line-height:1.65}
.my{font-size:10.5px;line-height:14px;padding:0 4px;border-radius:3px;background:var(--b-bg);border:1px solid var(--b-bd);color:var(--primary-ink);margin-left:5px;font-weight:600;vertical-align:1px}

.rbody{padding:12px 14px 11px;min-width:0}
.rbody-h{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap}
.rbody-h h3{font-size:14.5px;font-weight:600}
.rbody-h .m{font-size:12px;color:var(--subtle);margin-top:3px;display:flex;gap:10px;flex-wrap:wrap}
.rbody-h .m b{color:#35455c;font-weight:600}
.rbody-h .act{display:flex;gap:7px;flex:0 0 auto;align-items:center;flex-wrap:nowrap}
.rbody-h .act .btn,.rbody-h .act .claim{flex:0 0 auto}
.claim{font-size:12px;padding:4px 9px;border-radius:5px;background:var(--b-bg);border:1px solid var(--b-bd);color:var(--primary-ink);white-space:nowrap}
.claim.free{background:#fff;border-color:var(--line);color:var(--subtle)}

.chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}
.chip{font-size:11.5px;padding:3px 10px;border-radius:11px;border:1px solid var(--line);background:#fff;color:var(--muted);white-space:nowrap}
.chip:hover{border-color:var(--primary);color:var(--primary-ink)}
.chip.on{background:var(--n-bg);border-color:#cfd9e6;color:var(--text);font-weight:600}
.chip .c{color:var(--subtle);font-weight:400;margin-left:3px}

.mt{display:grid;grid-template-columns:22px minmax(0,1fr) 66px 54px;gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid #f0f3f7;font-size:13px}
.mt.head{font-size:11.5px;color:var(--subtle);border-bottom:1px solid var(--line);padding:7px 0}
.mt:not(.head):hover{background:#f9fbfe}
.mt .t{font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mt .s{font-size:11.5px;color:var(--subtle);margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rfoot{display:flex;align-items:center;justify-content:space-between;gap:12px;padding-top:10px;font-size:12px;color:var(--subtle);flex-wrap:wrap}
.pager{display:flex;gap:4px;align-items:center}
.pg{min-width:26px;height:26px;padding:0 6px;border:1px solid var(--line);background:#fff;border-radius:5px;font-size:12px;display:grid;place-items:center}
.pg:hover{border-color:var(--primary);color:var(--primary-ink)}
.pg.on{background:var(--primary);border-color:var(--primary);color:#fff;font-weight:600}
.pg:disabled{opacity:.55;cursor:not-allowed}

.note{display:flex;gap:8px;align-items:flex-start;background:#f2f8ff;border-radius:8px;padding:9px 12px;margin:12px 14px 0;font-size:12.5px;line-height:1.6;color:#28405f}
.note .ni{width:17px;height:17px;border-radius:50%;background:var(--primary);color:#fff;display:grid;place-items:center;font-size:10.5px;font-weight:700;flex:0 0 auto;margin-top:2px}
.note.warn{background:var(--o-bg);color:#6b3d00}
.note.warn .ni{background:var(--o)}
.note.ok{background:var(--g-bg);color:var(--g)}
.note.ok .ni{background:var(--g)}

.mask{position:fixed;inset:0;background:rgba(23,37,58,.34);opacity:0;pointer-events:none;transition:opacity .2s;z-index:55}
.mask.on{opacity:1;pointer-events:auto}
.drawer{position:fixed;top:0;right:0;bottom:0;width:640px;max-width:94vw;background:#fff;border-left:1px solid var(--line);transform:translateX(102%);transition:transform .22s ease;z-index:60;display:flex;flex-direction:column}
.drawer.on{transform:none}
.dr-h{padding:14px 18px;border-bottom:1px solid var(--line);display:flex;justify-content:space-between;align-items:flex-start;gap:12px}
.dr-h h3{font-size:15px;font-weight:650;line-height:1.4}
.dr-h .k{font-size:12px;color:var(--subtle);margin-top:3px}
.dr-x{width:28px;height:28px;border:1px solid var(--line);background:#fff;border-radius:6px;display:grid;place-items:center;flex:0 0 auto;font-size:15px;color:var(--muted)}
.dr-x:hover{border-color:var(--primary);color:var(--primary-ink)}
.dr-b{flex:1;overflow:auto;padding:15px 18px}
.dr-f{padding:12px 18px;border-top:1px solid var(--line);display:flex;justify-content:flex-end;gap:8px;background:#fcfdff}

.kv{border:1px solid var(--line);border-radius:7px;overflow:hidden}
.kv>div{display:grid;grid-template-columns:78px minmax(0,1fr);gap:12px;padding:8px 12px;font-size:12.5px;border-bottom:1px solid #f2f5f9;line-height:1.6}
.kv>div:last-child{border-bottom:0}
.kv dt{color:var(--subtle);margin:0}
.kv dd{margin:0}
.sec-t{font-size:12.5px;font-weight:600;margin:16px 0 8px;display:flex;align-items:center;gap:7px}
.sec-t:first-child{margin-top:0}
.conf{border:1px solid var(--red-bd);background:var(--red-bg);border-radius:7px;padding:10px 12px;font-size:12.5px;line-height:1.6}
.conf b{color:var(--red);display:block;margin-bottom:5px;font-size:12.5px}
.conf ul{margin:0;padding-left:16px}
.conf li{margin-bottom:6px}
.conf li:last-child{margin-bottom:0}
.conf .h{font-weight:600;color:#7d2018}
.opt{display:flex;gap:8px;flex-direction:column}
.opt label{display:flex;align-items:flex-start;gap:8px;font-size:12.5px;padding:9px 11px;border:1px solid var(--line);border-radius:7px;cursor:pointer;line-height:1.5}
.opt label:hover{border-color:#bcd4f5;background:#fbfdff}
.opt label.on{border-color:var(--primary);background:#f4f9ff}
.opt input{margin:2px 0 0}
.opt small{display:block;color:var(--subtle);font-size:11.5px;margin-top:2px}
textarea{width:100%;min-height:62px;border:1px solid #d9e1eb;border-radius:6px;padding:7px 9px;font-size:12.5px;resize:vertical;background:#fff}
textarea:focus{border-color:var(--primary);outline:0}

.toast{position:fixed;left:50%;bottom:76px;transform:translate(-50%,14px);background:#17253a;color:#fff;font-size:13px;padding:9px 16px;border-radius:7px;opacity:0;pointer-events:none;transition:.2s;z-index:90;max-width:80vw}
.toast.on{opacity:1;transform:translate(-50%,0)}

@media (max-width:1180px){
  .rside{grid-template-columns:minmax(0,1fr)}
  .rnav{border-right:0;border-bottom:1px solid var(--line);display:flex;flex-wrap:wrap;padding:6px;min-height:0}
  .rnav-t,.rnav-note{display:none}
  .rnav-item{width:auto;border-left:0;border-bottom:2px solid transparent;border-radius:5px;padding:6px 11px;gap:7px}
  .rnav-item.on{background:var(--b-bg);border-left:0;border-bottom-color:var(--primary)}
}
@media (max-width:900px){
  .side{display:none}
  .top,.main{margin-left:0}
  .rt-row{grid-template-columns:22px 48px minmax(0,1fr) 58px 46px}
  .rt-row>:nth-child(4),.rt-row>:nth-child(5){display:none}
  .stats{grid-template-columns:minmax(0,1fr)}
}
</style>
</head>
<body>

<aside class="side">
  <div class="brand"><span class="brand-mark">工</span>智能工艺系统</div>
  <nav class="nav">
    <div class="nav-group">工艺任务</div>
    <a class="nav-link" href="#"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2.2" y="2.6" width="11.6" height="10.8" rx="2"/><path d="M2.2 6.2h11.6M5.6 9.6h4.8"/></svg>任务列表</a>
    <div class="nav-group">工艺数据</div>
    <a class="nav-link" href="#"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 3.2h4.2a1.6 1.6 0 0 1 1.6 1.6v8.4a1.3 1.3 0 0 0-1.3-1.3H3z"/><path d="M13 3.2H8.8a1.6 1.6 0 0 0-1.6 1.6v8.4a1.3 1.3 0 0 1 1.3-1.3H13z"/></svg>知识库</a>
    <a class="nav-link" href="#"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 3.4h10M3 8h10M3 12.6h7"/></svg>规则库</a>
    <a class="nav-link" href="#"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M8 2.2 13 5v6l-5 2.8L3 11V5z"/><path d="M3 5l5 2.8L13 5"/></svg>工艺资源库</a>
    <a class="nav-link on" href="#"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2.6 8.4 6 11.8l7.4-7.6"/></svg>审核中心<span class="nav-badge" id="navBadge">210</span></a>
    <div class="nav-group">系统管理</div>
    <a class="nav-link" href="#"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="8" r="2.2"/><path d="M8 1.8v1.6M8 12.6v1.6M14.2 8h-1.6M3.4 8H1.8M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1M12.4 12.4l-1.1-1.1M4.7 4.7 3.6 3.6"/></svg>用户与权限</a>
  </nav>
  <div class="side-foot"><b>演示环境</b>数据取自本地工作副本</div>
</aside>

<header class="top">
  <div class="crumb"><span>工艺数据</span><span class="sep">/</span><b>审核中心</b></div>
  <div class="top-end">
    <span class="demo-flag">原型演示</span>
    <div class="user"><span class="avatar">陈</span>陈工 · 工艺员</div>
  </div>
</header>

<main class="main">
  <div class="head">
    <div>
      <h1>审核中心</h1>
      <p class="meta"><span>覆盖 <b>知识 · 规则 · 资源 · 特征算法</b></span><span>待处理 <b id="metaCount">210</b> 项</span><span>最长等待 <b>7 天</b></span></p>
    </div>
    <div class="actions">
      <button class="btn" data-act="help">审核规则说明</button>
      <button class="btn" data-act="refresh">刷新</button>
    </div>
  </div>

  <div class="stats" id="stats"></div>
  <div class="tabs" id="tabs"></div>
  <section id="view"></section>
</main>

<div class="mask" id="mask" data-act="close"></div>
<aside class="drawer" id="drawer" aria-hidden="true"></aside>
<div class="toast" id="toast"></div>

<script>
const DATA = /*__DATA__*/;
const KINDS = ['设备','刀具','工装夹具','量具'];
const GROUPS = ['全部','内径百分表','千分尺','专用量具','螺纹量具','卡尺','指示表','环规','三坐标'];

const S = {
  tab: 'all',
  kind: '量具',
  group: '全部',
  page: 1,
  size: 20,
  sel: new Set(),
  claims: {},
  rStatus: {},
  kStatus: {},
  kFilter: 'pending',
  drawer: null,
  opt: 'approve'
};

DATA.knowledge.forEach(k => { S.kStatus[k.id] = k.status; });

const resById = {};
KINDS.forEach(k => (DATA.resources[k] || []).forEach(r => { resById[r.id] = { ...r, kind: k }; }));

const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const rStat = id => S.rStatus[id] || 'pending';
const kStat = id => S.kStatus[id] || 'pending';
const pendingIn = kind => (DATA.resources[kind] || []).filter(r => rStat(r.id) === 'pending').length;
const pendingResources = () => KINDS.reduce((n, k) => n + pendingIn(k), 0);
const pendingKnowledge = () => DATA.knowledge.filter(k => kStat(k.id) === 'pending').length;
const total = () => pendingKnowledge() + pendingResources();

const kTag = st => st === 'pending' ? '<span class="tag o">待审核</span>'
  : st === 'approved' ? '<span class="tag g">已通过</span>' : '<span class="tag r">已退回</span>';
const rTag = st => st === 'pending' ? '<span class="tag o">待核</span>'
  : st === 'approved' ? '<span class="tag g">已核</span>' : '<span class="tag r">已退回</span>';

function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.classList.add('on');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('on'), 2200);
}

function renderStats() {
  document.getElementById('stats').innerHTML = [
    ['待审总数', total(), '项'],
    ['已认领分类', Object.keys(S.claims).length + ' / 4', ''],
    ['最长等待', '7', '天']
  ].map(([lb, v, u]) => `<div class="stat"><div class="lb">${lb}</div><div class="v">${v}${u ? `<small>${u}</small>` : ''}</div></div>`).join('');
  document.getElementById('metaCount').textContent = total();
  document.getElementById('navBadge').textContent = total();
}

function renderTabs() {
  const items = [['all', '全部', total()], ['knowledge', '知识', pendingKnowledge()],
    ['rules', '规则', 0], ['resources', '资源', pendingResources()], ['features', '特征算法', 0]];
  document.getElementById('tabs').innerHTML = items.map(([k, label, n]) =>
    `<button class="tab ${S.tab === k ? 'on' : ''}" data-act="tab" data-v="${k}">${label}<span class="c">${n}</span></button>`).join('');
}

function render() {
  renderStats();
  renderTabs();
  const view = document.getElementById('view');
  if (S.tab === 'all') view.innerHTML = viewAll();
  else if (S.tab === 'knowledge') view.innerHTML = viewKnowledge();
  else if (S.tab === 'resources') view.innerHTML = viewResources();
  else if (S.tab === 'rules') view.innerHTML = viewRules();
  else view.innerHTML = viewFeatures();
  bindRowClicks();
}

function viewAll() {
  const ks = DATA.knowledge.filter(k => kStat(k.id) === 'pending');
  const rows = ks.map(k => `<div class="rt-row clk" data-open="k" data-id="${k.id}">
    <span></span><span class="tag plain">知识</span>
    <div><div class="ttl">${esc(k.title)}</div><div class="sub2">${esc(k.id)} · ${k.conflicts && k.conflicts.length ? `与 ${k.conflicts.map(c => c.id).join('、')} 冲突` : '无冲突'}</div></div>
    <span class="mono">${esc(k.taskId || '—')}</span><span class="mono">${esc(k.wait || '—')}</span>
    ${kTag(kStat(k.id))}<button class="link" data-open="k" data-id="${k.id}">审核</button>
  </div>`).join('');

  const rs = KINDS.map(kind => {
    const n = pendingIn(kind);
    const claimed = S.claims[kind] ? '我认领' : '未认领';
    return `<div class="rt-row clk" data-act="gor" data-kind="${kind}">
      <span></span><span class="tag plain">资源</span>
      <div><div class="ttl">${kind}台账 <span class="mono" style="color:var(--subtle)">${(DATA.resources[kind] || []).length} 项</span></div>
      <div class="sub2">${n} 项待核 · ${claimed}</div></div>
      <span class="mono">${kind}</span><span class="mono">7 天</span>
      <span class="tag o" style="justify-self:start">待核 ${n}</span>
      <button class="link" data-act="gor" data-kind="${kind}">进入</button>
    </div>`;
  }).join('');

  return `<div class="panel">
    <div class="p-h"><div><h2>全部待处理<span class="sub">按阻断性与等待时长排序，资源按分类折叠</span></div>
      <div class="p-h-r"><span class="mono" style="color:var(--subtle);font-size:12.5px">共 ${total()} 项</span></div></div>
    <div class="rt">
      <div class="rt-row head"><span></span><span>类型</span><span>事项</span><span>分类 / 来源</span><span>等待</span><span>状态</span><span></span></div>
      ${rows}${rs}
    </div>
    <div class="rfoot" style="padding:10px 14px"><span>知识冲突需同时具备规则写权限才能通过；资源按分类认领后批量处理。</span></div>
  </div>`;
}

function viewKnowledge() {
  const all = DATA.knowledge;
  const list = all.filter(k => kStat(k.id) === S.kFilter);
  const counts = { pending: 0, approved: 0, rejected: 0 };
  all.forEach(k => counts[kStat(k.id)]++);
  const filters = [['pending', '待审核', counts.pending], ['approved', '已通过', counts.approved], ['rejected', '已退回', counts.rejected]];
  const rows = list.length ? list.map(k => `<div class="rt-row clk" data-open="k" data-id="${k.id}">
    <span></span><span class="tag plain">知识</span>
    <div><div class="ttl">${esc(k.title)}</div><div class="sub2">${esc(k.id)} · ${k.conflicts && k.conflicts.length ? `与 ${k.conflicts.map(c => c.id).join('、')} 冲突` : '无冲突'}</div></div>
    <span class="mono">${esc(k.scope || '—')}</span><span class="mono">${esc(k.wait || '—')}</span>
    ${kTag(kStat(k.id))}<button class="link" data-open="k" data-id="${k.id}">${kStat(k.id) === 'pending' ? '审核' : '查看'}</button>
  </div>`).join('') : `<div class="rt-empty">该状态下暂无条目</div>`;

  return `<div class="panel">
    <div class="p-h"><div><h2>共享知识<span class="sub">知识条目经场景沉淀后提交审核，通过后进入推理可检索范围</span></div>
      <div class="p-h-r">${filters.map(([v, l, n]) => `<button class="btn sm" data-act="kfilter" data-v="${v}" ${S.kFilter === v ? 'style="border-color:var(--b-bd);background:#f3f8ff;color:var(--primary-ink);font-weight:600"' : ''}>${l} ${n}</button>`).join('')}</div></div>
    <div class="rt">
      <div class="rt-row head"><span></span><span>类型</span><span>事项</span><span>范围</span><span>等待</span><span>状态</span><span></span></div>
      ${rows}
    </div>
    <div class="rfoot" style="padding:10px 14px"><span>审核人需具备 knowledge.review；有规则冲突时还需 rule.write。</span></div>
  </div>`;
}

function currentList() {
  const list = DATA.resources[S.kind] || [];
  return S.kind === '量具' && S.group !== '全部' ? list.filter(r => r.group === S.group) : list;
}

function viewResources() {
  const nav = KINDS.map(kind => {
    const n = pendingIn(kind);
    const mine = !!S.claims[kind];
    return `<button class="rnav-item ${S.kind === kind ? 'on' : ''}" data-act="kind" data-kind="${kind}">
      <span>${kind}${mine ? '<span class="my">我</span>' : ''}</span>
      <span class="n ${n === 0 ? 'ok' : ''}">${n === 0 ? '已核' : n}</span></button>`;
  }).join('');

  const list = currentList();
  const pages = Math.max(1, Math.ceil(list.length / S.size));
  if (S.page > pages) S.page = pages;
  const start = (S.page - 1) * S.size;
  const shown = list.slice(start, start + S.size);
  const claim = S.claims[S.kind];
  const selected = [...S.sel].filter(id => resById[id] && resById[id].kind === S.kind && list.some(r => r.id === id));

  const rows = shown.length ? shown.map(r => `<div class="mt">
    <input type="checkbox" data-act="sel" data-id="${r.id}" ${S.sel.has(r.id) ? 'checked' : ''} ${rStat(r.id) !== 'pending' ? 'disabled' : ''}>
    <div><div class="t">${esc(r.name)}</div><div class="s">${esc(r.spec || '—')} · ${esc(r.id)}</div></div>
    ${rTag(rStat(r.id))}
    <button class="link" data-open="r" data-id="${r.id}">${rStat(r.id) === 'pending' ? '核对' : '查看'}</button>
  </div>`).join('') : `<div class="rt-empty">该组暂无条目</div>`;

  const chips = S.kind === '量具' ? `<div class="chips">${GROUPS.map(g => {
    const n = g === '全部' ? (DATA.resources['量具'] || []).length : (DATA.resources['量具'] || []).filter(r => r.group === g).length;
    if (!n) return '';
    return `<button class="chip ${S.group === g ? 'on' : ''}" data-act="group" data-g="${g}">${g}<span class="c">${n}</span></button>`;
  }).join('')}</div>` : '';

  let pager = '';
  if (pages > 1) {
    const nums = [];
    for (let i = 1; i <= pages; i++) {
      if (i === 1 || i === pages || Math.abs(i - S.page) <= 1) nums.push(i);
      else if (nums[nums.length - 1] !== '...') nums.push('...');
    }
    pager = `<div class="pager"><button class="pg" data-act="page" data-v="${S.page - 1}" ${S.page === 1 ? 'disabled' : ''}>上一页</button>
      ${nums.map(n => n === '...' ? '<span style="color:var(--subtle);padding:0 2px">…</span>'
        : `<button class="pg ${n === S.page ? 'on' : ''}" data-act="page" data-v="${n}">${n}</button>`).join('')}
      <button class="pg" data-act="page" data-v="${S.page + 1}" ${S.page === pages ? 'disabled' : ''}>下一页</button></div>`;
  }

  const pendingHere = list.filter(r => rStat(r.id) === 'pending').length;
  const doneHere = list.length - pendingHere;
  const shownPending = shown.filter(r => rStat(r.id) === 'pending');
  const pageAllSelected = shownPending.length > 0 && shownPending.every(r => S.sel.has(r.id));

  return `<div class="panel">
    <div class="rside">
      <div class="rnav">
        <div class="rnav-t">按分类审核</div>
        ${nav}
        <div class="rnav-note">认领后他人只读，24h 自动释放。</div>
      </div>
      <div class="rbody">
        <div class="rbody-h">
          <div>
            <h3>${S.kind}台账</h3>
            <div class="m"><span>待核 <b>${pendingHere}</b></span><span>已核 <b>${doneHere}</b></span><span>${S.kind === '量具' && S.group !== '全部' ? S.group + '组 ' + list.length + ' 项' : '共 ' + list.length + ' 项'}</span></div>
          </div>
          <div class="act">
            ${claim ? `<span class="claim">我认领 · 24h 后释放</span><button class="btn sm" data-act="release">释放</button>`
      : `<span class="claim free">未认领</span><button class="btn sm" data-act="claim" ${pendingHere ? '' : 'disabled'}>认领本批</button>`}
            <button class="btn sm pri" id="batchBtn" data-act="batch" ${(!claim || !selected.length) ? 'disabled' : ''}>批量通过${selected.length ? ` ${selected.length}` : ''}</button>
          </div>
        </div>
        ${chips}
        <div class="mt head" style="margin-top:12px"><input type="checkbox" data-act="selall" ${pageAllSelected ? 'checked' : ''}><span>名称与规格</span><span>状态</span><span></span></div>
        ${rows}
        <div class="rfoot"><span id="selInfo">已选 ${selected.length} 项 · 批量通过需统一填写核对依据</span>${pager || `<span>共 ${list.length} 项</span>`}</div>
      </div>
    </div>
    <div class="note warn" style="margin:0;"><span class="ni">!</span><span>审核通过只代表规格数据核对无误，不会改变记录层级与实物可用状态；进入工艺交付仍需完成实物验证。</span></div>
  </div>`;
}

function viewRules() {
  const rows = DATA.rules.map(r => `<div class="rt-row">
    <span></span><span class="tag plain">规则</span>
    <div><div class="ttl">${esc(r.title)}</div><div class="sub2">${esc(r.id)} · ${esc(r.cat || '—')}</div></div>
    <span class="mono">${esc(r.at || '—')}</span><span class="mono">已校准</span>
    <span class="tag g">已通过</span><button class="link" data-act="help">查看</button>
  </div>`).join('');
  return `<div class="panel">
    <div class="p-h"><div><h2>规则条款<span class="sub">当前无待审条目，规则已在推理链路生效</span></div>
      <div class="p-h-r"><span class="tag g">213 条生效</span></div></div>
    <div class="note ok"><span class="ni">✓</span><span>154 条「来源状态 = 待审核」为导入遗留痕迹，已统一校准为「已通过」；生效判据统一使用审核状态，不再依赖来源状态。</span></div>
    <div class="rt" style="margin-top:12px">
      <div class="rt-row head"><span></span><span>类型</span><span>条款</span><span>更新时间</span><span>来源状态</span><span>审核状态</span><span></span></div>
      ${rows}
    </div>
    <div class="rfoot" style="padding:10px 14px"><span>最近审核记录（示例）。规则审核挂在规则库编辑流程，必须具备来源依据。</span></div>
  </div>`;
}

function viewFeatures() {
  const rows = DATA.features.map(f => `<div class="rt-row">
    <span></span><span class="tag plain">特征</span>
    <div><div class="ttl">${esc(f.name)}</div><div class="sub2">提交 ${esc(f.submit)} · 审核 ${esc(f.review)}</div></div>
    <span class="mono">${esc(f.at || '—')}</span><span class="mono">v${esc(f.version || '1')}</span>
    <span class="tag g">已通过</span><button class="link" data-act="help">查看</button>
  </div>`).join('');
  return `<div class="panel">
    <div class="p-h"><div><h2>特征算法<span class="sub">当前无待审草案，已通过版本用于解析链路</span></div>
      <div class="p-h-r"><span class="tag g">6 条已发布</span></div></div>
    <div class="note"><span class="ni">i</span><span>特征审核要求审核人不能等于提交人；自审会被接口直接拒绝，聚合页只做展示，不绕开该校验。</span></div>
    <div class="rt" style="margin-top:12px">
      <div class="rt-row head"><span></span><span>类型</span><span>算法</span><span>审核时间</span><span>版本</span><span>状态</span><span></span></div>
      ${rows}
    </div>
  </div>`;
}

function openDrawer(type, id, keepOpt) {
  S.drawer = { type, id };
  if (!keepOpt) { S.opt = 'approve'; S.ropt = 'approve'; }
  const d = document.getElementById('drawer');
  d.innerHTML = type === 'k' ? drawerKnowledge(id) : type === 'r' ? drawerResource(id) : drawerBatch();
  d.classList.add('on');
  d.setAttribute('aria-hidden', 'false');
  document.getElementById('mask').classList.add('on');
}

function closeDrawer() {
  const d = document.getElementById('drawer');
  d.classList.remove('on');
  d.setAttribute('aria-hidden', 'true');
  document.getElementById('mask').classList.remove('on');
  S.drawer = null;
}

function drawerKnowledge(id) {
  const k = DATA.knowledge.find(x => x.id === id);
  if (!k) return '';
  const st = kStat(id);
  const needRule = (k.conflicts || []).some(c => c.id.startsWith('R-'));
  const opts = [
    ['approve', (k.conflicts || []).length ? '通过并替代既有条款' : '通过并生效', needRule ? '需规则写权限（演示已假定具备）' : '', true],
    ['reject', '退回补充', '必须填写退回理由', true]
  ];
  return `<div class="dr-h"><div><h3>${esc(k.title)}</h3><div class="k">${esc(k.id)} · ${esc(k.scope || '')}${k.scene ? ' · ' + esc(k.scene) : ''} · 提交 ${esc(k.submittedBy || '—')}</div></div>
    <button class="dr-x" data-act="close" aria-label="关闭">×</button></div>
  <div class="dr-b">
    <div class="kv">
      <div><dt>申请范围</dt><dd>${esc(k.scope || '—')}${k.scene ? ' · ' + esc(k.scene) : ''}</dd></div>
      <div><dt>来源任务</dt><dd>${esc(k.taskId || '—')}</dd></div>
      <div><dt>触发节点</dt><dd>${esc(k.nodeKey || '—')}</dd></div>
      <div><dt>当前状态</dt><dd>${kTag(st)}</dd></div>
    </div>
    <div class="sec-t">知识内容</div>
    <div style="font-size:13px;line-height:1.75;border:1px solid var(--line);border-radius:7px;padding:11px 12px">${esc(k.content)}</div>
    ${k.similar ? `<div class="sec-t">相似知识</div><div style="font-size:12.5px;color:var(--muted);line-height:1.65">${esc(k.similar)}</div>` : ''}
    ${(k.conflicts || []).length ? `<div class="sec-t">冲突检测 · ${(k.conflicts).length} 项</div>
      <div class="conf"><b>通过后会与既有条款结论相反，必须确认替代关系</b><ul>
      ${k.conflicts.map(c => `<li><span class="h">${esc(c.id)} · ${esc(c.title)} · ${esc(c.type)}</span><div style="margin-top:2px">${esc(c.point)}</div></li>`).join('')}
      </ul></div>` : ''}
    ${st === 'pending' ? `<div class="sec-t">审核结论</div>
      <div class="opt">${opts.map(([v, label, hint, ok]) => `<label class="${S.opt === v ? 'on' : ''} ${ok === false ? 'disabled' : ''}" style="${ok === false ? 'opacity:.5;cursor:not-allowed' : ''}">
        <input type="radio" name="opt" value="${v}" ${S.opt === v ? 'checked' : ''} ${ok === false ? 'disabled' : ''} data-act="opt">${esc(label)}${hint ? `<small>${esc(hint)}</small>` : ''}</label>`).join('')}</div>
      <div class="sec-t">审核理由</div><textarea placeholder="退回时必填；通过时可说明判断依据"></textarea>`
      : `<div class="note ${st === 'approved' ? 'ok' : 'warn'}"><span class="ni">${st === 'approved' ? '✓' : '!'}</span><span>该条目已于 ${esc(k.auditAt || '—')} 由 ${esc(k.auditBy || '—')} 处理，结论为${st === 'approved' ? '通过' : '退回'}。</span></div>`}
  </div>
  <div class="dr-f">
    <button class="btn" data-act="close">关闭</button>
    ${st === 'pending' ? `<button class="btn pri" data-act="kdecide" data-ap="${(k.conflicts || []).length ? '通过并替代' : '通过并生效'}" data-rj="退回补充">${S.opt === 'approve' ? ((k.conflicts || []).length ? '通过并替代' : '通过并生效') : '退回补充'}</button>` : ''}
  </div>`;
}

function drawerResource(id) {
  const r = resById[id];
  if (!r) return '';
  const st = rStat(id);
  return `<div class="dr-h"><div><h3>${esc(r.name)}</h3><div class="k">${esc(r.id)} · ${esc(r.kind)}${r.group ? ' · ' + esc(r.group) : ''}</div></div>
    <button class="dr-x" data-act="close" aria-label="关闭">×</button></div>
  <div class="dr-b">
    <div class="kv">
      <div><dt>资源编号</dt><dd>${esc(r.id)}</dd></div>
      <div><dt>分类</dt><dd>${esc(r.kind)}${r.group ? ' · ' + esc(r.group) : ''}</dd></div>
      <div><dt>名称</dt><dd>${esc(r.name)}</dd></div>
      <div><dt>规格</dt><dd>${esc(r.spec || '—')}</dd></div>
      <div><dt>型号</dt><dd>${esc(r.model || '—')}</dd></div>
      <div><dt>记录层级</dt><dd>目录型号样本（model）</dd></div>
      <div><dt>实物可用</dt><dd>未声明（unknown）</dd></div>
      <div><dt>当前状态</dt><dd>${rTag(st)}</dd></div>
    </div>
    <div class="note warn" style="margin:14px 0 0"><span class="ni">!</span><span>本次操作只改变审核状态。记录层级仍为 model、实物可用仍为 unknown，不满足工艺交付条件。</span></div>
    ${st === 'pending' ? `<div class="sec-t">核对结论</div>
      <div class="opt">
        <label class="on"><input type="radio" name="ropt" value="approve" data-act="ropt" checked>通过核对<small>规格与来源引用一致，数据可用于检索与选型参考</small></label>
        <label><input type="radio" name="ropt" value="hold" data-act="ropt">标记异常并挂起<small>不影响同批次其余条目通过</small></label>
        <label><input type="radio" name="ropt" value="reject" data-act="ropt">退回<small>需说明问题，退回后不计入本批</small></label>
      </div>
      <div class="sec-t">核对依据</div><textarea placeholder="例如：与量具规格台账原表第 12 行复核一致"></textarea>`
      : `<div class="note ok" style="margin-top:14px"><span class="ni">✓</span><span>该条目已完成核对。</span></div>`}
  </div>
  <div class="dr-f"><button class="btn" data-act="close">关闭</button>
    ${st === 'pending' ? '<button class="btn pri" data-act="rdecide">提交核对结果</button>' : ''}</div>`;
}

function drawerBatch() {
  const ids = [...S.sel].filter(id => resById[id] && resById[id].kind === S.kind);
  return `<div class="dr-h"><div><h3>批量通过 · ${S.kind}</h3><div class="k">已选 ${ids.length} 项，仅对待核条目生效</div></div>
    <button class="dr-x" data-act="close" aria-label="关闭">×</button></div>
  <div class="dr-b">
    <div class="kv">${ids.slice(0, 8).map(id => `<div><dt>${esc(resById[id].kind)}</dt><dd>${esc(resById[id].name)} · ${esc(id)}</dd></div>`).join('')}
      ${ids.length > 8 ? `<div><dt>其余</dt><dd>还有 ${ids.length - 8} 项</dd></div>` : ''}</div>
    <div class="note warn" style="margin:14px 0 0"><span class="ni">!</span><span>批量通过不会改变记录层级与实物可用状态，也不会跳过各域既有校验。</span></div>
    <div class="sec-t">统一核对依据</div>
    <textarea placeholder="必填。例如：按《量具规格台账》原表逐项核对，规格与检定周期一致"></textarea>
  </div>
  <div class="dr-f"><button class="btn" data-act="close">取消</button><button class="btn pri" data-act="bconfirm">确认通过 ${ids.length} 项</button></div>`;
}

function bindRowClicks() {
  document.querySelectorAll('[data-open]').forEach(el => {
    el.addEventListener('click', e => {
      e.stopPropagation();
      openDrawer(el.dataset.open, el.dataset.id);
    });
  });
}

function updateSelUI() {
  const btn = document.getElementById('batchBtn');
  const info = document.getElementById('selInfo');
  if (info) info.textContent = `已选 ${S.sel.size} 项 · 批量通过需统一填写核对依据`;
  if (btn) {
    btn.disabled = !S.claims[S.kind] || S.sel.size === 0;
    btn.textContent = `批量通过${S.sel.size ? ' ' + S.sel.size : ''}`;
  }
}

document.addEventListener('click', e => {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  const act = t.dataset.act;
  if (act === 'tab') { S.tab = t.dataset.v; S.page = 1; S.sel.clear(); render(); }
  else if (act === 'kfilter') { S.kFilter = t.dataset.v; render(); }
  else if (act === 'kind') { S.kind = t.dataset.kind; S.group = '全部'; S.page = 1; S.sel.clear(); render(); }
  else if (act === 'group') { S.group = t.dataset.g; S.page = 1; S.sel.clear(); render(); }
  else if (act === 'page') { S.page = Number(t.dataset.v); render(); }
  else if (act === 'gor') { S.tab = 'resources'; S.kind = t.dataset.kind; S.group = '全部'; S.page = 1; S.sel.clear(); render(); }
  else if (act === 'claim') { S.claims[S.kind] = true; toast(S.kind + ' 已认领，24 小时后自动释放'); render(); }
  else if (act === 'release') { delete S.claims[S.kind]; S.sel.clear(); toast('已释放认领'); render(); }
  else if (act === 'sel') {
    if (t.checked) S.sel.add(t.dataset.id); else S.sel.delete(t.dataset.id);
    updateSelUI();
  }
  else if (act === 'selall') {
    const start = (S.page - 1) * S.size;
    currentList().slice(start, start + S.size).forEach(r => {
      if (rStat(r.id) !== 'pending') return;
      if (t.checked) S.sel.add(r.id); else S.sel.delete(r.id);
    });
    render();
  }
  else if (act === 'batch') { if (S.sel.size) openDrawer('b'); }
  else if (act === 'bconfirm') {
    const reason = document.querySelector('.dr-b textarea');
    if (!(reason && reason.value.trim())) { toast('请填写统一核对依据'); if (reason) reason.focus(); return; }
    const ids = [...S.sel].filter(id => resById[id] && resById[id].kind === S.kind);
    ids.forEach(id => { if (rStat(id) === 'pending') S.rStatus[id] = 'approved'; });
    S.sel.clear(); closeDrawer(); render();
    toast(`已通过 ${ids.length} 项，仅更新审核状态`);
  }
  else if (act === 'opt') {
    S.opt = t.value;
    document.querySelectorAll('.opt label').forEach(l => {
      const i = l.querySelector('input');
      if (i) l.classList.toggle('on', i.value === S.opt);
    });
    const b = document.querySelector('[data-act="kdecide"]');
    if (b) b.textContent = S.opt === 'approve' ? b.dataset.ap : b.dataset.rj;
  }
  else if (act === 'kdecide') {
    const id = S.drawer.id;
    const reason = document.querySelector('.dr-b textarea');
    if (S.opt === 'reject' && !(reason && reason.value.trim())) {
      toast('退回必须填写理由');
      if (reason) reason.focus();
      return;
    }
    S.kStatus[id] = S.opt === 'approve' ? 'approved' : 'rejected';
    closeDrawer(); render();
    toast(S.opt === 'approve' ? '审核通过，已进入推理检索范围' : '已退回补充');
  }
  else if (act === 'ropt') {
    S.ropt = t.value;
    document.querySelectorAll('.opt label').forEach(l => {
      const i = l.querySelector('input');
      if (i) l.classList.toggle('on', i.value === S.ropt);
    });
  }
  else if (act === 'rdecide') {
    const id = S.drawer.id, kind = resById[id].kind;
    S.rStatus[id] = S.ropt === 'reject' ? 'rejected' : S.ropt === 'hold' ? 'pending' : 'approved';
    S.sel.delete(id);
    closeDrawer(); render();
    toast(S.ropt === 'hold' ? '已标记异常并挂起' : S.ropt === 'reject' ? '已退回' : `${kind}条目核对完成`);
  }
  else if (act === 'close') closeDrawer();
  else if (act === 'refresh') { render(); toast('已刷新'); }
  else if (act === 'help') {
    toast('审核中心只做聚合展示，各域校验由原接口把关');
  }
});

document.addEventListener('keydown', e => { if (e.key === 'Escape') closeDrawer(); });

render();
</script>
</body>
</html>
