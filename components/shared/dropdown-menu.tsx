"use client";

import { useEffect, useEffectEvent, useId, useRef, useState, type ComponentType, type KeyboardEvent, type ReactNode, type SVGProps } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";

export interface MenuItem {
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  // the icon's own colour, where it has one (Hi, neighbor's teal)
  iconClassName?: string;
  // where it goes, or what it does (Share); `file` for a link the browser
  // opens itself rather than the app's router (Add to calendar's .ics)
  href?: string;
  file?: boolean;
  onSelect?: () => void;
  // shown, so it's plain it exists, but not yet to be chosen (Add to
  // calendar before you've RSVPed)
  disabled?: boolean;
  // red, icon and label, for one that ends something (Log out)
  danger?: boolean;
}

interface DropdownMenuProps {
  // the menu's name for screen readers, and the button's unless it has text of its own
  label: string;
  items: MenuItem[];
  // the button's contents, which may change while the menu is open
  children: (open: boolean) => ReactNode;
  buttonClassName: string;
  // the button is named by its own contents rather than by `label`
  namedByContents?: boolean;
}

// w-56, and the least it keeps from the screen's edge
const MENU_WIDTH = 224;
const EDGE = 8;
// a row's height, to tell whether the menu fits below its button
const ITEM_HEIGHT = 49;

/* A button that opens a small menu (the top bar's actions, an event's RSVP).
   The menu drops from the button like a context menu, with no arrow back to
   it, or rises from it where there's no room below. A tap outside, Escape or
   choosing an item closes it. Outside, that tap does nothing else: while it's
   open, a clear layer covers the screen, bars included, so what's under the
   finger isn't pressed too (the menu sits over that layer, so both are laid
   on the page itself, placed from the button); arrow keys move between its
   items, and Enter or Space on the button opens or closes it. */
export function DropdownMenu({ label, items, children, buttonClassName, namedByContents }: DropdownMenuProps) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  // where the menu hangs, in line with the button's right edge
  const [place, setPlace] = useState<{ top?: number; bottom?: number; right: number }>({ top: 0, right: 0 });
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();

  // whatever was chosen, the page it leads to has no menu open
  const [shownOn, setShownOn] = useState(pathname);
  if (pathname !== shownOn) {
    setShownOn(pathname);
    setOpen(false);
  }

  function position() {
    const box = button.current?.getBoundingClientRect();
    if (!box) return;
    const right = Math.max(EDGE, Math.min(window.innerWidth - box.right, window.innerWidth - MENU_WIDTH - EDGE));
    const height = items.length * ITEM_HEIGHT;
    const below = box.bottom + EDGE + height <= window.innerHeight || box.top < height + EDGE;
    setPlace(below ? { top: box.bottom + EDGE, right } : { bottom: window.innerHeight - box.top + EDGE, right });
  }

  function show() {
    position();
    setOpen(true);
  }

  const follow = useEffectEvent(position);

  useEffect(() => {
    if (!open) return;
    // placed from where the button was: a resize (a phone turned) moves it
    const away = () => setOpen(false);
    // and a scroll carries the button, which the menu follows
    const scrolled = () => follow();
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    window.addEventListener("resize", away);
    window.addEventListener("scroll", scrolled, true);
    document.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("resize", away);
      window.removeEventListener("scroll", scrolled, true);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const menuItems = () => Array.from(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]:not([disabled])") ?? []);

  function onMenuKey(e: KeyboardEvent) {
    const all = menuItems();
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Tab") setOpen(false);
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      all[(at + step + all.length) % all.length]?.focus();
    }
  }

  function onButtonKey(e: KeyboardEvent) {
    if (e.key !== "ArrowDown" && e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    // Enter and Space close it again, as a click would
    if (open && e.key !== "ArrowDown") {
      setOpen(false);
      return;
    }
    show();
    // once it's drawn: from the keyboard, the first item takes focus
    requestAnimationFrame(() => menuItems()[0]?.focus());
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onButtonKey}
        aria-label={namedByContents ? undefined : label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        className={buttonClassName}
      >
        {children(open)}
      </button>

      {open &&
        createPortal(
          <>
            {/* over everything but dialogs and toasts: a tap on it only closes the menu */}
            <div aria-hidden className="fixed inset-0 z-60" onClick={() => setOpen(false)} />
            <div
              ref={menu}
              id={menuId}
              role="menu"
              aria-label={label}
              onKeyDown={onMenuKey}
              style={place}
              className={clsx("fixed z-60 w-56 animate-menu-in bg-raised shadow-float", place.top === undefined ? "origin-bottom-right" : "origin-top-right")}
            >
              {items.map(({ label: itemLabel, href, file, onSelect, disabled, danger, icon: Icon, iconClassName }, i) => {
                const className = clsx(
                  "flex w-full items-center gap-3 border-0 bg-raised px-4 py-3 text-left font-sans text-base font-semibold no-underline outline-offset-[-2px]",
                  disabled ? "cursor-default text-ghost" : clsx("cursor-pointer hover:bg-wash focus-visible:bg-wash active:bg-wash", danger ? "text-danger" : "text-ink"),
                  i > 0 && "border-t border-solid border-faint",
                );
                const content = (
                  <>
                    <Icon className={clsx("size-5 shrink-0", iconClassName)} strokeWidth={2} aria-hidden />
                    {itemLabel}
                  </>
                );
                const choose = () => {
                  setOpen(false);
                  onSelect?.();
                };
                if (disabled) {
                  return (
                    <button key={itemLabel} type="button" role="menuitem" aria-disabled disabled className={className}>
                      {content}
                    </button>
                  );
                }
                if (!href) return <button key={itemLabel} type="button" role="menuitem" onClick={choose} className={className}>{content}</button>;
                if (file) return <a key={itemLabel} role="menuitem" href={href} onClick={choose} className={className}>{content}</a>;
                return <Link key={itemLabel} role="menuitem" href={href} onClick={choose} className={className}>{content}</Link>;
              })}
            </div>
          </>,
          document.body,
        )}
    </>
  );
}
