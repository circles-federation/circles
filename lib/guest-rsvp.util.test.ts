import { describe, expect, it } from "vitest";
import { guestConfirmHash, parseGuestConfirm } from "./guest-rsvp.util";

describe("the link that confirms a guest's RSVP", () => {
  const handle = "3f1c2b9a-5d4e-4c7a-9b1f-0a2d3e4f5a6b";

  it("carries the handle and code back", () => {
    expect(parseGuestConfirm(guestConfirmHash(handle, "012345"))).toEqual({ handle, code: "012345" });
  });

  it("ignores anything else after the #", () => {
    for (const hash of ["", "#", "#going", `#confirm=${handle}`, `#confirm=${handle}.12345`, "#confirm=nope.123456"]) {
      expect(parseGuestConfirm(hash)).toBeNull();
    }
  });
});
