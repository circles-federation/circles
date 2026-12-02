import { describe, expect, it } from "vitest";
import { activeTab, hidesBottomNav } from "./nav.util";

describe("hidesBottomNav", () => {
  it("hides it on a profile, whose Home tab stays lit", () => {
    expect(hidesBottomNav("/profile/1")).toBe(true);
    expect(activeTab("/profile/1")).toBe("/home");
  });

  it("hides it on a circle's chat", () => {
    expect(hidesBottomNav("/circles/finance/chat")).toBe(true);
  });

  it("keeps it on the tab roots", () => {
    for (const path of ["/home", "/circles", "/events"]) expect(hidesBottomNav(path)).toBe(false);
  });
});
