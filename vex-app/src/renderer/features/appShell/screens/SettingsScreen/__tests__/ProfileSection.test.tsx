/**
 * The Settings Profile section: the name row reads the stored profile and
 * saves only the name, as a patch, so nothing the setup dialog set is cleared.
 * The time-zone picker works from the keyboard (a combobox over a listbox),
 * says when it is loading, and offers Retry when the profile cannot be read.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Result } from "@shared/ipc/result.js";
import type { UserProfile, UserProfilePatch } from "@shared/schemas/user-profile.js";

const getUserProfileMock = vi.fn<() => Promise<Result<UserProfile>>>();
const setUserProfileMock = vi.fn<(patch: UserProfilePatch) => Promise<Result<UserProfile>>>();

const STORED: UserProfile = {
  displayName: "Kuba",
  instructionsMd: "Be concise.",
  workDescription: null,
  stylePreset: "frank",
  characteristics: ["warm"],
  riskAppetite: null,
};

beforeEach(() => {
  getUserProfileMock.mockReset();
  setUserProfileMock.mockReset();
  getUserProfileMock.mockResolvedValue({ ok: true, data: STORED });
  Object.defineProperty(window, "vex", {
    configurable: true,
    value: {
      settings: {
        getUserProfile: getUserProfileMock,
        setUserProfile: setUserProfileMock,
        getProfilePicture: async () => ({ ok: true, data: null }),
      },
    },
  });
});

afterEach(() => {
  cleanup();
});

const { ProfileSection } = await import("../ProfileSection.js");

function renderSection(): void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ProfileSection />
    </QueryClientProvider>,
  );
}

async function nameInput(): Promise<HTMLInputElement> {
  const input = await screen.findByLabelText("Name");
  if (!(input instanceof HTMLInputElement)) throw new Error("name field is not an input");
  await waitFor(() => expect(input.value).toBe("Kuba"));
  return input;
}

function saveButton(): HTMLButtonElement {
  const button = screen.getByRole("button", { name: "Save" });
  if (!(button instanceof HTMLButtonElement)) throw new Error("save is not a button");
  return button;
}

describe("ProfileSection: the name row", () => {
  it("shows the stored name, with Save off until it changes", async () => {
    renderSection();
    await nameInput();
    expect(saveButton().disabled).toBe(true);
  });

  it("saves only the name, as a patch", async () => {
    setUserProfileMock.mockResolvedValueOnce({ ok: true, data: { ...STORED, displayName: "Dami" } });
    renderSection();
    const input = await nameInput();
    fireEvent.change(input, { target: { value: "  Dami " } });
    fireEvent.click(saveButton());

    await waitFor(() => expect(setUserProfileMock).toHaveBeenCalledTimes(1));
    expect(setUserProfileMock).toHaveBeenCalledWith({ displayName: "Dami" });
    expect(await screen.findByText("Saved. Vex will call you Dami.")).not.toBeNull();
    // The save refreshes the shared profile query the dialog also reads.
    await waitFor(() => expect(getUserProfileMock).toHaveBeenCalledTimes(2));
  });

  it("clears the name with an empty field", async () => {
    setUserProfileMock.mockResolvedValueOnce({ ok: true, data: { ...STORED, displayName: null } });
    renderSection();
    const input = await nameInput();
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(setUserProfileMock).toHaveBeenCalledWith({ displayName: null }));
  });

  it("says why a linked name is refused and keeps Save off", async () => {
    renderSection();
    const input = await nameInput();
    fireEvent.change(input, { target: { value: "www.evil.example" } });
    expect(screen.getByText("One line, no links.")).not.toBeNull();
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(saveButton().disabled).toBe(true);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(setUserProfileMock).not.toHaveBeenCalled();
  });

  it("reports a failed save without losing what was typed", async () => {
    setUserProfileMock.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "internal.unexpected",
        domain: "settings",
        message: "x",
        retryable: true,
        userActionable: false,
        redacted: true,
        correlationId: "c",
      },
    });
    renderSection();
    const input = await nameInput();
    fireEvent.change(input, { target: { value: "Dami" } });
    fireEvent.click(saveButton());
    expect(await screen.findByText("Could not save. Try again.")).not.toBeNull();
    expect(input.value).toBe("Dami");
  });
});

describe("ProfileSection: the time zone row", () => {
  const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
  // A zone that is never this device's, whatever machine runs the suite.
  const other = device === "Pacific/Chatham" ? "Pacific/Kiritimati" : "Pacific/Chatham";

  it("follows this device until a zone is chosen", async () => {
    renderSection();
    await nameInput();
    const current = document.querySelector("[data-vex-profile-zone-current]");
    expect(current?.textContent).toContain("This device's time zone");
    expect(document.querySelector("[data-vex-profile-zone-device]")).toBeNull();
    const useDevice = screen.getByRole("button", { name: "Use this device's time zone" });
    expect(useDevice instanceof HTMLButtonElement && useDevice.disabled).toBe(true);
  });

  it("searches the zone list and saves only the chosen zone", async () => {
    setUserProfileMock.mockResolvedValueOnce({ ok: true, data: { ...STORED, timezone: other } });
    renderSection();
    await nameInput();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "chatham" } });
    const option = await screen.findByRole("option", { name: other.replace(/_/g, " ") });
    fireEvent.click(option);
    await waitFor(() => expect(setUserProfileMock).toHaveBeenCalledTimes(1));
    expect(setUserProfileMock).toHaveBeenCalledWith({ timezone: other });
  });

  it("says when the app's dates follow a different device zone", async () => {
    getUserProfileMock.mockResolvedValue({ ok: true, data: { ...STORED, timezone: other } });
    renderSection();
    await nameInput();
    await waitFor(() =>
      expect(document.querySelector("[data-vex-profile-zone-current]")?.textContent).toContain(other),
    );
    expect(document.querySelector("[data-vex-profile-zone-device]")?.textContent).toContain("(device zone)");
  });

  it("goes back to the device zone by storing null", async () => {
    getUserProfileMock.mockResolvedValue({ ok: true, data: { ...STORED, timezone: other } });
    setUserProfileMock.mockResolvedValueOnce({ ok: true, data: { ...STORED, timezone: null } });
    renderSection();
    await nameInput();
    const useDevice = await screen.findByRole("button", { name: "Use this device's time zone" });
    await waitFor(() => expect(useDevice instanceof HTMLButtonElement && useDevice.disabled).toBe(false));
    fireEvent.click(useDevice);
    await waitFor(() => expect(setUserProfileMock).toHaveBeenCalledWith({ timezone: null }));
  });

  it("moves through the zones with the arrow keys and chooses with Enter", async () => {
    setUserProfileMock.mockResolvedValueOnce({ ok: true, data: { ...STORED, timezone: "Europe/Paris" } });
    renderSection();
    await nameInput();
    const field = screen.getByRole("combobox");
    fireEvent.change(field, { target: { value: "europe/p" } });
    const options = screen.getAllByRole("option");
    expect(options.length).toBeGreaterThan(1);
    // The first zone is active, named by the field and ringed.
    expect(field.getAttribute("aria-activedescendant")).toBe(options[0]?.id);
    expect(options[0]?.getAttribute("aria-selected")).toBe("true");
    expect(options[0]?.className).toContain("outline-focus");
    fireEvent.keyDown(field, { key: "ArrowDown" });
    expect(field.getAttribute("aria-activedescendant")).toBe(options[1]?.id);
    fireEvent.keyDown(field, { key: "ArrowUp" });
    fireEvent.keyDown(field, { key: "ArrowUp" });
    expect(field.getAttribute("aria-activedescendant")).toBe(options[0]?.id);
    const first = options[0]?.textContent ?? "";
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(setUserProfileMock).toHaveBeenCalledTimes(1));
    expect(setUserProfileMock).toHaveBeenCalledWith({ timezone: first.replace(/ /g, "_") });
  });

  it("closes the list with Escape and opens it again on typing", async () => {
    renderSection();
    await nameInput();
    const field = screen.getByRole("combobox");
    fireEvent.change(field, { target: { value: "chatham" } });
    expect(screen.getByRole("listbox")).not.toBeNull();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(field.getAttribute("aria-expanded")).toBe("false");
    expect(field.getAttribute("aria-activedescendant")).toBeNull();
    fireEvent.change(field, { target: { value: "chatha" } });
    expect(screen.getByRole("listbox")).not.toBeNull();
  });

  it("says it is loading the zone until the profile arrives", async () => {
    getUserProfileMock.mockReturnValue(new Promise(() => undefined));
    renderSection();
    expect(document.querySelector("[data-vex-profile-zone-current]")?.textContent).toBe("Loading your time zone…");
  });

  it("offers Retry when the profile cannot be read, and reads it again", async () => {
    getUserProfileMock.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "internal.unexpected",
        domain: "settings",
        message: "x",
        retryable: true,
        userActionable: false,
        redacted: true,
        correlationId: "c",
      },
    });
    renderSection();
    expect(await screen.findByText("Could not read your profile.")).not.toBeNull();
    expect(document.querySelector("[data-vex-profile-zone-current]")?.textContent).toBe(
      "Your time zone could not be read.",
    );
    expect(screen.queryByText(/Reopen this section/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await nameInput();
    expect(getUserProfileMock).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.queryByText("Could not read your profile.")).toBeNull());
  });

  it("says when no zone matches", async () => {
    renderSection();
    await nameInput();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "atlantis" } });
    expect(screen.getByText("No zone matches.")).not.toBeNull();
  });
});
