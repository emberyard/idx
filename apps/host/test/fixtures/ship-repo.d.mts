export const gitEnv: Record<string, string>;
export interface ShipRepo {
  scratch: string; repo: string; remote: string; bin: string; ghBinary: string; statePath: string; callsPath: string; env: Record<string, string | undefined>;
  git: (args: string[], cwd?: string) => string;
  gh: (patch: Record<string, unknown>) => void;
  ghCalls: () => Array<{ argv: string[]; cwd: string; stdin: string }>;
  cleanup: () => void;
}
export function makeShipRepo(opts?: { scratch?: string; identity?: boolean }): ShipRepo;
