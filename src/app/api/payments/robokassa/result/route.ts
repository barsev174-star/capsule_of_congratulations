import { after, NextResponse } from "next/server";
import { confirmRobokassaPayment } from "@/lib/payments/repository";
import { getRobokassaConfig, verifyRobokassaResult } from "@/lib/payments/robokassa";
import { getMerchantAccountById } from "@/lib/payments/merchant-accounts";
import { logger } from "@/lib/logger";
import { confirmPersonalGiftPayment, personalGiftPaymentKind, PersonalGiftPaymentError } from "@/lib/personal-gifts/payments";
import { sendPersonalGiftEmail } from "@/lib/personal-gifts/email";

const fields = (params: URLSearchParams) => Object.fromEntries(params.entries());

const handleResult = async (request: Request) => {
  const contentType = request.headers.get("content-type") ?? "";
  const values = contentType.includes("application/x-www-form-urlencoded")
    ? fields(new URLSearchParams(await request.text()))
    : fields(new URL(request.url).searchParams);
  const outSum = values.OutSum ?? "";
  const invId = values.InvId ?? values.InvID ?? "";
  const signatureValue = values.SignatureValue ?? "";
  const customParameters = Object.fromEntries(Object.entries(values).filter(([key]) => key.startsWith("Shp_")));

  try {
    const accountId = customParameters.Shp_account ?? "";
    const personal = customParameters.Shp_product === personalGiftPaymentKind;
    const mode = personal ? customParameters.Shp_mode : undefined;
    if (personal && (mode !== "test" && mode !== "live" || mode === "test" && process.env.NODE_ENV === "production")) {
      return new NextResponse("invalid payment mode", { status: 400 });
    }
    const account = await getMerchantAccountById(accountId);
    const result = { outSum, invId, signatureValue, customParameters };
    const personalMode = mode === "test" || mode === "live" ? mode : undefined;
    if (!account || customParameters.Shp_order === undefined || !verifyRobokassaResult(result, getRobokassaConfig(account, personalMode))) {
      logger.warn("payment.robokassa_result_rejected", "Robokassa ResultURL signature was rejected", {
        method: request.method,
        invoiceId: invId,
        hasMerchantAccount: Boolean(account),
        hasOrderParameter: customParameters.Shp_order !== undefined,
        signatureLength: signatureValue.length
      });
      return new NextResponse("bad signature", { status: 400 });
    }
    const notification = { invoiceId: invId, merchantAccountId: account.id, outSum, payload: values };
    if (personal && personalMode) {
      const { giftId } = await confirmPersonalGiftPayment({ ...notification, mode: personalMode });
      if (personalMode === "live") after(async () => { await sendPersonalGiftEmail(giftId, "paid"); });
    } else await confirmRobokassaPayment(notification);
    return new NextResponse(`OK${invId}`, { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } });
  } catch (error) {
    if (error instanceof PersonalGiftPaymentError) return new NextResponse("invalid payment", { status: 400 });
    logger.error("payment.robokassa_result_failed", "Robokassa ResultURL processing failed", { method: request.method, invoiceId: invId, failure: error });
    return new NextResponse("payment processing failed", { status: 500 });
  }
};

export const POST = handleResult;
export const GET = handleResult;
