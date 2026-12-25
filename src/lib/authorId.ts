let cached: string | null = null;

/**
 * The name that should appear on notes and suggestions.
 */
export async function resolveAuthorId(_workspacePath?: string | null): Promise<string> {
  if (cached) return cached;
  cached = 'You';
  return cached;
}

export function resetAuthorIdCache(): void {
  cached = null;
}
