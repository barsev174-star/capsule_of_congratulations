import { newYearArticle } from "./new-year";
import { newYearPhotoArticle } from "./new-year-photo";
import { newYearDistanceArticle } from "./new-year-distance";
import { publishedIdeaSlugs, type PublishedIdeaSlug } from "./published";
import type { IdeaArticle } from "./types";

export { ideaPath, IDEAS_PATH } from "./published";
export const IDEAS_HEADING = "Идеи подарков и поздравлений";

const publishedArticles: Record<PublishedIdeaSlug, IdeaArticle> = {
  [publishedIdeaSlugs.newYear]: newYearArticle,
  [publishedIdeaSlugs.newYearPhoto]: newYearPhotoArticle,
  [publishedIdeaSlugs.newYearDistance]: newYearDistanceArticle
};
export const articles: readonly IdeaArticle[] = Object.values(publishedArticles);

export const findArticle = (slug: string) => articles.find((article) => article.slug === slug);
export const articleLastModified = (article: IdeaArticle) => article.updatedAt ?? article.publishedAt;
