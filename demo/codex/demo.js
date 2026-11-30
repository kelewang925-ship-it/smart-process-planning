
const pages = [
  ['tasks', '智能工艺任务', '工艺编制', '▤'],
  ['workflows', '工作流管理', '工艺编制', '⌘'],
  ['knowledge', '知识库', '工艺数据', '▥'],
  ['knowledge-reviews', '知识审核', '工艺数据', '✓'],
  ['rules', '规则库', '工艺数据', '≡'],
  ['resources', '工艺资源库', '工艺数据', '◇'],
  ['tools', '工具管理', '系统配置', '⚒'],
  ['skills', '技能管理', '系统配置', '✦'],
  ['scenes', '工艺场景', '系统配置', '◈'],
  ['settings', '系统管理', '系统配置', '⚙'],
];
const detailPages = {
  'task-detail': ['tasks', '工艺编制工作台'],
  'workflow-editor': ['workflows', '工作流编排'],
  'agent-settings': ['settings', '智能体配置'],
};
const statusLabels = {
  QUEUED: ['排队中', 'neutral'],
  RUNNING: ['运行中', 'blue'],
  WAITING: ['等待处理', 'orange'],
  WAITING_INPUT: ['等待补录', 'orange'],
  WAITING_ROUTE_REVIEW: ['路线待复核', 'orange'],
  WAITING_FINAL_CONFIRMATION: ['待最终确认', 'blue'],
  FAILED: ['失败', 'red'],
  COMPLETED: ['已完成', 'green'],
  SUCCEEDED: ['已成功', 'green'],
  PENDING: ['待审核', 'orange'],
  APPROVED: ['已通过', 'green'],
  REJECTED: ['已退回', 'red'],
  DRAFT: ['草稿', 'neutral'],
  PUBLISHED: ['已发布', 'green'],
  AVAILABLE: ['可用', 'green'],
  INACTIVE: ['停用', 'neutral'],
  OPEN: ['待处理', 'orange'],
  RESOLVED: ['已处理', 'green'],
  CONFIRMED: ['已确认', 'green'],
  PROPOSED: ['候选', 'blue'],
  SENT: ['已发送', 'green'],
  SENDING: ['发送中', 'blue'],
  NOT_SENT: ['未发送', 'neutral'],
  UNKNOWN: ['待核对', 'orange'],
};
const prefix = 'smart-process-demo:';
const main = document.querySelector('#main');
const dialog = document.querySelector('#dialog');
const query = new URLSearchParams(location.search);
const page = document.body.dataset.page;
const tables = new Map();
let feedbackTimer;

const esc = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);
const tag = (text, tone = 'neutral') => `<span class="tag ${esc(tone)}">${esc(text)}</span>`;
const status = code => tag(...(statusLabels[code] ?? [code ?? '—', 'neutral']));
const button = (text, action, variant = 'default', value = '') =>
  `<button type="button" class="btn ${esc(variant)}" data-action="${esc(action)}" data-value="${esc(value)}">${esc(text)}</button>`;
const link = (text, href, variant = 'link') =>
  `<a class="btn ${esc(variant)}" href="${esc(href)}">${esc(text)}</a>`;
const title = (name, description = '', actions = '') =>
  `<div class="heading"><div><h1>${esc(name)}</h1>${description ? `<p>${esc(description)}</p>` : ''}</div><div class="toolbar">${actions}</div></div>`;
const panel = (name, content, actions = '') =>
  `<section class="panel">${name ? `<header class="panel-header"><h2>${esc(name)}</h2><div class="toolbar">${actions}</div></header>` : ''}<div class="panel-body">${content}</div></section>`;
