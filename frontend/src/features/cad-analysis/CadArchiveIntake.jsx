import { InboxOutlined } from '@ant-design/icons';
import { Alert, Input, Upload } from 'antd';
import { useState } from 'react';
import Modal from '../shared/ViewportModal';

export default function CadArchiveIntake({ open, onCreate, onCancel }) {
  const [file, setFile] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (!file || busy) return;
    const data = new FormData(event.currentTarget);
    data.set('file', file);
    setBusy(true);
    setError('');
    try {
      await onCreate(data);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  function selectFile(selected) {
    if (!/\.(step|stp|catpart)$/i.test(selected.name) || !selected.size || selected.size > 24 * 1024 * 1024) {
      setFile(null);
      setError('请选择非空的 STEP 或 CATPart 文件，大小不超过 24 MB。');
      return Upload.LIST_IGNORE;
    }
    setFile(selected);
    setError('');
    return false;
  }

  return <Modal title="新建解析任务" open={open} width={520} destroyOnHidden onCancel={onCancel}
    closable={!busy} maskClosable={!busy} keyboard={!busy} cancelButtonProps={{ disabled: busy }}
    okText="上传并创建" cancelText="取消" confirmLoading={busy}
    okButtonProps={{ form: 'cad-archive-intake', htmlType: 'submit', disabled: !file }}
    afterClose={() => { setFile(null); setError(''); }}>
    <form className="cad-archive-intake" id="cad-archive-intake" onSubmit={submit}>
      <p className="cad-archive-intake-intro">创建后列为「待解析」，可在档案卡片上开始解析。</p>
      <div className="cad-archive-intake-field">
        <label htmlFor="cad-archive-source">CAD 文件 <span className="is-required">必填</span></label>
        <Upload.Dragger id="cad-archive-source" className="cad-archive-intake-upload" accept=".step,.stp,.CATPart"
          aria-required="true" aria-describedby="cad-archive-file-limit" multiple={false} maxCount={1} disabled={busy}
          beforeUpload={selectFile} fileList={file ? [file] : []} locale={{ removeFile: '移除文件' }}
          showUploadList={{ showRemoveIcon: !busy }} onRemove={() => { setFile(null); setError(''); }}>
          <p className="ant-upload-drag-icon"><InboxOutlined aria-hidden="true" /></p>
          <p className="ant-upload-text">{file ? '点击替换或拖入新文件' : '点击选择或拖入 CAD 文件'}</p>
          <p className="ant-upload-hint" id="cad-archive-file-limit">STEP 或 CATPart 单零件，最大 24 MB</p>
        </Upload.Dragger>
      </div>
      <div className="cad-archive-intake-metadata">
        <div className="cad-archive-intake-field">
          <label htmlFor="cad-archive-part-name">零件名称 <span>选填</span></label>
          <Input id="cad-archive-part-name" name="partName" maxLength={80} disabled={busy} placeholder="留空时显示文件名" />
        </div>
        <div className="cad-archive-intake-field">
          <label htmlFor="cad-archive-part-number">零件编号 <span>选填</span></label>
          <Input id="cad-archive-part-number" name="partNumber" maxLength={64} disabled={busy} placeholder="输入图号或内部编号" />
        </div>
      </div>
      {error && <Alert type="error" showIcon message={error} />}
    </form>
  </Modal>;
}
