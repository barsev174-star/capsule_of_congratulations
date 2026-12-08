import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { MerchantAccount } from "@/lib/payments/merchant-accounts";

const checkoutUrl = "https://auth.robokassa.ru/Merchant/Index.aspx";

export type RobokassaConfig = {
  merchantLogin: string;
  password1: string;
  password2: string;
  isTest: boolean;
  hashAlgorithm: "md5" | "sha256";
};

export type RobokassaResult = {
  outSum: string;
  invId: string;
  signatureValue: string;
  customParameters: Record<string, string>;
};

const digest = (value: string, algorithm: "md5" | "sha256") => createHash(algorithm).update(value, "utf8").digest("hex");

const sortedCustomParameters = (parameters: Record<string, string>) =>
  Object.entries(parameters)
    .filter(([key]) => key.startsWith("Shp_"))
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`);

const signature = (parts: string[], algorithm: "md5" | "sha256") => digest(parts.join(":"), algorithm).toLowerCase();

export const formatRobokassaAmount = (kopecks: number) => {
  if (!Number.isInteger(kopecks) || kopecks < 1) {
    throw new Error("Payment amount must be a positive integer number of kopecks.");
  }
  return (kopecks / 100).toFixed(2);
};

export function robokassaAmountMatches(outSum: string, kopecks: number) {
  const parts = /^(\d{1,12})(?:\.(\d{1,2})0*)?$/.exec(outSum);
  return Boolean(parts && Number(parts[1]) * 100 + Number((parts[2] ?? "").padEnd(2, "0")) === kopecks);
}

export const getRobokassaMode = (): "test" | "live" => process.env.ROBOKASSA_MODE === "live" ? "live" : "test";

export const getRobokassaConfig = (account: Pick<MerchantAccount, "merchantLogin">, mode = getRobokassaMode()): RobokassaConfig => {
  const password1 = mode === "test" ? process.env.ROBOKASSA_TEST_PASSWORD_1 : process.env.ROBOKASSA_LIVE_PASSWORD_1;
  const password2 = mode === "test" ? process.env.ROBOKASSA_TEST_PASSWORD_2 : process.env.ROBOKASSA_LIVE_PASSWORD_2;
  const hashAlgorithm = process.env.ROBOKASSA_HASH_ALGORITHM === "MD5" ? "md5" : "sha256";

  if (!account.merchantLogin || !password1 || !password2) {
    throw new Error("Robokassa is not configured.");
  }

  return {
    merchantLogin: account.merchantLogin,
    password1,
    password2,
    isTest: mode === "test",
    hashAlgorithm
  };
};

const base64Url = (value: string | Buffer) => Buffer.from(value).toString("base64url");

export type RobokassaRefundItem = {
  Name: string; Quantity: number; Cost: number; Tax: string; PaymentMethod: string; PaymentObject: string;
};

export const createRobokassaRefundJwt = (opKey: string, password3: string, refundSum?: number, items?: RobokassaRefundItem[]) => {
  const payload: Record<string, string | number | RobokassaRefundItem[]> = { OpKey: opKey };
  if (refundSum !== undefined) payload.RefundSum = refundSum;
  if (items) payload.InvoiceItems = items;
  const encodedHeader = base64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const encodedPayload = base64Url(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  return `${signingInput}.${createHmac("sha256", password3).update(signingInput).digest("base64url")}`;
};

const xmlValue = (xml: string, tag: string) => xml.match(new RegExp(`<${tag}>([^<]+)</${tag}>`, "i"))?.[1] ?? null;

export const getRobokassaOperationState = async (input: { config: RobokassaConfig; invoiceId: string }) => {
  if (input.config.isTest) throw new Error("Robokassa OpStateExt is unavailable in test mode.");
  const signatureValue = digest(`${input.config.merchantLogin}:${input.invoiceId}:${input.config.password2}`, input.config.hashAlgorithm);
  const params = new URLSearchParams({ MerchantLogin: input.config.merchantLogin, InvoiceID: input.invoiceId, Signature: signatureValue });
  const response = await fetch(`https://auth.robokassa.ru/Merchant/WebService/Service.asmx/OpStateExt?${params}`,
    { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error("Robokassa operation lookup failed.");
  const xml = await response.text();
  const part = (tag: string) => xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "i"))?.[1] ?? "";
  return { result: xmlValue(part("Result"), "Code")?.trim(), code: xmlValue(part("State"), "Code")?.trim(), opKey: xmlValue(xml, "OpKey")?.trim() };
};

export const getRobokassaOperationKey = async (input: { config: RobokassaConfig; invoiceId: string }) => {
  const state = await getRobokassaOperationState(input);
  if (state.result !== "0" || state.code !== "100" || !state.opKey) {
    throw new RobokassaRefundRequestError(true, null, "OperationKeyUnavailable");
  }
  return state.opKey;
};

