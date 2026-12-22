/**
 * Browser fallback shim for Tauri bridge APIs.
 *
 * When the app is previewed or loaded in a standard web browser (outside the
 * Tauri native webview wrapper), `window.__TAURI_INTERNALS__` is undefined.
 * This shim provides minimal safe stubs so the app initializes and renders its
 * UI rather than crashing with unhandled exceptions.
 */
if (typeof window !== 'undefined' && !(window as any).__TAURI_INTERNALS__) {
  (window as any).__TAURI_INTERNALS__ = {
    __isFallbackShim: true,
    transformCallback: () => 0,
    invoke: async (cmd: string) => {
      switch (cmd) {
        case 'get_window_workspace':
          return null;
        case 'get_pending_import':
          return null;
        case 'get_last_workspace':
          return null;
        case 'open_workspace':
          return { path: '/workspace', is_valid: true };
        case 'get_documents':
          return [];
        case 'get_directory_tree':
          return { name: 'workspace', path: '/workspace', children: [] };
        default:
          return null;
      }
    },
  };
}
