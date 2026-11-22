import { randomBytes, randomUUID } from "node:crypto";
import { trackFunnel } from "@/lib/telemetry";
import { saveCardDraft, saveContribution } from "@/lib/cards/repository";
import { getGiftUrl, getJoinUrl, getManageUrl } from "@/lib/routes/card-links";
import type { LogContext } from "@/lib/logger";
import type { CardTemplateId } from "@/lib/cards/templates";
import { getDefaultGiftAnimationId, type GiftAnimationId } from "@/lib/gift-animations";
import type {
  CardDraft,
  Contribution,
  CreateCardInput,
  CreateCardResult,
  CreateContributionInput
} from "@/lib/cards/types";
import { storeCardRecoveryToken } from "@/lib/manage/recovery-tokens";
import type { AdvertisingSnapshot } from "@/lib/advertising/attribution";

const slug = (size = 8) => randomBytes(size).toString("hex");

const buildDraftLinks = (card: CardDraft): CreateCardResult => {
  const participantLink = getJoinUrl(card.publicSlug);
  const manageLink = getManageUrl(card.organizerEmail.trim() ? card.id : card.manageToken);
  const finalLink = getGiftUrl(card.finalSlug);
  const chatMessage = `Друзья, собираем открытку для ${card.recipientName || "дорогого человека"}. Повод: ${
    card.occasionText || "пока уточняется"
  }. Перейдите по ссылке и напишите пару теплых слов, это займет минуту: ${participantLink}`;

  return {
    card,
    participantLink,
    manageLink,
    finalLink,
    chatMessage
  };
};

export const createCardDraft = async (input: CreateCardInput, attribution?: AdvertisingSnapshot): Promise<CreateCardResult> => {
  const now = new Date().toISOString();

  const card: CardDraft = {
    id: randomUUID(),
    publicSlug: slug(5),
    manageToken: slug(16),
    finalSlug: slug(6),
    recipientName: input.recipientName,
    occasion: input.occasion,
    occasionText: input.occasionText,
    fromLabel: input.fromLabel,
    organizerName: input.organizerName,
    organizerEmail: input.organizerEmail,
    eventDate: input.eventDate ?? null,
    description: input.description ?? null,
    signature: input.signature ?? null,
    templateId: input.templateId,
    giftAnimationId: getDefaultGiftAnimationId(input.templateId),
    finalBlockSettings: null,
    finalBlockOrder: null,
    finalMessageSettings: null,
    finalMemorySettings: null,
    finalMainGreetingSettings: null,
    status: "draft",
    paymentStatus: "UNPAID",
    collectionStatus: "DRAFT",
    deliveryStatus: "PREPARING",
    paidAt: null,
    collectionOpenedAt: null,
    collectionClosedAt: null,
    deliveredAt: null,
    recipientFirstOpenedAt: null,
    refundedAt: null,
    revokedAt: null,
    isHidden: false,
    hiddenAt: null,
    purgedAt: null,
    activePaidOrderId: null,
    activeAccessGrantId: null,
    repurchaseAllowedAt: null,
    repurchaseExpiresAt: null,
    repurchaseUsedAt: null,
    repurchaseAllowedByAdminId: null,
    deletedAt: null,
    purgeAt: null,
    createdAt: now,
    updatedAt: now
  };

  await saveCardDraft(card, attribution);
  await storeCardRecoveryToken(card.id, card.manageToken);

  await trackFunnel("funnel.card_created", {
    cardId: card.id,
    occasion: card.occasion,
    templateId: card.templateId
  });

  return buildDraftLinks(card);
};

type CreateEmptyCardDraftOptions = {
  templateId?: CardTemplateId | null;
  templateTheme?: string;
  giftAnimationId?: GiftAnimationId;
  occasionText?: string;
};

export const createEmptyCardDraft = async (
  funnelContext: LogContext = {},
  options: CreateEmptyCardDraftOptions = {},
  attribution?: AdvertisingSnapshot
): Promise<CreateCardResult> => {
  const now = new Date().toISOString();
  const occasion = "personal";

  const card: CardDraft = {
    id: randomUUID(),
    publicSlug: slug(5),
    manageToken: slug(16),
    finalSlug: slug(6),
    recipientName: "",
    occasion,
    occasionText: options.occasionText ?? "",
    fromLabel: "",
    organizerName: "",
    organizerEmail: "",
    eventDate: null,
    description: null,
    signature: null,
    templateId: options.templateId ?? null,
    ...(options.templateTheme ? { templateTheme: options.templateTheme } : {}),
    giftAnimationId: options.giftAnimationId ?? (options.templateId ? getDefaultGiftAnimationId(options.templateId) : null),
    finalBlockSettings: null,
    finalBlockOrder: null,
    finalMessageSettings: null,
    finalMemorySettings: null,
    finalMainGreetingSettings: null,
    status: "draft",
    paymentStatus: "UNPAID",
    collectionStatus: "DRAFT",
    deliveryStatus: "PREPARING",
    paidAt: null,
    collectionOpenedAt: null,
    collectionClosedAt: null,
    deliveredAt: null,
    recipientFirstOpenedAt: null,
    refundedAt: null,
    revokedAt: null,
    isHidden: false,
    hiddenAt: null,
    purgedAt: null,
    activePaidOrderId: null,
    activeAccessGrantId: null,
    repurchaseAllowedAt: null,
    repurchaseExpiresAt: null,
    repurchaseUsedAt: null,
    repurchaseAllowedByAdminId: null,
    deletedAt: null,
    purgeAt: null,
    createdAt: now,
    updatedAt: now
  };

  await saveCardDraft(card, attribution);
  await storeCardRecoveryToken(card.id, card.manageToken);

  await trackFunnel("funnel.card_created", {
    ...funnelContext,
    cardId: card.id,
    occasion: card.occasion,
    templateId: card.templateId
  });

  return buildDraftLinks(card);
};

export const createContribution = async (input: CreateContributionInput) => {
  const now = new Date().toISOString();

  const contribution: Contribution = {
    id: randomUUID(),
    cardId: input.cardId,
    authorName: input.authorName,
    authorRole: input.authorRole?.trim() ? input.authorRole.trim() : null,
    authorAvatarUrl: input.authorAvatarUrl?.trim() ? input.authorAvatarUrl.trim() : null,
    message: input.message,
    sortOrder: Number.NaN,
    status: "visible",
    source: input.source ?? "manual",
    participantTokenHash: input.participantTokenHash?.trim() || null,
    ...(input.joinOriginVerified === undefined ? {} : { joinOriginVerified: input.joinOriginVerified }),
    consentVersion: input.consentVersion ?? null,
    consentAcceptedAt: input.consentAcceptedAt ?? null,
    createdAt: now,
    updatedAt: now
  };

  await saveContribution(contribution);

  await trackFunnel("funnel.contribution_submitted", {
    cardId: contribution.cardId,
    contributionId: contribution.id,
    source: contribution.source
  });

  return contribution;
};
