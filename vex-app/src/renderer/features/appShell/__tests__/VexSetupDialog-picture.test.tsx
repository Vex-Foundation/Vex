/**
 * The "Personalize Vex" dialog's picture row (docs/design/H3-DESKTOP.md
 * section 4.18): the real `VexSetupDialog`, `ProfilePictureField` and
 * `PersonAvatar` over a stand-in `window.vex`, with the browser's decoder and
 * canvas replaced by recorders (jsdom draws no pictures). The pictures are
 * synthetic bytes, never a real person's.
 *
 * Regressions this catches:
 * - a picture row that is not the dialog's first row, or comes after the name
 *   in the Tab order;
 * - a chosen file written at once, as Settings does, instead of staged until
 *   Save; or a staged file that is not the cut square;
 * - Save that writes the picture before the profile, or not at all;
 * - Cancel, or a close, that keeps a staged picture or a staged clear for the
 *   next open, or a file cut after the close that lands in the next one;
 * - Remove that clears at once instead of staging;
 * - a failed picture write that closes the dialog, loses what was typed, or
 *   does not say the rest was saved.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { JSX } from "react";
import type { Result, VexError } from "@shared/ipc/result.js";
import type { ProfilePictureView, SetProfilePictureInput } from "@shared/schemas/profile-picture.js";
import type { UserProfile } from "@shared/schemas/user-profile.js";

const STORED = "data:image/jpeg;base64,/9j/4AAQ";
/** What the stand-in canvas encodes: a JPEG's first bytes and a few more. */
const ENCODED = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const PREVIEW = "data:image/jpeg;base64,/9j/4AECAw==";
const RULE = "A PNG, JPEG, or WebP picture, cropped to a square.";

const getUserProfile = vi.fn<() => Promise<Result<UserProfile>>>();
const setUserProfile = vi.fn<(profile: UserProfile) => Promise<Result<UserProfile>>>();
const getProfilePicture = vi.fn<() => Promise<Result<ProfilePictureView>>>();
const setProfilePicture = vi.fn<(input: SetProfilePictureInput) => Promise<Result<ProfilePictureView>>>();
const clearProfilePicture = vi.fn<() => Promise<Result<ProfilePictureView>>>();

const EMPTY: UserProfile = { displayName: null, instructionsMd: null, workDescription: null };

/** The decoder: decodes at once, refuses, or waits for the test to let it go. */
const decoder = {
  decodes: true,
  hold: null as Promise<void> | null,
  draw: [] as unknown[][],
};

const saved = {
  createImageBitmap: Object.getOwnPropertyDescriptor(globalThis, "createImageBitmap"),
  getContext: Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "getContext"),
  toBlob: Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "toBlob"),
};

function restore(target: object, key: string, descriptor: PropertyDescriptor | undefined): void {
  if (descriptor === undefined) Reflect.deleteProperty(target, key);
  else Object.defineProperty(target, key, descriptor);
}

function refusal<T>(code: VexError["code"]): Result<T> {
  return {
    ok: false,
    error: { code, domain: "settings", message: "m", retryable: false, userActionable: true, redacted: true, correlationId: "c" },
  };
}

beforeEach(() => {
  decoder.decodes = true;
  decoder.hold = null;
  decoder.draw = [];
  for (const mock of [getUserProfile, setUserProfile, getProfilePicture, setProfilePicture, clearProfilePicture]) {
    mock.mockReset();
  }
  getUserProfile.mockResolvedValue({ ok: true, data: EMPTY });
  setUserProfile.mockImplementation((profile) => Promise.resolve({ ok: true, data: profile }));
  getProfilePicture.mockResolvedValue({ ok: true, data: null });
  setProfilePicture.mockResolvedValue({ ok: true, data: { dataUrl: STORED } });
  clearProfilePicture.mockResolvedValue({ ok: true, data: null });
  Object.defineProperty(window, "vex", {
    configurable: true,
    value: { settings: { getUserProfile, setUserProfile, getProfilePicture, setProfilePicture, clearProfilePicture } },
  });
  Object.defineProperty(globalThis, "createImageBitmap", {
    configurable: true,
    writable: true,
    value: async () => {
      if (decoder.hold !== null) await decoder.hold;
      if (!decoder.decodes) throw new DOMException("not an image", "InvalidStateError");
      return { width: 1200, height: 800, close: () => undefined };
    },
  });
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    writable: true,
    value: () => ({ drawImage: (...args: unknown[]) => decoder.draw.push(args.slice(1)) }),
  });
  Object.defineProperty(HTMLCanvasElement.prototype, "toBlob", {
    configurable: true,
    writable: true,
    value: (callback: BlobCallback) => callback(new Blob([ENCODED], { type: "image/jpeg" })),
  });
});

