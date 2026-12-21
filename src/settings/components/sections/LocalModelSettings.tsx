import React, { useCallback, useEffect, useState } from "react";
import { Check, Download, Loader2, Sparkles, Trash2, X } from "lucide-react";
import { useSettingsStore, DEFAULT_SETTINGS } from "../../settingsStore";
import { SettingRow } from "../SettingRow";
import {
  getLocalModelPort,
  type LocalModelInfo,
  type LocalModelProgress,
} from "../../../review/localModelPort";
import { useWriterProfileStore } from "../../../review/writerProfile";
import { showToast } from "../../../lib/toast";

const LOCAL_MODEL_LANGUAGES = [
  { value: "auto", label: "Auto-detect" },
  { value: "English", label: "English" },
  { value: "Spanish", label: "Spanish" },
  { value: "French", label: "French" },
  { value: "German", label: "German" },
  { value: "Portuguese", label: "Portuguese" },
  { value: "Italian", label: "Italian" },
  { value: "Dutch", label: "Dutch" },
  { value: "Polish", label: "Polish" },
  { value: "Russian", label: "Russian" },
  { value: "Arabic", label: "Arabic" },
  { value: "Hindi", label: "Hindi" },
  { value: "Japanese", label: "Japanese" },
  { value: "Korean", label: "Korean" },
  { value: "Chinese", label: "Chinese" },
];

function formatSize(bytes: number): string {
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
  return `${Math.round(bytes / 1_000_000)} MB`;
}

