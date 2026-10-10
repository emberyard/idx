/** Raw scrollback for replay on reattach. Unlike Yantra's MCP ring buffer this keeps ANSI. */
export class ScrollbackBuffer {
  readonly #maxLines: number
  readonly #maxPartial: number
  #lines: string[] = []
  #partial = ''

  constructor(maxLines: number, maxPartialChars = 1_000_000) {
    this.#maxLines = maxLines
    this.#maxPartial = maxPartialChars
  }

  append(data: string): void {
    const parts = (this.#partial + data).split('\n')
    this.#partial = parts.pop() ?? ''
    for (const p of parts) this.#lines.push(`${p}\n`)
    if (this.#partial.length > this.#maxPartial) {
      this.#lines.push(this.#partial)
      this.#partial = ''
    }
    const over = this.#lines.length - this.#maxLines
    if (over > 0) this.#lines.splice(0, over)
  }

  snapshot(): string { return this.#lines.join('') + this.#partial }
  get lineCount(): number { return this.#lines.length + (this.#partial ? 1 : 0) }
  clear(): void { this.#lines = []; this.#partial = '' }
}
