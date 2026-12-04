import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { GiftEditor } from "@/app/podarki/gift-site";
import { getOrganizerSession } from "@/lib/organizer/session";
import { getPersonalGiftTemplate, personalGiftCreateEnabled, personalGiftPaths } from "@/lib/personal-gifts/registry";
import { findPersonalGift, findPersonalGiftSignIn, giftGuestCookie, giftLinks, personalGiftServerEnabled } from "@/lib/personal-gifts/repository";

export default async function EditGift({ params }: { params: Promise<{ token: string }> }) {
  if (!personalGiftServerEnabled() || !personalGiftCreateEnabled()) notFound();
  const { token } = await params;
  const [session, jar] = await Promise.all([getOrganizerSession(), cookies()]);
  const guest = jar.get(giftGuestCookie)?.value;
  const gift = await findPersonalGift(token, "edit", session?.email, guest);
  if (!gift) {
    const signIn = await findPersonalGiftSignIn(token, "edit", guest);
    if (signIn) redirect(personalGiftPaths.manage(giftLinks(signIn.id).manage));
  }
  const product = gift && getPersonalGiftTemplate(gift.product_type, gift.template_version);
  if (!gift || !product || !personalGiftCreateEnabled(product)) notFound();
  if (gift.access_revoked_at || gift.publication_status === "PUBLISHED" || (!gift.free_granted_at && !["UNPAID", "PAID"].includes(gift.payment_status))) {
    redirect(personalGiftPaths.manage(giftLinks(gift.id).manage));
  }
  return <GiftEditor product={product} server={token} />;
}
