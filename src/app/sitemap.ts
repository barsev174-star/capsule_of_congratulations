import type { MetadataRoute } from "next";
import { NEW_YEAR_LANDING_PATH } from "@/lib/landing-attribution";
import { listPersonalGiftProducts, personalGiftPaths, personalGiftPublicEnabled } from "@/lib/personal-gifts/registry";

export const dynamic = "force-dynamic";
const siteUrl = "https://slovesto.ru";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: siteUrl, changeFrequency: "weekly", priority: 1 },
    { url: `${siteUrl}/gruppovaya-otkrytka/uchitelyu`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${siteUrl}/gruppovaya-otkrytka/vospitatelyu`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${siteUrl}/gruppovaya-otkrytka/kollege`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${siteUrl}/gruppovaya-otkrytka/den-rozhdeniya`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${siteUrl}${NEW_YEAR_LANDING_PATH}`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${siteUrl}/example`, changeFrequency: "monthly", priority: 0.7 },
    ...(personalGiftPublicEnabled() ? [
      { url: siteUrl + personalGiftPaths.catalog },
      ...listPersonalGiftProducts().map((gift) => ({ url: siteUrl + personalGiftPaths.product(gift.slug) }))
    ] : [])
  ];
}
