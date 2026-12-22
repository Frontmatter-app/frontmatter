import { describe, expect, it } from "vitest";
import { reviewCardClass } from "./reviewCards";

describe("reviewCardClass", () => {
  const active = reviewCardClass(true, "theme-border-danger");
  const resting = reviewCardClass(false, "theme-border-danger");

  it("keeps the active card square and flat instead of tilted", () => {
    expect(active).not.toMatch(/rotate/);
    expect(active).not.toMatch(/scale-/);
    expect(active).toContain("theme-ring-border");
    expect(active).toContain("shadow-sm");
  });

  it("leaves every resting card flat", () => {
    expect(resting).not.toMatch(/rotate/);
    expect(resting).not.toMatch(/scale-/);
    expect(resting).not.toContain("theme-ring-border");
  });

  it("keeps the category accent either way, so colour still says what it is", () => {
    expect(active).toContain("theme-border-danger");
    expect(resting).toContain("theme-border-danger");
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
