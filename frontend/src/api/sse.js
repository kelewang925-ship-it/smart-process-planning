export async function* readSseJson(stream) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let data = [];
  function readLine(line) {
    if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    if (line || !data.length) return;
    const payload = data.join('\n');
    data = [];
    if (payload !== '[DONE]') return JSON.parse(payload);
  }
  try {
    while (true) {
      const { value, done } = await reader.read();
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = pending.split(/\r?\n/);
      pending = lines.pop();
      for (const line of lines) {
        const event = readLine(line);
        if (event !== undefined) yield event;
      }
      if (done) {
        if (pending) readLine(pending);
        const event = readLine('');
        if (event !== undefined) yield event;
        break;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

