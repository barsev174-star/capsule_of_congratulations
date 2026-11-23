import { beforeEach, describe, expect, it, vi } from "vitest";
import { ADVERTISING_COOKIE } from "@/lib/advertising/attribution";
import { METRIKA_VISIT_COOKIE } from "@/lib/advertising/metrika-visit";
import { FIRST_TOUCH_COOKIE_NAME } from "@/lib/landing-attribution";
import { LEGAL_VERSIONS } from "@/lib/legal/versions";

const mocks = vi.hoisted(() => ({
  cookies: vi.fn(),
  headers: vi.fn(),
  redirect: vi.fn(),
  createEmptyCardDraft: vi.fn(),
  getManagePath: vi.fn(),
  reportCriticalError: vi.fn(),
  trackFunnel: vi.fn(),
  getOrganizerSession: vi.fn(),
  grantNewDraftAccess: vi.fn(),
  claimCardOrganizerEmail: vi.fn()
}));

vi.mock("next/headers", () => ({ cookies: mocks.cookies, headers: mocks.headers }));
vi.mock("@/lib/organizer/session", () => ({ getOrganizerSession: mocks.getOrganizerSession }));
vi.mock("@/lib/manage/draft-session", () => ({ grantNewDraftAccess: mocks.grantNewDraftAccess }));
vi.mock("@/lib/cards/repository", () => ({ claimCardOrganizerEmail: mocks.claimCardOrganizerEmail }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/cards/service", () => ({ createEmptyCardDraft: mocks.createEmptyCardDraft }));
vi.mock("@/lib/routes/card-links", () => ({ getManagePath: mocks.getManagePath }));
vi.mock("@/lib/telemetry", () => ({
  reportCriticalError: mocks.reportCriticalError,
  trackFunnel: mocks.trackFunnel
}));

import {
  startBirthdayCardFromShowcaseAction,
  startCardFromExampleSelectionAction,
  startCardFromShowcaseAction,
  startCardFromTemplateAction,
  startCaregiverCardFromShowcaseAction,
  startColleagueCardFromShowcaseAction,
  startNewYearCardFromShowcaseAction,
  startTeacherCardFromShowcaseAction
} from "@/app/home-actions";

describe("landing card creation actions", () => {
  const attribution = {
    landing_type: "teacher",
    landing_path: "/gruppovaya-otkrytka/uchitelyu",
    first_touch_at: new Date(Date.now() - 60_000).toISOString(),
    utm_source: "yandex"
  };

  const observedSnapshot = expect.objectContaining({
    quality: "first_touch_only", entryPoint: "server_action", consentVersion: LEGAL_VERSIONS.analyticsConsent
  });

  const setFirstTouch = ({ first_touch_at, ...firstTouch }: typeof attribution & { utm_campaign?: string }, metrika?: string) => {
    const value = encodeURIComponent(JSON.stringify({
      firstTouch: { ...firstTouch, at: first_touch_at, kind: "tagged" },
      privacyVersion: LEGAL_VERSIONS.privacy,
      consentVersion: LEGAL_VERSIONS.analyticsConsent,
      consentExpiresAt: new Date(Date.now() + 60_000).toISOString()
    }));
    mocks.cookies.mockResolvedValue({
      get: (name: string) => {
        if (name === ADVERTISING_COOKIE) return { value };
        if (name === METRIKA_VISIT_COOKIE && metrika) return { value: metrika };
      }
    });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getOrganizerSession.mockResolvedValue(null);
    mocks.claimCardOrganizerEmail.mockResolvedValue({ id: "created-card-id" });
    setFirstTouch(attribution);
    mocks.headers.mockResolvedValue(new Headers({ "x-forwarded-for": `203.0.113.${Math.floor(Math.random() * 200) + 1}` }));
    mocks.createEmptyCardDraft.mockResolvedValue({
      card: { id: "created-card-id", manageToken: "manage-token" }
    });
    mocks.getManagePath.mockReturnValue("/manage/manage-token");
  });

  it("keeps the generic action template-neutral", async () => {
    await startCardFromShowcaseAction();

    expect(mocks.trackFunnel).toHaveBeenCalledWith("funnel.card_creation_started", {
      source: "landing",
      ...attribution
    });
    expect(mocks.createEmptyCardDraft).toHaveBeenCalledWith(attribution, {}, observedSnapshot);
    expect(mocks.redirect).toHaveBeenCalledWith("/manage/manage-token");
    expect(mocks.grantNewDraftAccess).toHaveBeenCalledWith("created-card-id");
    expect(mocks.getManagePath).toHaveBeenCalledWith("created-card-id");
    expect(mocks.claimCardOrganizerEmail).not.toHaveBeenCalled();
  });

  it("omits a legacy cookie from both the saved snapshot and telemetry before renewed consent", async () => {
    mocks.cookies.mockResolvedValue({
      get: (name: string) => name === FIRST_TOUCH_COOKIE_NAME
        ? { value: encodeURIComponent(JSON.stringify(attribution)) }
        : name === METRIKA_VISIT_COOKIE ? { value: "a".repeat(32) + "." + "b".repeat(32) } : undefined
    });
    await startCardFromShowcaseAction();
    expect(mocks.trackFunnel).toHaveBeenCalledWith("funnel.card_creation_started", { source: "landing" });
    expect(mocks.createEmptyCardDraft).toHaveBeenCalledWith({}, {}, expect.objectContaining({
      quality: "unknown", firstTouch: undefined, consentObserved: undefined
    }));
    expect(mocks.createEmptyCardDraft.mock.calls[0][2]).not.toHaveProperty("metrikaVisitKey");
  });

  it("assigns a new card to an already verified organizer without granting guest access", async () => {
    mocks.getOrganizerSession.mockResolvedValue({ email: "verified@example.com" });
    await startCardFromShowcaseAction();
    expect(mocks.claimCardOrganizerEmail).toHaveBeenCalledWith("created-card-id", "verified@example.com");
    expect(mocks.grantNewDraftAccess).not.toHaveBeenCalled();
  });

  it("keeps a homepage campaign when creating from the example or a thematic page", async () => {
    const homeAttribution = { ...attribution, landing_type: "home", landing_path: "/", utm_source: "telegram", utm_campaign: "launch" };
    setFirstTouch(homeAttribution);
    await startCardFromExampleSelectionAction(new FormData());
    expect(mocks.createEmptyCardDraft).toHaveBeenCalledWith(homeAttribution, {}, observedSnapshot);
    await startTeacherCardFromShowcaseAction();
    expect(mocks.createEmptyCardDraft).toHaveBeenLastCalledWith(homeAttribution, { templateId: "school-classic" }, observedSnapshot);
  });

  it("binds a consented visit when an authenticated organizer creates from the example", async () => {
    mocks.getOrganizerSession.mockResolvedValue({ email: "verified@example.com" });
    setFirstTouch(attribution, "a".repeat(32) + "." + "b".repeat(32));
    await startCardFromExampleSelectionAction(new FormData());
    const [funnelContext, , snapshot] = mocks.createEmptyCardDraft.mock.calls[0];
    expect(snapshot.metrikaVisitKey).toMatch(/^[a-f0-9]{64}$/);
    expect(funnelContext).toEqual(attribution);
    expect(mocks.claimCardOrganizerEmail).toHaveBeenCalledWith("created-card-id", "verified@example.com");
  });

  it("starts a birthday draft with the fixed template, occasion and first touch", async () => {
    const birthdayAttribution = { ...attribution, landing_type: "birthday", landing_path: "/gruppovaya-otkrytka/den-rozhdeniya" };
    setFirstTouch(birthdayAttribution);
    await startBirthdayCardFromShowcaseAction();
    expect(mocks.createEmptyCardDraft).toHaveBeenCalledWith(birthdayAttribution, {
      templateId: "paper-birthday", occasionText: "С днём рождения!"
    }, observedSnapshot);
    expect(mocks.redirect).toHaveBeenCalledWith("/manage/manage-token");
  });

  it("preserves a published template from the opened card", async () => {
    await startCardFromTemplateAction("team-editorial");
    expect(mocks.createEmptyCardDraft).toHaveBeenCalledWith(attribution, { templateId: "team-editorial" }, observedSnapshot);
    expect(mocks.redirect).toHaveBeenCalledWith("/manage/manage-token");
  });

  it("creates a demo draft from a validated template and reveal combination", async () => {
    const formData = new FormData();
    formData.set("templateId", "school-classic");
    formData.set("giftAnimationId", "collect-messages");

    await startCardFromExampleSelectionAction(formData);

    expect(mocks.trackFunnel).toHaveBeenCalledWith("funnel.card_creation_started", {
      source: "demo_page",
      ...attribution,
      templateId: "school-classic",
      giftAnimationId: "collect-messages"
    });
    expect(mocks.createEmptyCardDraft).toHaveBeenCalledWith(attribution, {
      templateId: "school-classic",
      giftAnimationId: "collect-messages"
    }, observedSnapshot);
  });

  it("falls back to an ordinary draft for an invalid demo combination", async () => {
    const formData = new FormData();
    formData.set("templateId", "../../admin");
    formData.set("giftAnimationId", "unknown-reveal");

    await startCardFromExampleSelectionAction(formData);

    expect(mocks.createEmptyCardDraft).toHaveBeenCalledWith(attribution, {}, observedSnapshot);
  });

  it.each(["red", "green"])("creates a New Year draft in the %s theme", async (theme) => {
    const formData = new FormData();
    formData.set("templateId", "new-year");
    formData.set("templateTheme", theme);
    formData.set("giftAnimationId", "winter-wonder");
    await startCardFromExampleSelectionAction(formData);

    expect(mocks.createEmptyCardDraft).toHaveBeenCalledWith(attribution, {
      templateId: "new-year",
      templateTheme: theme,
      giftAnimationId: "winter-wonder"
    }, observedSnapshot);
  });

  it("persists the winter opening on a non-seasonal draft", async () => {
    const formData = new FormData();
    formData.set("templateId", "paper-birthday");
    formData.set("giftAnimationId", "winter-wonder");
    await startCardFromExampleSelectionAction(formData);

    expect(mocks.createEmptyCardDraft).toHaveBeenCalledWith(attribution, {
      templateId: "paper-birthday",
      giftAnimationId: "winter-wonder"
    }, observedSnapshot);
  });

  it("preserves the theme when creating from the footer of an opened New Year card", async () => {
    const formData = new FormData();
    formData.set("templateTheme", "green");
    await startCardFromTemplateAction("new-year", formData);

    expect(mocks.createEmptyCardDraft).toHaveBeenCalledWith(attribution, {
      templateId: "new-year",
      templateTheme: "green"
    }, observedSnapshot);
  });

  it.each([[undefined, "red"], ["red", "red"], ["green", "green"]])("creates a draft from the New Year landing with theme %s", async (selection, theme) => {
    const formData = new FormData();
    if (selection) formData.set("templateTheme", selection);

    await startNewYearCardFromShowcaseAction(formData);

    expect(mocks.createEmptyCardDraft).toHaveBeenCalledWith(attribution, { templateId: "new-year", templateTheme: theme }, observedSnapshot);
    expect(mocks.redirect).toHaveBeenCalledWith("/manage/manage-token");
  });

  it.each(["unknown-template", "../../admin", ""])("rejects unavailable template %s", async (templateId) => {
    await expect(startCardFromTemplateAction(templateId)).rejects.toThrow("Этот шаблон недоступен");
    expect(mocks.createEmptyCardDraft).not.toHaveBeenCalled();
  });

  it("hard-codes school-classic for the teacher action", async () => {
    const untrustedFormData = new FormData();
    untrustedFormData.set("templateId", "paper-birthday");

    await (startTeacherCardFromShowcaseAction as unknown as (data: FormData) => Promise<void>)(untrustedFormData);

    expect(mocks.trackFunnel).toHaveBeenCalledWith("funnel.card_creation_started", {
      source: "landing",
      ...attribution,
      templateId: "school-classic"
    });
    expect(mocks.createEmptyCardDraft).toHaveBeenCalledWith(attribution, {
      templateId: "school-classic"
    }, observedSnapshot);
    expect(mocks.redirect).toHaveBeenCalledWith("/manage/manage-token");
  });

  it("hard-codes kindergarten-doodles for the caregiver action", async () => {
    const untrustedFormData = new FormData();
    untrustedFormData.set("templateId", "paper-birthday");

    await (startCaregiverCardFromShowcaseAction as unknown as (data: FormData) => Promise<void>)(untrustedFormData);

    expect(mocks.trackFunnel).toHaveBeenCalledWith("funnel.card_creation_started", {
      source: "landing",
      ...attribution,
      templateId: "kindergarten-doodles"
    });
    expect(mocks.createEmptyCardDraft).toHaveBeenCalledWith(attribution, {
      templateId: "kindergarten-doodles"
    }, observedSnapshot);
    expect(mocks.redirect).toHaveBeenCalledWith("/manage/manage-token");
  });

  it("hard-codes team-editorial for the colleague action", async () => {
    const untrustedFormData = new FormData();
    untrustedFormData.set("templateId", "paper-birthday");

    await (startColleagueCardFromShowcaseAction as unknown as (data: FormData) => Promise<void>)(untrustedFormData);

    expect(mocks.trackFunnel).toHaveBeenCalledWith("funnel.card_creation_started", {
      source: "landing",
      ...attribution,
      templateId: "team-editorial"
    });
    expect(mocks.createEmptyCardDraft).toHaveBeenCalledWith(attribution, {
      templateId: "team-editorial"
    }, observedSnapshot);
    expect(mocks.redirect).toHaveBeenCalledWith("/manage/manage-token");
  });
});
