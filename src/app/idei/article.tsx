import Image from "next/image";
import Link from "next/link";
import { articleLastModified, findArticle, ideaPath, IDEAS_HEADING, IDEAS_PATH } from "@/lib/ideas/registry";
import type { ArticleBlock, IdeaArticle } from "@/lib/ideas/types";
import { formatPersonalGiftPrice, listPersonalGiftTemplates, personalGiftPaths } from "@/lib/personal-gifts/registry";
import styles from "./ideas.module.css";

const site = "https://slovesto.ru";
const siteUrl = (path: string) => new URL(path, site).href;
const dateLabel = new Intl.DateTimeFormat("ru-RU", { dateStyle: "long", timeZone: "UTC" });

function ProductBlock({ product, demoOnly, showGallery = true }: { product: string; demoOnly: boolean; showGallery?: boolean }) {
  const gift = listPersonalGiftTemplates().find(({ type }) => type === product);
  if (!gift) return null;

  const demo = personalGiftPaths.demo(gift.slug);
  if (demoOnly) {
    return <p><Link className={styles.inlineLink} href={demo} prefetch={false}>Посмотреть, как выглядит готовый подарок <span aria-hidden="true">→</span></Link></p>;
  }

  const frames = gift.marketing.features.flatMap(({ images }) => images);
  const photo = frames.find(({ file }) => file === "media/personalization.webp") ?? gift.marketing.image;
  const message = frames.find(({ file }) => file === "media/message.webp");
  const gallery = [
    { image: photo, caption: "Так выглядит готовый подарок" },
    { image: message, caption: "Личные послания внутри игрушек" }
  ];
  return (
    <aside className={`slv-card ${styles.product}`} aria-labelledby={`gift-${gift.slug}`}>
      {showGallery && <div className={styles.productMedia}>
        {gallery.map(({ image, caption }) => image && (
          <figure key={image.file}>
            <Image src={personalGiftPaths.marketingImage(gift, image.file)}
              alt={image.alt} width={image.width} height={image.height}
              sizes="(max-width: 820px) 45vw, 360px" />
            <figcaption>{caption}</figcaption>
          </figure>
        ))}
      </div>}
      <div className={styles.productBody}>
        <h3 className="slv-heading-3" id={`gift-${gift.slug}`}>{gift.marketing.name} Slovesto</h3>
        <p>Создание и предпросмотр бесплатно. <span>Вручение — {formatPersonalGiftPrice(gift)}.</span></p>
        <div className={styles.productActions}>
          <Link className="slv-button slv-button--primary" href={demo} prefetch={false}>Посмотреть готовый подарок</Link>
          <Link className="slv-button slv-button--secondary" href={personalGiftPaths.product(gift.slug)} prefetch={false}>Создать свой снежный шар</Link>
        </div>
      </div>
    </aside>
  );
}

function RenderBlock({ block, relatedProducts }: { block: ArticleBlock; relatedProducts: IdeaArticle["relatedProducts"] }) {
  switch (block.kind) {
    case "paragraph": return <p>{block.text}</p>;
    case "strong": return <p><strong>{block.text}</strong></p>;
    case "subheading": return <h3 className="slv-heading-3">{block.text}</h3>;
    case "quote": return <blockquote>{block.text}</blockquote>;
    case "list": return <ul>{block.items.map((item) => <li key={item}>{item}</li>)}</ul>;
    case "orderedList": return <ol>{block.items.map((item) => <li key={item}>{item}</li>)}</ol>;
    case "image": {
      const { src, alt, width, height } = block.image;
      const landscape = width > height;
      return (
        <figure className={`${styles.stepImage} ${landscape ? styles.wideStepImage : ""}`}>
          <Image src={src} alt={alt} width={width} height={height}
            sizes={`(max-width: ${landscape ? 780 : 480}px) calc(100vw - 40px), ${landscape ? 740 : 440}px`} />
          <figcaption>{block.caption}</figcaption>
        </figure>
      );
    }
    case "articleLink": {
      const target = findArticle(block.slug);
      return target && <p>{block.lead} <Link className={styles.proseLink} href={ideaPath(target.slug)} prefetch={false}>{block.label}</Link>.</p>;
    }
    case "productLink": {
      const gift = listPersonalGiftTemplates().find(({ type }) => type === block.product);
      return gift && relatedProducts.includes(block.product) && (
        <p><Link className={styles.inlineLink} href={personalGiftPaths.product(gift.slug)} prefetch={false}>{block.label}</Link></p>
      );
    }
    case "product":
    case "demo":
      return relatedProducts.includes(block.product) ? (
        <ProductBlock product={block.product} demoOnly={block.kind === "demo"}
          showGallery={block.kind === "product" ? block.showGallery : undefined} />
      ) : null;
  }
}

