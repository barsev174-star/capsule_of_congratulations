import { cohortConversion } from "@/lib/admin/acquisition-analytics";
import { giftStages, type getGiftCommerceAnalytics } from "@/lib/admin/gift-commerce-analytics";
import { formatMoney } from "@/lib/admin/format";
import { AdminDataTable, AdminDetailPanel, AdminStatCard } from "../../components/admin-ui";
import styles from "../../admin.module.css";

type Report = NonNullable<Awaited<ReturnType<typeof getGiftCommerceAnalytics>>>;
const percent = cohortConversion;
const number = new Intl.NumberFormat("ru-RU", {maximumFractionDigits:1});
const hours = (value: number | null) => value === null ? "—" : number.format(value)+" ч";
export function GiftCommerceReport({ report, tab }: { report: Report; tab: string }) {
  const { counts, visits, sales, shapes, sources } = report;
  if (tab === "sources") {
    return <AdminDetailPanel title="Источники личных подарков">
      <p className={styles.analyticsNote}>Визиты и когорты черновиков показаны рядом. Конверсия в покупку рассчитана от созданных подарков. Данные о расходах для этого отчёта отсутствуют.</p>
      <h3>Создано в Slovesto</h3>
      <p className={styles.analyticsNote}>Учитываются визиты по ссылке получателя и покупки в когорте созданных после перехода подарков. Основной источник хранится отдельно.</p>
      <div className={styles.statsGrid}>
        <AdminStatCard label="Визиты по ссылке" value={visits.recipientEntries}/>
        <AdminStatCard label="Создано подарков" value={counts.recipientCreated}/>
        <AdminStatCard label="Оплачено подарков" value={counts.recipientPaid}/>
      </div>
      <AdminDataTable label="Источники личных подарков" rows={sources} columns={[
        {key:"source",label:"Источник / UTM",render:s=><>{s.source==="direct"?"Прямой вход":s.source==="unknown"?"Источник не определён":s.source==="no-consent"?"Нет данных о согласии":s.source} · {s.medium} · {s.campaign}<span className={styles.cellSecondary}>{s.content} · {s.term}</span></>},
        {key:"entry",label:"Первый вход / устройство",render:s=>s.landing+" · "+s.device},
        {key:"placement",label:"Размещение",render:s=>[s.channel==="search"?"Поиск":s.channel==="context"?"РСЯ":null,s.placement].filter(Boolean).join(" · ") || "—"},
        {key:"visits",label:"Визиты",render:s=>s.visits},
        {key:"draft",label:"Создано / начато / готово",render:s=>[s.created,s.started,s.ready].join(" / ")},
        {key:"paid",label:"Покупки",render:s=>s.paid+" · "+percent(s.paid,s.created)},
        {key:"gross",label:"Выручка",render:s=>formatMoney(s.gross)},
        {key:"refunds",label:"Возвраты",render:s=>formatMoney(s.refunds)}
      ]}/>
    </AdminDetailPanel>;
  }
  const parents = [null,"created","started","basics","ready","ready","checkout","paid","published","opened"] as const;
  const stages = giftStages.map(([id,label],i)=>({id,label,count:counts[id],parent:parents[i] ? counts[parents[i]!] : null}));
  const marketing = [{id:"visit",label:"Посещения страницы",count:visits.visits,parent:null},
    {id:"demo",label:"Открыто демо · по желанию",count:visits.demos,parent:visits.visits},
    {id:"create",label:"Открыто создание",count:visits.creates,parent:visits.visits}];
  const technical = [
    ["Вход на посадочную",visits.landings],["Нажатие «Посмотреть пример»",visits.demo_clicks],
    ["Начата загрузка демо",visits.demo_loads],["Первый кадр демо",visits.demo_ready],["Ошибка демо",visits.demo_errors],
    ["Вход в редактор",visits.editor_entries],["Редактор готов",visits.editor_ready],["Ошибка редактора",visits.editor_errors],
    ["Переход к оплате",counts.checkoutClicks],["Ошибка при переходе к оплате",counts.checkoutErrors]
  ] as const;
  const shapeRows = (["ready","paid"] as const).map(group=>{
    const rows = shapes.filter(shape=>shape.group===group);
    const sum = (predicate:(shape:Report["shapes"][number])=>boolean) => rows.reduce((total,row)=>total+(predicate(row)?row.count:0),0);
    const total = sum(()=>true);
    return { id:group, label:group==="ready"?"Готовые черновики":"Оплаченные", total,
      onlyMain:sum(s=>s.main&&s.notes===0), mixed:sum(s=>s.main&&s.notes>0), onlyToys:sum(s=>!s.main&&s.notes>0),
      histogram:Array.from({length:8},(_,i)=>sum(s=>s.notes===i)),
      mean:total?number.format(rows.reduce((acc,s)=>acc+s.notes*s.count,0)/total):"—",
      photo:sum(s=>s.photo), title:sum(s=>s.title), dawn:sum(s=>s.theme==="dawn"), evening:sum(s=>s.theme==="evening") };
  });
  return <>
    <AdminDetailPanel title="Фактические платежи личных подарков за период">
      <div className={styles.statsGrid}><AdminStatCard label="Оплачено заказов" value={sales.orders}/><AdminStatCard label="Выручка" value={formatMoney(sales.gross)}/>
        <AdminStatCard label="Возвраты" value={formatMoney(sales.refunds)}/><AdminStatCard label="Чистая выручка" value={formatMoney(sales.gross-sales.refunds)}/></div>
    </AdminDetailPanel>
    <AdminDetailPanel title="Бесплатные подарки"><div className={styles.statsGrid}>
      {[["Предоставлено",counts.free],["Подготовлено",counts.freeReady],["Открыто",counts.freeOpened],["Финал завершён",counts.freeCompleted],["Отозвано",counts.freeRevoked]].map(([label,n])=><AdminStatCard key={label} label={String(label)} value={n}/>)}</div></AdminDetailPanel>
    <AdminDetailPanel title="Действия получателя"><p>Загружена сцена — {counts.scene} · Первое взаимодействие оплаченных подарков — {counts.opened} · Всё прочитано — {counts.read} · Завершена анимация — {counts.finaleEnd}</p><p>Загрузка, прочтение и завершение анимации учитываются при согласии. Исторический показатель прохождения фиксирует запуск финала.</p></AdminDetailPanel>
    <AdminDetailPanel title="Визиты личных подарков">
      <p className={styles.analyticsNote}>Сессии с согласием. Открытие создания сравнивается с визитами независимо от демо.</p>
      <Funnel rows={marketing} base={visits.visits} />
      <AdminDataTable label="Загрузка и переходы" rows={technical.map(([id,count])=>({id,count}))} columns={[
        {key:"event",label:"Этап",render:row=>row.id},
        {key:"count",label:"Зарегистрировано",render:row=>row.count ?? "Нет данных"}
      ]} />
      {visits.first_frame_ms !== null && <p className={styles.analyticsNote}>Среднее время до первого кадра · {number.format(visits.first_frame_ms/1000)} с</p>}
    </AdminDetailPanel>
    <AdminDetailPanel title="Воронка личных подарков">
      <p className={styles.analyticsNote}>Когорта по созданию черновика. Поздние оплаты учитываются в когорте. Предпросмотр — необязательная ветка от готового содержимого.</p>
      <Funnel rows={stages} base={counts.created} />
    </AdminDetailPanel>
    <AdminDetailPanel title="Наполнение снежного шара">
      <AdminDataTable label="Наполнение" rows={shapeRows} columns={[
        {key:"group",label:"Группа",render:s=>s.label},{key:"total",label:"Всего",render:s=>s.total},
        {key:"main",label:"Только главное",render:s=>s.onlyMain},{key:"mixed",label:"Главное и игрушки",render:s=>s.mixed},
        {key:"toys",label:"Только игрушки",render:s=>s.onlyToys},{key:"histogram",label:"Заполнено игрушек, 0–7",render:s=>s.histogram.map((n,i)=>i+": "+n).join(" · ")},
        {key:"mean",label:"Среднее игрушек",render:s=>s.mean},{key:"ornaments",label:"Фото / надпись",render:s=>s.photo+" / "+s.title},
        {key:"theme",label:"Рассвет / вечер",render:s=>s.dawn+" / "+s.evening}
      ]}/>
    </AdminDetailPanel>
    <AdminDetailPanel title="Вручение личных подарков">
      <div className={styles.statsGrid}>{[
        ["Оплачено",counts.paid],["Подготовлено",counts.published],["Открыто",counts.opened],["Пройдено",counts.completed],
        ["Скачали QR",counts.downloads],["Использовали меню отправки",counts.shares],
        ["От оплаты до вручения",hours(counts.hoursToPublish)],["От вручения до открытия",hours(counts.hoursToOpen)]
      ].map(([label,value])=><AdminStatCard key={label} label={String(label)} value={value}/>)}</div>
    </AdminDetailPanel>
  </>;
}

function Funnel({ rows, base }: { rows: {id:string;label:string;count:number;parent:number|null}[]; base:number }) {
  return <AdminDataTable rows={rows} label="Воронка" columns={[
    {key:"stage",label:"Этап",render:r=>r.label},{key:"count",label:"Количество",render:r=>r.count},
    {key:"previous",label:"От сопоставимого этапа",render:r=>r.parent!==null && r.count<=r.parent ? percent(r.count,r.parent) : "—"},
    {key:"base",label:"От начала",render:r=>percent(r.count,base)},
    {key:"difference",label:"Не дошли до этапа",render:r=>r.parent!==null && r.count<=r.parent ? r.parent-r.count : "—"}
  ]}/>;
}
