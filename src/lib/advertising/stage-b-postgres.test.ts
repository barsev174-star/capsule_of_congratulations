// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/admin/advertising-export/route";
import { getPostgresPool } from "@/lib/db/postgres";
import { parseExportRange } from "./export-range";

const session = vi.hoisted(() => ({ role: null as string | null }));
vi.mock("@/lib/admin/session", () => ({
  getAdminSession: async () => session.role && { role: session.role, email: "export-qa@example.test" }
}));

describe("advertising export date selection", () => {
  it("uses the selected preset or two inclusive calendar dates", () => {
    expect(parseExportRange(new URLSearchParams("days=30"))).toMatchObject({ days: 30, zone: "Europe/Moscow" });
    expect(parseExportRange(new URLSearchParams("days=all"))).toMatchObject({ days: null });
    expect(parseExportRange(new URLSearchParams("days=7&from=2026-11-17&to=2026-11-19&zone=Asia%2FYekaterinburg")))
      .toEqual({ days: null, from: "2026-11-17", to: "2026-11-19", zone: "Asia/Yekaterinburg" });
    for (const query of ["from=2026-02-29&to=2026-03-01", "from=2026-11-19", "days=999",
      "from=2025-01-01&to=2026-11-22", "zone=Invalid", "from=2026-11-22&to=2026-11-21"]) {
      expect(parseExportRange(new URLSearchParams(query))).toBeNull();
    }
  });

  it("returns private 401/403 responses before attempting to access the database", async () => {
    const request = new Request("http://localhost/api/admin/advertising-export?days=30");
    session.role = null;
    const anonymous = await GET(request);
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get("cache-control")).toContain("no-store");
    session.role = "moderator";
    expect((await GET(request)).status).toBe(403);
    session.role = "support";
    expect((await GET(request)).status).toBe(403);
    session.role = "admin";
    expect((await GET(new Request(request.url + "&from=2026-11-17"))).status).toBe(400);
  });
});

