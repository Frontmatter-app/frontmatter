import React from "react";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/utils";
import type { Stage } from "../../types";

interface StageSwitcherProps {
  stage: Stage;
  reprCounter: number;
  onSwitch: (s: Stage) => void;
}

const STAGES: Stage[] = ["draft", "write", "revise"];

export function StageSwitcher({ stage, reprCounter, onSwitch }: StageSwitcherProps) {
  const { t } = useTranslation();
  return (
    <div className="flex w-full max-w-full items-center gap-0.5 mb-6 bg-[var(--editor-secondary-bg)] rounded-xl p-1 border theme-border-soft shadow-sm">
      {STAGES.map((s) => {
        const label = t(`stageSwitcher.${s}`);
        return (
          <button
            key={s}
            type="button"
            title={label}
            onClick={() => onSwitch(s)}
            style={{ flex: "1 1 auto", fontSize: "11px" }}
            className={cn(
              "min-w-0 px-1.5 py-1 font-semibold rounded-lg transition cursor-pointer relative flex items-center justify-center text-center",
              stage === s
                ? "text-[var(--editor-text-color)] theme-bg-surface shadow-sm border theme-border-soft"
                : "text-[var(--editor-text-color)] opacity-60 hover:opacity-95 theme-hover-bg-subtle",
            )}
          >
            <span className="truncate">{label}</span>
            {s === "revise" && reprCounter > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[14px] h-[14px] flex items-center justify-center theme-bg-warning theme-text-contrast text-[8px] font-bold rounded-full px-[3px] leading-none shadow-sm">
                {reprCounter}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