export function IdeaArticlePage({ article }: { article: IdeaArticle }) {
  const url = siteUrl(ideaPath(article.slug));
  const { comparison, cover } = article;
  const breadcrumbs = [
    { name: "Главная", href: "/" },
    { name: IDEAS_HEADING, href: IDEAS_PATH },
    { name: article.heading, href: ideaPath(article.slug) }
  ];
  const structuredData = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Article",
        "@id": `${url}#article`,
        mainEntityOfPage: url,
        headline: article.heading,
        description: article.description,
        image: [siteUrl(cover.src)],
        datePublished: article.publishedAt,
        dateModified: articleLastModified(article),
        articleSection: article.category,
        inLanguage: "ru",
        publisher: { "@type": "Organization", name: "Slovesto", url: site }
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: breadcrumbs.map(({ name, href }, index) => ({
          "@type": "ListItem", position: index + 1, name, item: siteUrl(href)
        }))
      }
    ]
  };
  const related = article.relatedArticles.map(findArticle).filter((entry) => entry !== undefined);

  return (
    <main className={`slv-container ${styles.articleContainer}`}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, "\\u003c") }} />
      <nav className={styles.breadcrumbs} aria-label="Хлебные крошки">
        <ol>
          {breadcrumbs.slice(0, -1).map(({ name, href }) => <li key={href}><Link href={href}>{name}</Link></li>)}
          <li aria-current="page">{article.heading}</li>
        </ol>
      </nav>

      <article className={styles.article}>
        <header className={styles.articleHeader}>
          <p className={styles.articleMeta}>
            <span className={styles.category}>{article.category}</span>
            <time dateTime={article.publishedAt}>{dateLabel.format(new Date(article.publishedAt))}</time>
          </p>
          <h1 className="slv-heading-1">{article.heading}</h1>
          <div className={styles.intro}>{article.intro.map((text) => <p key={text}>{text}</p>)}</div>
        </header>

        <Image className={styles.cover} src={cover.src} alt={cover.alt} width={cover.width} height={cover.height}
          sizes="(max-width: 820px) calc(100vw - 32px), 780px" fetchPriority="high" loading="eager" />

        {comparison && (
          <section aria-labelledby="compare-ideas" className={styles.comparison}>
            <h2 className={`slv-heading-2 ${styles.sectionHeading}`} id="compare-ideas">{comparison.heading}</h2>
            <div className={`slv-card ${styles.tableCard}`}>
              <table aria-labelledby="compare-ideas">
                <thead><tr>{comparison.columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
                <tbody>
                  {comparison.rows.map(([heading, ...cells]) => (
                    <tr key={heading}><th scope="row">{heading}</th>{cells.map((cell, index) => <td key={comparison.columns[index + 1]}>{cell}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>{comparison.note}</p>
            {comparison.after?.map((block, index) => <RenderBlock key={index} block={block} relatedProducts={article.relatedProducts} />)}
          </section>
        )}

        <nav className={`slv-card ${styles.contents}`} aria-labelledby="contents">
          <h2 id="contents" className="slv-heading-3">Содержание</h2>
          <ul>{article.sections.map(({ id, heading, shortHeading }) => (
            <li key={id}><a href={`#${id}`}>{shortHeading ?? heading}</a></li>
          ))}</ul>
        </nav>

        {article.sections.map(({ id, heading, blocks }) => (
          <section className={styles.prose} aria-labelledby={id} key={id}>
            <h2 className={`slv-heading-2 ${styles.sectionHeading}`} id={id}>{heading}</h2>
            {blocks.map((block, index) => <RenderBlock key={index} block={block} relatedProducts={article.relatedProducts} />)}
          </section>
        ))}

        {related.length > 0 && (
          <section className={styles.prose}>
            <h2 className={`slv-heading-2 ${styles.sectionHeading}`}>Другие идеи</h2>
            <ul>{related.map(({ slug, heading }) => <li key={slug}><Link className={styles.inlineLink} href={ideaPath(slug)}>{heading}</Link></li>)}</ul>
          </section>
        )}
        <footer className={styles.articleFooter}><Link className={styles.inlineLink} href={IDEAS_PATH}><span aria-hidden="true">←</span> Все идеи подарков и поздравлений</Link></footer>
      </article>
    </main>
  );
}
