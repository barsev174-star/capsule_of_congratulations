import { articleLastModified, articles, ideaPath, IDEAS_PATH } from "@/lib/ideas/registry";
import { configuredCatalog } from "@/lib/personal-gifts/product-settings";
import type { MetadataRoute } from "next";
import { NEW_YEAR_LANDING_PATH } from "@/lib/landing-attribution";
import { personalGiftPaths, personalGiftPublicEnabled } from "@/lib/personal-gifts/registry";

export const dynamic = "force-dynamic";
const siteUrl = "https://slovesto.ru";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return [
    { url: siteUrl, changeFrequency: "weekly", priority: 1 },
    { url: `${siteUrl}/gruppovaya-otkrytka/uchitelyu`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${siteUrl}/gruppovaya-otkrytka/vospitatelyu`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${siteUrl}/gruppovaya-otkrytka/kollege`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${siteUrl}/gruppovaya-otkrytka/den-rozhdeniya`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${siteUrl}${NEW_YEAR_LANDING_PATH}`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${siteUrl}/example`, changeFrequency: "monthly", priority: 0.7 },
    {
      url: siteUrl + IDEAS_PATH,
      lastModified: articles.map(articleLastModified).sort().at(-1)
    },
    ...articles.map((article) => ({
      url: siteUrl + ideaPath(article.slug),
      lastModified: articleLastModified(article)
    })),
    ...(personalGiftPublicEnabled() ? [
      { url: siteUrl + personalGiftPaths.catalog },
      ...(await configuredCatalog()).map((gift) => ({ url: siteUrl + personalGiftPaths.product(gift.slug) }))
    ] : [])
  ];
}
