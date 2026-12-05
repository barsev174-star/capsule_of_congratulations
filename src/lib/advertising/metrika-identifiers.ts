import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { getPostgresPool } from "@/lib/db/postgres";
import { LEGAL_VERSIONS } from "@/lib/legal/versions";
import type { AdvertisingSnapshot } from "./attribution";
import { getMetrikaCounterId, METRIKA_IDENTIFIER_TTL_DAYS, readMetrikaVisitCookie } from "./metrika-visit";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const visitKey = (grant: string, visit: string) => hash(`visit:${grant}:${visit}`);
const consentKey = (grant: string) => hash(`grant:${grant}`);

export type CardAttribution = AdvertisingSnapshot & { metrikaVisitKey?: string };

export function bindMetrikaVisit(snapshot: AdvertisingSnapshot, cookie?: string): CardAttribution {
  const binding = snapshot.consentObserved && readMetrikaVisitCookie(cookie);
  return binding ? { ...snapshot, metrikaVisitKey: visitKey(binding.grant, binding.visit) } : snapshot;
}

const advisoryKey = "hashtextextended($1::text, 327161)";

export async function lockMetrikaDelivery(client: PoolClient, key: string) {
  return (await client.query<{ locked: boolean }>(
    `SELECT pg_try_advisory_lock_shared(${advisoryKey}) AS locked`, [key]
  )).rows[0].locked;
}

export async function unlockMetrikaDelivery(client: PoolClient, key: string) {
  await client.query(`SELECT pg_advisory_unlock_shared(${advisoryKey})`, [key]);
}

export async function storeMetrikaVisit(input: {
  grant: string; visit: string; startedAt: Date; consentExpiresAt: Date;
  direct: boolean; yclid?: string; clientId?: string;
}) {
  const grant = consentKey(input.grant);
  await getPostgresPool().query(
    `WITH guard AS MATERIALIZED (SELECT pg_advisory_xact_lock_shared(${advisoryKey})),
     consent AS (
       INSERT INTO metrika_consent_grants (id, consent_version, privacy_version, expires_at)
       SELECT $1, $2, $3, $4 FROM guard
       ON CONFLICT (id) DO UPDATE SET expires_at = LEAST(metrika_consent_grants.expires_at, EXCLUDED.expires_at)
       WHERE metrika_consent_grants.withdrawn_at IS NULL AND metrika_consent_grants.consent_version = $2
         AND metrika_consent_grants.privacy_version = $3
       RETURNING id, expires_at
     )
     INSERT INTO metrika_organizer_visits (id, consent_id, counter_id, started_at, expires_at, is_direct, yclid, client_id)
     SELECT $5, consent.id, $6, original.started_at,
            LEAST(original.started_at + $10 * interval '24 hours', consent.expires_at), $7, $8, $9
     FROM consent CROSS JOIN LATERAL (
       SELECT LEAST($11::timestamptz, COALESCE(min(v.started_at), $11::timestamptz)) AS started_at
       FROM metrika_organizer_visits v WHERE v.consent_id = consent.id AND v.yclid = $8 AND v.counter_id = $6
     ) original
     WHERE LEAST(original.started_at + $10 * interval '24 hours', consent.expires_at) > clock_timestamp()
     ON CONFLICT (id) DO UPDATE SET client_id = COALESCE(metrika_organizer_visits.client_id, EXCLUDED.client_id)
     WHERE metrika_organizer_visits.consent_id = EXCLUDED.consent_id
       AND metrika_organizer_visits.counter_id = EXCLUDED.counter_id
       AND metrika_organizer_visits.yclid IS NOT DISTINCT FROM EXCLUDED.yclid
       AND metrika_organizer_visits.expires_at > clock_timestamp()`,
    [grant, LEGAL_VERSIONS.analyticsConsent, LEGAL_VERSIONS.privacy, input.consentExpiresAt,
      visitKey(input.grant, input.visit), getMetrikaCounterId(), input.direct, input.yclid ?? null,
      input.clientId ?? null, METRIKA_IDENTIFIER_TTL_DAYS, input.startedAt]
  );
}

