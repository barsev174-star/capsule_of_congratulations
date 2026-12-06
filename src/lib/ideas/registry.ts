import { newYearArticle } from "./new-year";
import type { IdeaArticle } from "./types";

export const IDEAS_PATH = "/idei";
export const IDEAS_HEADING = "Идеи подарков и поздравлений";
export const ideaPath = (slug: string) => `${IDEAS_PATH}/${slug}`;

export const articles: readonly IdeaArticle[] = [newYearArticle];

export const findArticle = (slug: string) => articles.find((article) => article.slug === slug);
export const articleLastModified = (article: IdeaArticle) => article.updatedAt ?? article.publishedAt;
