import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  startBirthdayCardFromShowcaseAction: vi.fn(),
  getBirthdayTelemetryContext: vi.fn(() => ({ landing_type: "birthday", landing_path: "/gruppovaya-otkrytka/den-rozhdeniya" })),
  startCardFromShowcaseAction: vi.fn(),
  startCaregiverCardFromShowcaseAction: vi.fn(),
  startColleagueCardFromShowcaseAction: vi.fn(),
  startNewYearCardFromShowcaseAction: vi.fn(),
  startTeacherCardFromShowcaseAction: vi.fn(),
  sendClientTelemetry: vi.fn(),
  getTeacherTelemetryContext: vi.fn(() => ({
    landing_type: "teacher",
    landing_path: "/gruppovaya-otkrytka/uchitelyu"
  })),
  getCaregiverTelemetryContext: vi.fn(() => ({
    landing_type: "caregiver",
    landing_path: "/gruppovaya-otkrytka/vospitatelyu"
  })),
  getColleagueTelemetryContext: vi.fn(() => ({
    landing_type: "colleague",
    landing_path: "/gruppovaya-otkrytka/kollege"
  }))
}));

vi.mock("../home-actions", () => ({
  startBirthdayCardFromShowcaseAction: mocks.startBirthdayCardFromShowcaseAction,
  startCardFromShowcaseAction: mocks.startCardFromShowcaseAction,
  startCaregiverCardFromShowcaseAction: mocks.startCaregiverCardFromShowcaseAction,
  startColleagueCardFromShowcaseAction: mocks.startColleagueCardFromShowcaseAction,
  startNewYearCardFromShowcaseAction: mocks.startNewYearCardFromShowcaseAction,
  startTeacherCardFromShowcaseAction: mocks.startTeacherCardFromShowcaseAction
}));
vi.mock("@/lib/client-telemetry", () => ({
  sendClientTelemetry: mocks.sendClientTelemetry
}));
vi.mock("@/lib/client-landing-attribution", () => ({
  getBirthdayTelemetryContext: mocks.getBirthdayTelemetryContext,
  getCaregiverTelemetryContext: mocks.getCaregiverTelemetryContext,
  getColleagueTelemetryContext: mocks.getColleagueTelemetryContext,
  getTeacherTelemetryContext: mocks.getTeacherTelemetryContext
}));

import { fireEvent, render, screen } from "@testing-library/react";
import { HomeHeader } from "./header";

describe("HomeHeader teacher variant", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("uses the school-classic example and teacher telemetry", () => {
    render(<HomeHeader variant="teacher" />);

    expect(screen.getByRole("link", { name: "Пример" }))
      .toHaveAttribute("href", "/example?template=school-classic");
    const button = screen.getByRole("button", { name: "Создать открытку" });
    fireEvent.submit(button.closest("form")!);

    expect(mocks.sendClientTelemetry).toHaveBeenCalledWith("seo_create_click", {
      landing_type: "teacher",
      landing_path: "/gruppovaya-otkrytka/uchitelyu",
      placement: "header",
      template: "school-classic"
    });
  });

  it("keeps the home header generic", () => {
    render(<HomeHeader />);

    expect(screen.getByRole("link", { name: "Примеры" }))
      .toHaveAttribute("href", "/example");
    fireEvent.submit(screen.getByRole("button", { name: "Создать открытку" }).closest("form")!);
    expect(mocks.sendClientTelemetry).not.toHaveBeenCalled();
  });

  it("opens the family scenario and tracks birthday creation from the header", () => {
    render(<HomeHeader variant="birthday" />);
    const example = screen.getByRole("link", { name: "Пример" });
    expect(example).toHaveAttribute("href", "/example?template=paper-birthday&scenario=birthday");
    fireEvent.click(example);
    expect(mocks.sendClientTelemetry).toHaveBeenCalledWith("seo_example_click", expect.objectContaining({ landing_type: "birthday", placement: "header" }));
    fireEvent.submit(screen.getByRole("button", { name: "Создать открытку" }).closest("form")!);
    expect(mocks.sendClientTelemetry).toHaveBeenCalledWith("seo_create_click", expect.objectContaining({ landing_type: "birthday", template: "paper-birthday", placement: "header" }));
  });

  it("uses the kindergarten example and caregiver telemetry", () => {
    render(<HomeHeader variant="caregiver" />);

    expect(screen.getByRole("link", { name: "Пример" }))
      .toHaveAttribute("href", "/example?template=kindergarten-doodles");
    fireEvent.submit(screen.getByRole("button", { name: "Создать открытку" }).closest("form")!);

    expect(mocks.sendClientTelemetry).toHaveBeenCalledWith("seo_create_click", {
      landing_type: "caregiver",
      landing_path: "/gruppovaya-otkrytka/vospitatelyu",
      placement: "header",
      template: "kindergarten-doodles"
    });
  });

  it("uses the team-editorial example and colleague telemetry", () => {
    render(<HomeHeader variant="colleague" />);

    expect(screen.getByRole("link", { name: "Пример" }))
      .toHaveAttribute("href", "/example?template=team-editorial");
    fireEvent.submit(screen.getByRole("button", { name: "Создать открытку" }).closest("form")!);

    expect(mocks.sendClientTelemetry).toHaveBeenCalledWith("seo_create_click", {
      landing_type: "colleague",
      landing_path: "/gruppovaya-otkrytka/kollege",
      placement: "header",
      template: "team-editorial"
    });
  });
});
