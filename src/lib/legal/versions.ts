export const LEGAL_VERSIONS = {
  offer: "2026-12-02",
  privacy: "2026-12-05",
  refunds: "2026-12-02",
  analyticsConsent: "2026-12-05",
  participantConsent: "2026-07-15",
  reminderConsent: "2026-09-01",
  materialRights: "2026-07-15"
} as const;

export const ANALYTICS_CONSENT_TTL_MS = 365 * 24 * 60 * 60 * 1_000;
