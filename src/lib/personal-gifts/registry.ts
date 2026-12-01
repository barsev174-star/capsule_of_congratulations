import { isSnowGlobeDraft, isSnowGlobeReady } from "./snow-globe";

type GiftAvailability = "local-preview" | "demo" | "on-sale";

type PersonalGiftProduct = {
  type: string;
  slug: string;
  templateVersion: string;
  priceKopecks: number;
  availability: GiftAvailability;
  marketing: {
    name: string;
    title: string;
    description: string;
    features: readonly string[];
    image: { file: string; alt: string; width: number; height: number };
    video: string;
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
    priceKopecks: 24_900,
    availability: "local-preview",
    marketing: {
      name: "Снежный шар",
      title: "Снежный шар с вашими посланиями — Slovesto",
      description: "Создайте интерактивный снежный шар для близкого человека. Добавьте фотографию, спрячьте послания в игрушках и посмотрите, как подарок оживает под снегом.",
      features: ["От трёх до семи посланий в ёлочных игрушках", "Ваша надпись и фотография в рамке", "Зимний рассвет и уютный вечер"],
      image: { file: "media/product.webp", alt: "Снежный шар с ёлкой, игрушками и фотографией у зимнего окна", width: 1200, height: 800 },
      video: "media/finale.mp4"
    },
    runtime: { editor: "editor.html", scene: "scene.html" },
    validateDraft: isSnowGlobeDraft,
    isReady: isSnowGlobeReady
  }
];

export const personalGiftRetention = { unpaidDaysSinceModification: 90, paidMonthsSincePayment: 12 } as const;

export const isPersonalGiftPreviewEnabled = () =>
  process.env.NODE_ENV === "development" || process.env.SLOVESTO_LOCAL_GIFT_PREVIEW === "1";

const isProductVisible = (product: PersonalGiftProduct) =>
  product.availability !== "local-preview" || isPersonalGiftPreviewEnabled();

export const listPersonalGiftProducts = () => products.filter(isProductVisible);

export const getPersonalGiftProduct = (slug: string) =>
  products.find((product) => product.slug === slug && isProductVisible(product));

export const personalGiftPaths = {
  catalog: "/podarki",
  product: (slug: string) => `/podarki/${slug}`,
  create: (slug: string) => `/podarki/${slug}/create`,
  demo: (slug: string) => `/podarki/${slug}/demo`,
  edit: (token: string) => `/p/edit/${encodeURIComponent(token)}`,
  manage: (token: string) => `/p/manage/${encodeURIComponent(token)}`,
  recipient: (token: string) => `/p/${encodeURIComponent(token)}`,
  runtime: (product: PersonalGiftProduct, file: string) =>
    `/api/personal-gifts/${product.slug}/runtime/${product.templateVersion}/${file}`
};

export const getPersonalGiftActions = (product: PersonalGiftProduct) => ({
  demo: personalGiftPaths.demo(product.slug),
  create: product.availability === "demo" ? null : personalGiftPaths.create(product.slug),
  salesOpen: product.availability === "on-sale"
});