describe.runIf(process.env.RUN_ADVERTISING_EXPORT_DB_TEST === "1")("XLSX from an isolated PostgreSQL instance", () => {
  const base = new Date();
  base.setUTCHours(0, 0, 0, 0);
  base.setUTCDate(base.getUTCDate() - 5);
  const date = (days: number, hour = 0, minute = 0) =>
    new Date(+base + (days * 1440 + hour * 60 + minute) * 60_000).toISOString();
  const from = date(0).slice(0, 10);
  const to = date(2).slice(0, 10);
  const campaignId = "9007199254740993";
  const cardIds: string[] = [];
  const orderIds: string[] = [];
  const eventIds: string[] = [];
  const auditIds: string[] = [];
  let db: ReturnType<typeof getPostgresPool>;

  beforeAll(() => {
    const url = new URL(process.env.DATABASE_URL ?? "");
    if (url.hostname !== "127.0.0.1" || url.port !== "5442" || url.username !== "advertising_qa" ||
        url.pathname !== "/advertising_export_qa") {
      throw new Error("Use the isolated advertising_export_qa database on port 5442.");
    }
    db = getPostgresPool();
    vi.stubEnv("ADVERTISING_EXPORT_ID_SECRET", "synthetic-export-key");
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    if (!db) return;
    await db.query("DELETE FROM admin_action_events WHERE id = ANY($1::uuid[])", [auditIds]);
    await db.query("DELETE FROM telemetry_events WHERE id = ANY($1::uuid[])", [eventIds]);
    await db.query("DELETE FROM contributions WHERE card_id = ANY($1::uuid[])", [cardIds]);
    await db.query("DELETE FROM payment_refunds WHERE order_id = ANY($1::uuid[])", [orderIds]);
    await db.query("DELETE FROM payment_orders WHERE id = ANY($1::uuid[])", [orderIds]);
    await db.query("DELETE FROM cards WHERE id = ANY($1::uuid[])", [cardIds]);
    await db.end();
  });

  async function insertCard(createdAt: string, options: {
    adAt?: string; partial?: boolean; test?: boolean; purged?: boolean; active?: boolean;
  } = {}) {
    const id = randomUUID();
    cardIds.push(id);
    const ad = options.adAt ? {
      at: options.adAt, landing_path: "/example", landing_type: "example", kind: "tagged",
      utm_source: "yandex", utm_medium: "cpc", utm_campaign: options.partial ? "=UNSAFE_FORMULA()" : "teachers",
      direct_campaign_id: campaignId,
      ...(!options.partial ? { direct_group_id: "219000000000000001", direct_ad_id: "3120000000000000002" } : {})
    } : null;
    const attribution = {
      version: 1, model: "last_tagged_direct", quality: ad ? "complete_tags" : "unknown",
      ...(ad ? {
        firstTouch: { at: options.adAt, landing_path: "/", landing_type: "home", utm_source: "telegram", utm_medium: "social" },
        advertisingTouch: ad
      } : {})
    };
    await db.query(`
      INSERT INTO cards(id,public_slug,final_slug,recipient_name,occasion,occasion_text,from_label,
        organizer_name,organizer_email,created_at,updated_at,is_test,advertising_attribution,advertising_attribution_at,
        template_id,template_theme,purged_at,collection_opened_at,first_invitation_at,
        first_external_participant_at,third_external_participant_at)
      VALUES($1,$2,$3,'Synthetic recipient','personal','Secret occasion','Secret label',
        'Synthetic organizer','private-fixture@example.test',$4,$4,$5,$6,$4,'new-year','green',
        CASE WHEN $7 THEN now() END, CASE WHEN $8 THEN $4::timestamptz + interval '1 hour' END,
        CASE WHEN $8 THEN $4::timestamptz + interval '2 hours' END,
        CASE WHEN $8 THEN $4::timestamptz + interval '3 hours' END,
        CASE WHEN $8 THEN $4::timestamptz + interval '6 hours' END)`,
      [id, "secret-invite-" + id, "secret-gift-" + id, createdAt, Boolean(options.test), attribution,
        Boolean(options.purged), Boolean(options.active)]);
    return id;
  }

  async function insertOrder(card: string, amount: number, mode: "live" | "test" | "unknown", paid: string) {
    const id = randomUUID();
    orderIds.push(id);
    await db.query(`INSERT INTO payment_orders(id,card_id,amount,payable_amount,currency,status,provider,paid_at,created_at,updated_at,
      confirmed_payment_mode,provider_confirmed_at)
      VALUES($1,$2,$3,$3,'RUB','PAID','robokassa',$4,$4,$4,$5,CASE WHEN $5 <> 'unknown' THEN $4::timestamptz END)`,
    [id, card, amount, paid, mode]);
    return id;
  }

  it("reconciles both cohorts, excludes tests, preserves long text IDs and writes a sample when requested", async () => {
    const cardA = await insertCard(date(1, 10), { adAt: date(0, 20, 30), active: true });
    const later = await insertCard(date(3, 8), { adAt: date(1, 21, 30) });
    const untracked = await insertCard(date(1, 8), { purged: true });
    const partial = await insertCard(date(2, 17), { adAt: date(2, 3), partial: true });
    const test = await insertCard(date(1, 15), { test: true, adAt: date(1, 12) });
    const firstOrder = await insertOrder(cardA, 39_900, "live", date(3, 10));
    await insertOrder(cardA, 49_900, "live", date(4, 10));
    await insertOrder(later, 39_900, "live", date(4, 9));
    await insertOrder(test, 39_900, "live", date(2, 12));
    await insertOrder(partial, 39_900, "test", date(3, 14));
    await insertOrder(untracked, 39_900, "unknown", date(2, 6));
    for (const [status, amount] of [["SUCCEEDED", 10_000], ["CANCELED", 5_000]] as const) {
      await db.query(`INSERT INTO payment_refunds(id,order_id,amount,status,reason,created_at,completed_at)
        VALUES($1,$2,$3,$4,'synthetic-return',$5,$5)`, [randomUUID(), firstOrder, amount, status, date(4, 11)]);
    }
    for (const [index, token] of ["one", "one", "two", "three", null, "manual"].entries()) {
      await db.query(`INSERT INTO contributions(id,card_id,author_name,message,sort_order,source,participant_token_hash,
        join_origin_verified,created_at,updated_at) VALUES($1,$2,'Secret author','Do not export greeting',$3,$4,$5,$6,$7,$7)`,
      [randomUUID(), cardA, index, token === "manual" ? "manual" : "participant",
        token === "manual" ? null : token, token === "manual" ? null : true, date(1, 13 + index)]);
    }
    for (const [event, context, card] of [
      ["home_page_view", { landing_path: "/", landing_type: "home" }, null],
      ["home_example_click", { landing_path: "/", landing_type: "home" }, null],
      ["demo_page_view", { route: "/example" }, null],
      ["demo_create_clicked", { route: "/example" }, null],
      ["seo_landing_view", { landing_path: "/gruppovaya-otkrytka/uchitelyu", landing_type: "teacher" }, null],
      ["home_page_view", { landing_path: "/", landing_type: "home" }, test]
    ] as const) {
      const eventId = randomUUID();
      eventIds.push(eventId);
      await db.query(`INSERT INTO telemetry_events(id,kind,event,created_at,context,card_id) VALUES($1,'funnel',$2,$3,$4,$5)`,
        [eventId, event, date(0, 21, 30), context, card]);
    }

    session.role = "admin";
    const request = new Request(`http://localhost/api/admin/advertising-export?from=${from}&to=${to}`);
    const { rows: [{ base_time: auditStarted }] } = await db.query<{ base_time: Date }>("SELECT clock_timestamp() AS base_time");
    const response = await GET(request);
    if (!response.ok) throw new Error(await response.text());
    const auditActor = "env:" + createHash("sha256").update("export-qa@example.test").digest("hex");
    const sqlAudit = await db.query<{ id: string }>(
      `SELECT id FROM admin_action_events
       WHERE action = 'analytics.advertising_export' AND actor_id = $1 AND created_at >= $2 AND object_id LIKE 'Europe/Moscow|%'`,
      [auditActor, auditStarted]
    );
    auditIds.push(...sqlAudit.rows.map(({ id }) => id));
    expect(auditIds).toHaveLength(1);
    expect(response.headers.get("content-type")).toContain("spreadsheetml.sheet");
    expect(response.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const bytes = await response.arrayBuffer();
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(bytes);
    expect(book.worksheets.map((s) => s.name)).toEqual(["Кампании", "Страницы", "Открытки", "Участники", "Качество данных"]);

    const [campaigns, pages, cards, participants, quality] = book.worksheets;
    const sum = (sheet: ExcelJS.Worksheet, column: string) => {
      let total = 0;
      for (let row = 5; row <= sheet.rowCount; row++) total += Number(sheet.getCell(`${column}${row}`).value ?? 0);
      return total;
    };
    const control = async (ids: string[]) => (await db.query<{ gross: number; refund: number; paid: number }>(`
      SELECT sum(o.payable_amount)::int AS gross, count(DISTINCT o.card_id)::int AS paid,
        (SELECT COALESCE(sum(r.amount), 0)::int FROM payment_refunds r
         JOIN payment_orders p ON p.id = r.order_id WHERE p.card_id = ANY($1::uuid[])
           AND p.confirmed_payment_mode = 'live' AND r.status = 'SUCCEEDED') AS refund
      FROM payment_orders o WHERE o.card_id = ANY($1::uuid[]) AND o.confirmed_payment_mode = 'live'`, [ids])).rows[0];
    const campaignControl = await control([cardA, later, partial]);
    const creationControl = await control([cardA, untracked, partial]);
    expect([sum(campaigns, "I"), sum(campaigns, "L"), sum(campaigns, "N") * 100, sum(campaigns, "O") * 100, sum(campaigns, "P") * 100])
      .toEqual([3, campaignControl.paid, campaignControl.gross, campaignControl.refund, campaignControl.gross - campaignControl.refund]);
    expect([cards.rowCount - 4, sum(cards, "U") * 100, sum(cards, "V") * 100, sum(pages, "J") * 100])
      .toEqual([3, creationControl.gross, creationControl.refund, creationControl.gross]);
    expect([sum(pages, "C"), sum(pages, "D"), sum(pages, "E"), sum(pages, "F"), sum(pages, "I")])
      .toEqual([3, 1, 1, 3, creationControl.paid]);
    expect(campaigns.getCell("E5").value).toBe(campaignId);
    expect(campaigns.getCell("A5").value).toEqual(new Date(from + "T00:00:00Z"));
    expect(campaigns.getCell("Q5").value).toBe(48);
    expect(campaigns.getCell("R5").value).toBe(1);
    expect([sum(participants, "B"), sum(participants, "C"), sum(participants, "D"), sum(participants, "E"), sum(participants, "F")])
      .toEqual([6, 5, 1, 3, 1]);
    expect([5, 6, 7].map((r) => participants.getCell(`A${r}`).value)).toEqual([5, 6, 7].map((r) => cards.getCell(`A${r}`).value));
    expect(quality.getCell("B12").value).toBe(1);
    expect(quality.getCell("B18").value).toBeCloseTo(1 / 3);
    expect(quality.getCell("B21").value).toBe(2);
    expect(quality.getCell("B22").value).toBe(1);
    expect(quality.getCell("B23").value).toBe(1);
    const exported: unknown[] = [];
    book.eachSheet((sheet) => sheet.eachRow((row) => row.eachCell((cell) => exported.push(cell.value))));
    expect(JSON.stringify(exported)).not.toMatch(/private-fixture@|Secret author|Secret occasion|secret-invite|secret-gift|Do not export greeting|UNSAFE_FORMULA/);
    for (const id of cardIds) expect(exported).not.toContain(id);
    expect(exported.some((value) => Boolean(value && typeof value === "object" && "formula" in value))).toBe(false);

    const byYekaterinburg = await GET(new Request(request.url + "&zone=Asia%2FYekaterinburg"));
    if (!byYekaterinburg.ok) throw new Error(await byYekaterinburg.text());
    const secondAudit = await db.query<{ id: string }>(
      `SELECT id FROM admin_action_events
       WHERE action = 'analytics.advertising_export' AND actor_id = $1 AND created_at >= $2 AND object_id LIKE 'Asia/Yekaterinburg|%'`,
      [auditActor, auditStarted]
    );
    auditIds.push(...secondAudit.rows.map(({ id }) => id));
    expect(secondAudit.rowCount).toBe(1);
    const localBook = new ExcelJS.Workbook();
    await localBook.xlsx.load(await byYekaterinburg.arrayBuffer());
    expect(localBook.getWorksheet("Кампании")?.getCell("A5").value).toEqual(new Date(date(1)));
    expect(localBook.getWorksheet("Качество данных")?.getCell("B8").value).toBe("Asia/Yekaterinburg");

    const sample = process.env.ADVERTISING_EXPORT_SAMPLE_PATH;
    if (sample) {
      const path = resolve(sample);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, new Uint8Array(bytes));
    }
  }, 15_000);
});
