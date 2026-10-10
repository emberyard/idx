export type Level = 'info' | 'warn' | 'error';
export type Log = (level: Level, msg: string) => void;

let sink: ((line: string) => void) | null = null;

export function setLogSink(fn: (line: string) => void): void {
  sink = fn;
}

export function createLogger(scope: string): Log {
  return (level, msg) => {
    const line = `${new Date().toISOString()} ${level.toUpperCase()} [${scope}] ${msg}`;
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);
    sink?.(line);
  };
}
