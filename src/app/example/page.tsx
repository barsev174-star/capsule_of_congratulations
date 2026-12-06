import type { Metadata } from "next";
import { ExampleExperience } from "./example-experience";
import { ExampleCard } from "./example-card";
import { isBirthdayExample } from "@/lib/birthday-scenario";
import { resolveDemoAnimationId, resolveDemoOpenSource, resolveDemoTemplateId } from "./example-query";
import { getNewYearExample } from "./new-year-example";
import { AnalyticsPreferencesButton } from "@/components/analytics/yandex-metrika-consent";
import footerStyles from "@/app/_home/footer.module.css";
import styles from "./example.module.css";

export const metadata: Metadata = {
  title: "Пример групповой онлайн-открытки",
  description: "Посмотрите, как поздравления и фотографии превращаются в тёплую групповую онлайн-открытку Slovesto.",
  alternates: { canonical: "/example" },
  openGraph: {
    url: "/example",
    images: [{ url: "/assets/example/og-example.webp", width: 1200, height: 630, alt: "Пример групповой онлайн-открытки Slovesto" }]
  }
};

type ExamplePageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function ExamplePage({ searchParams }: ExamplePageProps) {
  const { template, theme, scenario, intro, motion, animation, photos, preview } = await searchParams;
  const rawTemplate = Array.isArray(template) ? template[0] : template;
  const rawTheme = Array.isArray(theme) ? theme[0] : theme;
  const rawIntro = Array.isArray(intro) ? intro[0] : intro;
  const rawMotion = Array.isArray(motion) ? motion[0] : motion;
  const rawAnimation = Array.isArray(animation) ? animation[0] : animation;
  const rawPhotos = Array.isArray(photos) ? photos[0] : photos;
  const rawPreview = Array.isArray(preview) ? preview[0] : preview;
  const previewPhotoCount = rawPhotos === "0" || rawPhotos === "1" || rawPhotos === "2" || rawPhotos === "3"
    ? Number(rawPhotos) as 0 | 1 | 2 | 3
    : 3;
  const birthdayScenario = isBirthdayExample(rawTemplate, Array.isArray(scenario) ? scenario[0] : scenario);
  const initialTemplateId = resolveDemoTemplateId(rawTemplate, rawTheme);
  const initialDemoOpenSource = resolveDemoOpenSource(rawPreview);

  const selectedTemplateId = initialTemplateId ?? "paper-birthday";
  const red = getNewYearExample("new-year-red");
  const green = getNewYearExample("new-year-green");
  const seasonal = selectedTemplateId === "new-year-red" ? red
    : selectedTemplateId === "new-year-green" ? green : undefined;
  const openedCard = birthdayScenario || initialDemoOpenSource
    ? <ExampleCard templateId={selectedTemplateId} birthdayScenario={birthdayScenario} />
    : undefined;

  return (<>
    <ExampleExperience
      key={`${selectedTemplateId}:${initialDemoOpenSource ?? "catalog"}:${rawAnimation ?? ""}`}
      birthdayScenario={birthdayScenario}
      initialTemplateId={initialTemplateId}
      initialAnimationId={resolveDemoAnimationId(rawAnimation)}
      initialDemoOpenSource={initialDemoOpenSource}
      introVariant={rawIntro === "legacy" ? "legacy" : "assembled"}
      forceFullMotion={rawMotion === "full"}
      previewPhotoCount={previewPhotoCount}
      openedCard={openedCard}
      introScene={openedCard ? seasonal?.introScene : undefined}
      newYearDemos={{ "new-year-red": red.model, "new-year-green": green.model }}
    />
    <footer className={styles.analyticsFooter}>
      <AnalyticsPreferencesButton className={footerStyles.analyticsButton} />
    </footer>
  </>);
}
