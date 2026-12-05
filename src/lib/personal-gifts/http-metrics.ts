import { channel } from "node:diagnostics_channel";
import type { IncomingMessage, ServerResponse } from "node:http";
import { getPostgresPool, isPostgresConfigured } from "@/lib/db/postgres";
import { logger } from "@/lib/logger";
import { listPersonalGiftTemplates } from "./registry";

type Route = { product: string; page: "landing" | "demo" | "editor" };
type HourlyRow = {
  hour: string;
  product: string;
  page: Route["page"];
  status: number;
  requests: number;
  errors: number;
  redirects: number;
  sum: number;
  max: number;
};

const routes = new Map<string, Route>();
for (const { slug, type } of listPersonalGiftTemplates()) {
  const root = "/podarki/" + slug;
  routes.set(root, { product: type, page: "landing" });
  routes.set(root + "/demo", { product: type, page: "demo" });
  routes.set(root + "/create", { product: type, page: "editor" });
}
const hourMs = 3_600_000;
const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const measured = new Map<string, HourlyRow>();
let installed = false;
let writing = false;

export function personalGiftHttpRoute(request: Pick<IncomingMessage, "url" | "method" | "headers">) {
  if (request.method !== "GET" && request.method !== "HEAD") return;
  const { headers } = request;
  if (headers["next-router-prefetch"] || headers["next-router-segment-prefetch"] ||
      /prefetch|prerender/i.test(String(headers["sec-purpose"] ?? headers.purpose ?? "")) ||
      /^Slovesto-(?:Health|Release)-Check(?:\/|$)/i.test(headers["user-agent"] ?? "")) return;
  const path = request.url?.split("?", 1)[0].replace(/\/$/, "");
  return path ? routes.get(path) : undefined;
}

function observe({ request, response }: { request: IncomingMessage; response: ServerResponse }) {
  const route = personalGiftHttpRoute(request);
  if (!route) return;
  const hour = new Date(Math.floor(Date.now() / hourMs) * hourMs).toISOString();
  const start = performance.now();
  const save = (finished: boolean) => {
    const code = finished ? response.statusCode : 0;
    const status = Math.floor(code / 100);
    if (status < 0 || status > 5) return;
    const key = `${hour}|${route.product}|${route.page}|${status}`;
    const row = measured.get(key) ?? { hour, ...route, status, requests: 0, errors: 0, redirects: 0, sum: 0, max: 0 };
    const duration = Math.min(86_400_000, Math.max(0, Math.round(performance.now() - start)));
    row.requests++;
    row.errors += Number(status === 0 || status >= 4);
    row.redirects += Number(redirectStatuses.has(code) && Boolean(response.getHeader("location")));
    row.sum += duration;
    row.max = Math.max(row.max, duration);
    measured.set(key, row);
  };
  const closed = () => save(false);
  response.once("close", closed);
  response.once("finish", () => {
    response.off("close", closed);
    save(true);
  });
}

async function flush() {
  if (writing || measured.size === 0) return;
  const batch = [...measured.values()];
  measured.clear();
  writing = true;
  try {
    await getPostgresPool().query(`
      INSERT INTO personal_gift_http_hourly(hour_start,product_type,page,status_class,requests,errors,redirects,duration_sum_ms,duration_max_ms)
      SELECT hour,product,page,status,requests,errors,redirects,sum,max FROM jsonb_to_recordset($1::jsonb)
        AS m(hour timestamptz,product text,page text,status smallint,requests bigint,errors bigint,redirects bigint,sum bigint,max integer)
      ON CONFLICT(hour_start,product_type,page,status_class) DO UPDATE SET
        requests=personal_gift_http_hourly.requests+EXCLUDED.requests,
        errors=personal_gift_http_hourly.errors+EXCLUDED.errors,
        redirects=personal_gift_http_hourly.redirects+EXCLUDED.redirects,
        duration_sum_ms=personal_gift_http_hourly.duration_sum_ms+EXCLUDED.duration_sum_ms,
        duration_max_ms=GREATEST(personal_gift_http_hourly.duration_max_ms,EXCLUDED.duration_max_ms)`,
    [JSON.stringify(batch)]);
  } catch {
    // A disconnected writer can have committed. Retrying could double-count the batch.
    logger.warn("personal_gift.http_metrics_unavailable", "Could not save hourly gift HTTP aggregates");
  } finally {
    writing = false;
  }
}

export function registerPersonalGiftHttpMetrics() {
  if (installed || process.env.NODE_ENV !== "production" || !isPostgresConfigured() ||
      process.env.SLOVESTO_GIFT_HTTP_METRICS === "0") return;
  installed = true;
  channel("http.server.request.start").subscribe((message) => {
    observe(message as { request: IncomingMessage; response: ServerResponse });
  });
  setInterval(() => void flush(), 30_000).unref();
}
