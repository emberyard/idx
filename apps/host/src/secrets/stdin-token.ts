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

/**
 * IDX-1334: the first `count` lines of stdin (the desktop writes the provider token, then the host's full RPC token). Missing lines are
 * undefined. Stops reading once it has them, at EOF, or after `timeoutMs`. Never logs or echoes a value.
 */
export function readLines(stream: NodeJS.ReadableStream & { destroy?: () => void }, count: number, timeoutMs: number): Promise<Array<string | undefined>> {
  return new Promise((resolve) => {
    let buf = '';
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      stream.removeListener('data', onData);
      stream.removeListener('end', finish);
      stream.removeListener('error', finish);
      stream.pause();
      const parts = buf.split('\n').slice(0, count).map((l) => (l.trim() === '' ? undefined : l.trim()));
      while (parts.length < count) parts.push(undefined);
      resolve(parts);
    };
    const onData = (chunk: Buffer | string): void => {
      buf += chunk.toString();
      if (buf.split('\n').length > count) finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    stream.on('data', onData);
    stream.on('end', finish);
    stream.on('error', finish);
  });
}
