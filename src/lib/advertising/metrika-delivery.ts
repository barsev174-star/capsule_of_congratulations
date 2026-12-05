import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { getPostgresPool } from "@/lib/db/postgres";
import { LEGAL_VERSIONS } from "@/lib/legal/versions";
import { MetrikaApi, buildMetrikaCsv, metrikaUploadComment, type MetrikaGoal } from "./metrika-api";
import { lockMetrikaDelivery, unlockMetrikaDelivery } from "./metrika-identifiers";
import { getMetrikaCounterId, METRIKA_IDENTIFIER_TTL_DAYS, readMetrikaIdentifier } from "./metrika-visit";

const minute = 60_000;
const day = 24 * 60 * minute;
type Status = "pending" | "sending" | "submitted" | "error" | "unknown" | "processed" | "unmatchable";

type Job = {
  id: string;
  event_type: `metrika.${MetrikaGoal}`;
  aggregate_id: string;
  aggregate_type: "card" | "personal_gift" | "personal_gift_demo";
  metrika_visit_key: string | null;
  occurred_at: Date;
  created_at: Date;
  payload: { amountKopecks?: number; currency?: string };
  delivery_status: Status;
  delivery_attempts: number;
  delivery_attempted_at: Date | null;
  delivery_counter_id: string | null;
  delivery_upload_id: string | null;
  delivery_lease_id: string;
};

type Visit = {
  excluded_reason: string | null;
  metrika_visit_key: string | null;
  consent_id: string | null;
  counter_id: string | null;
  started_at: Date | null;
  expires_at: Date | null;
  grant_expires_at: Date | null;
  withdrawn_at: Date | null;
  consent_version: string | null;
  privacy_version: string | null;
  is_direct: boolean | null;
  yclid: string | null;
  client_id: string | null;
};

type Result = {
  status: Status;
  reason?: string;
  after?: number;
  uploadId?: string;
  apiStatus?: string;
  httpStatus?: number;
  lineQuantity?: number;
  sourceQuantity?: number;
};

const readDays = (value: string | undefined, fallback: number) => {
  const days = Number(value);
  return Number.isInteger(days) && days >= 1 && days <= METRIKA_IDENTIFIER_TTL_DAYS ? days : fallback;
};

async function claimJobs(collective: boolean, personalGifts: boolean) {
  return (await getPostgresPool().query<Job>(
    `WITH due AS (
       SELECT id FROM outbox_events
       WHERE delivery_status IS NOT NULL AND delivery_next_at <= clock_timestamp()
         AND ((aggregate_type = 'card' AND $2::boolean)
           OR (aggregate_type IN ('personal_gift', 'personal_gift_demo') AND $3::boolean))
         AND (delivery_lease_until IS NULL OR delivery_lease_until < clock_timestamp())
       ORDER BY delivery_next_at, id LIMIT 3 FOR UPDATE SKIP LOCKED
     )
     UPDATE outbox_events o SET delivery_lease_id = $1, delivery_lease_until = clock_timestamp() + interval '2 minutes'
     FROM due WHERE o.id = due.id RETURNING o.*`, [randomUUID(), collective, personalGifts]
  )).rows;
}

async function finish(job: Job, result: Result, client?: PoolClient) {
  const { status, after, uploadId, ...diagnostics } = result;
  await (client ?? getPostgresPool()).query(
    `UPDATE outbox_events SET delivery_status = $3, delivery_result = $4::jsonb,
       delivery_next_at = CASE WHEN $5::double precision IS NULL THEN NULL
           ELSE clock_timestamp() + $5::double precision * interval '1 millisecond' END,
       delivery_upload_id = COALESCE($6, delivery_upload_id),
       processed_at = CASE WHEN $3 = 'processed' THEN clock_timestamp() ELSE NULL END,
       delivery_lease_id = NULL, delivery_lease_until = NULL
     WHERE id = $1 AND delivery_lease_id = $2`,
    [job.id, job.delivery_lease_id, status, JSON.stringify(diagnostics), after ?? null, uploadId ?? null]
  );
  return status;
}

