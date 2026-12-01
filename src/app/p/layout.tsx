import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Личный подарок Slovesto",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
  openGraph: { title: "Личный подарок Slovesto", images: [] }
};

export default function PersonalGiftLayout({ children }: { children: React.ReactNode }) {
  return children;
}
