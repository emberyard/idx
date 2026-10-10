/**
 * The renderer's view of the host. One of exactly two files that know the protocol's shapes
 * (the other is `client.ts`, which translates between this map and the wire).
 *
 * MERGE NOTE: the entity types below MIRROR `@idx/protocol/schemas` (subsystem A) so this worktree
 * compiles on its own. At merge replace the "Entities" block with
 *   export type { Project, Profile, Session, Message, Part, Permission, Attention, FileChange,
 *     PermissionMode, PermissionDecision, PanelLayout, Window as WireWindow } from '@idx/protocol/schemas';
 */

// ---------- Entities (mirror of @idx/protocol/schemas) ----------
export interface Project {
  id: string; name: string; path: string; kind: 'repo' | 'sandbox';
  createdAt: number; lastOpenedAt: number; pinned: boolean; archived: boolean;
}
export interface Profile { id: string; label: string; provider: 'claude' | 'gemini'; env: Record<string, string> }
export type PermissionMode = 'ask' | 'plan' | 'auto';
export type SessionStatus = 'idle' | 'working' | 'needs_you' | 'done' | 'error';
export interface Session {
  id: string; projectId: string; profileId: string; kind: 'claude' | 'gemini' | 'shell'; title: string;
  status: SessionStatus;
  providerSessionId?: string; model?: string; permissionMode?: PermissionMode; lastError?: string;
  createdAt: number; updatedAt: number; lastEventAt: number; pinned: boolean; archived: boolean;
}
export interface FileChange { path: string; add: number; del: number }
export type Part =
  | { type: 'text'; text: string }
  | { type: 'image'; path: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; id: string; output: string; isError: boolean }
  | { type: 'thinking'; text: string }
  | { type: 'worked'; durationMs: number; toolCount: number }
  | { type: 'files_changed'; files: FileChange[] };
export interface Message {
  id: string; sessionId: string; role: 'user' | 'assistant' | 'tool' | 'system'; parts: Part[]; ts: number;
  checkpointId?: string;
}
export type PermissionDecision = 'allow' | 'always' | 'deny';
export interface Permission {
  id: string; sessionId: string; tool: string; input: unknown; suggestions?: unknown[];
  resolvedAs?: PermissionDecision | 'cancelled'; ts: number;
  toolUseId?: string; title?: string; description?: string; displayName?: string; blockedPath?: string;
  decisionReason?: string; allowAlways?: boolean; defaultToNo?: boolean; isQuestion?: boolean;
}
export interface Attention { sessionId: string; projectId: string; kind: 'permission' | 'question' | 'done' | 'error'; since: number }
/** Wire layout (loose object; the renderer adds `rightPanelTab`). */
export interface PanelLayout {
  sidebarCollapsed?: boolean; sidebarWidth?: number;
  rightPanel?: PanelTab | null; rightPanelWidth?: number; rightPanelTab?: PanelTab;
  activeSessionByProject?: Record<string, string>;
  [k: string]: unknown;
}
export interface Bounds { x: number; y: number; width: number; height: number }
export interface WireWindow { id: string; bounds: Bounds; projectIds: string[]; activeProjectId: string | null; layout: PanelLayout }

// ---------- Renderer-facing shapes ----------
export type PanelTab = 'files' | 'browser' | 'diff' | 'terminal';
export type ConnectionStatus = 'connecting' | 'open' | 'closed';
export interface FileNode { name: string; path: string; kind: 'file' | 'dir'; size?: number; children?: FileNode[] }
export type FileContent = { kind: 'text'; text: string } | { kind: 'binary'; mime: string; size: number };
export interface SlashCommand { name: string; description: string; argumentHint?: string }
export interface ModelInfo { value: string; displayName: string; description?: string }
export interface FileDiff { path: string; patch: string; add: number; del: number }
export interface AttachmentRef { path: string; kind: 'image' | 'file' }
export interface RendererLayout { sidebarOpen: boolean; rightPanel: { open: boolean; tab: PanelTab } }
/** Window as the renderer sees it (layout translated by client.ts). */
export type Window = Omit<WireWindow, 'layout'> & { layout: RendererLayout };
/** GAP (subsystem-d): host may add a one-line summary. */
export type AttentionItem = Attention & { summary?: string };
export type SendDelivery = 'queue' | 'redirect';
/** Subsystem E's terminal launch spec (claude handoff for terminal-only commands). */
export type TerminalLaunch = { type: 'claude-handoff'; sessionId: string; remoteControl: boolean };
type Empty = Record<string, never>;

