export function mockMatchMedia(initial: (query: string) => boolean) {
  const listeners = new Set<() => void>();
  let fn = initial;
  window.matchMedia = ((query: string) => ({
    get matches() { return fn(query); },
    media: query, onchange: null,
    addEventListener: (_: string, l: () => void) => listeners.add(l),
    removeEventListener: (_: string, l: () => void) => listeners.delete(l),
    addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  return {
    set(next: (query: string) => boolean) {
      fn = next;
      listeners.forEach((l) => l());
    },
  };
}
