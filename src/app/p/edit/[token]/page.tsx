import { notFound } from "next/navigation";
import { GiftEditor } from "@/app/podarki/gift-site";
import { getOrganizerSession } from "@/lib/organizer/session";
import { getPersonalGiftTemplate, personalGiftCreateEnabled } from "@/lib/personal-gifts/registry";
import { findPersonalGift, personalGiftServerEnabled } from "@/lib/personal-gifts/repository";

export default async function EditGift({ params }: { params: Promise<{ token: string }> }) {
  if (!personalGiftServerEnabled() || !personalGiftCreateEnabled()) notFound();
  const { token } = await params;
  const session = await getOrganizerSession();
  const gift = await findPersonalGift(token, "edit", session?.email);
  const product = gift && getPersonalGiftTemplate(gift.product_type, gift.template_version);
  if (!product) notFound();
  return <GiftEditor product={product} server={token} />;
}
