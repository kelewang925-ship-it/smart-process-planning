const KINDS = { PROCESS_REASONING: '工艺推理', CATALOG_INTAKE: '智能录入' };
const ENVIRONMENTS = { dev: '开发', test: '测试', prod: '生产' };
const CATALOGS = { knowledge: '知识库', rules: '规则库', resources: '工艺资源库' };

export default async function renderAgentSettings({ main, db, ui, role }) {
  const { esc, tag, title, panel, table, button, link, open, field, notify, id } = ui;
  const back = link('返回系统管理', './settings.html', 'default');
  if (role !== 'maintainer') {
    main.innerHTML = title('智能体配置', '', back)
      + panel('', '<p class="notice">此页面需要维护权限。请在顶栏切换为维护人员体验。</p>');
    return;
  }

  const { agent_configs: agents, agent_intake_bindings: bindings, connections } = await db.read(
    'agent_configs', 'agent_intake_bindings', 'connections',
  );
  const binding = bindings[0];
  const connectionsById = Object.fromEntries(connections.filter(item => item.kind === 'AI').map(item => [item.id, item.name]));
  const options = (choices, selected) => Object.entries(choices).map(([value, label]) =>
    `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(label)}</option>`).join('');
  const text = (label, name, value) => field(label, `<input name="${name}" required value="${esc(value)}">`);
  const select = (label, name, choices, value) =>
    field(label, `<select name="${name}">${options(choices, value)}</select>`);

  function render() {
    const agentRows = agents.map(agent => [
      esc(agent.name), esc(KINDS[agent.kind]), esc(ENVIRONMENTS[agent.environment]),
      esc(connectionsById[agent.connectionId]), esc(agent.definitionId), esc(agent.version),
      tag(agent.enabled ? '启用' : '停用', agent.enabled ? 'green' : 'neutral'),
      button('编辑', 'edit-agent', 'link', agent.id),
    ]);
    const intakeAgent = agents.find(agent => agent.id === binding.agentConfigId);
    main.innerHTML = title('智能体配置', '演示配置保存在当前标签页。', back)
      + panel('智能体定义',
        table(['名称', '业务类型', '运行环境', '平台连接', '定义 ID', '配置版本', '状态', '操作'], agentRows),
        button('新建智能体配置', 'create-agent', 'primary'))
      + panel('智能录入绑定', table(['录入智能体', '可接入业务库'], [[
        esc(intakeAgent?.name ?? '未绑定'), esc(binding.catalogs.map(key => CATALOGS[key]).join('、') || '—'),
      ]]), button('配置智能录入', 'edit-intake'));
  }

  function editAgent(agent) {
    open(agent ? '编辑智能体配置' : '新建智能体配置',
      text('名称', 'name', agent?.name)
      + select('业务类型', 'kind', KINDS, agent?.kind)
      + select('运行环境', 'environment', ENVIRONMENTS, agent?.environment)
      + select('智能体平台连接', 'connectionId', connectionsById, agent?.connectionId)
      + text('上游智能体定义 ID（definitionId）', 'definitionId', agent?.definitionId)
      + text('配置版本', 'version', agent?.version ?? '1')
      + select('启用状态', 'status', { disabled: '停用', enabled: '启用' }, agent?.enabled ? 'enabled' : 'disabled'), {
        submitLabel: '保存',
        onSubmit(form) {
          const { status, ...values } = Object.fromEntries([...form].map(([key, value]) => [key, value.trim()]));
          if (!values.name || !values.definitionId || !values.version || !values.connectionId) {
            throw new Error('请填写名称、平台连接、定义 ID 和版本。');
          }
          const enabled = status === 'enabled';
          if (agent && agent.id === binding.agentConfigId && (!enabled || values.kind !== 'CATALOG_INTAKE')) {
            throw new Error('请先解除智能录入绑定。');
          }
          if (agent) Object.assign(agent, values, { enabled });
          else agents.unshift({ ...values, id: id('AG'), enabled });
          db.save('agent_configs', agents);
          render();
          notify('智能体配置已保存。');
        },
      });
  }

  function editIntake() {
    const available = Object.fromEntries(agents.filter(agent => agent.enabled && agent.kind === 'CATALOG_INTAKE')
      .map(agent => [agent.id, `${agent.name} · ${agent.version}`]));
    open('配置智能录入', select('录入智能体', 'agentConfigId', { '': '解除绑定', ...available }, binding.agentConfigId ?? '')
      + '<fieldset><legend>可接入业务库</legend>'
      + Object.entries(CATALOGS).map(([key, label]) =>
        `<label><input type="checkbox" name="catalogs" value="${key}"${binding.catalogs.includes(key) ? ' checked' : ''}> ${label}</label>`).join(' ')
      + '</fieldset>', {
        submitLabel: '保存',
        onSubmit(form) {
          const agentConfigId = form.get('agentConfigId') || null;
          const catalogs = agentConfigId ? form.getAll('catalogs') : [];
          if (agentConfigId && !catalogs.length) throw new Error('至少选择一个业务库。');
          Object.assign(binding, { agentConfigId, catalogs });
          db.save('agent_intake_bindings', bindings);
          render();
          notify('智能录入绑定已保存。');
        },
      });
  }

  main.onclick = event => {
    const control = event.target.closest('button[data-action]');
    if (!control) return;
    if (control.dataset.action === 'create-agent') editAgent();
    if (control.dataset.action === 'edit-agent') editAgent(agents.find(agent => agent.id === control.dataset.value));
    if (control.dataset.action === 'edit-intake') editIntake();
  };
  render();
}
