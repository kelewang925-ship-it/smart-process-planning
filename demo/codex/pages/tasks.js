
function select(name, options, current = '', required = false) {
  const list = options.map(([value, label]) =>
    `<option value="${value}" ${value === current ? 'selected' : ''}>${label}</option>`);
  return `<select name="${name}" class="control" ${required ? 'required' : ''}>${list.join('')}</select>`;
}

export default async function taskList({ main, db, ui, user, role }) {
  const { esc, title, panel, table, field, button, link, open, date, status, id } = ui;
  const data = await db.read(
    'tasks', 'scenes', 'part_types', 'workflows', 'workflow_versions', 'workflow_nodes',
    'files', 'node_runs', 'human_actions',
  );
  const tasks = role === 'planner' ? data.tasks.filter(task => task.createdBy === user.id) : data.tasks;
  const order = (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
  const where = { search: '', scene: '', status: '' };
  const option = rows => rows.map(item => [esc(item.id), esc(item.name)]);
  const stateOptions = [
    ['', '全部状态'], ['WAITING_INPUT', '等待补录'], ['WAITING_ROUTE_REVIEW', '路线待复核'],
    ['RUNNING', '进行中'], ['WAITING_FINAL_CONFIRMATION', '待最终确认'], ['COMPLETED', '已完成'],
  ];
  const sceneName = sceneId => data.scenes.find(scene => scene.id === sceneId)?.name ?? '—';
  const nodeLabel = task => data.workflow_nodes.find(node =>
    node.workflowVersionId === task.workflowVersionId && node.nodeKey === task.currentNodeKey)?.name ?? '—';
  const pendingCount = task => {
    const currentRunIds = new Set(data.node_runs.filter(run => run.taskId === task.id &&
      run.runEpoch === task.runEpoch && run.nodeKey === task.currentNodeKey).map(run => run.id));
    return data.human_actions.filter(action => currentRunIds.has(action.runId) && action.status === 'OPEN').length;
  };

  function render() {
    const rows = tasks.filter(task => {
      const search = where.search.trim().toLowerCase();
      return (!where.scene || where.scene === task.sceneId) &&
        (!where.status || where.status === task.status) &&
        (!search || [task.id, task.partCode].some(value => value.toLowerCase().includes(search)));
    }).sort(order);
    const filters = `<form class="filters" id="task-filters">
      ${field('任务编号或零件', `<input class="control" name="search" value="${esc(where.search)}" placeholder="例如 GC-2026 或 HSG-004">`)}
      ${field('装配场景', select('scene', [['', '全部场景'], ...option(data.scenes)], where.scene))}
      ${field('任务状态', select('status', stateOptions, where.status))}
      <div class="toolbar"><button class="btn primary" type="submit">查询</button>${button('重置', 'reset')}</div>
    </form>`;
    const results = table(['任务编号', '零件', '装配场景', '当前节点', '状态', '待办', '更新时间', '操作'],
      rows.map(task => {
        const taskUrl = `task-detail.html?id=${encodeURIComponent(task.id)}`;
        const count = pendingCount(task);
        return [
          link(esc(task.id), taskUrl),
          esc(task.partCode),
          esc(sceneName(task.sceneId)),
          esc(nodeLabel(task)),
          status(task.status),
          count ? link(`${count} 项待办`, taskUrl) : '—',
          esc(date(task.updatedAt)),
          link('打开工作台', taskUrl),
        ];
      }), '没有符合当前筛选条件的任务');
    main.innerHTML = title('智能工艺任务', '按零件和装配场景跟踪工艺编制进度。',
      role === 'planner' ? button('新建任务', 'create', 'primary') : '') +
      panel('任务列表', filters + results + `<div class="panel-foot muted">共 ${rows.length} 条任务</div>`);
  }

  function createTask() {
    const publishedVersions = partTypeId => data.workflow_versions.filter(version => version.status === 'PUBLISHED' &&
      data.workflows.some(flow => flow.id === version.workflowId && flow.partTypeId === partTypeId));
    const availableTypes = data.part_types.filter(type => publishedVersions(type.id).length);
    if (!availableTypes.length) {
      ui.notify('当前零件类型暂无可用的已发布工作流');
      return;
    }
    const versionOptions = partTypeId => publishedVersions(partTypeId).map(version =>
      [esc(version.id), esc(`${data.workflows.find(flow => flow.id === version.workflowId)?.name ?? '工作流'} · ${version.version}`)]);
    const dialog = open('新建工艺任务', `<div class="fields">
      ${field('零件编号', '<input class="control" name="partCode" required maxlength="80" placeholder="输入零件编号">')}
      ${field('零件类型', select('partTypeId', option(availableTypes), availableTypes[0].id, true))}
      ${field('装配场景', select('sceneId', [['', '请选择场景'], ...option(data.scenes.filter(scene => scene.enabled))], '', true))}
      ${field('已发布工作流版本', `<span data-version-options>${select('workflowVersionId', versionOptions(availableTypes[0].id), '', true)}</span>`)}
      ${field('解析文件', '<input class="control" type="file" name="file" accept=".json,application/json" required>')}
      </div><p class="muted">演示会记录文件名，并为任务生成固定的模拟特征和待办。</p>`, {
      drawer: true,
      submitLabel: '创建任务',
      onSubmit(form) {
        const file = form.get('file');
        const partCode = String(form.get('partCode') ?? '').trim();
        const partTypeId = String(form.get('partTypeId') ?? '');
        const workflowVersionId = String(form.get('workflowVersionId') ?? '');
        const sceneId = String(form.get('sceneId') ?? '');
        const first = data.workflow_nodes.filter(node => node.workflowVersionId === workflowVersionId)
          .sort((a, b) => a.position - b.position)[0];
        const validVersion = publishedVersions(partTypeId).some(version => version.id === workflowVersionId);
        const validScene = data.scenes.some(scene => scene.enabled && scene.id === sceneId);
        if (!partCode || !validScene || !validVersion || !first || !file?.name || !file.name.toLowerCase().endsWith('.json')) {
          ui.notify('请核对零件、场景、工作流和 JSON 文件');
          return false;
        }
        const taskId = id('GC');
        const fileId = id('F');
        const runId = id('RUN');
        db.save('files', [...data.files, {
          id: fileId, name: file.name, mediaType: 'application/json', uploadedBy: user.id,
        }]);
        db.save('node_runs', [...data.node_runs, {
          id: runId, taskId, nodeKey: first.nodeKey, runEpoch: 1, attempt: 1, status: 'WAITING',
        }]);
        db.save('human_actions', [...data.human_actions,
          { id: id('HA'), runId, kind: 'MISSING_INPUT', objectRef: fileId, label: '材料牌号', required: true, status: 'OPEN' },
          { id: id('HA'), runId, kind: 'MISSING_INPUT', objectRef: fileId, label: '表面技术要求', required: true, status: 'OPEN' },
        ]);
        db.save('tasks', [...data.tasks, {
          id: taskId, partCode, partTypeId, sceneId, fileId, workflowVersionId, createdBy: user.id,
          status: 'WAITING_INPUT', currentNodeKey: first.nodeKey, revision: 1, runEpoch: 1,
          updatedAt: new Date().toISOString(),
        }]);
        window.location.assign(`task-detail.html?id=${encodeURIComponent(taskId)}`);
        return true;
      },
    });
    dialog.querySelector('[name="partTypeId"]').onchange = event => {
      dialog.querySelector('[data-version-options]').innerHTML =
        select('workflowVersionId', versionOptions(event.target.value), '', true);
    };
  }

  main.onsubmit = event => {
    if (event.target.id !== 'task-filters') return;
    event.preventDefault();
    const form = new FormData(event.target);
    Object.keys(where).forEach(key => { where[key] = String(form.get(key) ?? ''); });
    render();
  };
  main.onclick = event => {
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (action === 'reset') {
      Object.assign(where, { search: '', scene: '', status: '' });
      render();
    }
    if (action === 'create' && role === 'planner') createTask();
  };
  render();
}

