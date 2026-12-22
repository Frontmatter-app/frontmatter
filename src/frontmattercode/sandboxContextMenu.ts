import { showNativeContextMenu, type NativeContextMenuEntry } from '../menu/nativeContextMenu';
import { showAlertDialog, showConfirmDialog, showPromptDialog } from '../lib/tauriDialog';
import { computeDemoHash } from './recordWorkflow';
import type {
  FrontmatterCodeBlockSpec,
  FrontmatterCodeLayout,
  FrontmatterCodeMeta,
  FrontmatterCodePreviewMode,
} from './types';

export interface SandboxContextMenuOptions {
  spec: FrontmatterCodeBlockSpec;
  meta: FrontmatterCodeMeta;
  files: Record<string, string>;
  documentPath: string;
  position?: { x: number; y: number } | null;
  onUpdateOptions: (updates: Record<string, string | null>) => void;
  onEditSyntax: () => void;
  onReload: () => void;
}

interface BrowserChannelSpec {
  id: string;
  label: string;
  channels: Array<{ id: string; label: string }>;
}

// Dynamic channel names only — zero hardcoded browser version numbers.
const BROWSER_FAMILIES: BrowserChannelSpec[] = [
  {
    id: 'chromium',
    label: 'Chrome / Chromium',
    channels: [
      { id: 'chromium', label: 'Stable' },
      { id: 'chrome-beta', label: 'Beta' },
      { id: 'chrome-dev', label: 'Dev' },
      { id: 'chrome-canary', label: 'Canary' },
    ],
  },
  {
    id: 'msedge',
    label: 'Microsoft Edge',
    channels: [
      { id: 'msedge', label: 'Stable' },
      { id: 'msedge-beta', label: 'Beta' },
      { id: 'msedge-dev', label: 'Dev' },
      { id: 'msedge-canary', label: 'Canary' },
    ],
  },
  {
    id: 'firefox',
    label: 'Firefox',
    channels: [
      { id: 'firefox', label: 'Stable' },
      { id: 'firefox-nightly', label: 'Nightly' },
    ],
  },
  {
    id: 'webkit',
    label: 'WebKit (Safari)',
    channels: [{ id: 'webkit', label: 'Default' }],
  },
];

function docDirFromPath(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx === -1 ? '' : normalized.slice(0, idx);
}

async function resolveDemoAbsPath(documentPath: string, folder: string): Promise<string | null> {
  const relDir = docDirFromPath(documentPath);
  let base = relDir;

  if (!documentPath || !(documentPath.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(documentPath))) {
    try {
      const { invoke } = await import('../ipc/invoke');
      const ws =
        (await invoke('get_window_workspace', {})) ??
        (await invoke('get_last_workspace', {}));
      if (!ws) return null;
      base = relDir ? `${ws.replace(/\/+$/, '')}/${relDir}` : ws;
    } catch {
      return null;
    }
  }

  return `${base.replace(/\/+$/, '')}/${folder.replace(/^\/+/, '')}`;
}

