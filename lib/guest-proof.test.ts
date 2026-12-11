import { afterEach, describe, expect, it, vi } from "vitest";
import { guestProof, provenGuestIds } from "./guest-proof";

afterEach(() => vi.unstubAllEnvs());

describe("a browser's proof of a confirmed guest RSVP", () => {
  it("accepts only what the server signed", () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "s3cret");
    const a = guestProof("aaa")!;
    const b = guestProof("bbb")!;
    expect(provenGuestIds(`${a},${b}`)).toEqual(["aaa", "bbb"]);
    // the bare id from an email, a made-up signature, and one moved to another id
    expect(provenGuestIds("aaa")).toEqual([]);
    expect(provenGuestIds("aaa.nonsense")).toEqual([]);
    expect(provenGuestIds(`ccc.${a.split(".")[1]}`)).toEqual([]);
    expect(provenGuestIds(undefined)).toEqual([]);
  });

  it("proves nothing without a secret", () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "");
    expect(guestProof("aaa")).toBeNull();
    expect(provenGuestIds("aaa.anything")).toEqual([]);
  });
});
