import { randomUUID } from "node:crypto";
import pg from "pg";
import {
  cardJourneyStages, getCardAttribution, getCardJourney, getCardJourneyCards,
  isCardJourneyStage, parseCardJourneyFilters
} from "./card-journey";

const mocks = vi.hoisted(() => ({ configured: true, query: vi.fn() }));
vi.mock("@/lib/db/postgres", () => ({
  isPostgresConfigured: () => mocks.configured,
  getPostgresPool: () => ({ query: mocks.query })
}));

describe("card journey inputs", () => {
  it("accepts only a known stage and normalizes untrusted URL parameters", () => {
    expect(isCardJourneyStage("external")).toBe(true);
    expect(isCardJourneyStage("constructor")).toBe(false);
    expect(parseCardJourneyFilters({ data: "TRUE", source: "other", campaign: "1 OR 1=1" })).toEqual({
      data: "real", source: null, campaign: null, filling: null, participation: null, payment: null
    });
  });

  it("returns unavailable when PostgreSQL is absent", async () => {
    mocks.configured = false;
    expect(await getCardJourney(7)).toBeNull();
    expect(await getCardAttribution(7)).toBeNull();
    expect(await getCardJourneyCards(7, "paid", 1, parseCardJourneyFilters({}))).toBeNull();
    mocks.configured = true;
  });
});

