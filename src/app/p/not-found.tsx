import Link from "next/link";
import styles from "./gift-management.module.css";

export default function UnavailableGift() {
  return <main className={styles.page}>
    <h1 className="slv-heading-1">Подарок недоступен</h1>
    <p>Проверьте ссылку. Возможно, срок хранения истёк или доступ был отозван.</p>
    <Link href="/podarki">Личные подарки Slovesto</Link>
  </main>;
}
