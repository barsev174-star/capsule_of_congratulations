import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FaqSection } from "../_home/faq-section";
import { HomeHeader } from "../_home/header";
import { PricingSection } from "../_home/pricing-section";
import styles from "./page.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Дизайн-система Slovesto",
  robots: { index: false, follow: false }
};

const colors = [
  ["Основное действие", "--slv-primary"],
  ["Наведение", "--slv-primary-hover"],
  ["Нажатие", "--slv-primary-active"],
  ["Текст", "--slv-text"],
  ["Вторичный текст", "--slv-muted"],
  ["Приглушённый текст", "--slv-placeholder"],
  ["Поверхность", "--slv-white"],
  ["Нейтральный фон", "--slv-neutral"],
  ["Градиент витрины", "--slv-showcase-gradient"],
  ["Градиент стоимости", "--slv-section-gradient"]
] as const;

export default function DesignSystemPage() {
  if (process.env.NODE_ENV !== "development") notFound();

  return (
    <div className={styles.page}>
      <HomeHeader product={{
        items: [
          { href: "#components", label: "Компоненты" },
          { href: "#price", label: "Стоимость" },
          { href: "#faq", label: "FAQ" }
        ],
        action: { href: "/podarki", label: "Личные подарки" }
      }} />
      <main>
        <section className={`slv-container ${styles.section}`}>
          <h1 className="slv-heading-1">Дизайн-система Slovesto</h1>
          <ul className={styles.colors} aria-label="Фирменная палитра">
            {colors.map(([name, token]) => (
              <li key={token}>
                <span aria-hidden="true" style={{ background: `var(${token})` }} />
                <strong>{name}</strong>
                <code>{token}</code>
              </li>
            ))}
          </ul>
        </section>

        <section id="components" className={`slv-container ${styles.section}`}>
          <h2 className="slv-heading-2">Кнопки, карточки и поля</h2>
          <div className={styles.examples}>
            <article className={`slv-card ${styles.example}`}>
              <h3 className="slv-heading-3">Действия</h3>
              <div className={styles.actions}>
                <button className="slv-button slv-button--primary" type="button">Создать подарок</button>
                <button className="slv-button slv-button--secondary" type="button">Открыть демо</button>
                <button className="slv-button slv-button--primary" type="button" disabled>Сохранение</button>
              </div>
              <span className="slv-chip">Бесплатный предпросмотр</span>
              <p><Link className="slv-credit-link" href="/podarki/snezhnyy-shar">Создано в Slovesto</Link></p>
            </article>
            <article className={`slv-card ${styles.example}`}>
              <h3 className="slv-heading-3">Мобильная форма</h3>
              <div className={styles.narrow}>
                <label className="slv-field">Для кого<input placeholder="Имя получателя" /></label>
                <label className="slv-field">
                  Надпись на шаре
                  <input aria-invalid="true" aria-describedby="field-error" defaultValue="Слишком длинная надпись" />
                </label>
                <p id="field-error" className={styles.error}>Сократите надпись до 20 символов.</p>
                <label className="slv-checkbox"><input type="checkbox" /><span>Подтверждаю право использовать адрес для вручения подарка.</span></label>
              </div>
            </article>
          </div>
        </section>
        <section className={`slv-container ${styles.section}`}>
          <h2 className="slv-heading-2">Готовность к вручению</h2>
          <article className={`slv-card ${styles.example}`}>
            <h3 className="slv-heading-3">Ваш подарок готов!</h3>
            <p>Осталось вручить его близкому человеку</p>
            <span className="slv-chip">Готов к вручению</span>
            <p><strong style={{color:"#166534"}}>✓ Содержимое готово</strong> · В игрушках: 3 из 7</p>
          </article>
        </section>
        <PricingSection />
        <FaqSection items={[
          ["Где хранятся фирменные стили?", "Общие токены и классы находятся в public/brand/slovesto-ui.css. Шапка, стоимость и FAQ находятся в src/app/_home."],
          ["Как проверить мобильное состояние?", "Уменьшите окно до ширины телефона. Шапка откроет мобильное меню, карточки и FAQ расположатся в одну колонку."]
        ]} />
      </main>
    </div>
  );
}
