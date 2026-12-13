/**
 * The permission's seat as the Lighter desk draws it (`compact`; owner
 * decision, 2026-12-13): in the desk's two-row composer the promise is its
 * icon alone at every width, the lock in Restricted and the shield in Full
 * access, named by the promise's own words and explained by them in its
 * tooltip. The shell's seat (its words, collapsing under 600) is
 * `composer-toolbar-row.test.tsx`'s.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ComposerPermissionSeat } from "../SessionComposer/ComposerPermissionSeat.js";

afterEach(cleanup);

function seat(): HTMLElement {
  const el = document.querySelector<HTMLElement>('[data-vex-area="composer-permission-chip"]');
  if (el === null) throw new Error("the permission seat is missing");
  return el;
}

describe("ComposerPermissionSeat, compact (the desk's lock)", () => {
  it("is the lock alone, an image named Funds require approval, in Restricted", () => {
    render(<ComposerPermissionSeat permission="restricted" compact />);
    const lock = screen.getByRole("img", { name: "Funds require approval" });
    expect(lock).toBe(seat());
    expect(lock.getAttribute("data-permission")).toBe("restricted");
    expect(lock.hasAttribute("data-vex-permission-compact")).toBe(true);
    // No words drawn beside it, and the icon always shows (no collapse rule).
    expect(lock.querySelector("[data-vex-permission-label]")).toBeNull();
    expect(lock.textContent).toBe("");
    const icon = lock.querySelector("svg");
    expect(icon).not.toBeNull();
    expect(icon?.getAttribute("class") ?? "").not.toContain("hidden");
  });

  it("says the promise in its tooltip, on keyboard focus", () => {
    render(<ComposerPermissionSeat permission="restricted" compact />);
    expect(seat().tabIndex).toBe(0);
    act(() => {
      fireEvent.focus(seat());
    });
    expect(screen.getByRole("tooltip").textContent).toBe("Funds require approval");
  });

  it("is the shield, named Full access, in Full access", () => {
    render(<ComposerPermissionSeat permission="full" compact />);
    expect(screen.getByRole("img", { name: "Full access" }).getAttribute("data-permission")).toBe("full");
  });

  it("draws nothing before the session's grant is known", () => {
    const { container } = render(<ComposerPermissionSeat permission={null} compact />);
    expect(container.innerHTML).toBe("");
  });

  it("keeps the shell's seat as it was: the words, named by the grant", () => {
    render(<ComposerPermissionSeat permission="restricted" />);
    expect(seat().getAttribute("aria-label")).toBe("Access mode: Restricted");
    expect(seat().querySelector("[data-vex-permission-label]")?.textContent).toBe("Funds require approval");
  });

  it("is a 28 square with the kit's focus rule inside it, on the desk only", () => {
    const strip = (name: string): string =>
      readFileSync(join(process.cwd(), "src/renderer/styles/global-css", name), "utf8").replace(
        /\/\*[\s\S]*?\*\//g,
        "",
      );
    expect(strip("console.css")).toMatch(/\.vex-composer-promise--icon \{[^}]*width: 28px;[^}]*height: 28px;/);
    expect(strip("lighter-chat.css")).toMatch(
      /\.vex-composer-desk \.vex-composer-promise--icon:focus-visible \{[^}]*outline: 2px solid var\(--vex-alias-focus\);/,
    );
  });
});
