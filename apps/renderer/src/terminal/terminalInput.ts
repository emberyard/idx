/** ticket 2002: where a terminal's keys go (xterm's own input), for `takeTerminalKeys`. */
export const terminalInput = (terminalId: string): string => `[data-terminal-id="${CSS.escape(terminalId)}"] textarea`;
/** The terminal tab in front in the right panel. */
export const PANEL_TERMINAL_INPUT = '[data-close-pane="panel"] [role="tabpanel"][id^="terminal-panel-"]:not([hidden]) textarea';
