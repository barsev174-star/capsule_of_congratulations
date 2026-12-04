import { logger } from "@/lib/logger";
import { hasConfiguredEmailTransport, sendTransactionalEmail } from "@/lib/email/transport";
import { supportAlertEmail } from "@/lib/email/messages";
import type {
  ClaimedSupportNotification,
  SupportNotificationChannel,
  SupportRequestCategory
} from "./types";

const categoryLabels: Record<SupportRequestCategory, string> = {
  problem: "Проблема",
  suggestion: "Предложение",
  question: "Вопрос"
};

export const getConfiguredSupportNotificationChannels = (): SupportNotificationChannel[] => ["email"];

const sendSupportEmail = async (delivery: ClaimedSupportNotification) => {
  const to = process.env.SUPPORT_NOTIFICATION_EMAIL?.trim() || "support@slovesto.ru";
  const category = categoryLabels[delivery.request.category];

  if (!hasConfiguredEmailTransport()) {
    if (process.env.NODE_ENV !== "production") {
      logger.info("support.notification_email_dev", "Support notification email prepared", {
        requestId: delivery.request.id,
        deliveryId: delivery.id
      });
      return;
    }
    throw new Error("Email provider is not configured");
  }

  await sendTransactionalEmail({
    to,
    audience: "internal",
    idempotencyKey: `support-request-${delivery.request.id}`,
    ...supportAlertEmail(category, delivery.request.id)
  });
};

export const sendSupportNotification = async (delivery: ClaimedSupportNotification) => {
  return sendSupportEmail(delivery);
};
