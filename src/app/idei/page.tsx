import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { articles, ideaPath, IDEAS_HEADING, IDEAS_PATH } from "@/lib/ideas/registry";
import { getPersonalGiftProduct, personalGiftPaths } from "@/lib/personal-gifts/registry";
import styles from "./ideas.module.css";

const title = "Идеи необычных подарков и поздравлений — Slovesto";
const description = "Идеи оригинальных поздравлений, персональных подарков и сюрпризов для близких, друзей и коллег. Советы, готовые сценарии и интерактивные примеры.";
const cover = articles[0].cover;

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  alternates: { canonical: IDEAS_PATH },
  robots: { index: true, follow: true },
  openGraph: {
    type: "website", locale: "ru_RU", siteName: "Slovesto", title, description, url: IDEAS_PATH,
    images: [{ url: cover.src, alt: cover.alt, width: cover.width, height: cover.height }]
  }
};

export default function IdeasIndex() {
  const snowGlobe = getPersonalGiftProduct("snezhnyy-shar");
  return (
    <main className={`slv-container ${styles.catalog}`}>
      <header className={styles.catalogIntro}>
        <h1 className="slv-heading-1">{IDEAS_HEADING}</h1>
        <p>Подберите сюрприз для близкого человека, друга или коллеги. Здесь есть сценарии для личной встречи и поздравления на расстоянии, а ещё примеры, с которых можно начать своё пожелание.</p>
      </header>

      <section className={styles.catalogSection} aria-labelledby="materials">
        <h2 className={`slv-heading-2 ${styles.sectionHeading}`} id="materials">Готовые идеи</h2>
        <ul className={styles.materials}>
          {articles.map((article, index) => (
            <li key={article.slug}>
              <article>
                <Link href={ideaPath(article.slug)} aria-labelledby={`material-${article.slug}`} prefetch={false}
                  className={`slv-card ${styles.material}`}>
                  <Image className={styles.catalogImage} src={article.cover.src} alt={article.cover.alt}
                    width={article.cover.width} height={article.cover.height}
                    sizes="(max-width: 700px) calc(100vw - 32px), (max-width: 1200px) 50vw, 576px"
                    fetchPriority={index === 0 ? "high" : "auto"} loading={index === 0 ? "eager" : "lazy"} />
                  <div className={styles.materialBody}>
                    <span className={styles.category}>{article.category}</span>
                    <h3 className="slv-heading-3" id={`material-${article.slug}`}>{article.heading}</h3>
                    <p>{article.summary}</p>
                    <span className={styles.readLabel} aria-hidden="true">Читать статью <span>→</span></span>
                  </div>
                </Link>
              </article>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.catalogSection} aria-labelledby="choose">
        <h2 className={`slv-heading-2 ${styles.sectionHeading}`} id="choose">С чего начать</h2>
        <dl className={styles.checklist}>
          <div><dt>Кого вы поздравляете?</dt><dd>Запишите одну деталь, которая напомнит человеку о вас: смешную фразу, общую поездку или маленький поступок, за который вы благодарны.</dd></div>
          <div><dt>Где откроют подарок?</dt><dd>Для встречи подойдёт сюрприз, который можно вручить лично. Если вы далеко, выберите то, что легко открыть по ссылке или в мессенджере.</dd></div>
          <div><dt>Сколько есть времени?</dt><dd>Если праздник уже сегодня, возьмите одну фотографию и добавьте пару личных строк. Если время есть, подготовьте несколько посланий и придумайте, как их открывать.</dd></div>
        </dl>
        {snowGlobe && (
          <p className={styles.catalogProduct}>Если хотите поздравить по ссылке, <Link className={styles.proseLink} href={personalGiftPaths.product(snowGlobe.slug)} prefetch={false}>посмотрите интерактивный снежный шар</Link>.</p>
        )}
      </section>
    </main>
  );
}
