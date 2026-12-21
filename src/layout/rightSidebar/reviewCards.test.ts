import { describe, expect, it } from "vitest";
import { reviewCardClass } from "./reviewCards";

describe("reviewCardClass", () => {
  const active = reviewCardClass(true, "border-rose-400/40");
  const resting = reviewCardClass(false, "border-rose-400/40");

  it("keeps the active card square and flat instead of tilted", () => {
    expect(active).not.toMatch(/rotate/);
    expect(active).not.toMatch(/scale-/);
    expect(active).toContain("ring-1");
    expect(active).toContain("shadow-sm");
  });

  it("leaves every resting card flat", () => {
    expect(resting).not.toMatch(/rotate/);
    expect(resting).not.toMatch(/scale-/);
    expect(resting).not.toContain("ring-1");
  });

  it("keeps the category accent either way, so colour still says what it is", () => {
    expect(active).toContain("border-rose-400/40");
    expect(resting).toContain("border-rose-400/40");
  });

  it("animates quietly and respects prefers-reduced-motion", () => {
    expect(active).toContain("transition-[background-color,border-color,box-shadow]");
    expect(active).toContain("motion-reduce:transition-none");
  });

  it("only the resting card offers the hover treatment", () => {
    expect(resting).toContain("hover:bg-[var(--editor-bg-color)]");
    expect(active).not.toContain("hover:bg-[var(--editor-bg-color)]");
  });
});
