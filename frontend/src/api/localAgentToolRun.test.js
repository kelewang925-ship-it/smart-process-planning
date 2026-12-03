// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { runAgentTools } from './localAgentToolRun.js';

const tool = { skill: 'library-navigation', description: 'Read actual rows', fields: { query: 'text' },
  execute: vi.fn(async ({ query }) => ({ rows: [query] })) };

function scenario(...replies) {
  const requests = [];
  const audit = [];
  const execute = async function* (request) {
    requests.push(request);
    yield { type: 'final', text: JSON.stringify(replies.shift()) };
  };
  return { requests, audit, options: { gateway: { execute }, agent: { definitionId: 'test-agent' },
    context: { area: 'knowledge' }, question: 'Find it', tools: { search_library_records: tool },
    authorize: vi.fn(), audit: event => audit.push(event) } };
}

describe('bounded agent tool execution', () => {
  it('starts without records and returns only requested tool evidence on the next call', async () => {
    const { requests, audit, options } = scenario(
      { skill: tool.skill, tool: 'search_library_records', args: { query: 'record A' } },
      { answer: 'Found it' },
    );
    expect(await runAgentTools(options)).toMatchObject({ answer: 'Found it' });
    expect(requests[0].prompt).not.toContain('record A');
    expect(requests[1].prompt).toContain('"rows":["record A"]');
    expect(audit[0]).toMatchObject({ skill: tool.skill, tool: 'search_library_records', status: 'ok' });
    expect(options.authorize).toHaveBeenCalledTimes(4);
  });

  it.each([
    { skill: tool.skill, tool: 'commit_library_change', args: {} },
    { skill: 'change-control', tool: 'search_library_records', args: { query: 'private' } },
    { skill: tool.skill, tool: 'search_library_records', args: { query: 'private', userId: 'admin' } },
  ])('rejects unavailable tools, mismatched skills and forged arguments', async request => {
    tool.execute.mockClear();
    const { options, audit } = scenario(request, { answer: 'Unavailable' });
    await runAgentTools(options);
    expect(tool.execute).not.toHaveBeenCalled();
    expect(audit[0].status).toBe('denied');
  });
});
