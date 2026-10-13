export type Level = 'info' | 'warn' | 'error';
export type Log = (level: Level, msg: string) => void;

/** IDX-67: where log lines go besides the console: main.ts points it at the rotated JSON-lines `logs/main.jsonl`. */
export type LogSink = (scope: string, level: Level, msg: string) => void;
let sink: LogSink | null = null;

export function setLogSink(fn: LogSink): void {
  sink = fn;
}

export function createLogger(scope: string): Log {
  return (level, msg) => {
    if (sink) {
      sink(scope, level, msg);
      return;
    }
    const line = `${new Date().toISOString()} ${level.toUpperCase()} [${scope}] ${msg}`;
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);
  };
}
