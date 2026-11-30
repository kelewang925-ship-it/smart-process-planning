
const ROUTE_OUTPUT = ['基准加工', '精加工定位面'];
const INSPECTION = '依据样件技术文件核对关联特征';
const ACTIVE_STATUSES = {
  features: 'WAITING_INPUT',
  routeProposal: 'RUNNING',
  routeReview: 'WAITING_ROUTE_REVIEW',
  operations: 'WAITING_INPUT',
  parametersAndInspection: 'WAITING_INPUT',
  finalReview: 'WAITING_FINAL_CONFIRMATION',
};

export default async function taskDetail({ main, db, ui, user, role, query }) {
  const { esc, title, panel, table, field, button, link, open, notify, date, status, tag, id } = ui;
  const data = await db.read(
    'tasks', 'scenes', 'part_types', 'workflow_versions', 'workflow_nodes', 'files', 'node_runs',
    'features', 'human_actions', 'route_revisions', 'operations', 'resources', 'rules',
    'process_snapshots', 'integration_deliveries', 'task_chat_messages',
  );
  const task = data.tasks.find(row => row.id === query.get('id') &&
    (role === 'maintainer' || row.createdBy === user.id));
  if (!task) {
    main.innerHTML = title('工艺编制工作台') +
      panel('任务无法打开', `<div class="empty">请从任务列表打开可访问的任务。${link('返回任务列表', 'tasks.html')}</div>`);
    return;
  }

  const nodes = data.workflow_nodes.filter(node => node.workflowVersionId === task.workflowVersionId)
    .sort((a, b) => a.position - b.position);
  if (!nodes.length) {
    main.innerHTML = title('工艺编制工作台') + panel('工作流不可用', '<div class="empty">该任务没有可显示的节点。</div>');
    return;
  }
  let selectedKey = task.currentNodeKey;
  let conversation = 'TASK';
  const get = (name, key) => data[name].find(row => row.id === key);
  const completed = () => task.status === 'COMPLETED';
  const canEdit = () => role === 'planner' && task.createdBy === user.id && !completed();
  const save = name => db.save(name, data[name]);
  const rowsForTask = name => data[name].filter(row => row.taskId === task.id);
  const runFor = key => rowsForTask('node_runs').filter(run => run.nodeKey === key && run.runEpoch === task.runEpoch)
    .sort((a, b) => b.attempt - a.attempt)[0];
  const actionsFor = key => {
    const run = runFor(key);
    return run ? data.human_actions.filter(action => action.runId === run.id) : [];
  };
  const activeNode = () => nodes.find(node => node.nodeKey === task.currentNodeKey);
  const viewedNode = () => nodes.find(node => node.nodeKey === selectedKey) ?? activeNode() ?? nodes[0];
  const editableNode = () => selectedKey === task.currentNodeKey && canEdit();
  const sortedRoutes = () => rowsForTask('route_revisions').sort((a, b) => b.revisionNo - a.revisionNo);
  const routeWithStatus = value => sortedRoutes().find(row => row.status === value);
  const operations = () => {
    const routeId = routeWithStatus('CONFIRMED')?.id;
    return rowsForTask('operations').filter(row => row.routeRevisionId === routeId)
      .sort((a, b) => a.sequence - b.sequence);
  };
  const snapshot = () => rowsForTask('process_snapshots')[0];
  const deliveries = () => data.integration_deliveries.filter(row => row.snapshotId === snapshot()?.id)
    .sort((a, b) => b.attempt - a.attempt);
  const now = () => new Date().toISOString();

  function saveTask() {
    task.revision += 1;
    task.updatedAt = now();
    save('tasks');
  }

  function generateRoute() {
    if (sortedRoutes().length) return;
    const operationNames = [...ROUTE_OUTPUT];
    if (task.sceneId === 'SC-02') operationNames.push('独立检验');
    data.route_revisions.push({
      id: id('RR'), taskId: task.id, revisionNo: 1, status: 'PROPOSED', operationNames,
      reason: '演示按零件特征和装配场景形成候选路线',
    });
    save('route_revisions');
  }

  function generateOperations() {
    const route = routeWithStatus('CONFIRMED');
    if (!route || operations().length) return;
    route.operationNames.forEach((name, index) => {
      const paired = data.resources.find(row => row.kind === (name === '独立检验' ? '量具' : '设备'));
      data.operations.push({
        id: id('OP'), taskId: task.id, routeRevisionId: route.id, sequence: (index + 1) * 10,
        name, steps: [`核对「${name}」的示例要求`], resourceIds: paired ? [paired.id] : [], inspectionItems: [INSPECTION],
      });
    });
    save('operations');
  }

  function advance() {
    const current = activeNode();
    const transition = current.transitions.find(item => !item.condition) ?? current.transitions[0];
    const next = nodes.find(node => node.nodeKey === transition?.toNodeKey);
    if (!next) {
      notify('当前节点没有配置后续节点');
      return;
    }
    const currentRun = runFor(current.nodeKey);
    if (currentRun) currentRun.status = 'SUCCEEDED';
    const nextRun = {
      id: id('RUN'), taskId: task.id, nodeKey: next.nodeKey, runEpoch: task.runEpoch,
      attempt: (runFor(next.nodeKey)?.attempt ?? 0) + 1, status: 'WAITING',
    };
    data.node_runs.push(nextRun);
    save('node_runs');
    if (next.viewKey === 'routeProposal' || next.viewKey === 'routeReview') generateRoute();
    if (next.viewKey === 'operations') generateOperations();
    if (next.viewKey === 'parametersAndInspection') {
      data.human_actions.push({
        id: id('HA'), runId: nextRun.id, kind: 'CHOOSE_SUGGESTION', objectRef: operations()[0]?.id ?? task.id,
        label: '参数与检验核对记录', required: true, status: 'OPEN',
      });
      save('human_actions');
    }
    task.status = ACTIVE_STATUSES[next.viewKey] ?? 'RUNNING';
    task.currentNodeKey = next.nodeKey;
    selectedKey = next.nodeKey;
    saveTask();
    render();
  }

  function facts() {
    const version = get('workflow_versions', task.workflowVersionId);
    const scene = get('scenes', task.sceneId);
    const file = get('files', task.fileId);
    const fields = [
      ['任务编号', task.id], ['装配场景', scene?.name], ['工作流版本', version?.version],
      ['解析文件', file?.name], ['最近更新', date(task.updatedAt)],
    ];
    return `<dl class="summary">${fields.map(([name, value]) =>
      `<div><dt class="muted">${name}</dt><dd>${esc(value ?? '—')}</dd></div>`).join('')}</dl>`;
  }

  function steps() {
    return `<nav class="flow" aria-label="工作流节点">${nodes.map((node, index) => {
      const run = runFor(node.nodeKey);
      const current = task.currentNodeKey === node.nodeKey && !completed();
      const active = viewedNode().nodeKey === node.nodeKey;
      const available = current || Boolean(run);
      const label = current ? '当前节点' : run?.status === 'SUCCEEDED' ? '已完成' : available ? '已运行' : '未开始';
      return `<button type="button" class="step ${active ? 'active' : ''}" data-action="view-node"
        data-value="${esc(node.nodeKey)}" ${active ? 'aria-current="step"' : ''} ${available ? '' : 'disabled'}>
        <span class="step-number">${index + 1}</span><span><strong>${esc(node.name)}</strong><small>${label}</small></span>
      </button>`;
    }).join('')}</nav>`;
  }

  function pending(node) {
    const all = actionsFor(node.nodeKey);
    if (!all.length) return '';
    const rows = all.map(action => {
      const object = get('features', action.objectRef) ?? get('operations', action.objectRef);
      return [esc(action.label), esc(object?.name ?? action.objectRef), status(action.status), esc(action.value ?? '—')];
    });
    const buttonHtml = editableNode() && all.some(action => action.status === 'OPEN') ?
      button('处理本轮待办', 'resolve-actions', 'primary') : '';
    return panel('人工待办', table(['待办事项', '影响对象', '处理状态', '处理结果'], rows), buttonHtml);
  }

  function featureView() {
    const rows = rowsForTask('features').map(item => [
      esc(item.id), esc(item.name), esc(item.type), `<code>${esc(item.sourcePath)}</code>`,
    ]);
    return panel('识别到的特征', table(['特征编号', '特征', '类型', '解析字段'], rows, '提交本轮补录后显示模拟特征'));
  }

  function routeView(viewKey) {
    const previous = routeWithStatus('CONFIRMED');
    const candidate = routeWithStatus('PROPOSED');
    const summary = (heading, route) => `<section class="notice"><strong>${heading}</strong>
      ${route ? `<ol>${route.operationNames.map(name => `<li>${esc(name)}</li>`).join('')}</ol>` :
      '<p class="muted">暂无记录</p>'}</section>`;
    const showCompare = viewKey === 'routeReview' && previous && candidate;
    const body = showCompare ?
      `<div class="split">${summary('原确认路线', previous)}${summary('变更建议', candidate)}</div>` :
      summary(candidate ? '候选工序' : '已确认工序', candidate ?? previous);
    const text = candidate?.reason ? `<p class="muted">${esc(candidate.reason)}</p>` : '';
    let action = '';
    if (editableNode() && viewKey === 'routeProposal' && candidate) action = button('进入路线确认', 'advance', 'primary');
    if (editableNode() && viewKey === 'routeReview' && candidate) action = button('确认路线', 'confirm-route', 'primary');
    return panel(showCompare ? '路线复核' : '工艺路线', `${body}${text}`, action);
  }

  function operationView(viewKey) {
    const rows = operations().map(operation => [
      esc(operation.sequence), esc(operation.name), esc(operation.steps.join('；')),
      esc(operation.resourceIds.map(key => get('resources', key)?.code ?? key).join('、')),
      esc(operation.inspectionItems.join('；')),
      ...(editableNode() ? [button('编辑', 'edit-operation', 'link', operation.id)] : []),
    ]);
    const headings = ['工序号', '工序', '工步', '资源', '检验项目', ...(editableNode() ? ['操作'] : [])];
    const canAdvance = editableNode() && actionsFor(selectedKey).every(item => item.status !== 'OPEN') && rows.length;
    const label = viewKey === 'operations' ? '进入参数与检验' : '进入最终确认';
    return panel(viewKey === 'operations' ? '工序与工步' : '参数与检验', table(headings, rows),
      canAdvance ? button(label, 'advance', 'primary') : '');
  }

  function finalView() {
    const frozen = snapshot();
    const delivery = deliveries()[0];
    const displayed = frozen ? frozen.operationIds.map(key => get('operations', key)).filter(Boolean) : operations();
    const rows = displayed.map(item => [esc(item.sequence), esc(item.name), esc(item.steps.join('；')),
      esc(item.inspectionItems.join('；'))]);
    const state = completed() ? `<div class="notice">工艺已锁定为只读快照。编号 ${esc(frozen?.id ?? '—')}</div>` : '';
    const deliveryState = completed() ? panel('发送到现有工艺系统', `
      ${delivery ? `<p>${status(delivery.status)} ${esc(delivery.receiptNo ?? delivery.error ?? '')}</p>` :
        '<p class="muted">工艺尚未发送。</p>'}`,
    role === 'planner' && task.createdBy === user.id && frozen && delivery?.status !== 'SENT' ?
      button(delivery ? '重试发送' : '发送到工艺系统', 'send-process', 'primary') : '') : '';
    return panel('最终工艺', state + table(['工序号', '工序', '工步', '检验项目'], rows),
      editableNode() && rows.length ? button('确认并锁定工艺', 'finalize', 'primary') : '') + deliveryState;
  }

  function chat() {
    const key = conversation === 'NODE' ? viewedNode().nodeKey : null;
    const messages = rowsForTask('task_chat_messages').filter(row => row.nodeKey === key);
    const rows = messages.map(message => `<div class="notice"><strong>${message.sender === 'USER' ? '工艺员' : '智能体'}</strong>
      <div>${esc(message.content)}</div></div>`).join('');
    const choices = [
      ['TASK', '整个任务'], ['NODE', '当前节点'],
    ];
    const actions = choices.map(([value, label]) =>
      button(label, 'switch-chat', value === conversation ? 'primary' : 'default', value)).join('');
    const form = `<form id="process-chat">
      <div class="toolbar">${actions}</div>
      <p class="muted">作用范围 · ${conversation === 'TASK' ? '整个任务' : esc(viewedNode().name)}</p>
      <div aria-live="polite">${rows || '<p class="muted">当前会话暂无消息。</p>'}</div>
      ${field('向智能体提问', '<textarea class="control" name="message" rows="2" required maxlength="240" placeholder="例如：当前有哪些待处理事项？"></textarea>')}
      <button type="submit" class="btn primary">发送</button>
    </form>`;
    return panel('工艺推理对话', form, tag('模拟回复'));
  }

  function render() {
    const node = viewedNode();
    const contents = {
      features: featureView,
      routeProposal: () => routeView(node.viewKey),
      routeReview: () => routeView(node.viewKey),
      operations: () => operationView(node.viewKey),
      parametersAndInspection: () => operationView(node.viewKey),
      finalReview: finalView,
    };
    const body = contents[node.viewKey]?.() ?? panel(node.name,
      '<div class="empty">此自定义节点暂无专用展示。</div>',
      editableNode() ? button('继续', 'advance', 'primary') : '');
    main.innerHTML = `<div class="back">${link('← 返回任务列表', 'tasks.html')}</div>` +
      title(`${get('part_types', task.partTypeId)?.name ?? '工艺编制'} · ${task.partCode}`,
        '工艺编制工作台', button('查看依据与运行记录', 'diagnostics')) +
      panel('任务概况', facts() + steps(), status(task.status)) + `
      <div class="split task-workspace"><div class="stack">${pending(node)}${body}</div>${chat()}</div>`;
  }

  function handleActions() {
    const actions = actionsFor(selectedKey).filter(item => item.status === 'OPEN');
    const labels = actions.map(item => field(item.label,
      `<input class="control" name="${esc(item.id)}" required maxlength="120">`)).join('');
    open('处理本轮待办', labels, {
      drawer: true, submitLabel: '提交并继续',
      onSubmit(form) {
        const answers = actions.map(item => String(form.get(item.id) ?? '').trim());
        if (answers.some(answer => !answer)) {
          notify('请填写本轮所有必处理事项');
          return false;
        }
        actions.forEach((item, index) => Object.assign(item, { status: 'RESOLVED', value: answers[index], resolvedBy: user.id, resolvedAt: now() }));
        save('human_actions');
        if (viewedNode().viewKey === 'features' && !rowsForTask('features').length) {
          const examples = [['安装孔', '孔'], ['定位面', '平面']];
          examples.forEach(([name, type], index) => data.features.push({
            id: id('FT'), taskId: task.id, fileId: task.fileId, name, type, sourcePath: `features[${index}]`,
          }));
          save('features');
        }
        advance();
        notify('本轮待办已处理');
        return true;
      },
    });
  }

  function confirmRoute() {
    const proposed = routeWithStatus('PROPOSED');
    if (!proposed) return;
    const formMarkup = field('工序顺序（每行一项）',
      `<textarea class="control" name="operations" rows="4" required maxlength="600">${esc(proposed.operationNames.join('\n'))}</textarea>`) +
      field('确认理由', '<textarea class="control" name="reason" rows="3" required maxlength="240" placeholder="说明采用路线的依据"></textarea>');
    open('确认工艺路线', formMarkup, {
      submitLabel: '确认路线',
      onSubmit(form) {
        const reason = String(form.get('reason') ?? '').trim();
        const operationNames = String(form.get('operations') ?? '').split(/\r?\n/)
          .map(name => name.trim()).filter(Boolean);
        if (!reason || !operationNames.length) {
          notify('请至少填写一道工序并说明确认依据');
          return false;
        }
        const previous = routeWithStatus('CONFIRMED');
        if (previous) previous.status = 'SUPERSEDED';
        Object.assign(proposed, {
          operationNames, status: 'CONFIRMED', confirmationReason: reason, confirmedBy: user.id, confirmedAt: now(),
        });
        save('route_revisions');
        advance();
        notify('路线已确认');
        return true;
      },
    });
  }

  function editOperation(operationId) {
    const item = operations().find(row => row.id === operationId);
    if (!item) return;
    open(`编辑工序 · ${item.name}`, [
      field('工步', `<textarea class="control" name="step" required maxlength="180">${esc(item.steps.join('；'))}</textarea>`),
      field('检验项目', `<textarea class="control" name="inspection" required maxlength="180">${esc(item.inspectionItems.join('；'))}</textarea>`),
      field('修改理由', '<input class="control" name="reason" required maxlength="120">'),
    ].join(''), { drawer: true, submitLabel: '保存修改', onSubmit(form) {
      const [step, inspection, reason] = ['step', 'inspection', 'reason'].map(name => String(form.get(name) ?? '').trim());
      if (!step || !inspection || !reason) return false;
      Object.assign(item, { steps: [step], inspectionItems: [inspection], changeReason: reason, editedBy: user.id, editedAt: now() });
      save('operations');
      saveTask();
      render();
      notify('工序已更新');
      return true;
    } });
  }

  function finalize() {
    open('确认整份工艺', '<p>确认后将保存最终工艺快照，路线和工序明细进入只读状态。</p>', {
      submitLabel: '确认并锁定',
      onSubmit() {
        const route = routeWithStatus('CONFIRMED');
        if (!route || !operations().length) return false;
        const finalRun = runFor(task.currentNodeKey);
        if (finalRun) finalRun.status = 'SUCCEEDED';
        save('node_runs');
        data.process_snapshots.push({
          id: id('PS'), taskId: task.id, confirmedBy: user.id, confirmedAt: now(),
          routeRevisionId: route.id, operationIds: operations().map(item => item.id),
        });
        save('process_snapshots');
        task.status = 'COMPLETED';
        saveTask();
        render();
        notify('工艺已确认');
        return true;
      },
    });
  }

  function sendProcess() {
    const frozen = snapshot();
    const latest = deliveries()[0];
    if (!completed() || !frozen || latest?.status === 'SENT' || user.id !== task.createdBy) return;
    const attempt = (latest?.attempt ?? 0) + 1;
    const sent = attempt > 1;
    data.integration_deliveries.push({
      id: id('DL'), snapshotId: frozen.id, attempt, status: sent ? 'SENT' : 'FAILED',
      receiptNo: sent ? id('RECEIPT') : null, error: sent ? null : '模拟接收服务暂不可用',
      sentAt: now(),
    });
    save('integration_deliveries');
    render();
    notify(sent ? '已收到模拟接收回执' : '模拟发送失败，可以重试');
  }

  function diagnostics() {
    const runs = rowsForTask('node_runs').map(run => [
      esc(nodes.find(node => node.nodeKey === run.nodeKey)?.name ?? run.nodeKey),
      esc(run.attempt), status(run.status),
    ]);
    const ruleRows = data.rules.filter(rule => !rule.sceneId || rule.sceneId === task.sceneId)
      .map(rule => [esc(rule.title), esc(rule.source), esc(rule.condition)]);
    open('依据与运行记录', `<h3>节点执行</h3>${table(['节点', '尝试次数', '状态'], runs)}
      <h3>场景适用规则</h3>${table(['规则', '来源', '条件'], ruleRows)}
      <h3>人工处理</h3>${table(['事项', '记录'], rowsForTask('operations').filter(row => row.changeReason)
    .map(row => [esc(row.name), esc(row.changeReason)]))}`, { drawer: true });
  }

  main.onclick = event => {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    const { action, value } = target.dataset;
    if (action === 'view-node') {
      selectedKey = value;
      render();
      return;
    }
    if (action === 'switch-chat') {
      conversation = value;
      render();
      return;
    }
    if (action === 'diagnostics') diagnostics();
    if (action === 'send-process' && role === 'planner') sendProcess();
    if (!editableNode()) return;
    const commands = {
      'resolve-actions': handleActions,
      'confirm-route': confirmRoute,
      'edit-operation': () => editOperation(value),
      finalize,
      advance,
    };
    commands[action]?.();
  };

  main.onsubmit = event => {
    if (event.target.id !== 'process-chat') return;
    event.preventDefault();
    const message = String(new FormData(event.target).get('message') ?? '').trim();
    if (!message) return;
    const node = viewedNode();
    const nodeKey = conversation === 'NODE' ? node.nodeKey : null;
    const response = nodeKey ?
      `当前查看「${node.name}」。有 ${actionsFor(nodeKey).filter(item => item.status === 'OPEN').length} 项未处理待办，可在节点面板查看依据及处理结果。` :
      `任务 ${task.id} 当前位于「${activeNode()?.name ?? '未分配'}」。可切换到节点会话查看单个节点。`;
    for (const [sender, content] of [['USER', message], ['AGENT', response]]) {
      data.task_chat_messages.push({ id: id('MSG'), taskId: task.id, nodeKey, sender, content, createdAt: now() });
    }
    save('task_chat_messages');
    render();
  };
  render();
}