const readVisit = async (client: PoolClient, job: Job) => (await client.query<Visit>(
  `SELECT CASE
       WHEN $2='card' AND c.is_test THEN 'test_card'
       WHEN $2='personal_gift' THEN metrika_gift_exclusion(p)
       WHEN $2='personal_gift_demo' AND metrika_test_gift_demo($3,entity.id) THEN 'test_gift'
     END AS excluded_reason,
     COALESCE(c.metrika_visit_key,$3) AS metrika_visit_key,
     v.consent_id,v.counter_id,v.started_at,v.expires_at,v.is_direct,v.yclid,v.client_id,
     g.expires_at AS grant_expires_at,g.withdrawn_at,g.consent_version,g.privacy_version
   FROM (SELECT $1::uuid AS id) entity
   LEFT JOIN cards c ON $2='card' AND c.id=entity.id
   LEFT JOIN personal_gifts p ON $2='personal_gift' AND p.id=entity.id
   LEFT JOIN metrika_organizer_visits v ON v.id=COALESCE(c.metrika_visit_key,$3)
   LEFT JOIN metrika_consent_grants g ON g.id=v.consent_id
   WHERE c.id IS NOT NULL OR p.id IS NOT NULL OR $2='personal_gift_demo'`,
  [job.aggregate_id, job.aggregate_type, job.metrika_visit_key]
)).rows[0];

const recentJob = (job: Job, now: number) => now - job.created_at.getTime() < 10 * minute;

function getEligibility(job: Job, visit: Visit | undefined, counter: string): Result | undefined {
  const now = Date.now();
  if (!visit) return { status: "unmatchable", reason: job.aggregate_type === "card" ? "missing_card" : "missing_gift" };
  if (visit.excluded_reason) return { status: "unmatchable", reason: visit.excluded_reason };
  if (!visit.started_at) {
    if (now - job.occurred_at.getTime() >= METRIKA_IDENTIFIER_TTL_DAYS * day) {
      return { status: "unmatchable", reason: "outside_matching_window" };
    }
    if (visit.metrika_visit_key && recentJob(job, now)) return { status: "pending", reason: "awaiting_visit", after: minute };
    return { status: "unmatchable", reason: "no_consented_visit" };
  }
  if (visit.withdrawn_at) return { status: "unmatchable", reason: "consent_withdrawn" };
  const windowDays = visit.is_direct
    ? readDays(process.env.YANDEX_METRIKA_DIRECT_WINDOW_DAYS, 10)
    : readDays(process.env.YANDEX_METRIKA_OTHER_WINDOW_DAYS, 3);
  if (Math.max(now, job.occurred_at.getTime()) >= visit.started_at.getTime() + windowDays * day) {
    return { status: "unmatchable", reason: "outside_matching_window" };
  }
  const consentCurrent = visit.consent_version === LEGAL_VERSIONS.analyticsConsent && visit.privacy_version === LEGAL_VERSIONS.privacy;
  const previousConsent = visit.consent_version === "2026-12-04" && visit.privacy_version === "2026-12-02";
  if ((!consentCurrent && !previousConsent) ||
    !visit.grant_expires_at || visit.grant_expires_at.getTime() <= now) {
    return { status: "unmatchable", reason: "consent_expired" };
  }
  if (visit.counter_id !== counter) return { status: "unmatchable", reason: "counter_mismatch" };
  if (!visit.expires_at || visit.expires_at.getTime() <= now) return { status: "unmatchable", reason: "identifier_expired" };
  if (job.occurred_at.getTime() < visit.started_at.getTime()) return { status: "unmatchable", reason: "event_precedes_visit" };
  if (!readMetrikaIdentifier(visit.yclid) && !readMetrikaIdentifier(visit.client_id)) {
    return recentJob(job, now) ? { status: "pending", reason: "awaiting_identifier", after: minute }
      : { status: "unmatchable", reason: "no_identifier" };
  }
  if (Math.floor(job.occurred_at.getTime() / 1_000) >= Math.floor(now / 1_000)) {
    return { status: "pending", reason: "waiting_for_event_time", after: minute };
  }
}

async function reconcile(job: Job, api: MetrikaApi) {
  const counter = job.delivery_counter_id!;
  const pollingExpired = Date.now() - (job.delivery_attempted_at?.getTime() ?? 0) >= 7 * day;
  const after = pollingExpired ? undefined : 20 * minute;
  try {
    const uploading = job.delivery_upload_id ? await api.getUpload(counter, job.delivery_upload_id)
      : await api.findUpload(counter, metrikaUploadComment(job.id));
    if (!uploading) return await finish(job, { status: "unknown", reason: "upload_not_found", after });
    const fields = { uploadId: uploading.id, apiStatus: uploading.status,
      lineQuantity: uploading.lineQuantity, sourceQuantity: uploading.sourceQuantity };
    if (uploading.status === "LINKAGE_FAILURE") {
      return await finish(job, { ...fields, status: "unmatchable", reason: "yandex_linkage_failure" });
    }
    if (uploading.status === "PROCESSED" && uploading.lineQuantity === 0) {
      return await finish(job, { ...fields, status: "error", reason: "yandex_validation_failed" });
    }
    if (uploading.status === "PROCESSED" && uploading.lineQuantity === 1 && uploading.sourceQuantity === 1) {
      return await finish(job, { ...fields, status: "processed" });
    }
    if (uploading.status && uploading.status !== "PROCESSED" && !pollingExpired) {
      return await finish(job, { ...fields, status: "submitted", after });
    }
    return await finish(job, { ...fields, status: "unknown", reason: "upload_status_unconfirmed", after });
  } catch {
    return finish(job, { status: "unknown", reason: "status_unavailable", after });
  }
}

