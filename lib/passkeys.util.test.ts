import { describe, expect, it } from "vitest";
import { passkeyName } from "./passkeys.util";

describe("passkeyName", () => {
  it.each([
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", "iPhone"],
    ["Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)", "iPad"],
    ["Mozilla/5.0 (Linux; Android 15; Pixel 9)", "Android device"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "Mac"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Windows computer"],
    ["Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)", "Chromebook"],
    ["Mozilla/5.0 (X11; Linux x86_64)", "Linux computer"],
    ["", "Passkey"],
  ])("names %s", (userAgent, name) => {
    expect(passkeyName(userAgent)).toBe(name);
  });
});
