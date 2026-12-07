/**
 * The Settings Profile section: the name row reads the stored profile and
 * saves only the name, as a patch, so nothing the setup dialog set is cleared.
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
    value: { settings: { getUserProfile: getUserProfileMock, setUserProfile: setUserProfileMock } },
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
