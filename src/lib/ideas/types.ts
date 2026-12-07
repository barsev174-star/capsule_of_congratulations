export type EditorialImage = {
  src: string;
  alt: string;
  width: number;
  height: number;
};

export type ArticleBlock =
  | { kind: "paragraph" | "quote" | "strong" | "subheading"; text: string }
  | { kind: "list"; items: readonly string[] }
  | { kind: "orderedList"; items: readonly string[] }
  | { kind: "image"; image: EditorialImage; caption: string }
  | { kind: "articleLink"; slug: string; lead: string; label: string }
  | { kind: "productLink"; product: string; label: string }
  | { kind: "product"; product: string; showGallery?: boolean }
  | { kind: "demo"; product: string };

export type IdeaArticle = {
  slug: string;
  heading: string;
  title: string;
  description: string;
  summary: string;
  category: string;
  publishedAt: string;
  updatedAt: string | null;
  cover: EditorialImage;
  intro: readonly string[];
  comparison?: {
    heading: string;
    columns: readonly string[];
    rows: readonly (readonly string[])[];
    note: string;
    after?: readonly ArticleBlock[];
  };
  sections: readonly {
    id: string;
    heading: string;
    shortHeading?: string;
    blocks: readonly ArticleBlock[];
  }[];
  relatedProducts: readonly string[];
  relatedArticles: readonly string[];
};
