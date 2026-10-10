import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';

export const notFound = (what: string, id: string): RpcError => new RpcError(RpcErrorCode.NotFound, `Unknown ${what}: ${id}`);
export const conflict = (message: string): RpcError => new RpcError(RpcErrorCode.Conflict, message);
export const invalid = (message: string): RpcError => new RpcError(RpcErrorCode.InvalidParams, message);
