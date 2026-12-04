import { logger } from "@/lib/logger";
import { hasConfiguredEmailTransport, sendTransactionalEmail } from "@/lib/email/transport";
import { criticalAlertEmail } from "@/lib/email/messages";
import type { CriticalAlertChannel, CriticalAlertDelivery } from "./types";

const configuredEmail = () => process.env.CRITICAL_ALERT_EMAIL?.trim()
  || process.env.SUPPORT_NOTIFICATION_EMAIL?.trim()
  || "support@slovesto.ru";

export const getConfiguredCriticalAlertChannels = (): CriticalAlertChannel[] => [
  ...(hasConfiguredEmailTransport() && configuredEmail()
    ? ["email" as const]
    : [])
];

const sendCriticalAlertEmail = async (delivery: CriticalAlertDelivery) => {
  if (!hasConfiguredEmailTransport()) throw new Error("Critical alert email is not configured");
  await sendTransactionalEmail({
    to: configuredEmail(),
    audience: "internal",
    idempotencyKey: `critical-alert-${delivery.id}`,
    ...criticalAlertEmail(delivery.event, delivery.errorId)
  });
};

export const sendCriticalAlert = async (delivery: CriticalAlertDelivery) => {
  return sendCriticalAlertEmail(delivery);
};

export const logMissingCriticalAlertChannels = (event: string) => {
  logger.warn("critical_alert.channels_missing", "Critical error was persisted without an external alert channel", { event });
};