afterEach(() => {
  cleanup();
  restore(globalThis, "createImageBitmap", saved.createImageBitmap);
  restore(HTMLCanvasElement.prototype, "getContext", saved.getContext);
  restore(HTMLCanvasElement.prototype, "toBlob", saved.toBlob);
});

const { VexSetupDialog } = await import("../VexSetupDialog.js");

interface Mounted {
  readonly onOpenChange: ReturnType<typeof vi.fn<(next: boolean) => void>>;
  readonly setOpen: (open: boolean) => void;
}

function renderDialog(): Mounted {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const onOpenChange = vi.fn<(next: boolean) => void>();
  const tree = (open: boolean): JSX.Element => (
    <QueryClientProvider client={client}>
      <VexSetupDialog open={open} onOpenChange={onOpenChange} />
    </QueryClientProvider>
  );
  const { rerender } = render(tree(true));
  return { onOpenChange, setOpen: (open) => rerender(tree(open)) };
}

const row = (): HTMLElement => screen.getByRole("group", { name: "Picture" });

/** What the row's circle draws: the picture's URL, or whether it is the glyph. */
function circle(): { image: string | null; glyph: boolean } {
  const avatar = row().querySelector("[data-vex-account-disc]");
  return {
    image: avatar?.querySelector("image")?.getAttribute("href") ?? null,
    glyph: avatar?.querySelector(".vex-prof__glyph path") != null,
  };
}

function pick(): void {
  const input = row().querySelector<HTMLInputElement>("input[type=file]");
  if (input === null) throw new Error("no file input");
  expect(input.getAttribute("accept")).toBe("image/png,image/jpeg,image/webp");
  const file = new File([new Uint8Array(32)], "drawn-square.png", { type: "image/png" });
  fireEvent.change(input, { target: { files: [file] } });
}

const save = (): void => {
  fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));
};

async function settled(): Promise<void> {
  await waitFor(() => expect(getUserProfile).toHaveBeenCalled());
  await waitFor(() => expect(getProfilePicture).toHaveBeenCalled());
}

