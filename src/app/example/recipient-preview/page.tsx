import type { Metadata } from "next";
import { resolveDemoTemplateId } from "../example-query";
import { ExampleCard } from "../example-card";

export const metadata: Metadata = {
  title: "Предпросмотр открытки",
  robots: { index: false, follow: false }
};

type RecipientPreviewPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function RecipientPreviewPage({ searchParams }: RecipientPreviewPageProps) {
  const { template } = await searchParams;
  const rawTemplate = Array.isArray(template) ? template[0] : template;
  const templateId = resolveDemoTemplateId(rawTemplate) ?? "paper-birthday";

  const previewDocumentStyles = (
    <style>{`
      html,
      body {
        overflow-x: hidden;
        scrollbar-width: none;
      }

      html::-webkit-scrollbar,
      body::-webkit-scrollbar {
        display: none;
        width: 0;
        height: 0;
      }

      nextjs-portal {
        display: none !important;
      }
    `}</style>
  );

  return <>{previewDocumentStyles}<ExampleCard templateId={templateId} recipientPreview /></>;
}
