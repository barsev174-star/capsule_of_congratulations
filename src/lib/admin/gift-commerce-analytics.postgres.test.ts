import { afterAll, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { getCollectiveCashPeriod, getGiftCommerceAnalytics } from "./gift-commerce-analytics";
import { getPostgresPool } from "@/lib/db/postgres";
import { listAdminPersonalGifts } from "./personal-gifts";
import { requestAdminRefundOnce, reviewAdminRefund, syncAdminRefundOnce } from "./finances";
import { recordGiftMilestone } from "@/lib/personal-gifts/insights";

const database = process.env.SLOVESTO_LOCAL_GIFT_TEST_DATABASE;
const selected = database ? new URL(database) : null;
const isolated = selected?.hostname === "127.0.0.1" && selected.pathname === "/slovesto_10_3";
const source = "stage12-" + randomUUID();
const attribution = { consentObserved:true, firstTouch:{ utm_source:source, landing_path:"/podarki/snezhnyy-shar" } };
const ids = [randomUUID(),randomUUID(),randomUUID(),randomUUID()];
const orders = [randomUUID(),randomUUID()];
const visit = randomUUID();
const secretText = "Текст, который не должен попасть в отчёт";

afterAll(async () => {
  if (!isolated) return;
  const db = getPostgresPool();
  await db.query("DELETE FROM personal_gift_visits WHERE visit_key=$1",[visit]);
  await db.query("DELETE FROM personal_gifts WHERE id=ANY($1::uuid[])",[ids]);
  await db.query("DELETE FROM payment_events WHERE order_id=ANY($1::uuid[])",[orders]);
  await db.query("DELETE FROM payment_refunds WHERE order_id=ANY($1::uuid[])",[orders]);
  await db.query("DELETE FROM admin_action_events WHERE object_type=\'order\' AND object_id=ANY($1::text[])",[orders]);
  await db.query("DELETE FROM payment_attempts WHERE order_id=ANY($1::uuid[])",[orders]);
  await db.query("DELETE FROM payment_orders WHERE id=ANY($1::uuid[])",[orders]);
  await db.query("DELETE FROM personal_gift_facts WHERE gift_id=ANY($1::uuid[])",[ids]);
  await db.end();
});

it.skipIf(!isolated)("isolates cohorts, skips optional steps, excludes test sales and keeps only structural facts", async () => {
  const fixtureUrl=new URL(database!);
  fixtureUrl.searchParams.set("options","-c slovesto.fixture_analytics=on");
  process.env.DATABASE_URL = fixtureUrl.href;
  const db = getPostgresPool();
  const base = {recipient:"Тестовый получатель",sender:"Тестовый даритель",title:"Тестовая надпись", theme:"evening"};
  const letters = [1,2,3].map(toy=>({toy,title:"",body:secretText}));
  for (const [i,id] of ids.entries()) {
    const draft = {...base, notes:i===1?letters:[], main:i===1?null:{enabled:true,body:secretText}};
    await db.query(`INSERT INTO personal_gifts(id,product_type,template_version,creator_key_hash,guest_hash,price_kopecks,
      created_at,draft,readiness,is_test,attribution,buyer_email) VALUES($1,'snow-globe','v1',$1::uuid::text,$1::uuid::text,34900,
      now()-$2::int*interval '1 day',$3,'READY',$4,$5,'analytics-stage12@example.test')`,[id,i===0?10:1,draft,i===3,attribution]);
  }
  for (let i=0;i<orders.length;i++) {
    await db.query(`INSERT INTO payment_orders(id,personal_gift_id,personal_gift_reference,amount,payable_amount,list_amount,
      status,currency,provider_order_id,product_code,price_version,provider,paid_at,provider_confirmed_at,confirmed_payment_mode,created_at,updated_at)
      VALUES($1,$2,$2,34900,34900,34900,'PAID','RUB',$1::uuid::text,'snow-globe-v1','snow-globe-v1','robokassa',now(),now(),$3,now(),now())`,
      [orders[i],ids[i===0?0:3],i===0?"live":"test"]);
    await db.query(`UPDATE personal_gifts SET payment_status='PAID',paid_at=now(),published_at=now(),publication_status='PUBLISHED',
      expires_at=now()+interval '12 months',active_paid_order_id=$2 WHERE id=$1`,[ids[i===0?0:3],orders[i]]);
  }
  await db.query(`INSERT INTO personal_gift_visits(visit_key,product_type,create_at,device,attribution)
    VALUES($1,'snow-globe',now(),'mobile',$2)`,[visit,attribution]);
  await recordGiftMilestone(ids[0],"completed");
  await Promise.all([recordGiftMilestone(ids[0],"opened"),recordGiftMilestone(ids[0],"opened")]);
  await recordGiftMilestone(ids[0],"completed");
  const recent = (await getGiftCommerceAnalytics(7,"snow-globe",source))!;
  expect(recent.counts).toMatchObject({created:2,started:2,ready:2,paid:0,opened:0});
  expect(recent.visits).toEqual({
    visits:1, demos:0, creates:1, recipientEntries:0, landings:null, demo_clicks:null, demo_loads:null,
    demo_ready:null, demo_errors:null, editor_entries:null, editor_ready:null, editor_errors:null, first_frame_ms:null
  });
  expect(recent.sales).toEqual({orders:1,gross:34900,refunds:0});
  const all = (await getGiftCommerceAnalytics(30,"snow-globe",source))!;
  expect(all.counts).toMatchObject({created:3,ready:3,preview:0,paid:1,published:1,opened:1,completed:1});
  expect(all.shapes).toEqual(expect.arrayContaining([
    expect.objectContaining({group:"paid",notes:0,main:true,count:1}),
    expect.objectContaining({group:"ready",notes:3,main:false,count:1})
  ]));
  expect(JSON.stringify(all)).not.toMatch(/Тестовый|Тестовая|Текст,|example\.test/);
  const admin = await listAdminPersonalGifts({days:null,offset:0,search:orders[0],readiness:"READY",payment:"PAID",publication:"PUBLISHED"});
  expect(admin.map(g=>g.id)).toEqual([ids[0]]);
  await db.query("UPDATE payment_orders SET is_control_purchase=true WHERE id=$1",[orders[0]]);
  const control = (await getGiftCommerceAnalytics(30,"snow-globe",source))!;
  expect(control.sales).toEqual({orders:0,gross:0,refunds:0});
  expect(control.cash).toEqual({orders:1,gross:34900,refunds:0});

  const orderId = orders[0];
  const requestId = randomUUID();
  const suppliedId = requestId.toUpperCase();
  const stateUrl = "https://services.robokassa.ru/RefundService/Refund/GetState?id=" + suppliedId;
  const getState = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected provider call"));
  const requestRefund = vi.fn();
  const auditReason = "Заявка относится к контрольному счёту";
  const refundState = (label: "processing" | "finished", amount: number) => Response.json({ requestId, amount, label });
  try {
    getState.mockResolvedValueOnce(refundState("finished", 348.99));
    await expect(reviewAdminRefund(orderId, auditReason, "qa@example.test", suppliedId)).rejects.toThrow("Refund amount does not match");
    expect((await db.query("SELECT id FROM payment_refunds WHERE order_id=$1", [orderId])).rowCount).toBe(0);

    getState.mockResolvedValueOnce(refundState("processing", 349)).mockResolvedValueOnce(refundState("processing", 349));
    await reviewAdminRefund(orderId, auditReason, "qa@example.test", suppliedId);
    expect((await db.query("SELECT status FROM payment_orders WHERE id=$1", [orderId])).rows[0].status).toBe("PAID");
    await requestAdminRefundOnce(orderId, auditReason, "qa@example.test", requestRefund);

    getState.mockResolvedValueOnce(refundState("finished", 349));
    await Promise.all([syncAdminRefundOnce(suppliedId, "qa@example.test"), syncAdminRefundOnce(suppliedId, "qa@example.test")]);
    await requestAdminRefundOnce(orderId, auditReason, "qa@example.test", requestRefund);
    expect(requestRefund).not.toHaveBeenCalled();
    expect(getState).toHaveBeenCalledTimes(4);
    for (const [url, options] of getState.mock.calls) {
      expect(url).toBe(stateUrl);
      expect(options?.method ?? "GET").toBe("GET");
    }
    expect((await db.query("SELECT status,total_refunded_amount FROM payment_orders WHERE id=$1", [orderId])).rows)
      .toEqual([{ status: "REFUNDED", total_refunded_amount: 34900 }]);
    expect((await db.query("SELECT payment_status,active_paid_order_id FROM personal_gifts WHERE id=$1", [ids[0]])).rows)
      .toEqual([{ payment_status: "REFUNDED", active_paid_order_id: null }]);
    expect((await db.query("SELECT amount,status FROM payment_refunds WHERE order_id=$1", [orderId])).rows)
      .toEqual([{ status: "SUCCEEDED", amount: 34900 }]);
    expect((await db.query("SELECT id FROM payment_events WHERE order_id=$1 AND event_type='personal_gift_refunded'", [orderId])).rowCount)
      .toBe(1);

    const refunded = (await getGiftCommerceAnalytics(30, "snow-globe", source))!;
    expect(refunded.sales).toEqual({ orders: 0, gross: 0, refunds: 0 });
    expect(refunded.cash).toEqual({ orders: 1, gross: 34900, refunds: 34900 });
  } finally {
    getState.mockRestore();
  }
});

it.skipIf(!isolated)("reads collective cash independently of personal gift control orders", async () => {
  expect(await getCollectiveCashPeriod(30)).toEqual(expect.objectContaining({
    orders:expect.any(Number),gross:expect.any(Number),refunds:expect.any(Number)
  }));
});
