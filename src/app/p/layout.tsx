import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Личный подарок Slovesto",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
  description: "Для вас подготовили личный подарок.",
  openGraph: { title: "Для вас подарок", description: "Откройте личный подарок Slovesto.", images: ["/brand/og-default-1200x630.png"] }
};

export default function PersonalGiftLayout({ children }: { children: React.ReactNode }) {
  return children;
}
