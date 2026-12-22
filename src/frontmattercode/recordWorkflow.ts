export const CALLER_WORKFLOW_PATH = '.github/workflows/record-sandbox.yml';

/**
 * Generates the tiny caller GitHub Actions workflow that delegates all
 * Playwright/ffmpeg setup to the reusable workflow in
 * `Frontmatter-app/frontmattercode`.
 */
export function generateCallerWorkflowYaml(): string {
  return `name: Record Sandboxes

on:
  workflow_dispatch:
    inputs:
      demo:
        description: Optional demo folder name to record
        required: false
        type: string
        default: ''

permissions:
  contents: write

jobs:
  record:
    uses: Frontmatter-app/frontmattercode/.github/workflows/record-sandbox.yml@main
    with:
      demo: \${{ inputs.demo }}
`;
}

/**
 * Computes a deterministic, dependency-free FNV-1a hex hash of a demo folder's
 * files and recording options so Frontmatter can tell when a recorded video is
 * stale without spawning git or node.
 */
export function computeDemoHash(
  files: Record<string, string>,
  options: { browser?: string; flags?: readonly string[]; requires?: unknown } = {},
): string {
  const parts: string[] = [];
  for (const key of Object.keys(files).sort()) {
    parts.push(`f:${key}\0${files[key]}`);
  }
  if (options.browser) parts.push(`browser:${options.browser}`);
  if (options.flags?.length) parts.push(`flags:${options.flags.join(' ')}`);
  if (options.requires) parts.push(`requires:${JSON.stringify(options.requires)}`);

  const payload = parts.join('\n---\n');
  let hash = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
