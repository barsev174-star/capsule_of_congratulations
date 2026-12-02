import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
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

it("keeps an explicit refund refusal distinct from an unverified response", async () => {
  vi.stubEnv("ROBOKASSA_MODE","test");
  vi.stubEnv("ROBOKASSA_TEST_PASSWORD_3","test-only-refund-key");
  const request = vi.spyOn(globalThis,"fetch").mockResolvedValueOnce(Response.json({
    success:false,requestId:null,message:"NotEnoughOperationFunds"
  })).mockResolvedValueOnce(new Response("not JSON",{status:502}));
  try {
    await expect(createRobokassaRefund({opKey:"fixture"})).rejects.toMatchObject({
      rejected:true,httpStatus:200,providerCode:"NotEnoughOperationFunds"
    });
    const body = request.mock.calls[0][1]?.body as string;
    expect(JSON.parse(Buffer.from(body.split(".")[1],"base64url").toString())).toEqual({OpKey:"fixture"});
    await expect(createRobokassaRefund({opKey:"fixture"})).rejects.toMatchObject({rejected:false,httpStatus:502});
  } finally { request.mockRestore(); vi.unstubAllEnvs(); }
});
