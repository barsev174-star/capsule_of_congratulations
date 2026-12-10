import { isSnowGlobeDraft, isSnowGlobeReady } from "./snow-globe";
import { snowGlobeMarketing } from "./snow-globe-marketing";

type GiftAvailability = "local-preview" | "demo" | "on-sale";

type GiftArtwork = { file: string; alt: string; width: number; height: number };
type GiftStoryBlock = { title: string; text: string };

export type PersonalGiftProduct = {
  type: string;
  slug: string;
  templateVersion: string;
  priceKopecks: number;
  availability: GiftAvailability;
  settings?: {catalog:boolean;demo:boolean;creation:boolean;checkout:boolean;months:number};
  releaseAssets: { marketing: boolean; runtime: boolean };
  marketing: {
    name: string;
    title: string;
    description: string;
    seoDescription: string;
    intro: string;
    headline: string;
    image: GiftArtwork;
    heroImage?: GiftArtwork;
    video: { file: string; poster: string; width: number; height: number };
    moments: readonly GiftStoryBlock[];
    features: readonly (GiftStoryBlock & { images: readonly GiftArtwork[] })[];
    questions: readonly { question: string; answer: string }[];
  };
  runtime: { editor: string; scene: string };
  validateDraft: (value: unknown) => boolean;
  isReady: (value: unknown) => boolean;
};

const products: readonly PersonalGiftProduct[] = [
  {
    type: "snow-globe",
    slug: "snezhnyy-shar",
    templateVersion: "v1",
    priceKopecks: 34_900,
    availability: "on-sale",
    releaseAssets: { marketing: true, runtime: true },
    marketing: snowGlobeMarketing,
    runtime: { editor: "editor.html", scene: "scene.html" },
    validateDraft: isSnowGlobeDraft,
    isReady: isSnowGlobeReady
  }
];

export const personalGiftRetention = { unpaidDaysSinceModification: 90, paidMonthsSincePayment: 12 } as const;
export const formatPersonalGiftPrice = (product: Pick<PersonalGiftProduct, "priceKopecks">) => new Intl.NumberFormat("ru-RU", {
  style: "currency", currency: "RUB", maximumFractionDigits: 2, minimumFractionDigits: 0
}).format(product.priceKopecks / 100);

export const isPersonalGiftPreviewEnabled = () =>
  process.env.NODE_ENV === "development" || (process.env.NODE_ENV === "test" && process.env.SLOVESTO_LOCAL_GIFT_PREVIEW === "1");

export const personalGiftPublicEnabled = () => process.env.SLOVESTO_GIFTS_PUBLIC === "1";
export const personalGiftMarketingMediaEnabled = (product: PersonalGiftProduct) =>
  isPersonalGiftPreviewEnabled() || (product.releaseAssets.marketing && process.env.SLOVESTO_GIFT_MARKETING_CLEARED === "1");
export const personalGiftRuntimeEnabled = (product: PersonalGiftProduct) =>
  isPersonalGiftPreviewEnabled() || (personalGiftPublicEnabled() && product.releaseAssets.runtime
    && process.env.SLOVESTO_GIFT_RUNTIME_CLEARED === "1");
export const personalGiftDemoEnabled = (product: PersonalGiftProduct) =>
  product.settings?.demo!==false && (isPersonalGiftPreviewEnabled() || (personalGiftRuntimeEnabled(product) && process.env.SLOVESTO_GIFT_DEMO === "1"));
export const personalGiftCreateEnabled = (product?: PersonalGiftProduct): boolean =>
  isPersonalGiftPreviewEnabled() || (Boolean(product ? personalGiftRuntimeEnabled(product) : products.some(personalGiftRuntimeEnabled))
    && process.env.SLOVESTO_GIFT_CREATE === "1"
    && Boolean(process.env.DATABASE_URL) && (process.env.PERSONAL_GIFT_TOKEN_SECRET?.length ?? 0) >= 32);

export const getPersonalGiftTemplate = (type: string, version: string) =>
  products.find((entry) => entry.type === type && entry.templateVersion === version);

const isProductVisible = () => personalGiftPublicEnabled() || isPersonalGiftPreviewEnabled();

export const listPersonalGiftTemplates = () => products;
export const listPersonalGiftProducts = () => products.filter(isProductVisible);

export const getPersonalGiftProduct = (slug: string) =>
  isProductVisible() ? products.find((product) => product.slug === slug) : undefined;

export const personalGiftPaths = {
  catalog: "/podarki",
  product: (slug: string) => `/podarki/${slug}`,
  create: (slug: string) => `/podarki/${slug}/create`,
  demo: (slug: string) => `/podarki/${slug}/demo`,
  edit: (token: string) => `/p/edit/${encodeURIComponent(token)}`,
  manage: (token: string) => `/p/manage/${encodeURIComponent(token)}`,
  recipient: (token: string) => `/p/${encodeURIComponent(token)}`,
  marketingImage: (product: PersonalGiftProduct, file: string) =>
    `/assets/podarki/${product.slug}/${product.templateVersion}/${file}`,
  runtime: (product: PersonalGiftProduct, file: string) =>
    `/api/personal-gifts/${product.slug}/runtime/${product.templateVersion}/${file}`
};

export const getPersonalGiftActions = (product: PersonalGiftProduct) => ({
  demo: personalGiftDemoEnabled(product) ? personalGiftPaths.demo(product.slug) : null,
  create: product.settings?.creation===false || product.availability === "demo" || !personalGiftCreateEnabled(product) ? null : personalGiftPaths.create(product.slug),
  salesOpen: personalGiftCheckoutEnabled(product)
});

const isCommercialPersonalGift = (product: PersonalGiftProduct) =>
  product.availability === "on-sale" && process.env.ROBOKASSA_MODE === "live"
  || process.env.NODE_ENV === "development" && process.env.ROBOKASSA_MODE === "test";

export const personalGiftCheckoutEnabled = (product: PersonalGiftProduct) =>
  product.settings?.checkout!==false && personalGiftCreateEnabled(product) && isCommercialPersonalGift(product) && process.env.SLOVESTO_GIFT_CHECKOUT === "1";

export const personalGiftCommercialHandoffEnabled = (product: PersonalGiftProduct) =>
  personalGiftRuntimeEnabled(product) && process.env.SLOVESTO_GIFT_HANDOFF === "1";
