import { expect, it, vi } from 'vitest';
import { createAgentGateway, createPmiAgentGateway } from './agentGateway';

it('enables PMI evidence forwarding only for the approved proxy target', () => {
  const options = { baseUrl: 'http://localhost:33000', proxyTarget: 'https://agent.example.test', token: 'test-token' };
  expect(createPmiAgentGateway(options)).toMatchObject({ ready: false, unavailableReason: 'target_not_approved' });
  expect(createPmiAgentGateway({ ...options, pmiApprovedTarget: 'https://other.example.test' }).ready).toBe(false);
  expect(createPmiAgentGateway({ ...options, proxyTarget: 'invalid', pmiApprovedTarget: 'invalid' }).ready).toBe(false);
  expect(createPmiAgentGateway({ ...options, pmiApprovedTarget: 'https://agent.example.test/' }).ready).toBe(true);
});

it('forwards the configured upstream execution address through the local proxy only', async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response(
    'data: {"type":"TEXT_BLOCK_DELTA","delta":"OK"}\n\ndata: {"type":"AGENT_END"}\n\n',
    { headers: { 'Content-Type': 'text/event-stream' } },
  ));
  vi.stubGlobal('fetch', fetchMock);
  try {
    const gateway = createAgentGateway({
      baseUrl: 'http://localhost:33000', proxyTarget: 'https://agent.example.test', token: 'test-token',
    });
    const request = { definitionId: 'test', sessionId: 'test-session', prompt: 'test' };
    const events = [];
    for await (const event of gateway.execute({
      ...request, connection: { endpoint: 'https://agent.example.test/api/agent/executions' },
    })) events.push(event);
    expect(events).toEqual([{ type: 'delta', text: 'OK' }]);
    expect(fetchMock).toHaveBeenCalledWith('http://localhost:33000/api/agent/executions', expect.objectContaining({ redirect: 'error' }));
    await expect(gateway.execute({
      ...request, connection: { endpoint: 'https://other.example.test/api/agent/executions' },
    }).next()).rejects.toMatchObject({ code: 'AGENT_ORIGIN_MISMATCH' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});
