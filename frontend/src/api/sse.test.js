import { ReadableStream } from 'node:stream/web';
import { TextEncoder } from 'node:util';
import { expect, it } from 'vitest';
import { readSseJson } from './sse';

it('reads UTF-8 text across chunks and keeps the final frame before EOF', async () => {
  const bytes = new TextEncoder().encode(':heartbeat\r\n\r\ndata:{"type":"delta","text":"联通"}\r\n\r\ndata: {"type":"done"}\n');
  const stream = new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
  const events = [];
  for await (const event of readSseJson(stream)) events.push(event);
  expect(events).toEqual([{ type: 'delta', text: '联通' }, { type: 'done' }]);
});
