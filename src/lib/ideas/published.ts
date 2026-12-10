export const IDEAS_PATH = "/idei";
export const ideaPath = (slug: string) => `${IDEAS_PATH}/${slug}`;

export const publishedIdeaSlugs = {
  newYear: "kak-originalno-pozdravit-s-novym-godom",
  newYearPhoto: "novogodnyaya-otkrytka-s-foto",
  newYearDistance: "podarok-na-novyy-god-na-rasstoyanii"
} as const;

export type PublishedIdeaSlug = typeof publishedIdeaSlugs[keyof typeof publishedIdeaSlugs];

const publishedArticlePaths = new Set(Object.values(publishedIdeaSlugs).map(ideaPath));

export function ideaLandingType(path: string) {
  if (path === IDEAS_PATH) return "ideasCatalog";
  if (publishedArticlePaths.has(path)) return "ideaArticle";
}