async function send(job: Job, client: PoolClient, visit: Visit, counter: string, api: MetrikaApi) {
  let csv: string;
  try {
    csv = buildMetrikaCsv({
      goal: job.event_type.slice("metrika.".length) as MetrikaGoal, at: job.occurred_at,
      yclid: readMetrikaIdentifier(visit.yclid) ?? null, clientId: readMetrikaIdentifier(visit.client_id) ?? null,
      amountKopecks: job.payload.amountKopecks, currency: job.payload.currency
    });
  } catch {
    return finish(job, { status: "error", reason: "invalid_conversion" }, client);
  }
  const marked = await client.query(
    `UPDATE outbox_events SET delivery_status = 'sending', delivery_attempts = delivery_attempts + 1,
         delivery_attempted_at = clock_timestamp(), delivery_counter_id = $3
     WHERE id = $1 AND delivery_lease_id = $2 AND delivery_lease_until > clock_timestamp()`,
    [job.id, job.delivery_lease_id, counter]
  );
  if (!marked.rowCount) return "sending";
  let response: Awaited<ReturnType<MetrikaApi["submit"]>>;
  try {
    response = await api.submit(counter, metrikaUploadComment(job.id), csv);
  } catch {
    return finish(job, { status: "unknown", reason: "upload_response_missing", after: 20 * minute }, client);
  }
  if (response.uploading) {
    return finish(job, { status: "submitted", uploadId: response.uploading.id, apiStatus: response.uploading.status, after: 5 * minute }, client);
  }
  const httpStatus = response.httpStatus;
  if (httpStatus && [400, 401, 403, 404, 413, 415, 422, 429].includes(httpStatus)) {
    const retryable = [401, 403, 429].includes(httpStatus);
    const after = retryable ? Math.min(2 ** Math.min(job.delivery_attempts, 8) * 5 * minute, 6 * 60 * minute) : undefined;
    return finish(job, { status: "error", reason: "upload_rejected", httpStatus, after }, client);
  }
  return finish(job, { status: "unknown", reason: "upload_response_unconfirmed", httpStatus, after: 20 * minute }, client);
}

async function processJob(job: Job, counter: string, api: MetrikaApi) {
  if (job.delivery_status === "sending" || job.delivery_status === "unknown" || job.delivery_status === "submitted") {
    return reconcile(job, api);
  }
  const client = await getPostgresPool().connect();
  let lock: string | undefined;
  let broken = false;
  try {
    const current = await readVisit(client, job);
    if (!current?.consent_id) return await finish(job, getEligibility(job, current, counter)!, client);
    if (!(await lockMetrikaDelivery(client, current.consent_id))) {
      return await finish(job, { status: "pending", reason: "consent_updating", after: minute }, client);
    }
    lock = current.consent_id;
    const visit = await readVisit(client, job);
    if (visit?.consent_id !== lock) {
      return await finish(job, { status: "pending", reason: "consent_updating", after: minute }, client);
    }
    const ineligible = getEligibility(job, visit, counter);
    return ineligible ? await finish(job, ineligible, client) : await send(job, client, visit, counter, api);
  } finally {
    if (lock) {
      try { await unlockMetrikaDelivery(client, lock); } catch { broken = true; }
    }
    client.release(broken);
  }
}

export async function deliverMetrikaConversions(fetcher?: typeof fetch) {
  const collective = process.env.YANDEX_METRIKA_OFFLINE_ENABLED === "true";
  const personalGifts = process.env.YANDEX_METRIKA_GIFT_OFFLINE_ENABLED === "true";
  if (!collective && !personalGifts) return { enabled: false, results: {} };
  const token = process.env.YANDEX_METRIKA_OAUTH_TOKEN?.trim();
  if (!token) throw new Error("Metrika offline OAuth is not configured");
  const counter = getMetrikaCounterId();
  const api = new MetrikaApi(token, fetcher);
  const results: Partial<Record<Status | "worker_error", number>> = {};
  for (let batch = 0; batch < 2; batch += 1) {
    const jobs = await claimJobs(collective, personalGifts);
    if (!jobs.length) break;
    const completed = await Promise.allSettled(jobs.map((job) => processJob(job, counter, api)));
    for (const entry of completed) {
      const status = entry.status === "fulfilled" ? entry.value : "worker_error";
      results[status] = (results[status] ?? 0) + 1;
    }
  }
  return { enabled: true, results };
}
