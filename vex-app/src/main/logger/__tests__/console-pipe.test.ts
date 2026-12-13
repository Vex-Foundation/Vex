import { EventEmitter } from "node:events";

import { describe, expect, it } from "vitest";

import { isBrokenConsolePipe, quietConsoleOnStreamError } from "../index.js";

describe("a console whose reader is gone", () => {
  it("recognises EPIPE and nothing else", () => {
    expect(isBrokenConsolePipe(Object.assign(new Error("write EPIPE"), { code: "EPIPE" }))).toBe(true);
    expect(isBrokenConsolePipe(Object.assign(new Error("nope"), { code: "ENOENT" }))).toBe(false);
    expect(isBrokenConsolePipe(new Error("write EPIPE"))).toBe(false);
    expect(isBrokenConsolePipe("EPIPE")).toBe(false);
    expect(isBrokenConsolePipe(null)).toBe(false);
  });

  it("silences the console on the first stream error instead of throwing it", () => {
    const stdout = new EventEmitter();
    const stderr = new EventEmitter();
    let silenced = 0;
    quietConsoleOnStreamError([stdout, stderr], () => {
      silenced += 1;
    });
    // An EventEmitter with no "error" listener throws on emit; with the guard
    // the error is answered, which is what ends the EPIPE loop.
    expect(() => stdout.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }))).not.toThrow();
    expect(() => stderr.emit("error", new Error("closed"))).not.toThrow();
    expect(silenced).toBe(2);
  });
});
