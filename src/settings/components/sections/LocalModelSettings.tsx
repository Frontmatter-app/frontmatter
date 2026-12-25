import React, { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Download, Loader2, Sparkles, Trash2, X } from "lucide-react";
import { DsSelect } from "../../../design/components";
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
  const { t } = useTranslation();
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
      showToast(t("settings.localModel.downloadedToast", { name: info.name }));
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
      showToast(t("settings.localModel.deletedToast", { name: model.name }));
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
        {t("settings.localModel.title")}
      </h3>

      <SettingRow
        settingKey="localLlmEnabled"
        label={t("settings.localModel.deepCheck")}
        description={t("settings.localModel.deepCheckDesc")}
        modified={settings.localLlmEnabled !== DEFAULT_SETTINGS.localLlmEnabled}
        onReset={() => updateSettings({ localLlmEnabled: DEFAULT_SETTINGS.localLlmEnabled })}
      >
        <button
          type="button"
          onClick={() => updateSettings({ localLlmEnabled: !settings.localLlmEnabled })}
          className="cursor-pointer py-1.5 px-3 theme-bg-subtle border theme-border rounded-xl font-medium text-xs flex items-center gap-2 select-none theme-hover-bg-warm"
        >
          <span className={`w-2 h-2 rounded-full ${settings.localLlmEnabled ? "theme-bg-success" : "theme-bg-meta"}`} />
          {settings.localLlmEnabled ? t("common.enabled") : t("common.disabled")}
        </button>
      </SettingRow>

      <SettingRow
        settingKey="localLlmLanguage"
        label={t("settings.localModel.language")}
        description={t("settings.localModel.languageDesc")}
        modified={settings.localLlmLanguage !== DEFAULT_SETTINGS.localLlmLanguage}
        onReset={() => updateSettings({ localLlmLanguage: DEFAULT_SETTINGS.localLlmLanguage })}
      >
        <DsSelect
          aria-label={t("settings.localModel.language")}
          value={settings.localLlmLanguage}
          onChange={(e) => updateSettings({ localLlmLanguage: e.target.value })}
        >
          {LOCAL_MODEL_LANGUAGES.map((lang) => (
            <option key={lang.value} value={lang.value}>
              {lang.value === "auto" ? t("settings.localModel.autoDetect") : lang.label}
            </option>
          ))}
        </DsSelect>
      </SettingRow>

      {runtimeUnavailable && (
        <div className="rounded-xl border theme-border-warning-soft theme-bg-warning-soft px-3 py-2 text-[11px] leading-relaxed theme-text-warning">
          {t("settings.localModel.runtimeUnavailablePrefix")} <span className="font-mono">local-llm</span> ({t("settings.localModel.runtimeUnavailableRequires")} <span className="font-mono">cmake</span>). {t("settings.localModel.runtimeUnavailableRebuild")} <span className="font-mono">--features local-llm</span> {t("settings.localModel.runtimeUnavailableSuffix")}
        </div>
      )}

      {error && (
        <div className="rounded-xl border theme-border-danger-soft theme-bg-danger-soft px-3 py-2 text-[11px] theme-text-danger">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-xs opacity-60 py-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin" /> {t("settings.localModel.loadingModels")}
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
                className="rounded-xl border theme-border theme-bg-subtle p-3 flex flex-col gap-2"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-semibold">{model.name}</span>
                      {model.recommended && (
                        <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded theme-bg-tint theme-text-primary">
                          {t("settings.localModel.recommended")}
                        </span>
                      )}
                      {isActive && (
                        <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded theme-bg-success-soft theme-text-success">
                          {t("settings.localModel.active")}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] opacity-70 mt-0.5">{model.description}</div>
                    <div className="text-[10px] opacity-55 mt-1 font-mono">
                      {formatSize(model.sizeBytes)} &middot; ~{(model.ramMb / 1000).toFixed(1)} {t("settings.localModel.ramSuffix")} &middot; {model.languages}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    {isDownloading ? (
                      <button
                        type="button"
                        onClick={() => void handleCancel(model.id)}
                        className="cursor-pointer py-1 px-2.5 rounded-lg border theme-border theme-bg-subtle text-[11px] font-medium flex items-center gap-1 theme-hover-bg-warm"
                      >
                        <X className="w-3 h-3" /> {t("common.cancel")}
                      </button>
                    ) : model.downloaded ? (
                      <>
                        {!isActive && (
                          <button
                            type="button"
                            onClick={() => handleSelect(model.id)}
                            className="cursor-pointer py-1 px-2.5 rounded-lg theme-bg-primary theme-hover-bg-primary theme-text-contrast text-[11px] font-medium flex items-center gap-1"
                          >
                            <Check className="w-3 h-3" /> {t("settings.localModel.use")}
                          </button>
                        )}
                        <button
                          type="button"
                          title={t("settings.localModel.deleteModelTitle", { name: model.name })}
                          onClick={() => void handleDelete(model)}
                          className="cursor-pointer p-1.5 rounded-lg border theme-border theme-hover-bg-danger-soft theme-hover-border-danger theme-hover-text-danger"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleDownload(model.id)}
                        className="cursor-pointer py-1 px-2.5 rounded-lg border theme-border theme-bg-subtle theme-hover-bg-warm text-[11px] font-medium flex items-center gap-1"
                      >
                        <Download className="w-3 h-3" /> {t("settings.localModel.download")}
                      </button>
                    )}
                  </div>
                </div>

                {isDownloading && (
                  <div className="flex flex-col gap-1">
                    <div className="h-1.5 w-full rounded-full theme-bg-warm overflow-hidden">
                      <div
                        className="h-full theme-bg-primary transition-all duration-150"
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

      <div className="pt-3 border-t theme-border flex flex-col gap-2.5">
        <SettingRow
          settingKey="adaptiveLearning"
          label={t("settings.localModel.adaptiveProfile")}
          description={
            learnedRuleCount > 0 || profile.preferredEdits.length > 0
              ? t("settings.localModel.adaptiveProfileTracking", { rules: learnedRuleCount, edits: profile.preferredEdits.length })
              : t("settings.localModel.adaptiveProfileDesc")
          }
          modified={settings.adaptiveLearning !== DEFAULT_SETTINGS.adaptiveLearning}
          onReset={() => updateSettings({ adaptiveLearning: DEFAULT_SETTINGS.adaptiveLearning })}
        >
          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={() => updateSettings({ adaptiveLearning: !settings.adaptiveLearning })}
              className="cursor-pointer py-1.5 px-3 theme-bg-subtle border theme-border rounded-xl font-medium text-xs flex items-center gap-2 select-none theme-hover-bg-warm"
            >
              <span className={`w-2 h-2 rounded-full ${settings.adaptiveLearning ? "theme-bg-success" : "theme-bg-meta"}`} />
              {settings.adaptiveLearning ? t("common.on") : t("common.off")}
            </button>
            <button
              type="button"
              onClick={() => {
                resetProfile();
                showToast(t("settings.localModel.profileResetToast"));
              }}
              className="cursor-pointer py-1.5 px-2.5 rounded-xl border theme-border text-[11px] font-medium opacity-75 hover:opacity-100 theme-hover-bg-subtle"
            >
              {t("common.reset")}
            </button>
          </div>
        </SettingRow>

        {profile.personalDictionary.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {profile.personalDictionary.map((word) => (
              <span
                key={word}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border theme-border theme-bg-subtle text-[11px]"
              >
                {word}
                <button
                  type="button"
                  title={t("settings.localModel.removeWordTitle", { word })}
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
