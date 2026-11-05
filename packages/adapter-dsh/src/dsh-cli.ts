import { DSH_CLI } from '@idx/protocol/config'

/** `dsh --version` output -> the version, or undefined when it is not a dsh build id. */
export function parseDshVersion(stdout: string): string | undefined {
  return new RegExp(DSH_CLI.versionPattern, 'm').exec(stdout.trim())?.[1]
}
