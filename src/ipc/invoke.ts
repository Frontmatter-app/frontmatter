import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import type { IpcArgs, IpcCommand, IpcResult } from './generated';

export type { IpcCommand, IpcArgs, IpcResult };
export { IPC_COMMANDS } from './generated';

/**
 * Commands taking no arguments may be called with none; the rest must supply
 * theirs.
 */
// `{} extends Args` holds exactly when no property is required, which covers
// both a command taking nothing and one whose arguments are all optional.
type ArgsParam<C extends IpcCommand> = {} extends IpcArgs<C>
  ? [args?: IpcArgs<C>]
  : [args: IpcArgs<C>];

/**
 * Every legal `(command, args)` pairing, as a union of tuples.
 *
 * Supplying an explicit result type stops TypeScript inferring the command from
 * the first argument — it cannot infer one type parameter while another is
 * given — so the legacy overload cannot express "args matching this command"
 * through a type parameter. Matching against a union of concrete tuples checks
 * the pairing without needing inference at all.
 */
type AnyCall = { [C in IpcCommand]: [cmd: C, ...args: ArgsParam<C>] }[IpcCommand];

/**
 * Calls a Rust command over the Tauri bridge.
 *
 * The command name and its arguments are checked against the generated
 * contract, so renaming or removing a command on the Rust side becomes a
 * TypeScript error instead of a runtime rejection.
 *
 * Two forms exist while the codebase migrates:
 *
 *   invoke('git_add', { path, files })    // name + args + result all checked
 *   invoke<GitStatus>('git_status', ...)  // legacy: name checked, result asserted
 *
 * The second overload matches when an explicit result type is supplied. Prefer
 * the first; reach for a cast only when the generated result is `unknown`,
 * which means the command returns a custom Rust struct.
 *
 * Both forms check arguments. The legacy overload used to accept
 * `Record<string, unknown>`, which meant any arguments satisfied any command:
 * `invoke('remove_runtime', { language })` compiled cleanly against a command
 * taking `runtimeId`, and Remove was silently broken from the day it shipped.
 * Only the *result* type is escapable now.
 */
export function invoke<C extends IpcCommand>(
  cmd: C,
  ...args: ArgsParam<C>
): Promise<IpcResult<C>>;
export function invoke<R>(...call: AnyCall): Promise<R>;
export function invoke(cmd: string, args: Record<string, unknown> = {}): Promise<unknown> {
  return tauriInvoke(cmd, args);
}