async function setupGitHubActionsRecording(spec: FrontmatterCodeBlockSpec): Promise<void> {
  if (!spec.folder) {
    await showAlertDialog(
      'Demo folder required',
      'Move this sandbox into a folder (for example ```sandbox demos/example) before setting up GitHub Actions recording.',
    );
    return;
  }

  try {
    const { invoke } = await import('../ipc/invoke');
    const workspace =
      (await invoke('get_window_workspace', {})) ??
      (await invoke('get_last_workspace', {}));

    if (!workspace) {
      await showAlertDialog(
        'No workspace open',
        'Open a folder workspace in Frontmatter before setting up recording.',
      );
      return;
    }

    const isRepo = await invoke('git_is_repo', { path: workspace });
    if (!isRepo) {
      await showAlertDialog(
        'Git repository required',
        'GitHub Actions recording requires a git repository. Initialize git, or use Record Locally / Attach Video File instead.',
      );
      return;
    }

    if (!spec.browser && spec.requires.length === 0) {
      const proceed = await showConfirmDialog(
        'Use default Chromium?',
        'No browser or requires option is set on this block. Set up the recording workflow with default Chromium?',
      );
      if (!proceed) return;
    }

    await invoke('setup_sandbox_record_workflow', {
      workspacePath: workspace,
    });

    const shouldPush = await showConfirmDialog(
      'Commit & push to start recording?',
      'Created .github/workflows/record-sandbox.yml. Commit and push now to start GitHub Actions recording?',
    );
    if (!shouldPush) return;

    const message = await showPromptDialog(
      'Commit & Push',
      'Commit message:',
      `chore: record ${spec.folder}`,
    );
    if (!message?.trim()) return;

    await invoke('git_add', { path: workspace, files: ['.'] });
    await invoke('git_commit', { path: workspace, message: message.trim() });
    await invoke('git_push', { path: workspace });

    await showAlertDialog(
      'Pushed to GitHub',
      'Recording workflow was committed and pushed. Use "Show Recording Status" to check CI progress.',
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await showAlertDialog('Could not set up recording', message);
  }
}

async function runLocalRecording(options: SandboxContextMenuOptions): Promise<void> {
  const { spec, documentPath, onReload } = options;
  if (!spec.folder) {
    await showAlertDialog(
      'Demo folder required',
      'Move this sandbox into a folder before recording it locally with Playwright.',
    );
    return;
  }

  const browserLabel = spec.executable
    ? spec.executable
    : spec.browser
      ? `${spec.browser}${spec.browserVersion ? ` (${spec.browserVersion})` : ''}`
      : 'chromium (default)';

  const proceed = await showConfirmDialog(
    'Record locally with Playwright?',
    `Folder: ${spec.folder}\nBrowser: ${browserLabel}\n\nThis will run scripts/record-demos.ts and save the recorded media in the demo folder.`,
  );
  if (!proceed) return;

  try {
    const { invoke } = await import('../ipc/invoke');
    const summary = await invoke('record_sandbox_locally', {
      docDir: docDirFromPath(documentPath),
      folder: spec.folder,
      browser: spec.browser ?? null,
      executable: spec.executable ?? null,
      flags: spec.flags.length > 0 ? spec.flags : null,
    });
    onReload();
    await showAlertDialog('Recording complete', summary);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await showAlertDialog('Local recording failed', message);
  }
}

async function attachVideoFile(options: SandboxContextMenuOptions): Promise<void> {
  const { spec, meta, documentPath, onReload } = options;
  if (!spec.folder) {
    await showAlertDialog(
      'Demo folder required',
      'Move this sandbox into a folder before attaching a video file.',
    );
    return;
  }

  if (meta.video) {
    const replace = await showConfirmDialog(
      'Replace existing video?',
      'This demo already has a video configured in meta.json. Replace it with a new file?',
    );
    if (!replace) return;
  }

  const videoPath = await showPromptDialog(
    'Attach video file',
    'Enter a video filename or URL relative to the demo folder (e.g. ./demo.webm or ./demo.mp4):',
    typeof meta.video === 'string' ? meta.video : meta.video?.src ?? './demo.webm',
  );
  if (!videoPath?.trim()) return;

  try {
    const { invoke } = await import('../ipc/invoke');
    const docDir = docDirFromPath(documentPath);
    const nextMeta: FrontmatterCodeMeta = { ...meta, video: videoPath.trim() };
    await invoke('sandbox_write_file', {
      docDir,
      folder: spec.folder,
      fileName: 'meta.json',
      content: JSON.stringify(nextMeta, null, 2) + '\n',
    });
    onReload();
  } catch (err) {
    await showAlertDialog(
      'Could not attach video',
      err instanceof Error ? err.message : String(err),
    );
  }
}

function parseGitHubRepo(remoteUrl: string): { owner: string; repo: string } | null {
  const match = /github\.com[:/]([^/]+)\/([^/.]+?)(?:\.git)?\/?$/i.exec(remoteUrl.trim());
  if (!match) return null;
  return { owner: match[1], repo: match[2] };
}

async function fetchLatestCiStatus(): Promise<string> {
  try {
    const { invoke } = await import('../ipc/invoke');
    const workspace =
      (await invoke('get_window_workspace', {})) ??
      (await invoke('get_last_workspace', {}));
    if (!workspace) return 'No workspace open';

    const isRepo = await invoke('git_is_repo', { path: workspace });
    if (!isRepo) return 'Not a git repository';

    const remoteUrl = await invoke('git_get_remote_url', { path: workspace }).catch(() => '');
    const gh = parseGitHubRepo(remoteUrl);
    if (!gh) return 'No GitHub remote configured';

    const url = `https://api.github.com/repos/${gh.owner}/${gh.repo}/actions/workflows/record-sandbox.yml/runs?per_page=1`;
    const res = await invoke('forge_request', {
      kind: 'github',
      method: 'GET',
      url,
      headers: { Accept: 'application/vnd.github+json' },
    });

    if (res.status === 404) return 'Workflow not pushed yet';
    if (res.status < 200 || res.status >= 300) {
      return `GitHub API error (HTTP ${res.status})`;
    }

    const parsed = JSON.parse(res.body) as {
      workflow_runs?: Array<{
        status?: string;
        conclusion?: string | null;
        html_url?: string;
      }>;
    };
    const run = parsed.workflow_runs?.[0];
    if (!run) return 'No runs yet';

    const state =
      run.status === 'completed'
        ? `completed (${run.conclusion ?? 'unknown'})`
        : run.status ?? 'unknown';
    return run.html_url ? `${state}\nRun: ${run.html_url}` : state;
  } catch (err) {
    return `Unavailable (${err instanceof Error ? err.message : String(err)})`;
  }
}

async function showRecordingStatus(options: SandboxContextMenuOptions): Promise<void> {
  const { spec, meta, files } = options;
  const hash = computeDemoHash(files, {
    browser: spec.browser,
    flags: spec.flags,
    requires: spec.requires.length > 0 ? spec.requires : meta.requires,
  });
  const videoLabel = meta.video
    ? typeof meta.video === 'string'
      ? meta.video
      : meta.video.src
    : 'None';
  const browserLabel = spec.executable
    ? `Custom (${spec.executable})`
    : spec.browser
      ? `${spec.browser}${spec.browserVersion ? ` (${spec.browserVersion})` : ''}`
      : 'Chromium (default)';
  const ciStatus = await fetchLatestCiStatus();

  await showAlertDialog(
    'Recording status',
    `Folder: ${spec.folder ?? 'inline'}\nVideo: ${videoLabel}\nBrowser: ${browserLabel}\nContent hash: ${hash}\n\nCI: ${ciStatus}`,
  );
}

async function promptBrowserVersionOrPath(
  family: BrowserChannelSpec,
  spec: FrontmatterCodeBlockSpec,
  onUpdateOptions: SandboxContextMenuOptions['onUpdateOptions'],
): Promise<void> {
  const input = await showPromptDialog(
    `${family.label} — version or path`,
    'Enter a version (e.g. 136 or nightly) or an executable path:',
    spec.executable ?? spec.browserVersion ?? '',
  );
  if (input === null) return;
  const trimmed = input.trim();
  if (!trimmed) return;

  const looksLikePath =
    trimmed.includes('/') || trimmed.includes('\\') || /\.exe$/i.test(trimmed);

  if (looksLikePath) {
    onUpdateOptions({
      browser: family.id,
      executable: trimmed,
      'browser-version': null,
    });
  } else {
    onUpdateOptions({
      browser: family.id,
      'browser-version': trimmed,
      executable: null,
    });
  }
}

async function openDemoFolder(documentPath: string, folder: string | null): Promise<void> {
  if (!folder) {
    await showAlertDialog('Inline sandbox', 'This block has no folder on disk yet.');
    return;
  }
  const absPath = await resolveDemoAbsPath(documentPath, folder);
  if (!absPath) {
    await showAlertDialog('Cannot open folder', 'Open a workspace folder first.');
    return;
  }
  try {
    const { invoke } = await import('../ipc/invoke');
    await invoke('reveal_in_folder', { path: absPath });
  } catch (err) {
    await showAlertDialog(
      'Could not open folder',
      err instanceof Error ? err.message : String(err),
    );
  }
}

export function showSandboxContextMenu(options: SandboxContextMenuOptions): void {
  const { spec, meta, documentPath, position, onUpdateOptions, onEditSyntax, onReload } = options;

  const activeLayout: FrontmatterCodeLayout = spec.layout ?? meta.layout ?? 'split';
  const activePreview: FrontmatterCodePreviewMode =
    spec.previewMode ?? meta.previewMode ?? 'auto';

  const layoutEntries: NativeContextMenuEntry[] = [
    { id: 'layout_split', label: 'Split (Code + Preview)' },
    { id: 'layout_stacked', label: 'Stacked' },
    { id: 'layout_preview', label: 'Preview Only' },
    { id: 'layout_editor', label: 'Editor Only' },
  ].map((item) => {
    const mode = item.id.replace('layout_', '') as FrontmatterCodeLayout;
    return {
      id: item.id,
      label: item.label,
      checked: activeLayout === mode,
      onSelect: () => onUpdateOptions({ layout: mode }),
    };
  });

  const previewEntries: NativeContextMenuEntry[] = [
    { id: 'preview_auto', label: 'Auto (Live if supported, else Video)' },
    { id: 'preview_live', label: 'Live Preview' },
    { id: 'preview_video', label: 'Recorded Video' },
  ].map((item) => {
    const mode = item.id.replace('preview_', '') as FrontmatterCodePreviewMode;
    return {
      id: item.id,
      label: item.label,
      checked: activePreview === mode,
      onSelect: () => onUpdateOptions({ preview: mode }),
    };
  });

  const browserEntries: NativeContextMenuEntry[] = [
    ...BROWSER_FAMILIES.map((family): NativeContextMenuEntry => ({
      id: `browser_family_${family.id}`,
      label: family.label,
      subitems: [
        ...family.channels.map((ch) => ({
          id: `browser_ch_${ch.id}`,
          label: ch.label,
          checked: !spec.executable && spec.browser === ch.id && !spec.browserVersion,
          onSelect: () =>
            onUpdateOptions({
              browser: ch.id,
              'browser-version': null,
              executable: null,
            }),
        })),
        { divider: true },
        {
          id: `browser_custom_${family.id}`,
          label: 'Specify Version / Path…',
          onSelect: () => {
            void promptBrowserVersionOrPath(family, spec, onUpdateOptions);
          },
        },
      ],
    })),
    { divider: true },
    {
      id: 'browser_custom_exec',
      label: 'Custom Browser Executable…',
      checked: Boolean(spec.executable),
      onSelect: () => {
        void (async () => {
          const path = await showPromptDialog(
            'Custom browser executable',
            'Enter the full path to the browser binary:',
            spec.executable ?? '',
          );
          if (path?.trim()) {
            onUpdateOptions({ executable: path.trim(), 'browser-version': null });
          }
        })();
      },
    },
  ];

  void showNativeContextMenu(
    [
      {
        id: 'sandbox_layout',
        label: 'Layout',
        subitems: layoutEntries,
      },
      {
        id: 'sandbox_preview_mode',
        label: 'Preview Mode',
        subitems: previewEntries,
      },
      {
        id: 'sandbox_record',
        label: 'Record Example',
        subitems: [
          {
            id: 'record_local',
            label: 'Record Locally (Playwright)',
            onSelect: () => {
              void runLocalRecording(options);
            },
          },
          {
            id: 'record_github',
            label: 'Record on GitHub Actions',
            onSelect: () => {
              void setupGitHubActionsRecording(spec);
            },
          },
          {
            id: 'record_attach',
            label: 'Attach Video File…',
            onSelect: () => {
              void attachVideoFile(options);
            },
          },
          { divider: true },
          {
            id: 'record_browser',
            label: 'Target Browser',
            subitems: browserEntries,
          },
          { divider: true },
          {
            id: 'record_status',
            label: 'Show Recording Status',
            onSelect: () => {
              void showRecordingStatus(options);
            },
          },
        ],
      },
      { divider: true },
      {
        id: 'sandbox_edit_syntax',
        label: 'Edit Block Syntax',
        onSelect: onEditSyntax,
      },
      {
        id: 'sandbox_open_folder',
        label: 'Open Demo Folder',
        onSelect: () => {
          void openDemoFolder(documentPath, spec.folder);
        },
      },
      {
        id: 'sandbox_reload',
        label: 'Reload Demo',
        onSelect: onReload,
      },
    ],
    position,
  );
}
