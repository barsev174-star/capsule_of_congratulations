import Link from "next/link";
import { notFound } from "next/navigation";
import { getPaymentOrderById } from "@/lib/admin/repository-phase2";
import { requireAdminRole } from "@/lib/admin/session";
import { reconcilePaymentAdminAction, grantRepurchaseAction, requestRobokassaRefundAction, revokePaymentOrderAction, reviewAdminRefundAction, syncRobokassaRefundAction } from "../../../actions-phase2";
import { getAdminOrderFinance, listAdminPaymentEvents } from "@/lib/admin/finances";
import { formatAdminDate, formatMoney } from "@/lib/admin/format";
import { AdminStatus } from "../../../components/admin-status";
import { AdminConfirmDialog } from "../../../components/admin-confirm-dialog";
import { AdminDataTable, AdminDetailPanel } from "../../../components/admin-ui";
import styles from "../../../admin.module.css";

type Props = {
  searchParams: Promise<{reconcile?:string;refund?:string}>;
  params: Promise<{
    id: string;
  }>;
};

export default async function AdminOrderDetailPage({ params, searchParams }: Props) {
  await requireAdminRole("admin");
  const { id } = await params;
  const order = await getPaymentOrderById(id);

  if (!order) {
    notFound();
  }
  const [finance, events, query] = await Promise.all([getAdminOrderFinance(order.id),listAdminPaymentEvents(order.id),searchParams]);
  const reviewRefund = order.status === "PAID" && order.personalGiftReference && finance.attempts.some(attempt => attempt.mode === "live")
    && finance.refunds.every(refund => refund.status === "CANCELED")
    && finance.refundAudit !== "refund.request_started";
  const notices: Record<string,string> = {
    confirmed:"Robokassa сообщает, что операция проведена. Для зачисления в Slovesto требуется подтверждённое серверное уведомление.",
    missing:"Robokassa пока не нашла операцию.",pending:"Операция пока не завершена.",canceled:"Robokassa сообщает об отмене.",
    unavailable:"Сверка доступна для рабочих платежей Robokassa.",error:"Не удалось получить состояние у Robokassa."
  };

  return (
    <>
      <h1 className={styles.pageTitle}>Заказ #{order.id.slice(0, 8)}</h1>
      <p className={styles.pageSubtitle}>Детали заказа</p>

      <section className={styles.panel} style={{ marginBottom: 24 }}>
        <div className={styles.detailGrid}>
          <div className={styles.detailField}>
            <span>{order.cardId ? "Получатель" : "Личный подарок"}</span>
            <strong>{order.recipientName==="snow-globe-v1"?"Снежный шар":order.recipientName}</strong>
          </div>
          <div className={styles.detailField}>
            <span>Сумма</span>
            <strong>
              {formatMoney(order.amount, order.currency)}
            </strong>
          </div>
          <div className={styles.detailField}>
            <span>Статус</span>
            <AdminStatus domain="order" value={order.status} />
          </div>
          <div className={styles.detailField}>
            <span>Провайдер</span>
            <strong>{order.provider ?? "—"}</strong>
          </div>
          <div className={styles.detailField}>
            <span>Создан</span>
            <strong>{formatAdminDate(order.createdAt, true)}</strong>
          </div>
          <div className={styles.detailField}>
            <span>Обновлён</span>
            <strong>{formatAdminDate(order.updatedAt, true)}</strong>
          </div>
        </div>

        {query.reconcile && Object.hasOwn(notices,query.reconcile) && <p role="status">{notices[query.reconcile]}</p>}
        <div className={styles.detailGrid} style={{ marginTop: 20 }}>
          {order.provider === "robokassa" && finance.attempts.some(a=>a.mode === "live") && <form action={reconcilePaymentAdminAction} className={styles.filters}>
            <input type="hidden" name="orderId" value={order.id} />
            <input name="reason" required maxLength={240} placeholder="Основание сверки" aria-label="Основание сверки" className={styles.searchInput} />
            <AdminConfirmDialog danger={false} message="Запросить состояние операции у Robokassa?">Сверить платёж</AdminConfirmDialog>
          </form>}
          {["PAID","PARTIALLY_REFUNDED"].includes(order.status) && <form action={revokePaymentOrderAction} className={styles.filters}>
            <input type="hidden" name="orderId" value={order.id} />
            <select name="reason" defaultValue="OTHER" className={styles.statusSelect}>
              <option value="CHARGEBACK">Оспаривание платежа</option>
              <option value="PROVIDER_REVERSAL">Отмена провайдером</option>
              <option value="FRAUD">Мошенничество</option>
              <option value="ERRONEOUS_ENTITLEMENT">Доступ предоставлен по ошибке</option>
              <option value="OTHER">Другая причина</option>
            </select>
            <input name="comment" required placeholder="Причина отзыва" className={styles.searchInput} />
            <AdminConfirmDialog message="Отозвать оплаченный доступ? Это действие не возвращает деньги.">Отозвать доступ</AdminConfirmDialog>
          </form>}
          {order.cardId && ["REFUNDED","REVOKED"].includes(order.status) && <form action={grantRepurchaseAction} className={styles.filters}>
            <input type="hidden" name="cardId" value={order.cardId} />
            <AdminConfirmDialog danger={false} message="Разрешить повторную покупку этой открытки на 30 дней?">Разрешить повторную покупку на 30 дней</AdminConfirmDialog>
          </form>}
          {order.status === "PAID" && (!order.personalGiftReference || finance.attempts.some(a=>a.mode==="live")) && !finance.refundRequested && <form action={requestRobokassaRefundAction} className={styles.filters}>
            <input type="hidden" name="orderId" value={order.id} />
            <input name="reason" required placeholder="Причина возврата" className={styles.searchInput} />
            <AdminConfirmDialog message={`Запросить полный возврат ${formatMoney(order.amount, order.currency)}?`}>Запросить полный возврат</AdminConfirmDialog>
          </form>}
          {finance.refundRequested && <p className={styles.analyticsNote}>{finance.refunds.some(refund => refund.status !== "CANCELED")
            ? "Заявка на возврат сохранена. Проверьте её статус в разделе «Возвраты»."
            : finance.refundAudit === "refund.request_rejected"
              ? "Robokassa отклонила запрос. Для новой попытки зафиксируйте результат сверки."
              : finance.refunds.length ? "Заявка отменена. Для новой попытки зафиксируйте результат сверки."
                : "Slovesto зафиксировал попытку возврата. Подтверждение заявки от Robokassa пока отсутствует. Проверьте заказ в разделе «Операции и возвраты» Robokassa перед повторной отправкой."}</p>}
          {query.refund && <p role="status">{query.refund === "reviewed" ? "Результат сверки сохранён." : "Не удалось сверить возврат. Проверьте заявку и состояние заказа."}</p>}
          {reviewRefund && <details>
            <summary>Сверить возврат из кабинета Robokassa</summary>
            <form action={reviewAdminRefundAction} className={styles.filters}>
              <input type="hidden" name="orderId" value={order.id} />
              <label>Номер заявки на возврат <input name="requestId" className={styles.searchInput} required maxLength={36} /></label>
              <label>Подтверждение связи со счётом <input name="reason" className={styles.searchInput} required maxLength={300} /></label>
              <AdminConfirmDialog danger={false} message="Подтверждаете, что в кабинете Robokassa эта заявка привязана к этому счёту?">Сверить заявку</AdminConfirmDialog>
            </form>
            {finance.refundRequested && <form action={reviewAdminRefundAction} className={styles.filters}>
              <input type="hidden" name="orderId" value={order.id} />
              <label>Основание для новой попытки <input name="reason" className={styles.searchInput} required maxLength={300} /></label>
              <AdminConfirmDialog danger={false} message="Robokassa подтвердила, что по этому счёту нет действующей заявки на возврат?">Разрешить повторную попытку</AdminConfirmDialog>
            </form>}
          </details>}
        </div>

        <div className={styles.detailLinks}>
          {order.personalGiftReference && <Link href={"/admin/personal-gifts/"+order.personalGiftReference}>Личный подарок</Link>}
          {order.cardId && <Link href={`/admin/cards/${order.cardId}`} className={styles.detailLink}>
            Открытка
          </Link>}
          <Link href="/admin/orders" className={styles.detailLink}>
            К списку заказов
          </Link>
        </div>
      </section>
      <AdminDetailPanel title="Платёжные попытки"><AdminDataTable rows={finance.attempts} label="Попытки оплаты заказа" columns={[
        { key:"id",label:"Попытка",render:(a) => <Link href={`/admin/payments/${a.id}`}>#{a.id.slice(0,8)}</Link> },
        { key:"status",label:"Статус",render:(a) => <AdminStatus domain="attempt" value={a.status} /> },
        { key:"amount",label:"Сумма",render:(a) => formatMoney(a.amount,a.currency) },
        { key:"date",label:"Дата",render:(a) => formatAdminDate(a.createdAt,true) }
      ]} /><Link href={`/admin/payments?order=${order.id}`} className={styles.detailLink}>Все попытки с пагинацией</Link></AdminDetailPanel>
      <div id="payment-events"/><AdminDetailPanel title="События платежа"><AdminDataTable rows={events} label="События платежа" columns={[
        {key:"event",label:"Событие",render:e=><span title={e.event_type}>{({personal_gift_payment_succeeded:"Оплата подарка подтверждена",personal_gift_revoked:"Право на вручение отозвано",payment_succeeded:"Оплата подтверждена"} as Record<string,string>)[e.event_type] ?? e.event_type}</span>},{key:"provider",label:"Источник",render:e=>e.provider},
        {key:"date",label:"Время",render:e=>formatAdminDate(e.at,true)}
      ]}/></AdminDetailPanel>
      <AdminDetailPanel title="Возвраты"><AdminDataTable rows={finance.refunds} label="Возвраты заказа" columns={[
        { key:"id",label:"ID",render:(r) => r.providerRefundId ?? r.id },
        { key:"status",label:"Статус",render:(r) => r.status === "PROCESSING" && !r.providerState
          ? "Заявка создана" : <AdminStatus domain="refund" value={r.status} /> },
        { key:"amount",label:"Сумма",render:(r) => formatMoney(r.amount,order.currency) },
        { key:"date",label:"Завершён",render:(r) => formatAdminDate(r.completedAt,true) },
        { key:"sync",label:"Действие",render:(r) => r.providerRefundId && r.status !== "SUCCEEDED" ? <form action={syncRobokassaRefundAction}><input type="hidden" name="requestId" value={r.providerRefundId} /><AdminConfirmDialog danger={false} message="Проверить состояние возврата у Robokassa и обновить заказ?">Обновить состояние</AdminConfirmDialog></form> : "—" }
      ]} empty="Возвратов нет." /></AdminDetailPanel>
    </>
  );
}