describe("VexSetupDialog: the picture row", () => {
  it("is the first row: the glyph at 64, Upload as the framed key, no Remove, the rule line", async () => {
    renderDialog();
    await settled();
    const group = row();
    const upload = within(group).getByRole("button", { name: "Upload picture" });
    expect(upload.getAttribute("data-vex-button")).toBe("ghost");
    expect(upload.getAttribute("type")).toBe("button");
    expect(within(group).queryByRole("button", { name: "Remove picture" })).toBeNull();
    expect(within(group).getByText(RULE)).toBeTruthy();
    expect(circle()).toEqual({ image: null, glyph: true });
    expect(group.querySelector("[data-vex-account-disc] svg")?.getAttribute("width")).toBe("64");
    // First in the body, so first in the reading and Tab order.
    const body = document.querySelector("[data-vex-dialog-body]");
    expect(body?.firstElementChild).toBe(group);
    const name = screen.getByLabelText(/What should Vex call you\?/i);
    expect(upload.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The file input takes no Tab stop of its own: the key opens it.
    expect(group.querySelector("input[type=file]")?.getAttribute("tabindex")).toBe("-1");
  });

  it("the Upload key opens the file picker", async () => {
    renderDialog();
    await settled();
    const input = row().querySelector<HTMLInputElement>("input[type=file]");
    if (input === null) throw new Error("no file input");
    const opened = vi.fn();
    input.addEventListener("click", opened);
    fireEvent.click(within(row()).getByRole("button", { name: "Upload picture" }));
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it("choosing a file stages its cut square: shown in the circle, nothing written", async () => {
    renderDialog();
    await settled();
    pick();
    await waitFor(() => expect(circle().image).toBe(PREVIEW));
    expect(decoder.draw).toEqual([[200, 0, 800, 800, 0, 0, 256, 256]]);
    expect(within(row()).getByRole("button", { name: "Change picture" })).toBeTruthy();
    expect(within(row()).getByRole("button", { name: "Remove picture" })).toBeTruthy();
    expect(setProfilePicture).not.toHaveBeenCalled();
    expect(setUserProfile).not.toHaveBeenCalled();
  });

  it("Save writes the profile, then the staged square, and closes", async () => {
    const { onOpenChange } = renderDialog();
    await settled();
    fireEvent.change(screen.getByLabelText(/What should Vex call you\?/i), { target: { value: "Ada" } });
    pick();
    await waitFor(() => expect(circle().image).toBe(PREVIEW));
    save();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(setUserProfile).toHaveBeenCalledTimes(1);
    expect(setUserProfile.mock.calls[0]?.[0]?.displayName).toBe("Ada");
    expect(setProfilePicture).toHaveBeenCalledTimes(1);
    const [sent] = setProfilePicture.mock.calls[0] ?? [];
    expect(Object.keys(sent ?? {})).toEqual(["bytes"]);
    expect(Array.from(sent?.bytes ?? [])).toEqual(Array.from(ENCODED));
    const profileAt = setUserProfile.mock.invocationCallOrder[0] ?? Number.NaN;
    const pictureAt = setProfilePicture.mock.invocationCallOrder[0] ?? Number.NaN;
    expect(profileAt).toBeLessThan(pictureAt);
    expect(clearProfilePicture).not.toHaveBeenCalled();
  });

  it("Save with nothing staged writes no picture", async () => {
    const { onOpenChange } = renderDialog();
    await settled();
    save();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(setProfilePicture).not.toHaveBeenCalled();
    expect(clearProfilePicture).not.toHaveBeenCalled();
  });

  it("Cancel discards the staged square: nothing written, and the next open shows what is stored", async () => {
    const { onOpenChange, setOpen } = renderDialog();
    await settled();
    pick();
    await waitFor(() => expect(circle().image).toBe(PREVIEW));
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    setOpen(false);
    setOpen(true);
    await waitFor(() => expect(circle()).toEqual({ image: null, glyph: true }));
    expect(within(row()).getByRole("button", { name: "Upload picture" })).toBeTruthy();
    expect(setProfilePicture).not.toHaveBeenCalled();
    expect(setUserProfile).not.toHaveBeenCalled();
  });

  it("a file still being cut when the dialog closes is dropped", async () => {
    let release: () => void = () => undefined;
    decoder.hold = new Promise((resolve) => {
      release = resolve;
    });
    const { setOpen } = renderDialog();
    await settled();
    pick();
    await waitFor(() => expect(within(row()).getByRole("button", { name: "Upload picture" }).hasAttribute("disabled")).toBe(true));
    setOpen(false);
    release();
    setOpen(true);
    await waitFor(() => expect(within(row()).getByRole("button", { name: "Upload picture" }).hasAttribute("disabled")).toBe(false));
    expect(circle()).toEqual({ image: null, glyph: true });
    expect(within(row()).queryByRole("button", { name: "Remove picture" })).toBeNull();
  });

  it("holds Save while a file is being cut, then Save writes it", async () => {
    let release: () => void = () => undefined;
    decoder.hold = new Promise((resolve) => {
      release = resolve;
    });
    const { onOpenChange } = renderDialog();
    await settled();
    pick();
    const saveKey = screen.getByRole("button", { name: /^Save$/i });
    await waitFor(() => expect(saveKey.hasAttribute("disabled")).toBe(true));
    release();
    await waitFor(() => expect(circle().image).toBe(PREVIEW));
    expect(saveKey.hasAttribute("disabled")).toBe(false);
    save();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(setProfilePicture).toHaveBeenCalledTimes(1);
  });

  it("Remove stages a clear: the glyph shows, nothing is cleared until Save", async () => {
    getProfilePicture.mockResolvedValue({ ok: true, data: { dataUrl: STORED } });
    const { onOpenChange } = renderDialog();
    const remove = await within(row()).findByRole("button", { name: "Remove picture" });
    expect(remove.getAttribute("data-vex-button")).toBe("bare");
    expect(circle().image).toBe(STORED);
    expect(within(row()).getByRole("button", { name: "Change picture" })).toBeTruthy();
    fireEvent.click(remove);
    expect(circle()).toEqual({ image: null, glyph: true });
    expect(within(row()).queryByRole("button", { name: "Remove picture" })).toBeNull();
    expect(within(row()).getByRole("button", { name: "Upload picture" })).toBeTruthy();
    expect(clearProfilePicture).not.toHaveBeenCalled();
    save();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(clearProfilePicture).toHaveBeenCalledTimes(1);
    expect(setProfilePicture).not.toHaveBeenCalled();
  });

  it("Cancel after Remove keeps the stored picture", async () => {
    getProfilePicture.mockResolvedValue({ ok: true, data: { dataUrl: STORED } });
    const { setOpen } = renderDialog();
    fireEvent.click(await within(row()).findByRole("button", { name: "Remove picture" }));
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
    setOpen(false);
    setOpen(true);
    await waitFor(() => expect(circle().image).toBe(STORED));
    expect(clearProfilePicture).not.toHaveBeenCalled();
  });

  it("Remove on a staged square with none stored drops it, and Save writes no picture", async () => {
    const { onOpenChange } = renderDialog();
    await settled();
    pick();
    fireEvent.click(await within(row()).findByRole("button", { name: "Remove picture" }));
    expect(circle()).toEqual({ image: null, glyph: true });
    save();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(setProfilePicture).not.toHaveBeenCalled();
    expect(clearProfilePicture).not.toHaveBeenCalled();
  });

  it("a file the browser cannot decode: the row's error line, nothing staged", async () => {
    decoder.decodes = false;
    renderDialog();
    await settled();
    pick();
    const alert = await within(row()).findByRole("alert");
    expect(alert.textContent).toBe("That file is not a picture. Choose a PNG, JPEG, or WebP file.");
    expect(within(row()).queryByText(RULE)).toBeNull();
    expect(circle().glyph).toBe(true);
  });

  it.each([
    ["a failed store", () => setProfilePicture.mockResolvedValue(refusal("internal.unexpected")), "The picture could not be saved. Try again."],
    ["a refusal", () => setProfilePicture.mockResolvedValue(refusal("validation.invalid_input")), "That picture could not be used. Choose another one."],
    ["a request that throws", () => setProfilePicture.mockRejectedValue(new Error("ipc gone")), "The picture could not be saved. Try again."],
  ])("%s keeps the dialog open, says the rest was saved, and keeps what was typed and staged", async (_label, arrange, words) => {
    arrange();
    const { onOpenChange } = renderDialog();
    await settled();
    const name = screen.getByLabelText<HTMLInputElement>(/What should Vex call you\?/i);
    fireEvent.change(name, { target: { value: "Ada" } });
    pick();
    await waitFor(() => expect(circle().image).toBe(PREVIEW));
    save();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(`Your name and preferences were saved. ${words}`);
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(setUserProfile).toHaveBeenCalledTimes(1);
    expect(name.value).toBe("Ada");
    expect(circle().image).toBe(PREVIEW);
    // Save again once the store answers: the dialog closes.
    setProfilePicture.mockResolvedValue({ ok: true, data: { dataUrl: STORED } });
    await waitFor(() => expect(screen.getByRole("button", { name: /^Save$/i }).hasAttribute("disabled")).toBe(false));
    save();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(setProfilePicture).toHaveBeenCalledTimes(2);
  });

  it("a failed clear keeps the dialog open and says the picture was not removed", async () => {
    getProfilePicture.mockResolvedValue({ ok: true, data: { dataUrl: STORED } });
    clearProfilePicture.mockResolvedValue(refusal("internal.unexpected"));
    const { onOpenChange } = renderDialog();
    fireEvent.click(await within(row()).findByRole("button", { name: "Remove picture" }));
    save();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Your name and preferences were saved. The picture could not be removed. Try again.");
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(circle()).toEqual({ image: null, glyph: true });
  });

  it("a profile that fails to save writes no picture and keeps it staged", async () => {
    setUserProfile.mockResolvedValue(refusal("internal.unexpected"));
    const { onOpenChange } = renderDialog();
    await settled();
    pick();
    await waitFor(() => expect(circle().image).toBe(PREVIEW));
    save();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Could not save. Try again.");
    expect(setProfilePicture).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(circle().image).toBe(PREVIEW);
  });

  it("holds the picture keys while Save runs", async () => {
    let settle: (value: Result<ProfilePictureView>) => void = () => undefined;
    setProfilePicture.mockReturnValue(new Promise((resolve) => {
      settle = resolve;
    }));
    renderDialog();
    await settled();
    pick();
    await waitFor(() => expect(circle().image).toBe(PREVIEW));
    save();
    await waitFor(() => expect(setProfilePicture).toHaveBeenCalled());
    expect(within(row()).getByRole("button", { name: "Change picture" }).hasAttribute("disabled")).toBe(true);
    expect(within(row()).getByRole("button", { name: "Remove picture" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: /^Cancel$/i }).hasAttribute("disabled")).toBe(true);
    settle({ ok: true, data: { dataUrl: STORED } });
  });
});
