import { NextResponse, type NextRequest } from "next/server";
import { createCardDraft } from "@/lib/cards/service";
import { validateCreateCardFormData } from "@/lib/cards/validation";
import { logger } from "@/lib/logger";
import { requestOrganizerAccess } from "@/lib/organizer/service";
import { ADVERTISING_COOKIE, buildAdvertisingSnapshot, getCreationPath } from "@/lib/advertising/attribution";
import { bindMetrikaVisit } from "@/lib/advertising/metrika-identifiers";
import { METRIKA_VISIT_COOKIE } from "@/lib/advertising/metrika-visit";
import {
  consumePublicRateLimit,
  getConfiguredRateLimit,
  getPublicClientKey,
  rateLimitHeaders
} from "@/lib/security/public-rate-limit";

export async function POST(request: NextRequest) {
  const rateLimit = consumePublicRateLimit({
    scope: "card-create-api",
    clientKey: getPublicClientKey(request.headers),
    limit: getConfiguredRateLimit("PUBLIC_CARD_CREATE_RATE_LIMIT", 12),
    windowMs: 60 * 60 * 1000
  });
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { ok: false, message: "За последнее время создано слишком много открыток. Попробуйте немного позже." },
      { status: 429, headers: rateLimitHeaders(rateLimit) }
    );
  }
  const formData = await request.formData();
  const validation = validateCreateCardFormData(formData);

  if (!validation.success) {
    logger.warn("validation.card_create_failed", "Card creation validation failed", {
      issues: validation.issues
    });

    return NextResponse.json(
      {
        ok: false,
        issues: validation.issues
      },
      { status: 400 }
    );
  }

  try {
    const attribution = buildAdvertisingSnapshot(
      request.cookies.get(ADVERTISING_COOKIE)?.value, "api", getCreationPath(request.headers)
    );
    const result = await createCardDraft(validation.data, bindMetrikaVisit(attribution, request.cookies.get(METRIKA_VISIT_COOKIE)?.value));
    try {
      await requestOrganizerAccess(result.card.organizerEmail, { returnPath: `/manage/${result.card.id}` });
    } catch (error) {
      logger.warn("organizer.welcome_email_failed", "Organizer access email was not sent after card creation", {
        cardId: result.card.id,
        error: error instanceof Error ? error.message : "Unknown error"
      });
    }
    return NextResponse.json({
      ok: true,
      result: { ...result, card: { ...result.card, manageToken: "" } }
    }, { status: 201 });
  } catch (error) {
    logger.error("cards.create_failed", "Card draft creation failed", {
      error: error instanceof Error ? error.message : "Unknown error"
    });

    return NextResponse.json(
      {
        ok: false,
        message: "Не удалось создать открытку. Попробуйте еще раз."
      },
      { status: 500 }
    );
  }
}
