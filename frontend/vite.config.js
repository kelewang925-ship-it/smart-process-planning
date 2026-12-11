import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { localDataPlugin } from './src/api/localDataPlugin.js';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const localData = env.VITE_DATA_SOURCE !== 'api';
  const proxy = localData ? undefined : {
    '/api/v1': { target: env.VITE_API_TARGET || 'http://localhost:8080', changeOrigin: true },
  };
  const agentOptions = mode === 'development' ? {
    baseUrl: env.AGENT_DEV_BASE_URL, token: env.AGENT_DEV_TOKEN, definitionId: env.AGENT_DEV_DEFINITION_ID,
    proxyTarget: env.AGENT_DEV_PROXY_TARGET, businessTools: env.AGENT_DEV_BUSINESS_TOOLS === 'true',
    pmiApprovedTarget: env.CAD_PMI_APPROVED_AGENT_TARGET,
  } : undefined;
  const cadOptions = {
    automationEnabled: process.platform === 'win32' && env.CAD_CATIA_ENABLED === 'true',
    executable: env.CAD_CATPART_CONVERTER,
    nativeCatiaUrl: env.CAD_NATIVE_CATIA_URL || undefined,
  };
  const cadAnalysisOptions = {
    python: env.CAD_ANALYSIS_PYTHON || undefined,
    nativeFusionEnabled: mode === 'development' && env.CAD_NATIVE_FUSION === 'true',
    featureDocker: env.CAD_FEATURE_DOCKER || undefined,
    featureImage: env.CAD_FEATURE_IMAGE || undefined,
    quiddityPython: env.CAD_QUIDDITY_PYTHON || undefined,
    pmiOcrPython: env.CAD_PMI_OCR_PYTHON || undefined,
    pmiOcrWeights: env.CAD_PMI_OCR_WEIGHTS || undefined,
    pmiOcrWeightsDir: env.CAD_PMI_OCR_WEIGHTS_DIR || undefined,
    pmiAgentDefinitionId: mode === 'development' ? env.CAD_PMI_ASSIST_AGENT_ID : undefined,
    catiaEnabled: process.platform === 'win32' && env.CAD_ANALYSIS_CATIA_ENABLED === 'true',
    executable: env.CAD_CATPART_CONVERTER,
    nativeCatiaUrl: env.CAD_NATIVE_CATIA_URL || undefined,
  };
  const releaseOptions = {
    targetId: env.PROCESS_RELEASE_TARGET_ID, url: env.PROCESS_RELEASE_URL,
    approvalKey: env.PROCESS_RELEASE_APPROVAL_KEY, token: env.PROCESS_RELEASE_TOKEN,
  };

  return {
    plugins: [react(), ...(localData ? [localDataPlugin({ agentOptions, cadOptions, cadAnalysisOptions, releaseOptions })] : [])],
    server: {
      host: '127.0.0.1',
      proxy,
      fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/src/api/data/**', '**/target/cad-preview/**', '**/target/cad-analysis/**', '**/target/workpiece/**'] },
    },
    preview: { host: '127.0.0.1', proxy },
    test: { environment: 'jsdom', include: ['src/**/*.test.js'] },
  };
});
