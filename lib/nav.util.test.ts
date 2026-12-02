import { describe, expect, it } from "vitest";
import { activeTab, hidesBottomNav } from "./nav.util";

const circles = [
  { id: "providence", type: "neighborhood" as const, parentId: null },
  { id: "the-903", type: "neighborhood" as const, parentId: "providence" },
  { id: "finance", type: "circle" as const, parentId: "the-903" },
];

describe("hidesBottomNav", () => {
  it("hides it on a profile, whose Home tab stays lit", () => {
    expect(hidesBottomNav("/profile/1", circles)).toBe(true);
    expect(activeTab("/profile/1")).toBe("/home");
  });

  it("hides it on every section of a circle's page, whose Circles tab stays lit", () => {
    for (const path of ["/circles/finance", "/circles/finance/chat", "/circles/finance/members"]) {
      expect(hidesBottomNav(path, circles)).toBe(true);
      expect(activeTab(path)).toBe("/circles");
    }
  });

  it("keeps it on a neighborhood's folder", () => {
    expect(hidesBottomNav("/circles/the-903", circles)).toBe(false);
  });

  it("keeps it on the tab roots", () => {
    for (const path of ["/home", "/circles", "/events"]) expect(hidesBottomNav(path, circles)).toBe(false);
  });
});
