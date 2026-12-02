#!/usr/bin/env node
import { isId, readBusiness, runTool } from '../lib/smart-process-tools/http.mjs';

await runTool(async ({ taskId, inputId }) => {
  if (!isId(taskId) || (inputId != null && !isId(inputId))) throw new Error('请传入任务 ID，或同时传入已冻结的推理输入 ID。');
  const path = `/tasks/${encodeURIComponent(taskId)}/planning-input`;
  return readBusiness(inputId == null ? path : `${path}/${encodeURIComponent(inputId)}`);
});
