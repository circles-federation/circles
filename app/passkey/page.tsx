import { redirect } from "next/navigation";
import { PasskeyOfferPage } from "@/components/welcome/passkey-offer.page";
import { getCurrentUserId } from "@/lib/session";

export default async function Page() {
  const memberId = await getCurrentUserId();
  if (!memberId) redirect("/");
  return <PasskeyOfferPage memberId={memberId} />;
}
