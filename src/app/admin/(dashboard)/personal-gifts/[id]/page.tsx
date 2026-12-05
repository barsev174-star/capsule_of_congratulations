import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdminRole } from "@/lib/admin/session";
import { getAdminPersonalGift } from "@/lib/admin/personal-gifts";
import { formatAdminDate, formatMoney } from "@/lib/admin/format";
import { mayInspectGift } from "@/lib/personal-gifts/inspection";
import { freeReasons, giftOperations } from "@/lib/personal-gifts/access";
import { getPersonalGiftTemplate } from "@/lib/personal-gifts/registry";
import { inspectGiftAction, administerGiftAction, resendPersonalGiftAdminAction } from "../../../actions-phase2";
import { AdminDataTable, AdminDetailPanel, AdminPageHeader } from "../../../components/admin-ui";
import { AdminConfirmDialog } from "../../../components/admin-confirm-dialog";
import { AdminCopyValue } from "../../../components/admin-copy-value";
import { AdminStatus } from "../../../components/admin-status";
import styles from "../../../admin.module.css";

export default async function PersonalGiftAdminDetail({ params,searchParams }: { params: Promise<{id:string}>;searchParams:Promise<{result?:string}> }) {
  const canInspect=await mayInspectGift(await requireAdminRole("admin"),(await params).id);
  const result = await getAdminPersonalGift((await params).id);
  if (!result) notFound();
  const { gift, orders, email, actions } = result;
  const notice=(await searchParams).result;
  const states = [
    ["Создан", gift.created_at], ["Начато заполнение", gift.started_at], ["Основные сведения", gift.basics_at],
    ["Содержимое впервые готово", gift.ready_at], ["Оплачен", gift.paid_at], ["Версия зафиксирована", gift.published_at],
    ["Первое открытие", gift.opened_at], ["Пройден", gift.completed_at]
  ] as const;
  const deliveries = { paid: "Подтверждение оплаты", ready: "Готовность к вручению", manage: "Восстановление доступа", recipient: "Получателю" } as const;
  return <>
    <AdminPageHeader title={`${getPersonalGiftTemplate(gift.product_type,gift.template_version)?.marketing.name ?? "Личный подарок"} #${gift.id.slice(0,8)}`} description={`${gift.product_type} · ${gift.template_version}${gift.is_test ? " · Тест" : ""}`}>
      <Link href="/admin/personal-gifts">К списку</Link>
    </AdminPageHeader>
    {notice && <p role="status">{notice==="ok"?"Действие выполнено":notice==="forbidden"?"Полномочие на просмотр отсутствует":"Действие недоступно при текущем состоянии подарка"}</p>}
    <AdminDetailPanel title="Состояние и наполнение">
      <dl className={`${styles.detailGrid} ${styles.giftFacts}`}>{[
        ["ID",<AdminCopyValue key="uuid" value={gift.id}/>],["Владелец",gift.buyer_email ?? "—"],["Срок",formatAdminDate(gift.expires_at,true)],
        ["Заполнение",gift.readiness === "READY" ? "Готов" : "Не завершено"],
        ["Оплата", <AdminStatus key="payment" domain="payment" value={gift.pending && gift.payment_status==="UNPAID"?"PENDING":gift.payment_status} />],
        ["Право на вручение",gift.expired?"Истекло":gift.access_revoked_at?"Отозвано":gift.free_granted_at?"Предоставлено бесплатно":gift.payment_status==="PAID"?"После оплаты":"Не предоставлено"],
        ["Вручение",gift.completed_at?"Пройден получателем":gift.opened_at?"Открыт получателем":gift.publication_status === "PUBLISHED" ? "Зафиксирован" : "Черновик"],
        ["Личная фотография",gift.has_photo ? "Добавлена" : "—"],
        ["Символов в главном письме",gift.letter_length ?? "—"],["Символов в посланиях",gift.notes_length ?? "—"],
        ["Атмосфера",gift.content?.theme === "dawn" ? "Рассвет" : gift.content?.theme === "evening" ? "Вечер" : "—"],
        ["Заполнено игрушек",gift.content?.notes ?? "—"],["Главное письмо",gift.content?.main ? "Добавлено" : "—"]
      ].map(([label,value])=><div key={String(label)} className={styles.detailField}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </AdminDetailPanel>
    <AdminDetailPanel title="Управление подарком">
      {canInspect && <form action={inspectGiftAction} className={styles.filters}>
        <input type="hidden" name="giftId" value={gift.id}/><label className={styles.filterField}>Основание просмотра <input className={styles.searchInput} required name="reason" maxLength={240} placeholder="Номер обращения или другое основание"/></label>
        <button className={styles.actionButton} name="view" value="content">Посмотреть заполнение</button><button className={styles.actionButton} name="view" value="scene">Посмотреть подарок</button>
      </form>}
      {Object.entries(giftOperations).filter(([operation]) => operation !== "markTest" || !gift.is_test)
        .map(([operation,label])=><details className={styles.disclosure} key={operation}><summary>{label}</summary>
        <form action={administerGiftAction} className={styles.filters}>
          <input type="hidden" name="giftId" value={gift.id}/><input type="hidden" name="operation" value={operation}/>
          {operation==="grant" && <select className={styles.statusSelect} name="reason" aria-label="Причина выдачи">{Object.entries(freeReasons).map(([key,text])=><option key={key} value={key}>{text}</option>)}</select>}
          <label className={styles.filterField}>Комментарий <input className={styles.searchInput} name="comment" required maxLength={240}/></label>
          <AdminConfirmDialog danger={["delete","rotate","revoke"].includes(operation)} message={operation==="rotate"?"После замены прежняя ссылка и QR-карточка перестанут работать.":label+"?"}>{label}</AdminConfirmDialog>
        </form></details>)}
    </AdminDetailPanel>
    <AdminDetailPanel title="История подарка"><ol>{states.filter(([,date]) => date).map(([label,date])=><li key={label}>{label} · {formatAdminDate(date,true)}</li>)}</ol></AdminDetailPanel>
    <AdminDetailPanel title="Заказы и платежи"><AdminDataTable rows={orders} label="Заказы" columns={[
      {key:"order",label:"Заказ",render:o=><Link href={"/admin/orders/"+o.id}>{o.id}</Link>},
      {key:"invoice",label:"Robokassa",render:o=>o.invoice ?? "—"},
      {key:"amount",label:"Сумма",render:o=>formatMoney(o.amount)},
      {key:"status",label:"Статус",render:o=><AdminStatus domain="order" value={o.status} />},
      {key:"paid",label:"Подтверждение",render:o=><>{formatAdminDate(o.paid_at,true)}{o.is_control_purchase && " · Контрольная покупка"}{o.mode === "test" && " · Тест"}</>}
    ]}/></AdminDetailPanel>
    <AdminDetailPanel title="Письма">
      <AdminDataTable label="Письма" rows={email} columns={[
        {key:"kind",label:"Письмо",render:e=>deliveries[e.kind as keyof typeof deliveries] ?? e.kind},
        {key:"attempt",label:"Последняя попытка",render:e=>formatAdminDate(e.last_attempt_at,true)},
        {key:"sent",label:"Отправлено",render:e=>formatAdminDate(e.sent_at,true)},
        {key:"state",label:"Результат",render:e=>e.sent_at && e.sent_at >= e.last_attempt_at ? "Передано" : "Отправка не подтверждена"}
      ]} />
      {gift.buyer_email && !gift.expired && <form action={resendPersonalGiftAdminAction} className={styles.filters}>
        <input type="hidden" name="giftId" value={gift.id} />
        <select name="kind" aria-label="Письмо владельцу" className={styles.statusSelect}>
          <option value="manage">{deliveries.manage}</option>
          {gift.payment_status === "PAID" && <option value="paid">{deliveries.paid}</option>}
          {(gift.payment_status === "PAID" || gift.free_granted_at) && gift.published_at && <option value="ready">{deliveries.ready}</option>}
        </select>
        <input type="text" name="reason" required maxLength={240} placeholder="Основание отправки" aria-label="Основание отправки" className={styles.searchInput} />
        <AdminConfirmDialog danger={false} message="Повторно отправить письмо владельцу подарка?">Отправить</AdminConfirmDialog>
      </form>}
    </AdminDetailPanel>
    <AdminDetailPanel title="Действия администратора">
      <AdminDataTable label="Журнал действий" rows={actions} columns={[
        {key:"action",label:"Действие",render:e=><span title={e.action}>{giftOperations[e.action.replace(/^gift\./,"") as keyof typeof giftOperations] ?? e.action}</span>},{key:"date",label:"Время",render:e=>formatAdminDate(e.created_at,true)},
        {key:"result",label:"Результат",render:e=>e.result==="succeeded"?"Успешно":"Не выполнено"},
        {key:"actor",label:"Администратор",render:e=>e.actor_id},
        {key:"reason",label:"Основание",render:e=>e.reason ?? "—"}
      ]} />
    </AdminDetailPanel>
  </>;
}
