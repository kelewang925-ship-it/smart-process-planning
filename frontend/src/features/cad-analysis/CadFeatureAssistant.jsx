import { useState } from 'react';
import { Alert, Button, Checkbox, Descriptions, Form, Input, Modal, Select, Space, Tag } from 'antd';
import { useCommand } from '../shared/business';

const labels = {
  EXISTING_MATCH: '已有特征已正确识别',
  EXISTING_NEEDS_REVISION: '已有特征待修订',
  NEW_FEATURE: '新特征候选',
};

export default function CadFeatureAssistant({ api, job, faceIds, onClose, onDraft }) {
  const [evidence, setEvidence] = useState(null);
  const [targetCode, setTargetCode] = useState(null);
  const [revise, setRevise] = useState(false);
  const [distinct, setDistinct] = useState(false);
  const [proposal, setProposal] = useState(null);
  const { run, busy, error } = useCommand({ inlineErrors: true });
  const request = (action, data = {}) => api(
    `POST /cad-analysis/jobs/${encodeURIComponent(job.jobId)}/feature-assistant/${action}`,
    { data: { faceIds, expectedRevision: job.review?.revision ?? 0, resultHash: job.artifactHashes.result, ...data } },
  );

  function inspect(code, forceRevision = false, newSemantics = false) {
    setTargetCode(code);
    setRevise(forceRevision);
    setDistinct(newSemantics);
    setEvidence(null);
    setProposal(null);
    void run(async () => {
      const result = await request('inspect', { targetCode: code, revise: forceRevision, distinct: newSemantics });
      setEvidence(result);
    });
  }

  function generate(values) {
    const confirmed = { ...values, targetCode, revise, distinct, baseVersion: evidence.target?.baseVersion ?? null };
    void run(async () => {
      const payload = await request('generate', confirmed);
      setProposal({ ...payload, confirmed });
    });
  }

  const existing = evidence?.match;
  const previousRoles = evidence?.candidates.find(row => row.code === targetCode)?.faceRoles ?? {};
  return <Modal open title="解析助手 · 生成或修订识别算法" width={840}
    maskClosable={!busy} closable={!busy} onCancel={onClose} footer={null}>
    <Space direction="vertical" size="middle" style={{ display: 'flex' }}>
      <div>所选几何面 {faceIds.map(id => <Tag key={id}>{id}</Tag>)}</div>
      {error && <Alert showIcon type="error" message={error} />}
      {!evidence && <Button type="primary" loading={busy} onClick={() => inspect(targetCode, revise, distinct)}>读取几何证据并匹配</Button>}
      {evidence && <>
        <Descriptions size="small" column={1} items={[
          { key: 'classification', label: '匹配结果', children: labels[evidence.classification] },
          { key: 'faces', label: '曲面与邻接', children: evidence.faces.map(face =>
            <div key={face.id}>{face.id} · {face.kind}{face.neighborKinds.length ? ` · 邻接 ${face.neighborKinds.join('、')}` : ''}</div>) },
          ...(evidence.pmiKinds.length ? [{ key: 'pmi', label: '相交的 PMI 类型', children: evidence.pmiKinds.join('、') }] : []),
          ...(evidence.candidates.length ? [{ key: 'matches', label: '交叠实例', children: evidence.candidates.map(row =>
            <Tag key={row.featureId}>{row.code} · {row.featureId} · {row.exact ? '完整面组' : '部分交叠'}</Tag>) }] : []),
        ]} />
        <Select showSearch allowClear optionFilterProp="label" aria-label="既有特征修订目标"
          placeholder="如需修订，请指定既有特征" value={evidence.target?.code ?? undefined} disabled={busy}
          onChange={code => inspect(code ?? null, Boolean(code))}
          options={evidence.definitions.map(row => ({ value: row.code, label: `${row.name} · ${row.code}` }))} />
        {evidence.classification === 'EXISTING_MATCH' && <Alert showIcon type="success"
          message={`完整面组已识别为 ${existing.code}（${existing.featureId}）`}
          action={<Space wrap>
            <Button size="small" onClick={() => inspect(existing.code, true)}>报告识别或参数问题</Button>
            <Button size="small" onClick={() => inspect(null, false, true)}>添加独立特征语义</Button>
          </Space>} />}
        {evidence.target && !evidence.target.authorable && <Alert showIcon type="info"
          message="该定义需要兼容算法迁移验收或人工证据，目前无法从解析助手发布自动识别算法。" />}
        {evidence.classification !== 'EXISTING_MATCH' && (!evidence.target || evidence.target.authorable) &&
          <Form layout="vertical" onFinish={generate} disabled={busy || Boolean(proposal)} initialValues={{
            name: evidence.target?.name ?? '', confirmDistinct: false,
            roles: Object.fromEntries(faceIds.map(id => [id, Object.entries(previousRoles)
              .find(([, ids]) => ids.includes(id))?.[0] ?? ''])),
          }}>
            {!evidence.target && <Form.Item name="code" label="新特征编码" rules={[{ required: true, pattern: /^[A-Z][A-Z0-9_]{0,79}$/ }]}>
              <Input maxLength={80} />
            </Form.Item>}
            <Form.Item name="name" label="确认的特征语义" rules={[{ required: true }]}>
              <Input maxLength={120} readOnly={Boolean(evidence.target)} />
            </Form.Item>
            <Form.Item name="intent" label="用途、问题及预期输出" rules={[{ required: true }]}>
              <Input.TextArea rows={3} maxLength={1200} />
            </Form.Item>
            {faceIds.map(id => <Form.Item key={id} name={['roles', id]} label={`几何角色 ${id}`}
              rules={[{ required: true, pattern: /^[A-Za-z][A-Za-z0-9_]{0,79}$/ }]}><Input maxLength={80} /></Form.Item>)}
            {!evidence.target && evidence.candidates.length > 0 && <Form.Item name="confirmDistinct" valuePropName="checked"
              rules={[{ validator: (_, value) => value ? Promise.resolve() : Promise.reject(new Error('请确认与已有特征的区别。')) }]}>
              <Checkbox>我已核对交叠候选，确认这是独立的新特征</Checkbox>
            </Form.Item>}
            {!proposal && <Button htmlType="submit" type="primary" loading={busy}>确认语义并生成 JavaScript</Button>}
          </Form>}
      </>}
      {proposal && <>
        <div>{proposal.explanation}</div>
        <pre className="feature-governance-json">{proposal.definition.algorithm.source}</pre>
        <details><summary>查看输出参数与识别配置</summary>
          <pre className="feature-governance-json">{JSON.stringify({ outputs: proposal.definition.outputs,
            config: proposal.definition.config }, null, 2)}</pre>
        </details>
        <Space wrap>
          <Button disabled={busy} onClick={() => setProposal(null)}>继续修订生成要求</Button>
          <Button type="primary" loading={busy} onClick={() => void run(async () => {
            const draft = await request('draft', { ...proposal.confirmed, proposalId: proposal.proposalId });
            onDraft(draft);
          })}>保存草稿并进入测试</Button>
        </Space>
      </>}
    </Space>
  </Modal>;
}
