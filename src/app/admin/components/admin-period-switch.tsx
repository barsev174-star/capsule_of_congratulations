import Link from "next/link";
import type { AdminPeriod } from "@/lib/admin/format";
import styles from "../admin.module.css";

export function AdminPeriodSwitch({ pathname, days, params = {}, calendar }: { pathname: string; days: AdminPeriod; params?: Record<string, string>; calendar?: {period?:string;from?:string;to?:string} }) {
  return <div><nav className={styles.periodSwitch} aria-label="Период отчёта">{([7, 30, 90, null] as const).map((period) => {
    const query = new URLSearchParams({ ...params, days: period === null ? "all" : String(period) });
    return <Link key={String(period)} href={`${pathname}?${query}`} aria-current={!calendar?.period && period === days ? "page" : undefined} className={!calendar?.period && period === days ? styles.periodActive : ""}>{period === null ? "Всё время" : `${period} дней`}</Link>;
  })}{calendar && [["today","Сегодня"],["yesterday","Вчера"]].map(([value,label])=><Link key={value}
    aria-current={calendar.period===value?"page":undefined} className={calendar.period===value?styles.periodActive:undefined}
    href={pathname+"?"+new URLSearchParams({...params,period:value})}>{label}</Link>)}</nav>
    {calendar && <details className={styles.disclosure} open={calendar.period==="custom"}><summary>Произвольный период</summary>
      <form className={styles.filters} method="get" action={pathname}>{Object.entries(params).map(([name,value])=><input key={name} type="hidden" name={name} value={value}/>)}
        <input type="hidden" name="period" value="custom"/>
        <label className={styles.filterField}>С <input className={styles.searchInput} type="date" name="from" required defaultValue={calendar.from}/></label>
        <label className={styles.filterField}>По <input className={styles.searchInput} type="date" name="to" required defaultValue={calendar.to}/></label>
        <button className={styles.filterButton}>Применить даты</button></form></details>}</div>;
}
