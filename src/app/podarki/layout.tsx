import { notFound } from "next/navigation";
import { listPersonalGiftProducts } from "@/lib/personal-gifts/registry";

export const dynamic = "force-dynamic";

export default function PersonalGiftLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  if (!listPersonalGiftProducts().length) notFound();
  return children;
}
