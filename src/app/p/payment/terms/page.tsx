import Link from "next/link";
import { personalGiftRetention } from "@/lib/personal-gifts/registry";

export default function PersonalGiftTerms() {
  return <main className="slv-container" style={{ paddingBlock: 36 }}>
    <h1 className="slv-heading-1">Условия покупки личного подарка</h1>
    <p>Создание и интерактивный предпросмотр бесплатны. Разовая оплата открывает подготовку и вручение одного личного подарка.
      Цена указана на странице оплаты. Чек направляется на подтверждённый email.</p>
    <p>До подготовки к вручению подарок можно редактировать. При подготовке содержимое фиксируется и становится доступным
      по ссылке получателя. Получатель открывает подарок без регистрации и оплаты.</p>
    <p>Неоплаченный черновик хранится {personalGiftRetention.unpaidDaysSinceModification} дней с последнего изменения.
      Оплаченный подарок доступен {personalGiftRetention.paidMonthsSincePayment} месяцев с момента оплаты.</p>
    <p>До подготовки к вручению можно запросить полный возврат. После вручения обращение рассматривается по правилам возврата.
      При полном возврате доступ по ссылке прекращается.</p>
    <p><Link href="/offer">Публичная оферта</Link> · <Link href="/refunds">Правила возврата</Link> · <Link href="/privacy">Политика обработки данных</Link></p>
  </main>;
}
