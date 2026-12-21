import { listen } from "@tauri-apps/api/event";
import { invoke } from "../ipc/invoke";
import type { LocalModelInfo } from "../ipc/generated";

export type { LocalModelInfo };

export interface LocalModelProgress {
  modelId: string;
  downloadedBytes: number;
  totalBytes: number;
  status: "downloading" | "completed" | "cancelled" | "error";
  error: string | null;
}

export interface LocalModelPort {
  listModels(): Promise<LocalModelInfo[]>;
  downloadModel(modelId: string): Promise<LocalModelInfo>;
  cancelDownload(modelId: string): Promise<void>;
  deleteModel(modelId: string): Promise<void>;
  checkGrammar(
    modelId: string,
    text: string,
    styleHints: string[],
    language?: string | null,
  ): Promise<string>;
  onProgress(handler: (progress: LocalModelProgress) => void): () => void;
}

const isTauriEnv = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export const tauriLocalModelAdapter: LocalModelPort = {
  listModels: () => invoke("list_local_models"),
  downloadModel: (modelId) => invoke("download_local_model", { modelId }),
  cancelDownload: async (modelId) => {
    await invoke("cancel_local_model_download", { modelId });
  },
  deleteModel: async (modelId) => {
    await invoke("delete_local_model", { modelId });
  },
  checkGrammar: (modelId, text, styleHints, language) =>
    invoke("check_grammar_local_llm", {
      modelId,
      text,
      styleHints,
      language: language ?? null,
    }),
  onProgress: (handler) => {
    let unlisten: (() => void) | null = null;
    let disposed = false;
    void listen<LocalModelProgress>("local-model-progress", (event) => {
      handler(event.payload);
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  },
};

export const FALLBACK_MODEL_CATALOG: LocalModelInfo[] = [
  {
    id: "qwen2.5-0.5b-instruct-q4_k_m",
    name: "Qwen 2.5 0.5B Instruct",
    description: "Fastest option for basic grammar and agreement fixes on low-RAM laptops.",
    languages: "Multilingual (29+ langs)",
    filename: "qwen2.5-0.5b-instruct-q4_k_m.gguf",
    sizeBytes: 491_000_000,
    ramMb: 900,
    recommended: false,
    downloaded: false,
    downloadedBytes: 0,
    path: null,
    downloading: false,
    runtimeAvailable: false,
  },
  {
    id: "llama-3.2-1b-instruct-q4_k_m",
    name: "Llama 3.2 1B Instruct",
    description: "Balanced speed and grammar accuracy for everyday writing.",
    languages: "EN, DE, FR, IT, PT, HI, ES, TH",
    filename: "Llama-3.2-1B-Instruct-Q4_K_M.gguf",
    sizeBytes: 808_000_000,
    ramMb: 1400,
    recommended: false,
    downloaded: false,
    downloadedBytes: 0,
    path: null,
    downloading: false,
    runtimeAvailable: false,
  },
  {
    id: "qwen2.5-1.5b-instruct-q4_k_m",
    name: "Qwen 2.5 1.5B Instruct",
    description: "Best small multilingual model for grammar, punctuation, and concise phrasing.",
    languages: "Multilingual (29+ langs)",
    filename: "qwen2.5-1.5b-instruct-q4_k_m.gguf",
    sizeBytes: 1_120_000_000,
    ramMb: 1800,
    recommended: true,
    downloaded: false,
    downloadedBytes: 0,
    path: null,
    downloading: false,
    runtimeAvailable: false,
  },
  {
    id: "gemma-2-2b-it-q4_k_m",
    name: "Gemma 2 2B Instruct",
    description: "Strong natural rewrites and clarity suggestions.",
    languages: "Broad multilingual",
    filename: "gemma-2-2b-it-Q4_K_M.gguf",
    sizeBytes: 1_710_000_000,
    ramMb: 2600,
    recommended: false,
    downloaded: false,
    downloadedBytes: 0,
    path: null,
    downloading: false,
    runtimeAvailable: false,
  },
  {
    id: "qwen2.5-3b-instruct-q4_k_m",
    name: "Qwen 2.5 3B Instruct",
    description: "Highest local quality for complex sentences and tone.",
    languages: "Multilingual (29+ langs)",
    filename: "qwen2.5-3b-instruct-q4_k_m.gguf",
    sizeBytes: 2_100_000_000,
    ramMb: 3200,
    recommended: false,
    downloaded: false,
    downloadedBytes: 0,
    path: null,
    downloading: false,
    runtimeAvailable: false,
  },
];

export function createInMemoryLocalModelAdapter(
  initial: LocalModelInfo[] = FALLBACK_MODEL_CATALOG,
): LocalModelPort {
  const models = initial.map((m) => ({ ...m }));
  const listeners = new Set<(progress: LocalModelProgress) => void>();

  return {
    listModels: async () => models.map((m) => ({ ...m })),
    downloadModel: async (modelId) => {
      const target = models.find((m) => m.id === modelId);
      if (!target) throw new Error(`Unknown model: ${modelId}`);
      target.downloaded = true;
      target.downloadedBytes = target.sizeBytes;
      target.path = `/memory/models/${target.filename}`;
      target.downloading = false;
      for (const listener of listeners) {
        listener({
          modelId,
          downloadedBytes: target.sizeBytes,
          totalBytes: target.sizeBytes,
          status: "completed",
          error: null,
        });
      }
      return { ...target };
    },
    cancelDownload: async () => {},
    deleteModel: async (modelId) => {
      const target = models.find((m) => m.id === modelId);
      if (!target) return;
      target.downloaded = false;
      target.downloadedBytes = 0;
      target.path = null;
      target.downloading = false;
    },
    checkGrammar: async (_modelId, text) => text,
    onProgress: (handler) => {
      listeners.add(handler);
      return () => {
        listeners.delete(handler);
      };
    },
  };
}

const fallbackAdapter = createInMemoryLocalModelAdapter();

export function getLocalModelPort(): LocalModelPort {
  return isTauriEnv() ? tauriLocalModelAdapter : fallbackAdapter;
}
