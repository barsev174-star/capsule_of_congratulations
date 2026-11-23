export const METRIKA_COUNTER_ID = "111957811";
export const METRIKA_VISIT_COOKIE = "slv_metrika_visit";
export const METRIKA_VISIT_PATH = "/api/analytics/metrika-visit";
export const METRIKA_IDENTIFIER_TTL_DAYS = 30;

export const isMetrikaKey = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{32}$/.test(value);

export const readMetrikaIdentifier = (value: unknown) =>
  typeof value === "string" && /^[1-9][0-9]{0,24}$/.test(value) ? value : undefined;

export const readMetrikaVisitCookie = (value?: string) => {
  const [grant, visit, extra] = value?.split(".") ?? [];
  return isMetrikaKey(grant) && isMetrikaKey(visit) && extra === undefined ? { grant, visit } : null;
};

export const getMetrikaCounterId = () => {
  const id = process.env.NEXT_PUBLIC_YANDEX_METRIKA_COUNTER_ID;
  return id && /^[1-9][0-9]{0,9}$/.test(id) ? id : METRIKA_COUNTER_ID;
};