export async function withdrawMetrikaConsent(token: string) {
  const client = await getPostgresPool().connect();
  const grant = consentKey(token);
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(${advisoryKey})`, [grant]);
    // Keep a tombstone long enough to reject a delayed capture from before withdrawal.
    await client.query(
      `INSERT INTO metrika_consent_grants (id, consent_version, privacy_version, expires_at, withdrawn_at)
       VALUES ($1, $2, $3, clock_timestamp() + interval '1 day', clock_timestamp())
       ON CONFLICT (id) DO UPDATE SET withdrawn_at = COALESCE(metrika_consent_grants.withdrawn_at, EXCLUDED.withdrawn_at),
         expires_at = EXCLUDED.expires_at`, [grant, LEGAL_VERSIONS.analyticsConsent, LEGAL_VERSIONS.privacy]
    );
    await client.query("UPDATE metrika_organizer_visits SET yclid = NULL, client_id = NULL WHERE consent_id = $1", [grant]);
    await client.query(
      `UPDATE outbox_events o
       SET delivery_status = 'unmatchable', delivery_result = '{"reason":"consent_withdrawn"}',
           delivery_next_at = NULL, delivery_lease_id = NULL, delivery_lease_until = NULL
       FROM cards c JOIN metrika_organizer_visits v ON v.id = c.metrika_visit_key
       WHERE v.consent_id = $1 AND o.aggregate_id = c.id AND o.aggregate_type = 'card'
         AND o.event_type IN ('metrika.card_created', 'metrika.card_first_participant', 'metrika.card_activated', 'metrika.card_paid')
         AND o.delivery_status IN ('pending', 'error') AND o.delivery_next_at IS NOT NULL`, [grant]
    );
    await client.query(
      `UPDATE outbox_events o
       SET delivery_status = 'unmatchable', delivery_result = '{"reason":"consent_withdrawn"}'::jsonb,
           delivery_next_at = NULL, delivery_lease_id = NULL, delivery_lease_until = NULL
       FROM metrika_organizer_visits v
       WHERE v.consent_id = $1 AND o.metrika_visit_key = v.id
         AND o.aggregate_type IN ('personal_gift', 'personal_gift_demo')
         AND o.delivery_status IN ('pending', 'error') AND o.delivery_next_at IS NOT NULL`, [grant]
    );
    await client.query(
      `WITH visits AS MATERIALIZED (
         SELECT id FROM metrika_organizer_visits WHERE consent_id=$1
       ), gifts AS MATERIALIZED (
         SELECT id FROM personal_gifts WHERE metrika_visit_key IN (SELECT id FROM visits)
         UNION
         SELECT l.gift_id FROM personal_gift_visit_links l JOIN personal_gift_visits v USING(visit_key,product_type)
         WHERE v.metrika_visit_key IN (SELECT id FROM visits)
         UNION
         SELECT aggregate_id FROM outbox_events WHERE aggregate_type='personal_gift'
           AND metrika_visit_key IN (SELECT id FROM visits)
       ), cleared_gifts AS (
         UPDATE personal_gifts SET attribution=NULL,metrika_visit_key=NULL WHERE id IN (SELECT id FROM gifts)
       ), cleared_cards AS (
         UPDATE cards SET advertising_attribution=NULL, advertising_attribution_at=NULL,metrika_visit_key=NULL
         WHERE metrika_visit_key IN (SELECT id FROM visits)
       )
       DELETE FROM personal_gift_facts WHERE gift_id IN (SELECT id FROM gifts)`, [grant]
    );
    await client.query(
      `DELETE FROM personal_gift_visits WHERE metrika_visit_key IN
         (SELECT id FROM metrika_organizer_visits WHERE consent_id=$1)`, [grant]
    );
    await client.query(
      `UPDATE outbox_events SET metrika_visit_key=NULL WHERE aggregate_type IN ('personal_gift','personal_gift_demo')
         AND metrika_visit_key IN (SELECT id FROM metrika_organizer_visits WHERE consent_id=$1)`, [grant]
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function purgeExpiredMetrikaIdentifiers() {
  const pool = getPostgresPool();
  await pool.query(`UPDATE metrika_organizer_visits SET yclid = NULL, client_id = NULL
    WHERE expires_at <= now() AND (yclid IS NOT NULL OR client_id IS NOT NULL)`);
  await pool.query("DELETE FROM metrika_consent_grants WHERE expires_at <= now()");
}
