/**
 * ticket 1274: a host answer that never comes must not leave a pane on loading bars forever. The call itself is not cancelled (the host
 * finishes it); the pane stops waiting, shows `message` as its error and offers Try again.
 */
export function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(message)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e: unknown) => { clearTimeout(t); reject(e); });
  });
}
