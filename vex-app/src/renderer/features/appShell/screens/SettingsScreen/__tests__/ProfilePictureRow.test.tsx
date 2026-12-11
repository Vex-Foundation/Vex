/**
 * Settings > Profile > Picture (VEX Cloud's PLAN D47): the real
 * `ProfilePictureRow` and `PersonAvatar` over a stand-in `window.vex`, with
 * the browser's decoder and canvas replaced by recorders (jsdom draws no
 * pictures). Modelled on Cloud's `ProfilePicture.dom.test.tsx`.
 *
 * Regressions this catches:
 * - a member without a picture who sees anything but the person glyph, or a
 *   Remove key with nothing to remove;
 * - "Upload picture" drawn as the blue key;
 * - a picked picture sent uncropped: not the centre square of a 4000 x 3000
 *   file, not 256 x 256, not a JPEG at 0.85, or bytes other than the encoded
 *   square;
 * - a file the browser cannot decode that still reaches main, or no error
 *   line for it;
 * - a refusal or a failed request with no error line in the row;
 * - upload and remove that leave the circle stale.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Result, VexError } from "@shared/ipc/result.js";
import type { ProfilePictureView, SetProfilePictureInput } from "@shared/schemas/profile-picture.js";

const STORED = "data:image/jpeg;base64,/9j/4AAQ";
const ENCODED = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const RULE = "A PNG, JPEG, or WebP picture, cropped to a square.";

const getProfilePicture = vi.fn<() => Promise<Result<ProfilePictureView>>>();
const setProfilePicture = vi.fn<(input: SetProfilePictureInput) => Promise<Result<ProfilePictureView>>>();
const clearProfilePicture = vi.fn<() => Promise<Result<ProfilePictureView>>>();

/** What the decoder and the canvas were asked to do. */
const drawn = {
  decoded: 0,
  draw: [] as unknown[][],
  size: [] as Array<[number, number]>,
  encode: [] as unknown[][],
  decodes: true,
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

function refusal(code: VexError["code"]): Result<ProfilePictureView> {
  return {
    ok: false,
    error: { code, domain: "settings", message: "m", retryable: false, userActionable: true, redacted: true, correlationId: "c" },
  };
}

beforeEach(() => {
  drawn.decoded = 0;
  drawn.draw = [];
  drawn.size = [];
  drawn.encode = [];
  drawn.decodes = true;
  getProfilePicture.mockReset();
  setProfilePicture.mockReset();
  clearProfilePicture.mockReset();
  getProfilePicture.mockResolvedValue({ ok: true, data: null });
  Object.defineProperty(window, "vex", {
    configurable: true,
    value: { settings: { getProfilePicture, setProfilePicture, clearProfilePicture } },
  });
  Object.defineProperty(globalThis, "createImageBitmap", {
    configurable: true,
    writable: true,
    value: async () => {
      drawn.decoded += 1;
      if (!drawn.decodes) throw new DOMException("not an image", "InvalidStateError");
      return { width: 4000, height: 3000, close: () => undefined };
    },
  });
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    writable: true,
    value: function getContext(this: HTMLCanvasElement) {
      drawn.size.push([this.width, this.height]);
      return { drawImage: (...args: unknown[]) => drawn.draw.push(args.slice(1)) };
    },
  });
  Object.defineProperty(HTMLCanvasElement.prototype, "toBlob", {
    configurable: true,
    writable: true,
    value: (callback: BlobCallback, ...rest: unknown[]) => {
      drawn.encode.push(rest);
      callback(new Blob([ENCODED], { type: "image/jpeg" }));
    },
  });
});

afterEach(() => {
  cleanup();
  restore(globalThis, "createImageBitmap", saved.createImageBitmap);
  restore(HTMLCanvasElement.prototype, "getContext", saved.getContext);
  restore(HTMLCanvasElement.prototype, "toBlob", saved.toBlob);
});

const { ProfilePictureRow } = await import("../ProfilePictureRow.js");

function renderRow(): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ProfilePictureRow />
    </QueryClientProvider>,
  );
}

const row = (): HTMLElement => screen.getByRole("group", { name: "Picture" });

/** What the row's circle draws: the picture's URL, or whether it is the glyph. */
function circle(): { image: string | null; glyph: boolean; size: string | null } {
  const avatar = row().querySelector("[data-vex-account-disc]");
  return {
    image: avatar?.querySelector("image")?.getAttribute("href") ?? null,
    glyph: avatar?.querySelector(".vex-prof__glyph path") != null,
    size: avatar?.querySelector("svg")?.getAttribute("width") ?? null,
  };
}

function pick(file: File): void {
  const input = row().querySelector<HTMLInputElement>("input[type=file]");
  if (input === null) throw new Error("no file input");
  expect(input.getAttribute("accept")).toBe("image/png,image/jpeg,image/webp");
  fireEvent.change(input, { target: { files: [file] } });
}

const photo = (): File => new File([new Uint8Array(64)], "photo.jpg", { type: "image/jpeg" });

