import { redirect } from "next/navigation";
import { PasskeySettingsPage } from "@/components/settings/passkey-settings.page";
import { getCurrentUserId, getMyPasskeys } from "@/lib/session";

// passkeys are Better Auth's, not app state, so this page reads them itself
export default async function Page() {
  const memberId = await getCurrentUserId();
  if (!memberId) redirect("/");
  return <PasskeySettingsPage memberId={memberId} passkeys={await getMyPasskeys()} />;
}
