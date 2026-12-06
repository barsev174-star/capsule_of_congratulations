import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { articleLastModified, articles, findArticle, ideaPath } from "@/lib/ideas/registry";
import { IdeaArticlePage } from "../article";

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return articles.map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const article = findArticle((await params).slug);
  if (!article) notFound();

  const { title, description, cover } = article;
  const url = ideaPath(article.slug);
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: url },
    robots: { index: true, follow: true },
    openGraph: {
      type: "article", locale: "ru_RU", siteName: "Slovesto", title, description, url,
      section: article.category, publishedTime: article.publishedAt, modifiedTime: articleLastModified(article),
      images: [{ url: cover.src, alt: cover.alt, width: cover.width, height: cover.height }]
    }
  };
}

export default async function IdeaPage({ params }: Props) {
  const article = findArticle((await params).slug);
  if (!article) notFound();
  return <IdeaArticlePage article={article} />;
}
