/**
 * IDX-34: reads the provider token desktop main writes as the first line of the host's stdin, then stops reading.
 * Resolves undefined on EOF without a line, an empty line, or after `timeoutMs`. Never logs or echoes the value.
 */
export function readFirstLine(stream: NodeJS.ReadableStream & { destroy?: () => void }, timeoutMs: number): Promise<string | undefined> {
  return new Promise((resolve) => {
    let buf = '';
    let done = false;
    const finish = (value: string | undefined): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      stream.removeListener('data', onData);
      stream.removeListener('end', onEnd);
      stream.removeListener('error', onEnd);
      stream.pause();
      resolve(value === undefined || value.trim() === '' ? undefined : value.trim());
    };
    const onData = (chunk: Buffer | string): void => {
      buf += chunk.toString();
      const nl = buf.indexOf('\n');
      if (nl >= 0) finish(buf.slice(0, nl));
    };
    const onEnd = (): void => { finish(buf === '' ? undefined : buf); };
    const timer = setTimeout(() => finish(undefined), timeoutMs);
    stream.on('data', onData);
    stream.on('end', onEnd);
    stream.on('error', onEnd);
  });
}
