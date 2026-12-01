import { useState } from 'react';
import { Alert, App, Button, Drawer, Input, Space } from 'antd';

export default function AdvancedDefinitionDrawer({ definition, editable, onSave, onClose }) {
  const [json, setJson] = useState(() => JSON.stringify(definition, null, 2));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const { message } = App.useApp();

  function parse() {
    try {
      const value = JSON.parse(json);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('请填写一个 JSON 对象。');
      setError('');
      return value;
    } catch (error) {
      setError(error instanceof SyntaxError ? `JSON 格式有误：${error.message}` : error.message);
      return null;
    }
  }

  function format() {
    const value = parse();
    if (value) setJson(JSON.stringify(value, null, 2));
  }

  async function save() {
    const value = parse();
    if (!value) return;
    setSaving(true);
    try {
      await onSave(value);
      message.success('高级定义已保存');
    } catch (error) {
      setError(error.message);
    } finally {
      setSaving(false);
    }
  }

  return <Drawer open title={`高级定义 · ${definition.name}`} width="min(760px, 100vw)"
    onClose={saving ? undefined : onClose} closable={!saving} maskClosable={!saving}
    footer={<Space>
      {editable && <><Button type="primary" loading={saving} onClick={save}>保存高级定义</Button>
        <Button disabled={saving} onClick={format}>格式化 JSON</Button></>}
      <Button disabled={saving} onClick={onClose}>{editable ? '取消' : '关闭'}</Button>
    </Space>}>
    {editable && <p className="feature-library-json-hint">可编辑现有数组，也可以加入自定义数组。识别器使用已注册的参数与角色。</p>}
    {error && <Alert showIcon type="error" message={error} className="feature-library-json-error" />}
    <Input.TextArea aria-label="特征定义 JSON" className="feature-library-json-editor"
      value={json} readOnly={!editable || saving} spellCheck={false} wrap="off"
      onChange={event => setJson(event.target.value)} />
  </Drawer>;
}
