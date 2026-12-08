import { describe, expect, it, vi } from "vitest";
import { createHash, createHmac } from "node:crypto";
import { buildRobokassaCheckoutUrl, createRobokassaRefund, createRobokassaRefundJwt, formatRobokassaAmount, getRobokassaOperationKey, getRobokassaOperationState, verifyRobokassaResult } from "./robokassa";

const config = { merchantLogin: "shop", password1: "p1", password2: "p2", isTest: true, hashAlgorithm: "md5" as const };

describe("Robokassa checkout", () => {
  it("formats the fixed price in rubles", () => {
    expect(formatRobokassaAmount(39900)).toBe("399.00");
  });

  it("includes signed custom parameters and test mode", () => {
    const url = new URL(buildRobokassaCheckoutUrl({
      config,
      amount: 39900,
      invoiceId: "123",
      description: "Slovesto",
      receipt: "{}",
      customParameters: { Shp_order: "order-1" },
      successUrl: "https://slovesto.ru/pay/success",
      failUrl: "https://slovesto.ru/pay/fail"
    }));
    expect(url.searchParams.get("OutSum")).toBe("399.00");
    expect(url.searchParams.get("IsTest")).toBe("1");
    expect(url.searchParams.get("Receipt")).toBe(encodeURIComponent("{}"));
    expect(url.searchParams.get("SuccessUrl2")).toBe(encodeURIComponent("https://slovesto.ru/pay/success"));
    expect(url.searchParams.get("FailUrl2")).toBe(encodeURIComponent("https://slovesto.ru/pay/fail"));
    expect(url.searchParams.get("SignatureValue")).toBe(createHash("md5").update([
      "shop", "399.00", "123", encodeURIComponent("{}"),
      encodeURIComponent("https://slovesto.ru/pay/success"), "GET",
      encodeURIComponent("https://slovesto.ru/pay/fail"), "GET", "p1", "Shp_order=order-1"
    ].join(":"), "utf8").digest("hex"));
    expect(url.searchParams.get("Shp_order")).toBe("order-1");
  });

  it("verifies ResultURL signatures with password #2", () => {
    expect(verifyRobokassaResult({
      outSum: "399.000000",
      invId: "123",
      signatureValue: "a73c2117a8aed74ba8c3ac157f3250a2",
      customParameters: { Shp_order: "order-1" }
    }, config)).toBe(true);
    expect(verifyRobokassaResult({
      outSum: "399.000000",
      invId: "123",
      signatureValue: "a73c2117a8aed74ba8c3ac157f3250a2",
      customParameters: { Shp_order: "other" }
    }, config)).toBe(false);
    const sha256Config = { ...config, hashAlgorithm: "sha256" as const };
    expect(verifyRobokassaResult({
      outSum: "399.000000",
      invId: "123",
      signatureValue: createHash("sha256").update("399.000000:123:p2:Shp_order=order-1", "utf8").digest("hex"),
      customParameters: { Shp_order: "order-1" }
    }, sha256Config)).toBe(true);
  });

  it("creates a compact HS256 refund JWT", () => {
    const token = createRobokassaRefundJwt("operation-key", "password-3", 399);
    const [header, payload, signature] = token.split(".");
    expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual({ alg: "HS256", typ: "JWT" });
    expect(JSON.parse(Buffer.from(payload, "base64url").toString())).toEqual({ OpKey: "operation-key", RefundSum: 399 });
    expect(signature).toHaveLength(43);
  });
});

it("distinguishes the query result from payment state and requires confirmed state for refunds", async () => {
  const operation = {config:{...config,isTest:false},invoiceId:"123"};
  const xml = (state: number) => new Response(`<OperationStateResponse>
    <Result><Code>0</Code></Result><State><Code>${state}</Code></State>
    <Info><OutSum>349.00</OutSum></Info><OpKey>fixture</OpKey></OperationStateResponse>`);
  const request = vi.spyOn(globalThis,"fetch").mockResolvedValueOnce(xml(5)).mockResolvedValueOnce(xml(5)).mockResolvedValueOnce(xml(100));
  try {
    await expect(getRobokassaOperationState(operation)).resolves.toMatchObject({result:"0",code:"5"});
    await expect(getRobokassaOperationKey(operation)).rejects.toMatchObject({rejected:true,providerCode:"OperationKeyUnavailable"});
    await expect(getRobokassaOperationKey(operation)).resolves.toBe("fixture");
    await expect(getRobokassaOperationState({...operation,config})).rejects.toThrow("test mode");
    expect(request).toHaveBeenCalledTimes(3);
  } finally { request.mockRestore(); }
});