function table(heads, rows, empty = '暂无记录') {
  const headings = heads.map(head => `<th scope="col">${esc(head)}</th>`).join('');
  const cells = rows.map(row => `<tr>${row.map(cell => `<td>${cell ?? ''}</td>`).join('')}</tr>`).join('');
  return `<div class="table-scroll"><table><thead><tr>${headings}</tr></thead><tbody>
    ${cells || `<tr><td class="empty" colspan="${heads.length}">${esc(empty)}</td></tr>`}
  </tbody></table></div>`;
}
const field = (label, input) => `<label class="field"><span>${esc(label)}</span>${input}</label>`;
const dateFormatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
function date(value) {
  const time = Date.parse(value);
  return Number.isNaN(time) ? '—' : dateFormatter.format(time);
}
const id = prefix => `${prefix}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

function notify(message) {
  const feedback = document.querySelector('#feedback');
  feedback.textContent = message;
  feedback.hidden = false;
  clearTimeout(feedbackTimer);
  feedbackTimer = setTimeout(() => { feedback.hidden = true; }, 4500);
}

function open(heading, body, { submitLabel, onSubmit, drawer = false } = {}) {
  const wasOpen = dialog.open;
  const returnFocus = wasOpen ? null : document.activeElement;
  dialog.classList.toggle('drawer', drawer);
  dialog.setAttribute('aria-labelledby', 'dialog-title');
  dialog.innerHTML = `<form>
    <header class="dialog-header"><h2 id="dialog-title">${esc(heading)}</h2>
      <button class="btn link" type="button" data-close aria-label="关闭">关闭</button></header>
    <div class="dialog-body">${body}<p class="notice error dialog-error" role="alert" hidden></p></div>
    <footer class="dialog-footer"><button class="btn" type="button" data-close>${onSubmit ? '取消' : '关闭'}</button>
      ${onSubmit ? `<button class="btn primary" type="submit">${esc(submitLabel || '确认')}</button>` : ''}</footer>
  </form>`;
  const form = dialog.querySelector('form');
  form.querySelectorAll('[data-close]').forEach(control => {
    control.onclick = () => dialog.close();
  });
  form.onsubmit = async event => {
    event.preventDefault();
    if (!onSubmit) return;
    const submit = form.querySelector('[type="submit"]');
    if (submit.disabled) return;
    submit.disabled = true;
    const error = form.querySelector('.dialog-error');
    error.hidden = true;
    try {
      const result = await onSubmit(new FormData(form));
      if (result !== false && form.isConnected && dialog.open) dialog.close();
    } catch (failure) {
      error.textContent = failure.message || '操作未完成，请重试。';
      error.hidden = false;
    } finally {
      submit.disabled = false;
    }
  };
  if (!wasOpen) {
    dialog.showModal();
    dialog.addEventListener('close', () => {
      if (returnFocus?.isConnected) returnFocus.focus();
    }, { once: true });
  } else {
    form.querySelector('input, select, textarea, button')?.focus();
  }
  return dialog;
}

async function load(name) {
  if (tables.has(name)) return tables.get(name);
  const saved = sessionStorage.getItem(prefix + name);
  const pending = saved
    ? Promise.resolve().then(() => JSON.parse(saved))
    : fetch(`./data/${encodeURIComponent(name)}.json`).then(response => {
      if (!response.ok) throw new Error(`无法读取 ${name}.json（HTTP ${response.status}）`);
      return response.json();
    });
  tables.set(name, pending);
  return pending;
}

const db = {
  async read(...names) {
    const rows = await Promise.all(names.map(load));
    return Object.fromEntries(names.map((name, index) => [name, structuredClone(rows[index])]));
  },
  save(name, rows) {
    if (!Array.isArray(rows)) throw new Error('数据表必须是记录数组。');
    sessionStorage.setItem(prefix + name, JSON.stringify(rows));
    tables.set(name, Promise.resolve(structuredClone(rows)));
  },
};
const ui = { esc, title, panel, table, tag, button, link, field, open, notify, date, id, status };

function renderShell(roles, user) {
  const [active, detail] = detailPages[page] ?? [page, null];
  const section = pages.find(([key]) => key === active);
  const groups = [...new Set(pages.map(entry => entry[2]))];
  document.querySelector('#sidebar').innerHTML = `<a class="brand" href="./tasks.html">
    <span class="brand-symbol" aria-hidden="true">工</span><span class="brand-name">智能工艺系统</span></a>
    <nav class="navigation" aria-label="主导航">${groups.map(group => `<div class="nav-group">
      <div class="nav-label">${group}</div>${pages.filter(entry => entry[2] === group).map(([key, label, , symbol]) =>
        `<a class="nav-entry" href="./${key}.html" title="${label}" aria-label="${label}" ${key === active ? 'aria-current="page"' : ''}>
          <span class="nav-symbol" aria-hidden="true">${symbol}</span><span class="nav-name">${label}</span></a>`).join('')}
    </div>`).join('')}</nav>`;
  const topbar = document.querySelector('#topbar');
  topbar.innerHTML = `<div class="crumb">${section[2]} / ${detail ? `<a href="./${active}.html">${section[1]}</a> / ` : ''}<strong>${detail || section[1]}</strong></div>
    <div class="toolbar">${tag('演示数据')}
      <label class="role-label"><span>当前角色</span><select id="demo-role">
        ${roles.map(role => `<option value="${esc(role.id)}" ${role.id === user.roleId ? 'selected' : ''}>${esc(role.name)}</option>`).join('')}
      </select></label>${button('重置演示', 'reset', 'link')}</div>`;
  topbar.querySelector('#demo-role').onchange = event => {
    sessionStorage.setItem(prefix + 'role', event.target.value);
    location.reload();
  };
  topbar.querySelector('[data-action="reset"]').onclick = () => {
    open('重置演示记录', '<p>清除本标签页本次演示修改，恢复初始 JSON 样表。</p>', {
      submitLabel: '确认重置',
      onSubmit() {
        Object.keys(sessionStorage).filter(key => key.startsWith(prefix))
          .forEach(key => sessionStorage.removeItem(key));
        location.reload();
      },
    });
  };
}

async function start() {
  try {
    const { roles, users } = await db.read('roles', 'users');
    const role = sessionStorage.getItem(prefix + 'role') || 'planner';
    const user = users.find(entry => entry.roleId === role) ?? users[0];
    renderShell(roles, user);
    const renderPage = (await import(`./pages/${page}.js`)).default;
    await renderPage({ main, db, ui, user, role: user.roleId, query });
  } catch (error) {
    main.innerHTML = title('页面加载失败') + panel('演示数据', `<p class="notice error">${esc(error.message)}</p>${button('重试', 'retry')}`);
    main.querySelector('[data-action="retry"]').onclick = () => location.reload();
  }
}

start();

