import { UserIcon } from "@heroicons/react/24/outline";

// what a guest, who has no photo, has in its place
export function GuestPlaceholder() {
  return (
    <div className="flex size-11 shrink-0 items-center justify-center border border-ink bg-faint">
      <UserIcon className="size-5 text-soft" strokeWidth={1.5} aria-hidden />
    </div>
  );
}
