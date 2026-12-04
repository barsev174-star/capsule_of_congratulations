import { logger } from "@/lib/logger";
import { hasConfiguredEmailTransport, sendTransactionalEmail } from "@/lib/email/transport";
import { reminderConfirmationEmail, scheduledReminderEmail } from "@/lib/email/messages";
import type { EventReminder } from "./types";

const getEmailConfig = () => ({
  replyTo: process.env.EMAIL_REPLY_TO?.trim(),
  siteUrl: (process.env.NEXT_PUBLIC_SITE_URL?.trim() || "http://localhost:3000").replace(/\/$/, "")
});

const deliverEmail = async (input: {
  reminder: EventReminder;
  idempotencyKey: string;
  subject: string;
  html: string;
  text: string;
}) => {
  const { replyTo } = getEmailConfig();
  if (!hasConfiguredEmailTransport()) {
    if (process.env.NODE_ENV !== "production") {
      logger.info("reminder.email_dev", "Event reminder email prepared", {
        reminderId: input.reminder.id,
        delivery: input.idempotencyKey
      });
      return;
    }
    throw new Error("Email provider is not configured");
  }

  await sendTransactionalEmail({
    to: input.reminder.email,
    replyTo,
    idempotencyKey: input.idempotencyKey,
    subject: input.subject,
    html: input.html,
    text: input.text
  });
};

export const sendEventReminderConfirmationEmail = async (reminder: EventReminder, cancellationToken: string) => {
  const { siteUrl } = getEmailConfig();
  await deliverEmail({
    reminder,
    idempotencyKey: `event-reminder-confirmation-${reminder.id}`,
    ...reminderConfirmationEmail(reminder.schedule, cancellationToken, siteUrl)
  });
};

export const sendEventReminderEmail = async (reminder: EventReminder) => {
  const { siteUrl } = getEmailConfig();
  await deliverEmail({
    reminder,
    idempotencyKey: `event-reminder-${reminder.id}`,
    ...scheduledReminderEmail(reminder.schedule === "seven_days_before", siteUrl)
  });
};