export class RobokassaRefundRequestError extends Error {
  constructor(readonly rejected: boolean, readonly httpStatus: number | null, readonly providerCode?: string) {
    super(rejected ? "Robokassa declined the refund request" : "Robokassa refund request outcome is unknown");
  }
}

export const createRobokassaRefund = async (input: { opKey: string; refundSum?: number; items?: RobokassaRefundItem[] }) => {
  const password3 = getRobokassaMode() === "test" ? process.env.ROBOKASSA_TEST_PASSWORD_3 : process.env.ROBOKASSA_LIVE_PASSWORD_3;
  if (!password3?.trim()) throw new RobokassaRefundRequestError(true, null, "RefundPasswordMissing");
  const response = await fetch("https://services.robokassa.ru/RefundService/Refund/Create", {
    method: "POST",
    headers: { "content-type": "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify(createRobokassaRefundJwt(input.opKey, password3, input.refundSum, input.items))
  }).catch(() => {
    throw new RobokassaRefundRequestError(false, null);
  });
  const body = await response.json().catch(() => null) as { success?: boolean; requestId?: string | null; message?: string | null } | null;
  const requestId = body?.requestId;
  if (!response.ok || body?.success !== true || typeof requestId !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(requestId)) {
    const code = typeof body?.message === "string" && /^[A-Z][A-Za-z]{2,48}$/.test(body.message) ? body.message : undefined;
    const rejected = !requestId && (response.status === 415 || (response.status < 500 && body?.success === false));
    throw new RobokassaRefundRequestError(rejected, response.status, code);
  }
  return requestId;
};

export const getRobokassaRefundState = async (requestId: string) => {
  const response = await fetch(`https://services.robokassa.ru/RefundService/Refund/GetState?id=${encodeURIComponent(requestId)}`, { cache: "no-store", signal: AbortSignal.timeout(10000) });
  const body = await response.json() as { requestId?: string; amount?: number; label?: "finished" | "processing" | "canceled"; message?: string };
  if (!response.ok || !body.label || !["finished","processing","canceled"].includes(body.label)
    || body.requestId?.toLowerCase() !== requestId.toLowerCase()) {
    throw new Error("Robokassa refund state is unavailable.");
  }
  return body;
};

export const buildRobokassaCheckoutUrl = (input: {
  config: RobokassaConfig;
  amount: number;
  invoiceId: string;
  description: string;
  receipt: string;
  customParameters: Record<string, string>;
  successUrl: string;
  failUrl: string;
  email?: string;
}) => {
  const outSum = formatRobokassaAmount(input.amount);
  const receipt = encodeURIComponent(input.receipt);
  const successUrl = encodeURIComponent(input.successUrl);
  const failUrl = encodeURIComponent(input.failUrl);
  const custom = sortedCustomParameters(input.customParameters);
  const signatureValue = signature([
    input.config.merchantLogin,
    outSum,
    input.invoiceId,
    receipt,
    successUrl,
    "GET",
    failUrl,
    "GET",
    input.config.password1,
    ...custom
  ], input.config.hashAlgorithm);
  const params = new URLSearchParams({
    MerchantLogin: input.config.merchantLogin,
    OutSum: outSum,
    InvId: input.invoiceId,
    Description: input.description,
    Receipt: receipt,
    SignatureValue: signatureValue,
    SuccessUrl2: successUrl,
    SuccessUrl2Method: "GET",
    FailUrl2: failUrl,
    FailUrl2Method: "GET",
    Culture: "ru"
  });

  if (input.config.isTest) params.set("IsTest", "1");
  if (input.email) params.set("Email", input.email);
  for (const [key, value] of Object.entries(input.customParameters)) {
    if (key.startsWith("Shp_")) params.set(key, value);
  }

  return `${checkoutUrl}?${params.toString()}`;
};

export const verifyRobokassaResult = (result: RobokassaResult, config: RobokassaConfig) => {
  const signatureLength = config.hashAlgorithm === "md5" ? 32 : 64;
  if (!/^\d+(?:\.\d+)?$/.test(result.outSum) || !/^\d+$/.test(result.invId) || !new RegExp(`^[a-fA-F0-9]{${signatureLength}}$`).test(result.signatureValue)) {
    return false;
  }
  const expected = signature([result.outSum, result.invId, config.password2, ...sortedCustomParameters(result.customParameters)], config.hashAlgorithm);
  const received = result.signatureValue.toLowerCase();
  return timingSafeEqual(Buffer.from(expected), Buffer.from(received));
};