export interface RpcMap {
  'project.list': { params: Empty; result: Project[] };
  'project.create': { params: { path: string }; result: Project };
  'project.createSandbox': { params: Empty; result: Project };
  'project.open': { params: { projectId: string; windowId: string }; result: Project };
  'session.list': { params: { projectId: string }; result: Session[] };
  'session.messages': { params: { sessionId: string }; result: { messages: Message[]; pendingPermissions: Permission[] } };
  'session.create': {
    params: { projectId: string; profileId: string; kind: 'claude'; permissionMode: PermissionMode; model?: string };
    result: Session;
  };
  'session.send': {
    params: { sessionId: string; text: string; attachments: AttachmentRef[]; delivery?: SendDelivery };
    result: void;
  };
  'session.interrupt': { params: { sessionId: string }; result: void };
  'session.answerPermission': {
    params: { sessionId: string; permissionId: string; decision: PermissionDecision };
    result: void;
  };
  'session.setModel': { params: { sessionId: string; model: string }; result: void };
  'session.setMode': { params: { sessionId: string; mode: PermissionMode }; result: void };
  'session.commands': { params: { projectId: string; sessionId?: string }; result: SlashCommand[] };
  'session.models': { params: { profileId: string }; result: ModelInfo[] };
  'session.diff': { params: { sessionId: string; messageId: string }; result: FileDiff[] };
  'terminal.open': {
    params: { projectId: string; cols: number; rows: number; sessionId?: string; launch?: TerminalLaunch };
    result: { terminalId: string };
  };
  'terminal.write': { params: { terminalId: string; data: string }; result: void };
  'terminal.resize': { params: { terminalId: string; cols: number; rows: number }; result: void };
  'terminal.close': { params: { terminalId: string }; result: void };
  /** One directory level (`dir` relative to the project root, '' = root). */
  'files.tree': { params: { projectId: string; dir?: string }; result: FileNode[] };
  'files.read': { params: { projectId: string; path: string }; result: FileContent };
  'files.watch': { params: { projectId: string }; result: void };
  'attention.list': { params: Empty; result: AttentionItem[] };
  'window.list': { params: Empty; result: Window[] };
  'window.saveLayout': { params: { windowId: string; layout: RendererLayout }; result: void };
  'profile.list': { params: Empty; result: Profile[] };
  'host.version': { params: Empty; result: { version: string } };
}

export type SessionEvent =
  | { sessionId: string; type: 'message'; message: Message }
  | { sessionId: string; type: 'delta'; messageId: string; kind: 'text' | 'thinking'; text: string }
  | { sessionId: string; type: 'permission'; permission: Permission }
  | { sessionId: string; type: 'status'; status: Session['status'] }
  | { sessionId: string; type: 'session'; session: Session };

export interface EventMap {
  'session.event': SessionEvent;
  'terminal.data': { terminalId: string; data: string };
  'attention.changed': { items: AttentionItem[] };
  'project.changed': { project: Project };
  'files.changed': { projectId: string; paths: string[] };
  'window.changed': { window: Window };
}

export interface HostClient {
  call<M extends keyof RpcMap>(method: M, params: RpcMap[M]['params']): Promise<RpcMap[M]['result']>;
  on<E extends keyof EventMap>(event: E, handler: (payload: EventMap[E]) => void): () => void;
  onStatus(handler: (s: ConnectionStatus) => void): () => void;
  close(): void;
}
