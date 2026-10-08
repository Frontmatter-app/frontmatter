import { EditorView } from '@codemirror/view';
import { invoke } from '../../filesystem/tauriCommands';
import { getCurrentUser } from '../../auth/session';
import { getContextFromYdoc } from '../../images/imageContext';
import { referenceContextField, setBlockExecutingEffect } from './referenceContext';
import { renderKernelOutputs, type RichOutput } from './kernelOutput';

/** A language this build knows how to run, as described by Rust. */
export interface LanguageInfo {
  id: string;
  aliases: string[];
  extension: string;
  kind: string;
  executables: string[];
}

/** The refusal `execute_block` returns for an untrusted workspace. */
const UNTRUSTED = 'WORKSPACE_NOT_TRUSTED';

/**
 * The language catalog, fetched once.
 *
 * This file used to carry its own `normalizeLanguage`/`detectLanguage` pair,
 * narrower than the table in Rust, so a language could pass the check here and
 * be rejected by the executor — or worse, be guessed at. There is one table
 * now and it lives on the Rust side.
 */
let catalogPromise: Promise<LanguageInfo[]> | null = null;

export function languageCatalog(): Promise<LanguageInfo[]> {
  catalogPromise ??= invoke<LanguageInfo[]>('list_languages').catch((e) => {
    catalogPromise = null;
    throw e;
  });
  return catalogPromise;
}

/** Test seam, and the reset used when a workspace changes. */
export function __resetLanguageCatalog(seed?: LanguageInfo[]) {
  catalogPromise = seed ? Promise.resolve(seed) : null;
}

/** Resolves a fence's language word to its canonical id, or null. */
export function canonicalLanguage(raw: string | undefined, catalog: LanguageInfo[]): string | null {
  const needle = (raw ?? '').trim().toLowerCase();
  if (!needle || needle === 'text') return null;
  // A fence word carrying attributes is not a language.
  if (needle.includes('=')) return null;

  const match = catalog.find((lang) => lang.id === needle || lang.aliases.includes(needle));
  return match?.id ?? null;
}

function markExecuting(view: EditorView, uuid: string, running: boolean) {
  if (!view.dom.isConnected) return;
  view.dispatch({ effects: setBlockExecutingEffect.of({ uuid, running }) });
}

async function alert(title: string, description: string) {
  try {
    await invoke('show_alert_dialog', { title, description });
  } catch {
    console.error(`${title}: ${description}`);
  }
}

/**
 * Asks the user whether this workspace may run code, once.
 *
 * A code block can arrive from anyone with write access to a shared document,
 * and running one executes it locally with the user's own privileges.
 */
async function requestTrust(): Promise<boolean> {
  const granted = await invoke<boolean>('show_confirm_dialog', {
    title: 'Run code from this workspace?',
    description:
      'Code blocks run on this computer with your files and network access. ' +
      'Only trust a workspace if you trust everyone who can write to its documents.',
  }).catch(() => false);

  if (!granted) return false;

  try {
    await invoke('trust_workspace');
    return true;
  } catch (e: any) {
    await alert('Could Not Trust Workspace', e?.message || String(e));
    return false;
  }
}

export interface ExecutionOutcome {
  stdout: string;
  stderr: string;
  success: boolean;
  truncated: boolean;
  /** Rich output from a kernel. Empty for the one-shot script engine. */
  outputs?: RichOutput[];
}

export async function executeBlockAndGetOutput(
  view: EditorView,
  uuid: string,
  wsObj: any,
): Promise<string | null> {
  const catalog = await languageCatalog().catch(() => [] as LanguageInfo[]);
  const language = canonicalLanguage(wsObj?.object_type?.language, catalog);

  // Guessing the language meant a prose block could be piped through whatever
  // interpreter happened to be marked default.
  if (!language) {
    await alert(
      'Unknown Language',
      'This block does not declare a language that Frontmatter can run. Add one to the code fence, for example ```python.',
    );
    return null;
  }

  const runtimes = await invoke<any[]>('list_runtimes');
  const candidates = runtimes.filter((r) => canonicalLanguage(r.language, catalog) === language);
  // `is_default` was recorded and then never consulted; it decides now.
  const runtime = candidates.find((r) => r.is_default) ?? candidates[0];

  if (!runtime?.executable_path?.trim()) {
    await alert(
      'Runtime Not Configured',
      `No runtime is configured for "${language}". Settings → Code Blocks can detect the ones installed on this machine.`,
    );
    return null;
  }

  // The previous run's output would otherwise still be on screen when this
  // one starts.
  view.state.field(referenceContextField).liveOutput.clear(uuid);
  markExecuting(view, uuid, true);
  try {
    const result = await runBlock(uuid, language, wsObj, runtime.executable_path);
    if (result === null) return null;

    // Images have to land in the document's asset store, which needs to know
    // which document is open.
    const { ydoc } = view.state.field(referenceContextField);
    const context = ydoc ? getContextFromYdoc(ydoc, getCurrentUser()?.id) : null;

    const streams = {
      stdout: result.stdout,
      stderr: result.success
        ? result.stderr
        : result.stderr || 'Process exited with non-zero status.',
    };

    return await renderKernelOutputs(result.outputs ?? [], streams, context);
  } catch (e: any) {
    await alert('Execution Failed', `Could not run code block: ${e?.message ?? String(e)}`);
    return null;
  } finally {
    markExecuting(view, uuid, false);
  }
}

async function runBlock(
  uuid: string,
  language: string,
  wsObj: any,
  runtimePath: string,
): Promise<ExecutionOutcome | null> {
  const request = {
    object_uuid: uuid,
    language,
    code: wsObj.content || '',
    runtime_path: runtimePath,
    session_id: wsObj.object_type?.session || null,
    continue_of: wsObj.object_type?.continue_of || null,
    working_dir: null,
    timeout_secs: null,
  };

  try {
    return await invoke<ExecutionOutcome>('execute_block', { request });
  } catch (e: any) {
    const message = typeof e === 'string' ? e : e?.message || '';
    if (!message.includes(UNTRUSTED)) throw e;

    // First run in this workspace: ask, then retry once if granted.
    if (!(await requestTrust())) return null;
    return await invoke<ExecutionOutcome>('execute_block', { request });
  }
}
