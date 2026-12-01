"use client";

import type { ComponentType, ReactNode, SVGProps } from "react";
import clsx from "clsx";
import { DropdownMenu, type MenuItem } from "./dropdown-menu";

export type TopBarMenuItem = MenuItem;

interface TopBarMenuProps {
  // the button's and the menu's name for screen readers
  label: string;
  // what fills the button's circle: the member's photo, or an icon on ink
  face: ReactNode;
  items: TopBarMenuItem[];
}

/* A top bar action that opens a small menu (Home's photo: My profile and
   Settings; the Circles browser's: New circle and the rest), in the same
   raised circle as every other top bar action. The button sits pressed in
   (its shadow gone) while the menu is open. The menu itself is
   DropdownMenu's. */
export function TopBarMenu({ label, face, items }: TopBarMenuProps) {
  return (
    <div className="relative -mr-0.5">
      <DropdownMenu label={label} items={items} buttonClassName="group flex size-11 cursor-pointer items-center justify-center border-0 bg-transparent p-0">
        {/* raised like the bar's other actions, and pressed in while its menu is open */}
        {(open) => (
          <span
            className={clsx(
              "relative flex size-10 items-center justify-center overflow-hidden rounded-full border border-ink transition-[box-shadow,transform] duration-(--motion-press) group-active:scale-95",
              open ? "scale-95 shadow-none" : "shadow-float",
            )}
          >
            {face}
          </span>
        )}
      </DropdownMenu>
    </div>
  );
}
// a menu button's face when it's an icon: paper with an ink icon, like the bar's other
// secondary actions (the button itself carries the ink outline)
export function MenuIconFace({ icon: Icon }: { icon: ComponentType<SVGProps<SVGSVGElement>> }) {
  return (
    <span className="flex size-full items-center justify-center bg-paper text-ink">
      <Icon className="size-5" strokeWidth={2.5} />
    </span>
  );
}