describe("ProfilePictureRow", () => {
  it("no picture: the glyph at 64, Upload as a framed key, no Remove, the rule line", async () => {
    renderRow();
    await waitFor(() => expect(getProfilePicture).toHaveBeenCalled());
    expect(circle()).toEqual({ image: null, glyph: true, size: "64" });
    const upload = within(row()).getByRole("button", { name: "Upload picture" });
    expect(upload.getAttribute("data-vex-button")).toBe("ghost");
    expect(within(row()).queryByRole("button", { name: "Remove picture" })).toBeNull();
    expect(within(row()).getByText(RULE)).toBeTruthy();
  });

  it("nothing in the row is the blue key", async () => {
    getProfilePicture.mockResolvedValue({ ok: true, data: { dataUrl: STORED } });
    renderRow();
    await within(row()).findByRole("button", { name: "Remove picture" });
    expect(row().querySelector('[data-vex-button="primary"], [data-armed="true"]')).toBeNull();
  });

  it("a stored picture: drawn in the circle, and Remove is offered as the bare key", async () => {
    getProfilePicture.mockResolvedValue({ ok: true, data: { dataUrl: STORED } });
    renderRow();
    const remove = await within(row()).findByRole("button", { name: "Remove picture" });
    expect(remove.getAttribute("data-vex-button")).toBe("bare");
    expect(circle()).toEqual({ image: STORED, glyph: false, size: "64" });
  });

  it("a 4000 x 3000 photo: its centre square at 256 x 256 as JPEG 0.85 is sent, and the circle shows the stored picture", async () => {
    setProfilePicture.mockResolvedValue({ ok: true, data: { dataUrl: STORED } });
    renderRow();
    await waitFor(() => expect(getProfilePicture).toHaveBeenCalledTimes(1));
    getProfilePicture.mockResolvedValue({ ok: true, data: { dataUrl: STORED } });
    pick(photo());
    await waitFor(() => expect(circle().image).toBe(STORED));
    expect(drawn.size).toEqual([[256, 256]]);
    expect(drawn.draw).toEqual([[500, 0, 3000, 3000, 0, 0, 256, 256]]);
    expect(drawn.encode).toEqual([["image/jpeg", 0.85]]);
    expect(setProfilePicture).toHaveBeenCalledTimes(1);
    const [sent] = setProfilePicture.mock.calls[0] ?? [];
    expect(Object.keys(sent ?? {})).toEqual(["bytes"]);
    expect(Array.from(sent?.bytes ?? [])).toEqual(Array.from(ENCODED));
    expect(within(row()).queryByRole("alert")).toBeNull();
  });

  it("a file the browser cannot decode: the error line, nothing sent", async () => {
    drawn.decodes = false;
    renderRow();
    pick(new File(["not a picture"], "notes.png", { type: "image/png" }));
    const alert = await within(row()).findByRole("alert");
    expect(alert.textContent).toBe("That file is not a picture. Choose a PNG, JPEG, or WebP file.");
    expect(within(row()).queryByText(RULE)).toBeNull();
    expect(drawn.decoded).toBe(1);
    expect(drawn.encode).toEqual([]);
    expect(setProfilePicture).not.toHaveBeenCalled();
    expect(circle().glyph).toBe(true);
  });

  it("a refusal: the error line in the row, the glyph stays", async () => {
    setProfilePicture.mockResolvedValue(refusal("validation.invalid_input"));
    renderRow();
    pick(photo());
    const alert = await within(row()).findByRole("alert");
    expect(alert.textContent).toBe("That picture could not be used. Choose another one.");
    expect(circle().glyph).toBe(true);
  });

  it("a failed store: the error line asks to try again", async () => {
    setProfilePicture.mockResolvedValue(refusal("internal.unexpected"));
    renderRow();
    pick(photo());
    const alert = await within(row()).findByRole("alert");
    expect(alert.textContent).toBe("The picture could not be saved. Try again.");
  });

  it("a request that throws: the error line asks to try again", async () => {
    setProfilePicture.mockRejectedValue(new Error("ipc gone"));
    renderRow();
    pick(photo());
    const alert = await within(row()).findByRole("alert");
    expect(alert.textContent).toBe("The picture could not be saved. Try again.");
  });

  it("the next try clears the error line", async () => {
    drawn.decodes = false;
    renderRow();
    pick(photo());
    await within(row()).findByRole("alert");
    drawn.decodes = true;
    let settle: (value: Result<ProfilePictureView>) => void = () => undefined;
    setProfilePicture.mockReturnValue(new Promise((resolve) => { settle = resolve; }));
    pick(photo());
    await waitFor(() => expect(within(row()).queryByRole("alert")).toBeNull());
    expect(within(row()).getByRole("button", { name: "Uploading…" })).toBeTruthy();
    settle({ ok: true, data: { dataUrl: STORED } });
  });

  it("Remove deletes the picture: the glyph is back and Remove leaves", async () => {
    getProfilePicture.mockResolvedValue({ ok: true, data: { dataUrl: STORED } });
    clearProfilePicture.mockResolvedValue({ ok: true, data: null });
    renderRow();
    const remove = await within(row()).findByRole("button", { name: "Remove picture" });
    getProfilePicture.mockResolvedValue({ ok: true, data: null });
    fireEvent.click(remove);
    await waitFor(() => expect(circle()).toEqual({ image: null, glyph: true, size: "64" }));
    expect(clearProfilePicture).toHaveBeenCalledTimes(1);
    expect(within(row()).queryByRole("button", { name: "Remove picture" })).toBeNull();
  });

  it("a failed remove: the error line, the picture stays", async () => {
    getProfilePicture.mockResolvedValue({ ok: true, data: { dataUrl: STORED } });
    clearProfilePicture.mockResolvedValue(refusal("internal.unexpected"));
    renderRow();
    fireEvent.click(await within(row()).findByRole("button", { name: "Remove picture" }));
    const alert = await within(row()).findByRole("alert");
    expect(alert.textContent).toBe("The picture could not be removed. Try again.");
    expect(circle().image).toBe(STORED);
  });

  it("a picture that fails to load falls back to the glyph", async () => {
    getProfilePicture.mockResolvedValue({ ok: true, data: { dataUrl: STORED } });
    renderRow();
    await within(row()).findByRole("button", { name: "Remove picture" });
    const image = row().querySelector("image");
    if (image === null) throw new Error("no picture drawn");
    fireEvent.error(image);
    await waitFor(() => expect(circle().glyph).toBe(true));
  });
});
