import { logger } from "@/lib/logger";
import { hasConfiguredEmailTransport, sendTransactionalEmail } from "@/lib/email/transport";
import { organizerAccessEmail } from "@/lib/email/messages";

type AccessEmailInput = { email: string; accessUrl: string; idempotencyKey: string; claimPersonalGift?: boolean };

export const sendOrganizerAccessEmail = async ({ email, accessUrl, idempotencyKey, claimPersonalGift }: AccessEmailInput) => {
  const replyTo = process.env.EMAIL_REPLY_TO?.trim();

  if (!hasConfiguredEmailTransport()) {
    if (process.env.NODE_ENV !== "production") {
      logger.info("organizer.magic_link_dev", "Organizer access link generated in development");
      return;
    }
    throw new Error("Email provider is not configured");
  }

  await sendTransactionalEmail({
    to: email,
    replyTo,
    idempotencyKey,
    ...organizerAccessEmail(accessUrl, Boolean(claimPersonalGift))
  });
};
