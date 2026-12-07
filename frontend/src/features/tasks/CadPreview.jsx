import { Alert, Button } from 'antd';
import { lazy, Suspense, useEffect, useState } from 'react';
import { endpoints } from '../../api/endpoints';
import { issueText } from '../../api/issueText';
import './cad-preview.css';

const CadViewer = lazy(() => import('./CadViewer'));
const BUSY = new Set(['CONVERTING', 'PARSING']);

export default function CadPreview({ api, taskId, editable }) {
  const [data, setData] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [error, setError] = useState('');
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const status = data?.job?.status;
  const jobId = data?.job?.jobId;

  useEffect(() => {
    const controller = new window.AbortController();
    let timeout;
    const refresh = async () => {
      try {
        const result = await api(endpoints.cadPreview(taskId), { signal: controller.signal });
        if (controller.signal.aborted) return;
        setData(result);
        if (BUSY.has(result.job?.status)) timeout = window.setTimeout(refresh, 900);
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure.message);
      }
    };
    // An upload owns the UI until the server has accepted its job.
    if (!uploading) refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [api, taskId, refreshKey, uploading]);

  async function upload(event) {
    event.preventDefault();
    if (!file || uploading || BUSY.has(status)) return;
    if (!data.accepted.some(extension => file.name.toLowerCase().endsWith(extension.toLowerCase())) ||
        !file.size || file.size > 24 * 1024 * 1024) {
      setError('请选择非空且不超过 24 MB 的受支持 CAD 文件');
      return;
    }
    const form = event.currentTarget;
    const body = new window.FormData();
    body.append('file', file);
    setUploading(true);
    setError('');
    try {
      setData(await api(endpoints.uploadCadPreview(taskId), { data: body }));
      setFile(null);
      form.reset();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setUploading(false);
    }
  }

  return <section className="workbench-result-card cad-preview" data-workbench-cad tabIndex={-1} aria-label="CAD 三维预览">
    <header><strong>CAD 三维预览</strong>{data?.job && <span>{data.job.fileName}</span>}</header>
    {!data && !error && <p role="status">正在读取 CAD 预览</p>}
    {error && <Alert type="warning" showIcon message="CAD 预览暂不可用" description={issueText(error)}
      action={<Button size="small" onClick={() => { setError(''); setRefreshKey(key => key + 1); }}>刷新</Button>} />}
    {editable && data?.canUpload && <form className="cad-preview-upload" onSubmit={upload}>
      <label>模型文件
        <input type="file" accept={data.accepted.join(',')} disabled={uploading || BUSY.has(status)}
          onChange={event => setFile(event.target.files[0] ?? null)} />
      </label>
      <Button type="primary" htmlType="submit" loading={uploading} disabled={!file || BUSY.has(status)}>上传并解析</Button>
      <small>{data.accepted.includes('.CATPart') ? '支持 CATPart 和 STEP，最大 24 MB' : '支持 STEP，最大 24 MB。CATPart 需要 CATIA 原生服务。'}</small>
    </form>}
    {data && !data.job && (!editable || !data.canUpload) && <p className="muted">此任务还没有 CAD 模型。文件由任务操作人在解析与特征分析节点上传。</p>}
    {status === 'CONVERTING' && <p role="status">正在通过 CATIA 原生服务读取模型</p>}
    {status === 'PARSING' && <p role="status">正在使用 OCCT 解析 STEP</p>}
    {status === 'FAILED' && <Alert type="error" showIcon message="CAD 模型解析未完成" description={issueText(data.job.error)} />}
    {status === 'SUCCEEDED' && <Suspense fallback={<p role="status">正在加载三维查看器</p>}>
      <CadViewer key={jobId} api={api} taskId={taskId} jobId={jobId} stats={data.job.stats} />
    </Suspense>}
  </section>;
}
