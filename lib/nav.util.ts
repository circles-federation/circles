import { circleHasPage, isCircleSection } from "./circles.util";
import type { Circle } from "./types";

export type Tab = "/home" | "/circles" | "/events";

/* Which tab a page belongs to, for both navs to highlight (TopBar's tabs on
   desktop, BottomNav on a phone) — one rule, so they can't disagree.

   A page you browse to belongs to its tab: every circle page (however deep,
   since all live under /circles), every event page, and Home along with the
   pages only it leads to (profiles). A page for doing something belongs to
   none, however it was reached, from the top bar's action or a button in the
   page: Settings and its pages, Edit profile, a new circle, a new or edited
   event, a circle's Manage, Invite and bulletin forms, an invitation (to
   accept or decline), an admin's applications (to review), and Hi, neighbor,
   a game that wants the whole screen. */
/* A page that is still its tab's but wants the whole screen, so the bottom nav
   goes while it's open (it slides away as for a page of doing something, see
   AppShell) and its tab stays lit: a member's profile, and every section of a
   circle's page. A neighborhood shares a circle's URL but is a folder to
   browse, with no sections, so it keeps the nav: hence the circles. */
export function hidesBottomNav(pathname: string, circles: Pick<Circle, "id" | "type" | "parentId">[]): boolean {
  const [section, id, sub, item] = pathname.split("/").slice(1);
  if (section === "profile") return !!id;
  if (section !== "circles" || !id || item) return false;
  if (sub) return isCircleSection(sub);
  const circle = circles.find((c) => c.id === id);
  return !!circle && circleHasPage(circle);
}

export function activeTab(pathname: string): Tab | null {
  const [section, id, sub] = pathname.split("/").slice(1);
  switch (section) {
    case "home":
      return "/home";
    case "profile":
      return id === "edit" ? null : "/home";
    case "circles":
      // a circle's sections (/circles/[id]/members…) are its page, not something to do
      return id === "new" || (sub && !isCircleSection(sub)) || pathname.split("/").length > 4 ? null : "/circles";
    case "events":
      return id === "new" || sub ? null : "/events";
    default:
      return null;
  }
}
