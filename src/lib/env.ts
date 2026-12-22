export const isTauri: boolean =
  typeof window !== 'undefined' &&
  ((typeof (window as any).__TAURI_INTERNALS__ !== 'undefined' &&
    !(window as any).__TAURI_INTERNALS__?.__isFallbackShim) ||
    typeof (window as any).__TAURI__ !== 'undefined');