describe("Robokassa Refund/Create", () => {
  const requestId = "68cd7fa6-1338-4745-ba5c-28d16cbcdb3d";
  const refundUrl = "https://services.robokassa.ru/RefundService/Refund/Create";
  const refundKey = "fixture-refund-password-3";
  const items = [{
    Name: "Снежный шар", Quantity: 1, Cost: 349, Tax: "none",
    PaymentMethod: "full_payment", PaymentObject: "service"
  }];
  const mockFetch = () => vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected request"));

  beforeEach(() => {
    vi.stubEnv("ROBOKASSA_MODE", "live");
    vi.stubEnv("ROBOKASSA_LIVE_PASSWORD_3", refundKey);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("submits a signed JWT as a JSON string and returns the request ID", async () => {
    const fetch = mockFetch().mockResolvedValueOnce(Response.json({ success: true, requestId, message: null }));
    await expect(createRobokassaRefund({ opKey: "fixture-operation", items })).resolves.toBe(requestId);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(refundUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      redirect: "error",
      signal: expect.any(AbortSignal),
      body: expect.stringMatching(/^"[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+"$/)
    });
    const body = fetch.mock.calls[0][1]?.body as string;
    const token = JSON.parse(body);
    expect(typeof token).toBe("string");
    expect(body).toBe(JSON.stringify(token));
    const [header, payload, signature] = token.split(".");
    const decode = (part: string) => Buffer.from(part, "base64url").toString("utf8");
    expect(decode(header)).toBe(JSON.stringify({ alg: "HS256", typ: "JWT" }));
    expect(decode(payload)).toBe(JSON.stringify({ OpKey: "fixture-operation", InvoiceItems: items }));
    expect(signature).toBe(createHmac("sha256", refundKey).update(header + "." + payload).digest("base64url"));
  });

  it("retains a numeric RefundSum for a partial refund", async () => {
    const fetch = mockFetch().mockResolvedValueOnce(Response.json({ success: true, requestId }));
    await createRobokassaRefund({ opKey: "fixture-operation", refundSum: 12.34 });
    const token = JSON.parse(fetch.mock.calls[0][1]?.body as string);
    expect(JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString())).toEqual({
      OpKey: "fixture-operation", RefundSum: 12.34
    });
  });

  it("records HTTP 415 as a rejection even if the body is not JSON", async () => {
    const fetch = mockFetch().mockResolvedValueOnce(new Response("Unsupported Media Type", { status: 415 }));
    await expect(createRobokassaRefund({ opKey: "fixture-operation" })).rejects.toMatchObject({
      rejected: true, httpStatus: 415
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("preserves an explicit business rejection", async () => {
    mockFetch().mockResolvedValueOnce(Response.json({
      success: false, requestId: null, message: "NotEnoughOperationFunds"
    }));
    await expect(createRobokassaRefund({ opKey: "fixture-operation" })).rejects.toMatchObject({
      rejected: true, httpStatus: 200, providerCode: "NotEnoughOperationFunds"
    });
  });

  it.each([
    ["network failure", new TypeError("fetch failed")],
    ["timeout", new DOMException("timeout", "TimeoutError")]
  ])("keeps the result unknown on %s and does not retry", async (_label, error) => {
    const fetch = mockFetch().mockRejectedValueOnce(error);
    await expect(createRobokassaRefund({ opKey: "fixture-operation" })).rejects.toMatchObject({
      rejected: false, httpStatus: null
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["an invalid response", 200, "not JSON"],
    ["a successful flag without an ID", 200, '{"success":true}'],
    ["a malformed ID", 200, '{"success":true,"requestId":"invalid"}'],
    ["a gateway error with an ambiguous payload", 502, '{"success":false}']
  ])("keeps the result unknown for %s and does not retry", async (_label, status, body) => {
    const fetch = mockFetch().mockResolvedValueOnce(new Response(body, { status }));
    await expect(createRobokassaRefund({ opKey: "fixture-operation" })).rejects.toMatchObject({
      rejected: false, httpStatus: status
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
