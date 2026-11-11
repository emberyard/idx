/** Failure codes only. Messages stay equal to the code so a secret cannot leak through an error. */
export class LinkError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = 'LinkError';
    this.code = code;
  }
}

export function fail(code: string): never {
  throw new LinkError(code);
}
