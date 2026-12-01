import type { ReactNode } from "react";
import styles from "./pricing-section.module.css";
import { startCardFromShowcaseAction } from "../home-actions";

const freeFeatures = [
  "Создание открытки без регистрации",
  "Получатель, повод, подпись «От кого» и оформление",
  "Открытый сбор поздравлений",
  "Сбор до 100 поздравлений",
  "Модерация и изменение порядка поздравлений",
  "Добавление фотографий организатором",
  "Предварительный просмотр",
  "Голосование за подарок",
  "До 5 запросов к ИИ-помощнику"
];

const paidFeatures = [
  "Доступ к финальной подготовке открытки",
  "Передача открытки получателю",
  "Персональная ссылка на готовую открытку",
  "Анимация открытия и доступ получателя к поздравлениям и фотографиям",
  "До 30 запросов к ИИ-помощнику всего на открытку",
  "Хранение открытки не менее 12 месяцев"
];

function FeatureList({ items }: { items: string[] }) {
  return (
    <ul className={styles.list}>
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

/* До оплаты: открытка в процессе подготовки */
function PrepareIllustration() {
  return (
    <div className={styles.prepareArt} aria-hidden="true">
      <div className={styles.prepareSheet}>
        <span className={styles.prepareHeart}>♥</span>
        <span className={styles.prepareLine} />
        <span className={styles.prepareLineShort} />
      </div>
      <div className={styles.prepareNote}>♥</div>
      <div className={styles.preparePhoto} />
      <div className={styles.preparePencil} />
    </div>
  );
}

/* После оплаты: готовая открытка для передачи */
function DeliverIllustration() {
  return (
    <div className={styles.deliverArt} aria-hidden="true">
      <div className={styles.deliverCard}>
        <span>♥</span>
      </div>
      <div className={styles.deliverEnvelope}>
        <div className={styles.deliverFlap} />
        <div className={styles.deliverSeal}>♥</div>
      </div>
      <span className={styles.deliverSparkle}>✶</span>
      <svg className={styles.deliverSend} width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <line x1="7" y1="17" x2="17" y2="7" />
        <polyline points="7 7 17 7 17 17" />
      </svg>
    </div>
  );
}

type PricingContent = {
  title: string;
  description: string;
  price: string;
  priceLabel?: string;
  priceHint?: string;
  before: { description: string; features: string[] };
  after: { description: string; features: string[]; note?: string };
  action: ReactNode;
  actionHint: string;
};

const collectivePricing: PricingContent = {
  title: "Собрать открытку можно бесплатно",
  description: "Оплата нужна только для финальной подготовки и передачи открытки получателю.",
  price: "399 ₽",
  priceLabel: "Финальная подготовка и передача открытки",
  priceHint: "Без подписки и регулярных платежей",
  before: { description: "Можно создать и полностью подготовить открытку:", features: freeFeatures },
  after: {
    description: "Оплата открывает финальную подготовку и передачу открытки получателю:",
    features: paidFeatures,
    note: "Оплата не закрывает сбор автоматически. Организатор сам решает, когда завершить сбор и передать открытку получателю."
  },
  action: (
    <form action={startCardFromShowcaseAction} data-home-action="create" data-home-placement="price">
      <button type="submit">Создать открытку бесплатно</button>
    </form>
  ),
  actionHint: "Оплатить можно позже, когда открытка будет готова к передаче."
};

export function PricingSection({ content = collectivePricing, compact = false }: { content?: PricingContent; compact?: boolean }) {
  return (
    <section id="price" className={`${styles.section} ${compact ? styles.compact : ""}`} aria-labelledby="pricing-title">
      <div className={styles.shell}>
        <div className={styles.heading}>
          <h2 id="pricing-title" className="slv-heading-2 text-balance">
            {content.title}
          </h2>
          <p>{content.description}</p>
          <p className={styles.totalPrice}>
            {content.priceLabel && <span className={styles.totalLabel}>{content.priceLabel}</span>}
            <strong className="slv-price">{content.price} единоразово</strong>
            {content.priceHint && <span className={styles.totalHint}>{content.priceHint}</span>}
          </p>
        </div>
        <div className={styles.grid}>
          <div className={styles.gridArrow} aria-hidden="true">
          <svg viewBox="0 0 120 60" fill="none">
            <path d="M6 46 C 38 14, 82 14, 110 38" pathLength={1} className={styles.gridArrowPath} />
            <path d="M104 30 L 112 39 L 101 43" pathLength={1} className={styles.gridArrowPath} />
          </svg>
          <span className={styles.gridPencil} />
        </div>
          <article className={`${styles.card} js-motion-card ${styles.freeCard}`}>
            <div className={styles.cardTop}>
              <div><h3 className="slv-heading-3">До оплаты</h3><p>{content.before.description}</p></div>
              <PrepareIllustration />
            </div>
            <FeatureList items={content.before.features} />
          </article>
          <article className={`${styles.card} ${styles.paidCard} js-motion-card`}>
            <div className={styles.cardTop}>
              <div><h3 className="slv-heading-3">После оплаты</h3><p>{content.after.description}</p></div>
              <DeliverIllustration />
            </div>
            <div className={styles.price}>
              <strong>{content.price}</strong>
              <span>единоразово</span>
            </div>
            <FeatureList items={content.after.features} />
            {content.after.note && <p className={styles.note}>{content.after.note}</p>}
          </article>
        </div>
        <div className={styles.action}>
          {content.action}
          <p>{content.actionHint}</p>
        </div>
      </div>
    </section>
  );
}
