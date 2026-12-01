import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getPersonalGiftActions, getPersonalGiftProduct, personalGiftPaths, personalGiftRetention } from "@/lib/personal-gifts/registry";
import { GiftProductActions, GiftProductImage, GiftSite } from "../gift-site";
import { GiftVideo } from "../gift-video";
import styles from "../gift-site.module.css";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const product = getPersonalGiftProduct((await params).slug);
  if (!product) notFound();
  const { title, description, image, video } = product.marketing;
  const url = personalGiftPaths.product(product.slug);
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: url },
    robots: { index: product.availability !== "local-preview", follow: true },
    openGraph: {
      title, description, url,
      images: [{ url: personalGiftPaths.runtime(product, image.file), alt: image.alt, width: image.width, height: image.height }],
      videos: [{ url: personalGiftPaths.runtime(product, video.file), type: "video/mp4", width: video.width, height: video.height }]
    }
  };
}

export default async function PersonalGiftProduct({ params }: Props) {
  const product = getPersonalGiftProduct((await params).slug);
  if (!product) notFound();
  const { marketing } = product;
  const { salesOpen } = getPersonalGiftActions(product);
  const price = new Intl.NumberFormat("ru-RU", {
    style: "currency", currency: "RUB", maximumFractionDigits: 2, minimumFractionDigits: 0
  }).format(product.priceKopecks / 100);
  const retention = `${personalGiftRetention.paidMonthsSincePayment} месяцев с момента оплаты`;
  const questions = [
    ...marketing.questions.slice(0, 1),
    {
      question: "Можно ли сначала посмотреть готовый подарок?",
      answer: `Да. Оформление и полный предпросмотр бесплатны. ${salesOpen ? "Оплата нужна перед вручением." : "Продажи пока закрыты."}`
    },
    {
      question: "Как вручить подарок?",
      answer: salesOpen
        ? "После оплаты подготовьте подарок к вручению. Отправьте получателю личную ссылку или скачайте подарочную QR-карточку."
        : "После открытия продаж можно будет отправить личную ссылку или скачать подарочную QR-карточку. Сейчас доступны редактор, предпросмотр и демо."
    },
    { question: "Как долго хранится подарок?", answer: `Доступ к оплаченному подарку действует ${retention}.` },
    ...marketing.questions.slice(1)
  ];
  return (
    <GiftSite>
      <section className={styles.hero}>
        <div className={styles.heroBody}>
          <h1>{marketing.headline}</h1>
          <p>{marketing.description}</p>
          <div className={styles.heroPrice}><strong>{price}</strong><span>за один подарок</span></div>
          <GiftProductActions product={product} />
          <p className={styles.availability}>Создание и полный предпросмотр бесплатны.{!salesOpen && " Продажи пока закрыты."}</p>
        </div>
        <div className={styles.heroArt}>
          <GiftProductImage product={product} eager />
        </div>
      </section>

      <section className={`${styles.section} ${styles.story}`}>
        <GiftVideo src={personalGiftPaths.runtime(product, marketing.video.file)}
          poster={personalGiftPaths.runtime(product, marketing.video.poster)}
          width={marketing.video.width} height={marketing.video.height} label="Как оживает снежный шар" />
        <div>
          <h2>Как оживает подарок</h2>
          <ol className={styles.moments}>
            {marketing.moments.map(({ title, text }) => <li key={title}><h3>{title}</h3><p>{text}</p></li>)}
          </ol>
        </div>
      </section>

      <section className={styles.section}>
        <h2>Сделайте его личным</h2>
        <div className={styles.featureGrid}>
          {marketing.features.map(({ title, text, images }) => (
            <article key={title} className={styles.feature}>
              <div className={images.length > 1 ? styles.featurePair : styles.featureMedia}>
                {images.map((image) => <GiftProductImage key={image.file} product={product} image={image} />)}
              </div>
              <div className={styles.featureBody}><h3>{title}</h3><p>{text}</p></div>
            </article>
          ))}
        </div>
      </section>

      <section className={`${styles.section} ${styles.steps}`}>
        <h2>Создать и подарить — просто</h2>
        <ol>
          <li><h3>Оформите подарок</h3><p>Напишите, для кого шар, и выберите атмосферу.</p></li>
          <li><h3>Добавьте послания</h3><p>Разложите ваши слова по ёлочным игрушкам.</p></li>
          <li><h3>Посмотрите результат</h3><p>Пройдите весь подарок в бесплатном предпросмотре.</p></li>
          <li><h3>Оплатите и вручите</h3><p>{salesOpen
            ? "Отправьте личную ссылку или подарочную QR-карточку."
            : "После открытия продаж подарок можно будет вручить по ссылке или QR-карточке."}</p></li>
        </ol>
      </section>

      <section className={`${styles.section} ${styles.priceBlock}`}>
        <div>
          <h2>Стоимость подарка</h2>
          <p>{salesOpen ? "Разовая оплата. Все возможности включены." : "После открытия продаж — разовая оплата. Все возможности будут включены."}</p>
          <p>Доступ к подарку действует {retention}.</p>
        </div>
        <div className={styles.priceValue}>{price}</div>
      </section>

      <section className={`${styles.section} ${styles.faq}`}>
        <h2>Частые вопросы</h2>
        <div>
          {questions.map(({ question, answer }) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}
        </div>
      </section>

      <section className={`${styles.section} ${styles.closing}`}>
        <h2>Чьи слова вы спрячете в шаре?</h2>
        <GiftProductActions product={product} />
      </section>
    </GiftSite>
  );
}
