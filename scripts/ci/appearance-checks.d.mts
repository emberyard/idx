// Types for appearance-checks.mjs (IDX-1154), so the vitest configs and the protocol test can import it under strict TypeScript.
export declare const APPEARANCE_FILES: string[];
export declare function appearanceFiles(pkgDir: string): string[];
export declare function appearanceTestConfig(pkgDir: string, mode?: string): { include?: string[]; exclude?: string[]; passWithNoTests?: boolean };