export function LocalModelSettings() {
  const settings = useSettingsStore((s) => s.settings);
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const profile = useWriterProfileStore((s) => s.profile);
  const forgetWord = useWriterProfileStore((s) => s.forgetWord);
  const resetProfile = useWriterProfileStore((s) => s.resetProfile);

  const [models, setModels] = useState<LocalModelInfo[]>([]);
  const [progressById, setProgressById] = useState<Record<string, LocalModelProgress>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const port = getLocalModelPort();

  const refresh = useCallback(async () => {
    try {
      setError(null);
      const list = await port.listModels();
      setModels(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [port]);

  useEffect(() => {
    void refresh();
    return port.onProgress((progress) => {
      setProgressById((prev) => ({ ...prev, [progress.modelId]: progress }));
      if (progress.status === "completed" || progress.status === "cancelled" || progress.status === "error") {
        void refresh();
      }
    });
  }, [port, refresh]);

  const handleDownload = async (modelId: string) => {
    setProgressById((prev) => ({
      ...prev,
      [modelId]: { modelId, downloadedBytes: 0, totalBytes: 1, status: "downloading", error: null },
    }));
    try {
      const info = await port.downloadModel(modelId);
      if (!settings.localLlmModelId) {
        updateSettings({ localLlmModelId: info.id, localLlmEnabled: true });
      }
      await refresh();
      showToast(`Downloaded ${info.name}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.toLowerCase().includes("cancel")) {
        showToast(msg);
      }
      await refresh();
    }
  };

  const handleCancel = async (modelId: string) => {
    await port.cancelDownload(modelId);
  };

  const handleDelete = async (model: LocalModelInfo) => {
    try {
      await port.deleteModel(model.id);
      if (settings.localLlmModelId === model.id) {
        updateSettings({ localLlmModelId: null, localLlmEnabled: false });
      }
      await refresh();
      showToast(`Deleted ${model.name}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSelect = (modelId: string) => {
    updateSettings({ localLlmModelId: modelId, localLlmEnabled: true });
  };

  const runtimeUnavailable = models.length > 0 && models.every((m) => !m.runtimeAvailable);
  const learnedRuleCount = Object.keys(profile.ruleStats).length;

  return (
    <div className="flex flex-col gap-4">
      <h3 className="text-base font-bold flex items-center gap-2">
        <Sparkles className="w-5 h-5 text-[var(--editor-link-color)]" />
        Local Model
      </h3>

      <SettingRow
        settingKey="localLlmEnabled"
        label="Deep Check"
        description="Run grammar and rewrite checks on this machine with llama.cpp."
        modified={settings.localLlmEnabled !== DEFAULT_SETTINGS.localLlmEnabled}
        onReset={() => updateSettings({ localLlmEnabled: DEFAULT_SETTINGS.localLlmEnabled })}
      >
        <button
          type="button"
          onClick={() => updateSettings({ localLlmEnabled: !settings.localLlmEnabled })}
          className="cursor-pointer py-1.5 px-3 bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl font-medium text-xs flex items-center gap-2 select-none hover:bg-black/10 dark:hover:bg-white/10"
        >
          <span className={`w-2 h-2 rounded-full ${settings.localLlmEnabled ? "bg-emerald-500" : "bg-gray-400"}`} />
          {settings.localLlmEnabled ? "Enabled" : "Disabled"}
        </button>
      </SettingRow>

      <SettingRow
        settingKey="localLlmLanguage"
        label="Language"
        description="Keep corrections in this language without translating."
        modified={settings.localLlmLanguage !== DEFAULT_SETTINGS.localLlmLanguage}
        onReset={() => updateSettings({ localLlmLanguage: DEFAULT_SETTINGS.localLlmLanguage })}
      >
        <select
          value={settings.localLlmLanguage}
          onChange={(e) => updateSettings({ localLlmLanguage: e.target.value })}
          className="p-1.5 text-xs bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl outline-none"
        >
          {LOCAL_MODEL_LANGUAGES.map((lang) => (
            <option key={lang.value} value={lang.value}>
              {lang.label}
            </option>
          ))}
        </select>
      </SettingRow>

      {runtimeUnavailable && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-800 dark:text-amber-300">
          Built without <span className="font-mono">local-llm</span> (requires <span className="font-mono">cmake</span>). Rebuild with <span className="font-mono">--features local-llm</span> to run inference.
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-xs opacity-60 py-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading models…
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {models.map((model) => {
            const prog = progressById[model.id];
            const isDownloading = model.downloading || prog?.status === "downloading";
            const pct =
              prog && prog.totalBytes > 0
                ? Math.min(100, Math.round((prog.downloadedBytes / prog.totalBytes) * 100))
                : 0;
            const isActive = settings.localLlmEnabled && settings.localLlmModelId === model.id;

            return (
              <div
                key={model.id}
                className="rounded-xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.02] p-3 flex flex-col gap-2"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-semibold">{model.name}</span>
                      {model.recommended && (
                        <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-600 dark:text-blue-400">
                          Recommended
                        </span>
                      )}
                      {isActive && (
                        <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                          Active
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] opacity-70 mt-0.5">{model.description}</div>
                    <div className="text-[10px] opacity-55 mt-1 font-mono">
                      {formatSize(model.sizeBytes)} &middot; ~{(model.ramMb / 1000).toFixed(1)} GB RAM &middot; {model.languages}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    {isDownloading ? (
                      <button
                        type="button"
                        onClick={() => void handleCancel(model.id)}
                        className="cursor-pointer py-1 px-2.5 rounded-lg border border-black/10 dark:border-white/10 bg-black/5 dark:bg-white/5 text-[11px] font-medium flex items-center gap-1 hover:bg-black/10 dark:hover:bg-white/10"
                      >
                        <X className="w-3 h-3" /> Cancel
                      </button>
                    ) : model.downloaded ? (
                      <>
                        {!isActive && (
                          <button
                            type="button"
                            onClick={() => handleSelect(model.id)}
                            className="cursor-pointer py-1 px-2.5 rounded-lg bg-blue-500 hover:bg-blue-600 text-white text-[11px] font-medium flex items-center gap-1"
                          >
                            <Check className="w-3 h-3" /> Use
                          </button>
                        )}
                        <button
                          type="button"
                          title={`Delete ${model.name}`}
                          onClick={() => void handleDelete(model)}
                          className="cursor-pointer p-1.5 rounded-lg border border-black/10 dark:border-white/10 hover:bg-rose-500/10 hover:border-rose-500/30 hover:text-rose-600 dark:hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleDownload(model.id)}
                        className="cursor-pointer py-1 px-2.5 rounded-lg border border-black/10 dark:border-white/10 bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 text-[11px] font-medium flex items-center gap-1"
                      >
                        <Download className="w-3 h-3" /> Download
                      </button>
                    )}
                  </div>
                </div>

                {isDownloading && (
                  <div className="flex flex-col gap-1">
                    <div className="h-1.5 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-blue-500 transition-all duration-150"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="text-[10px] opacity-60 font-mono">
                      {pct}% ({formatSize(prog?.downloadedBytes ?? 0)})
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="pt-3 border-t border-black/10 dark:border-white/10 flex flex-col gap-2.5">
        <SettingRow
          settingKey="adaptiveLearning"
          label="Adaptive Writing Profile"
          description={
            learnedRuleCount > 0 || profile.preferredEdits.length > 0
              ? `Tracking ${learnedRuleCount} rules and ${profile.preferredEdits.length} preferred edits.`
              : "Learns locally from accepted fixes and dismissals."
          }
          modified={settings.adaptiveLearning !== DEFAULT_SETTINGS.adaptiveLearning}
          onReset={() => updateSettings({ adaptiveLearning: DEFAULT_SETTINGS.adaptiveLearning })}
        >
          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={() => updateSettings({ adaptiveLearning: !settings.adaptiveLearning })}
              className="cursor-pointer py-1.5 px-3 bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl font-medium text-xs flex items-center gap-2 select-none hover:bg-black/10 dark:hover:bg-white/10"
            >
              <span className={`w-2 h-2 rounded-full ${settings.adaptiveLearning ? "bg-emerald-500" : "bg-gray-400"}`} />
              {settings.adaptiveLearning ? "On" : "Off"}
            </button>
            <button
              type="button"
              onClick={() => {
                resetProfile();
                showToast("Writing profile reset.");
              }}
              className="cursor-pointer py-1.5 px-2.5 rounded-xl border border-black/10 dark:border-white/10 text-[11px] font-medium opacity-75 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/5"
            >
              Reset
            </button>
          </div>
        </SettingRow>

        {profile.personalDictionary.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {profile.personalDictionary.map((word) => (
              <span
                key={word}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-black/10 dark:border-white/10 bg-black/5 dark:bg-white/5 text-[11px]"
              >
                {word}
                <button
                  type="button"
                  title={`Remove "${word}"`}
                  onClick={() => forgetWord(word)}
                  className="opacity-50 hover:opacity-100 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
