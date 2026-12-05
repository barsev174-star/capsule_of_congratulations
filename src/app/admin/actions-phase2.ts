"use server";
import { getAdminPersonalGift } from "@/lib/admin/personal-gifts";

import { randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { getAdminAuthEnv, hashAdminPassword } from "@/lib/admin/auth";
import { requireAdminRole } from "@/lib/admin/session";
import {
  createAdminUser,
  listAdminUsers,
  setAdminUserDisabled,
  deleteAdminUser,
  toggleTemplateOverride,
  updateAdminUserRole,
  upsertTemplateOverride
} from "@/lib/admin/repository-phase2";
import type { AdminUserRole, TemplateOverride } from "@/lib/admin/types";
import { logger } from "@/lib/logger";
import { grantRepurchase, isRevocationReason, revokePaymentOrder } from "@/lib/payments/admin";
import { reconcileAdminPayment, requestAdminRefundOnce, reviewAdminRefund, syncAdminRefundOnce } from "@/lib/admin/finances";
import { recordAdminAction } from "@/lib/admin/audit";
import { sendPersonalGiftEmail } from "@/lib/personal-gifts/email";
import { giftUuidPattern } from "@/lib/personal-gifts/repository";
import { createGiftAnalyticsTestCookie } from "@/lib/personal-gifts/analytics-test";
import { giftAnalyticsTestCookie, giftAnalyticsTestLifetime } from "@/lib/personal-gifts/analytics-test-cookie";
import { createMerchantAccount } from "@/lib/payments/merchant-accounts";

const adminRoles: AdminUserRole[] = ["admin", "moderator", "support"];

export async function revokePaymentOrderAction(formData: FormData): Promise<void> {
  const session = await requireAdminRole("admin");
  if (formData.get("adminConfirmed") !== "yes") return;
  const orderId = String(formData.get("orderId") ?? "");
  const reason = String(formData.get("reason") ?? "");
  const comment = String(formData.get("comment") ?? "").trim().slice(0,240);
  if (!giftUuidPattern.test(orderId) || !comment || !isRevocationReason(reason)) return;
  const audit = { email: session.email, action: "payment.revoke", objectType: "order", objectId: orderId, reason: reason + " · " + comment.slice(0,240) };
  try { await revokePaymentOrder({ orderId, adminEmail: session.email, reason, comment }); }
  catch (error) {
    await recordAdminAction({ ...audit, result:"failed" });
    throw error;
  }
  await recordAdminAction(audit);
  revalidatePath("/admin/orders");
  revalidatePath(`/admin/orders/${orderId}`);
}

export async function grantRepurchaseAction(formData: FormData): Promise<void> {
  const session = await requireAdminRole("admin");
  const cardId = String(formData.get("cardId") ?? "");
  if (!cardId) return;
  await grantRepurchase({ cardId, adminEmail: session.email });
  await recordAdminAction({ email: session.email, action: "card.repurchase", objectType: "card", objectId: cardId });
  revalidatePath("/admin/orders");
}

export async function requestRobokassaRefundAction(formData: FormData): Promise<void> {
  const session = await requireAdminRole("admin");
  if (formData.get("adminConfirmed") !== "yes") return;
  const orderId = String(formData.get("orderId") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();
  if (!giftUuidPattern.test(orderId) || !reason) return;
  try { await requestAdminRefundOnce(orderId, reason, session.email); }
  catch { /* The durable audit marker shows the unknown result on the order. */ }
  revalidatePath("/admin/orders");
  revalidatePath(`/admin/orders/${orderId}`);
}

export async function syncRobokassaRefundAction(formData: FormData): Promise<void> {
  const session = await requireAdminRole("admin");
  if (formData.get("adminConfirmed") !== "yes") return;
  const requestId = String(formData.get("requestId") ?? "");
  if (!requestId) return;
  await syncAdminRefundOnce(requestId, session.email);
  revalidatePath("/admin", "layout");
}

export async function reviewAdminRefundAction(formData: FormData): Promise<void> {
  const session = await requireAdminRole("admin");
  if (formData.get("adminConfirmed") !== "yes") return;
  const orderId = String(formData.get("orderId") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();
  const requestId = String(formData.get("requestId") ?? "").trim().toLowerCase();
  if (!giftUuidPattern.test(orderId) || !reason || reason.length > 300 || (requestId && !giftUuidPattern.test(requestId))) return;
  let result = "reviewed";
  try { await reviewAdminRefund(orderId, reason, session.email, requestId || undefined); }
  catch { result = "review-error"; }
  revalidatePath("/admin", "layout");
  redirect(`/admin/orders/${orderId}?refund=${result}`);
}

export async function createMerchantAccountAction(formData: FormData): Promise<void> {
  await requireAdminRole("admin");
  const merchantLogin = String(formData.get("merchantLogin") ?? "").trim();
  const secretReference = String(formData.get("secretReference") ?? "").trim();
  const sellerFullName = String(formData.get("sellerFullName") ?? "").trim();
  const sellerInn = String(formData.get("sellerInn") ?? "").replace(/\D/g, "");
  const status = String(formData.get("status") ?? "") === "ACTIVE" ? "ACTIVE" : "TEST";
  if (!merchantLogin || !secretReference || !sellerFullName || (sellerInn.length !== 10 && sellerInn.length !== 12)) return;
  await createMerchantAccount({ merchantLogin, secretReference, sellerFullName, sellerInn, sellerTaxStatus: "SELF_EMPLOYED", status });
  revalidatePath("/admin/merchant-accounts");
}

export async function upsertTemplateOverrideAction(formData: FormData): Promise<void> {
  const session = await requireAdminRole("admin");

  const id = String(formData.get("id") ?? "");
  const name = String(formData.get("name") ?? "").trim() || null;
  const description = String(formData.get("description") ?? "").trim() || null;
  const accent = String(formData.get("accent") ?? "").trim() || null;
  const recommendedForRaw = String(formData.get("recommendedFor") ?? "").trim();
  const isActive = String(formData.get("isActive") ?? "") === "on";

  const recommendedFor: TemplateOverride["recommendedFor"] =
    recommendedForRaw.length > 0
      ? recommendedForRaw.split(",").map((value) => value.trim()) as TemplateOverride["recommendedFor"]
      : null;

  if (!id) {
    return;
  }

  const override: TemplateOverride = {
    id,
    name,
    description,
    accent,
    recommendedFor,
    isActive,
    updatedAt: new Date().toISOString()
  };

  await upsertTemplateOverride(override);
  await recordAdminAction({ email: session.email, action: "template.update", objectType: "template", objectId: id });
  logger.info("admin.template_override_updated", "Template override updated", { templateId: id, isActive });

  revalidatePath("/admin/templates");
  revalidatePath(`/admin/templates/${id}`);
}

export async function toggleTemplateOverrideAction(formData: FormData): Promise<void> {
  await requireAdminRole("admin");

  const id = String(formData.get("id") ?? "");
  const isActive = String(formData.get("isActive") ?? "") === "true";

  if (!id) {
    return;
  }

  await toggleTemplateOverride(id, isActive);
  logger.info("admin.template_override_toggled", "Template override toggled", { templateId: id, isActive });

  revalidatePath("/admin/templates");
}

export async function createAdminUserAction(formData: FormData): Promise<void> {
  const session = await requireAdminRole("admin");

  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const role = String(formData.get("role") ?? "") as AdminUserRole;

  if (!email || !password || password.length < 8 || !adminRoles.includes(role)) {
    return;
  }

  const { salt, hash } = generateAdminPasswordInline(password);

  const created = await createAdminUser({ email, passwordHash: hash, passwordSalt: salt, role });
  await recordAdminAction({ email: session.email, action: "user.create", objectType: "admin_user", objectId: created.id });
  logger.info("admin.user_created", "Admin user created", { userId: created.id, role });

  revalidatePath("/admin/users");
}

export async function updateAdminUserRoleAction(formData: FormData): Promise<void> {
  const session = await requireAdminRole("admin");

  const userId = String(formData.get("userId") ?? "");
  const role = String(formData.get("role") ?? "") as AdminUserRole;

  if (!userId || !adminRoles.includes(role)) {
    return;
  }

  const target = (await listAdminUsers()).find((user) => user.id === userId);
  if (!target || (target.email.toLowerCase() === session.email.toLowerCase() && role !== "admin")) return;
  const updated = await updateAdminUserRole(userId, role);

  if (updated) {
    await recordAdminAction({ email: session.email, action: `user.role.${role}`, objectType: "admin_user", objectId: updated.id });
    logger.info("admin.user_role_updated", "Admin user role updated", { userId: updated.id, role });
  }

  revalidatePath("/admin/users");
}

export async function deleteAdminUserAction(formData: FormData): Promise<void> {
  const session = await requireAdminRole("admin");

  const userId = String(formData.get("userId") ?? "");

  if (!userId) {
    return;
  }

  const target = (await listAdminUsers()).find((user) => user.id === userId);
  if (!target || target.email.toLowerCase() === session.email.toLowerCase() || target.email.toLowerCase() === getAdminAuthEnv().email.toLowerCase()) return;
  let deleted;
  try { deleted = await deleteAdminUser(userId); }
  catch (error) { if ((error as { code?: string }).code === "23503") redirect("/admin/users?notice=linked-account"); throw error; }

  if (deleted) {
    await recordAdminAction({ email: session.email, action: "user.delete", objectType: "admin_user", objectId: deleted.id });
    logger.info("admin.user_deleted", "Admin user deleted", { userId: deleted.id });
  }

  revalidatePath("/admin/users");
}

export async function setAdminUserDisabledAction(formData: FormData): Promise<void> {
  const session = await requireAdminRole("admin");
  const userId = String(formData.get("userId") ?? "");
  const disabled = String(formData.get("disabled") ?? "");
  if (!["true", "false"].includes(disabled)) return;
  const target = (await listAdminUsers()).find((user) => user.id === userId);
  if (!target || target.email.toLowerCase() === session.email.toLowerCase()) return;
  await setAdminUserDisabled(userId, disabled === "true");
  await recordAdminAction({ email: session.email, action: disabled === "true" ? "user.disable" : "user.enable", objectType: "admin_user", objectId: userId });
  revalidatePath("/admin", "layout");
}

function generateAdminPasswordInline(password: string) {
  const salt = randomBytes(16).toString("hex");
  const hash = hashAdminPassword(password, salt);
  return { salt, hash };
}

export async function resendPersonalGiftAdminAction(formData: FormData) {
  const session = await requireAdminRole("admin");
  if (formData.get("adminConfirmed") !== "yes") return;
  const giftId = String(formData.get("giftId") ?? "");
  const kind = formData.get("kind");
  const reason = String(formData.get("reason") ?? "").trim().slice(0,240);
  if (!giftUuidPattern.test(giftId) || !reason || (kind !== "manage" && kind !== "paid" && kind !== "ready")) return;
  const result = await sendPersonalGiftEmail(giftId,kind,{retry:true}).catch(() => "error");
  await recordAdminAction({email:session.email,action:"gift.email."+kind+"."+result,objectType:"personal_gift",objectId:giftId,reason,
    result:result === "sent" ? "succeeded" : "failed"});
  revalidatePath("/admin/personal-gifts/"+giftId);
}

export async function reconcilePaymentAdminAction(formData: FormData) {
  const session = await requireAdminRole("admin");
  if (formData.get("adminConfirmed") !== "yes") return;
  const orderId = String(formData.get("orderId") ?? "");
  const reason = String(formData.get("reason") ?? "").trim().slice(0,240);
  if (!giftUuidPattern.test(orderId) || !reason) return;
  const result = await reconcileAdminPayment(orderId).catch(() => "error");
  await recordAdminAction({email:session.email,action:"payment.reconcile."+result,objectType:"order",objectId:orderId,reason,
    result:["unavailable","error"].includes(result) ? "failed" : "succeeded"});
  redirect("/admin/orders/"+orderId+"?reconcile="+result);
}

export async function administerGiftAction(form:FormData) {
  const session=await requireAdminRole("admin");
  if(form.get("adminConfirmed")!=="yes") return;
  const id=String(form.get("giftId"));
  if(!giftUuidPattern.test(id)) return;
  const operation=String(form.get("operation"));
  const {administerGift,giftOperations}=await import("@/lib/personal-gifts/access");
  if(!Object.hasOwn(giftOperations,operation)) return;
  const success=await administerGift(id,operation as keyof typeof giftOperations,session.email,String(form.get("comment")??"").trim(),String(form.get("reason")??""));
  revalidatePath("/admin/personal-gifts");
  redirect(success && operation==="delete"?"/admin/personal-gifts":"/admin/personal-gifts/"+id+"?result="+(success?"ok":"unavailable"));
}

export async function giftAnalyticsTestMode(form: FormData) {
  const admin = await requireAdminRole("admin");
  const mode = form.get("mode");
  if (mode !== "enable" && mode !== "disable") return;
  await recordAdminAction({email:admin.email,action:"analytics.gift_test_mode",objectType:"report",objectId:mode});
  const jar = await cookies();
  jar.set(giftAnalyticsTestCookie, mode === "enable" ? createGiftAnalyticsTestCookie() : "", {
    sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/",
    maxAge: mode === "enable" ? giftAnalyticsTestLifetime : 0
  });
  revalidatePath("/admin/personal-gifts");
}

export async function inspectGiftAction(form:FormData) {
  const session=await requireAdminRole("admin");
  const id=String(form.get("giftId"));
  const reason=String(form.get("reason")??"").trim();
  const mode=form.get("view");
  if(!giftUuidPattern.test(id) || !reason || reason.length>240 || (mode!=="scene" && mode!=="content")) return;
  const {beginInspection,mayInspectGift}=await import("@/lib/personal-gifts/inspection");
  const record=await mayInspectGift(session,id) ? await getAdminPersonalGift(id) : null;
  const allowed=Boolean(record && !record.gift.expired);
  await recordAdminAction({email:session.email,action:"gift.inspect."+mode,objectType:"personal_gift",objectId:id,reason,result:allowed?"succeeded":"failed"});
  if(!allowed) redirect("/admin/personal-gifts/"+id+"?result=forbidden");
  await beginInspection(session,id);
  redirect("/admin/personal-gifts/"+id+"/inspect?view="+mode);
}
