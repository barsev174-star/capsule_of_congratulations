import type { ReactNode } from "react";
import { HomeFooter } from "../_home/footer";
import { HomeHeader } from "../_home/header";
import { IDEAS_PATH } from "@/lib/ideas/registry";
import { personalGiftPaths } from "@/lib/personal-gifts/registry";
import styles from "./ideas.module.css";

const navigation = {
  items: [
    { href: IDEAS_PATH, label: "Идеи подарков" },
    { href: "/example", label: "Примеры открыток" },
    { href: "/account", label: "Мои подарки" }
  ],
  action: { href: personalGiftPaths.catalog, label: "Личные подарки" }
};

export default function IdeasLayout({ children }: { children: ReactNode }) {
  return (
    <div className={styles.page}>
      <HomeHeader product={navigation} />
      {children}
      <HomeFooter variant="neutral" showAnalyticsPreferences={false} />
    </div>
  );
}
