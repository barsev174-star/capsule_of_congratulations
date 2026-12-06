import { FinalCard } from "@/components/final-card/final-card";
import { TemplateCardRenderer } from "@/components/templates/template-card-renderer";
import {
  exampleCardModel,
  kindergartenDoodlesDemoCardModel,
  routeAdventureDemoCardModel,
  schoolClassicDemoCardModel,
  schoolScrapbookDemoCardModel,
  teamEditorialDemoCardModel
} from "@/lib/example-card";
import { birthdayExampleCardModel } from "@/lib/birthday-example";
import { requireTemplateRenderer } from "@/lib/templates/dispatcher";
import type { DemoTemplateId } from "./example-experience";
import { getNewYearExample } from "./new-year-example";

const universalModels = {
  "school-scrapbook": schoolScrapbookDemoCardModel,
  "school-classic": schoolClassicDemoCardModel,
  "kindergarten-doodles": kindergartenDoodlesDemoCardModel,
  "team-editorial": teamEditorialDemoCardModel
};

export function ExampleCard({ templateId, birthdayScenario, recipientPreview }: {
  templateId: DemoTemplateId;
  birthdayScenario?: boolean;
  recipientPreview?: boolean;
}) {
  if (templateId === "paper-birthday") {
    return <FinalCard model={birthdayScenario ? birthdayExampleCardModel : exampleCardModel}
      creationScenario={birthdayScenario ? "birthday" : undefined} />;
  }
  if (templateId === "route-adventure") {
    return <FinalCard model={routeAdventureDemoCardModel} />;
  }
  if (templateId === "new-year-red" || templateId === "new-year-green") {
    const { dispatch, model } = getNewYearExample(templateId);
    return <TemplateCardRenderer dispatch={dispatch} model={model} surface="private" actionContext="demo" />;
  }
  const dispatch = requireTemplateRenderer(templateId);
  if (dispatch.kind !== "universal-v1") {
    throw new Error(`Шаблон ${templateId} должен использовать универсальный рендерер.`);
  }
  return <TemplateCardRenderer dispatch={dispatch} model={universalModels[templateId]} surface="private"
    actionContext={recipientPreview ? "demo" : undefined} />;
}
