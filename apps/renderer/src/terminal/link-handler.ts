/*
 * ticket 1658: links a program writes with the OSC 8 escape (Claude's own links) go through the app's one link rule, like a plain
 * address in the output. Without a handler xterm.js asks with a native "Do you want to navigate to ...? WARNING" box, which this
 * never shows: a click opens by the setting, a ⌘-click the other way (openLink decides; it ignores anything that is not http or https).
 */
export interface OscLinkHandler {
  allowNonHttpProtocols: false
  activate(ev: MouseEvent, text: string): void
  hover(ev: MouseEvent, text: string): void
  leave(): void
}

export function oscLinkHandler(open: ((url: string, otherWay: boolean) => void) | undefined, onHover: ((url: string | null) => void) | undefined): OscLinkHandler {
  return {
    allowNonHttpProtocols: false,
    activate: (ev, text) => { open?.(text, ev.metaKey) },
    hover: (_ev, text) => { onHover?.(text) },
    leave: () => { onHover?.(null) },
  }
}
