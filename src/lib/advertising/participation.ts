import type { PoolClient } from "pg";

// The caller holds the card lock shared by saves and content purge.
export async function saveParticipationFacts(client: PoolClient, cardId: string, purging = false) {
  await client.query(
    `WITH submissions AS MATERIALIZED (
       SELECT source, NULLIF(participant_token_hash, '') AS participant_id, created_at, join_origin_verified
       FROM contributions WHERE card_id = $1
     ), participant_dates AS (
       SELECT min(created_at) AS first_at FROM submissions
       WHERE source = 'participant' AND participant_id IS NOT NULL
         AND join_origin_verified IS DISTINCT FROM false
       GROUP BY participant_id
     ), milestones AS (
       SELECT min(first_at) AS first_at, (array_agg(first_at ORDER BY first_at))[3] AS third_at,
              count(*) AS participants FROM participant_dates
     )
     UPDATE cards c SET
       first_external_participant_at = COALESCE(m.first_at, c.first_external_participant_at),
       third_external_participant_at = COALESCE(m.third_at, c.third_external_participant_at),
       purged_participation_counts = CASE WHEN $2 THEN (
         SELECT jsonb_build_object(
           'submissions', count(*),
           'externalSubmissions', count(*) FILTER (WHERE source = 'participant' AND join_origin_verified IS DISTINCT FROM false),
           'identifiedParticipants', m.participants,
           'missingParticipantId', count(*) FILTER (
             WHERE source = 'participant' AND join_origin_verified IS DISTINCT FROM false AND participant_id IS NULL),
           'manualSubmissions', count(*) FILTER (WHERE source = 'manual'),
           'legacyExternalSubmissions', count(*) FILTER (WHERE source = 'participant' AND join_origin_verified IS NULL)
         ) FROM submissions
       ) ELSE c.purged_participation_counts END
     FROM milestones m WHERE c.id = $1`,
    [cardId, purging]
  );
}