const databaseTests = process.env.RUN_ANALYTICS_DB_TEST === "1" ? describe : describe.skip;
databaseTests("card journey on migrated PostgreSQL", () => {
  let db: pg.Client;
  const tables = ["cards", "contributions", "card_media_assets", "telemetry_events", "payment_orders", "payment_attempts", "payment_events"];
  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await db.query("BEGIN");
    for (const table of tables) {
      await db.query(`CREATE TEMP TABLE ${table} ON COMMIT DROP AS SELECT * FROM public.${table} WITH NO DATA`);
    }
    mocks.query.mockImplementation((sql, bindings) => db.query(sql, bindings));
  });
  beforeEach(async () => { await db.query(`TRUNCATE ${tables.map(table => `pg_temp.${table}`).join(",")}`); });
  afterAll(async () => { if (db) await db.end(); });

  async function card({
    hours = 48, test = false, purged = false, recipient = "", from = "", occasion = "",
    attribution = null, template = "school-classic", participation = null
  }: {
    hours?: number; test?: boolean; purged?: boolean; recipient?: string; from?: string;
    occasion?: string; attribution?: object | null; template?: string | null; participation?: object | null;
  } = {}) {
    const id = randomUUID();
    await db.query(`INSERT INTO cards (id, created_at, updated_at, is_test, purged_at, recipient_name,
      from_label, occasion_text, template_id, gift_animation_id, advertising_attribution, purged_participation_counts)
      VALUES ($1, now() - $2 * interval '1 hour', now(), $3, CASE WHEN $4 THEN now() END,
      $5, $6, $7, $8, 'preset', $9, $10)`,
      [id, hours, test, purged, recipient, from, occasion, template, attribution, participation]);
    return id;
  }

  async function contribution(id: string, token: string | null, source = "participant", verified: boolean | null = true) {
    await db.query(`INSERT INTO contributions (card_id, source, participant_token_hash, created_at, join_origin_verified)
      VALUES ($1, $2, $3, now() - interval '1 hour', $4)`, [id, source, token, verified]);
  }
  async function payment(id: string, mode = "live") {
    await db.query(`INSERT INTO payment_orders (card_id, provider, currency, paid_at, confirmed_payment_mode, provider_confirmed_at)
      VALUES ($1, 'robokassa', 'RUB', now(), $2, now())`, [id, mode]);
  }
  const list = async (stage: keyof typeof cardJourneyStages, params: Record<string, string> = {}, days: 7 | 30 = 7, page = 1) =>
    (await getCardJourneyCards(days, stage, page, parseCardJourneyFilters(params)))!;

  it("shares the denominator and memberships with drilldowns and lets payment bypass participation", async () => {
    const empty = await card({ occasion: "Предзаполненный повод" });
    const started = await card({ recipient: "Получатель" });
    const noTemplate = await card({ recipient: "Получатель", from: "Команда", occasion: "Праздник", template: null });
    const basics = await card({ recipient: "Получатель", from: "Команда", occasion: "Праздник" });
    await payment(basics);
    await payment(basics);
    await payment(started, "test");
    const external = await card();
    await contribution(external, "a");
    await contribution(external, "a");
    await contribution(external, "b");
    await contribution(external, "c", "participant", null);
    await contribution(external, "ignored", "participant", false);
    await contribution(started, null, "manual");
    const purged = await card({ purged: true, participation: { externalSubmissions: 4, identifiedParticipants: 2 } });
    await card({ test: true });
    await card({ hours: 240 });
    await card({ hours: -1 });

    const report = await getCardJourney(7);
    expect(report).toEqual({ created: 6, empty: 1, started: 3, basics: 1, external: 2, three: 1, paid: 1, unavailable: 1 });
    for (const key of Object.keys(cardJourneyStages) as (keyof typeof cardJourneyStages)[]) {
      expect((await list(key)).cards).toHaveLength(report![key]);
    }
    expect((await list("empty")).cards[0]).toMatchObject({ id: empty, last_action_at: null });
    expect((await list("paid")).cards[0]).toMatchObject({ id: basics, identities: 0 });
    expect((await list("three")).cards[0]).toMatchObject({ id: external, identities: 3, external_submissions: 4 });
    expect((await list("unavailable")).cards[0]).toMatchObject({ id: purged, identities: 2 });
    expect((await list("started")).cards.some(row => row.id === noTemplate)).toBe(true);
    expect((await list("created", { data: "test" })).cards).toHaveLength(1);
    expect((await list("created", {}, 30)).cards).toHaveLength(7);
  });

  it("separates three attribution fields, permits only real action times, and filters the list", async () => {
    const made = await card({ attribution: { creationPath: "/create", quality: "unknown" } });
    await db.query(`INSERT INTO telemetry_events (card_id, kind, event, created_at)
      VALUES ($1, 'funnel', 'funnel.card_created', now() - interval '23 hours'),
      ($1, 'funnel', 'funnel.card_created', now() - interval '1 hour')`, [made]);
    const direct = await card({ attribution: {
      creationPath: "/manage/new",
      firstTouch: { landing_path: "/example", landing_type: "example", at: "2026-01-01T00:00:00.000Z" },
      advertisingTouch: { kind: "tagged", utm_source: "yandex", utm_medium: "cpc", direct_campaign_id: "716585569" }
    } });
    await payment(direct);
    const bad = await card({ attribution: { creationPath: "/example",
      firstTouch: { landing_path: "/", landing_type: "home" } } });
    const filters = { source: "direct", campaign: "716585569", payment: "yes", filling: "empty", participation: "none" };
    expect((await list("created", filters)).cards).toEqual([
      expect.objectContaining({ id: direct, first_landing: "/example", creation_path: "/manage/new",
        ad_source: "Яндекс Директ", ad_campaign: "716585569", ad_full_tags: false, paid: true })
    ]);
    const rows = (await list("created")).cards;
    expect(rows.find(row => row.id === made)).toMatchObject({
      first_landing: null, ad_source: null, creation_path: "/create", legacy_first_touch: false
    });
    const recorded = rows.find(row => row.id === made)!.last_action_at!;
    const ageHours = (Date.now() - recorded.getTime()) / 3_600_000;
    expect(Math.floor(ageHours)).toBe(23);
    expect(rows.find(row => row.id === bad)?.first_landing).toBeNull();
    const cover = (await getCardAttribution(7))!;
    for (const dimension of ["creation_path", "first_landing", "ad_source"]) {
      expect(cover.filter(group => group.dimension === dimension).reduce((sum, group) => sum + group.count, 0)).toBe(3);
    }
    expect(cover).toContainEqual({ dimension: "ad_source", value: null, count: 2, legacy: 0 });
  });

  it("uses stable page boundaries and keeps every card in its stage", async () => {
    await db.query(`INSERT INTO cards (id, created_at, is_test)
      SELECT md5(g::text)::uuid, now() - interval '1 day', false FROM generate_series(1, 22) g`);
    const first = await list("empty"), second = await list("empty", {}, 7, 2);
    expect(first).toMatchObject({ hasNext: true, cards: expect.any(Array) });
    expect(first.cards).toHaveLength(20);
    expect(second.cards).toHaveLength(2);
    expect(second.hasNext).toBe(false);
    expect(new Set([...first.cards, ...second.cards].map(row => row.id)).size).toBe(22);
  });
});
