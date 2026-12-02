import {parseFilterDate} from "./format";

export type ReportRange = {from:string;to:string};
export function calendarRange(period?:string,from?:string,to?:string,now=new Date()):ReportRange|undefined {
  const localDay=new Date(now.valueOf()+5*3600_000).toISOString().slice(0,10);
  if(period==="today" || period==="yesterday"){
    const day=period==="today"?localDay:new Date(Date.parse(localDay)-86400000).toISOString().slice(0,10);
    return {from:day,to:day};
  }
  if (period==="custom" && from && to && parseFilterDate(from) && parseFilterDate(to) && from<=to) return {from,to};
  return undefined;
}

// Only validated ISO calendar dates enter SQL. Column names come from the report query.
export function calendarCondition(column:string,range:ReportRange) {
  if(!parseFilterDate(range.from) || !parseFilterDate(range.to)) throw new Error("Invalid report date");
  return `(${column} >= '${range.from}T00:00:00+05:00'::timestamptz AND ${column} < '${range.to}T00:00:00+05:00'::timestamptz + interval '24 hours')`;
}
