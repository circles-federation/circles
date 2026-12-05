import { expect, test, type Page } from "@playwright/test";
import { latestCode } from "./helpers";

// members no other test signs in as, since these sign in by hand
const SEVDA = "ker4c3c@duck.com";
const YUKI = "bveb5kkx@duck.com";

// a stand-in for the device's own face, fingerprint or PIN check, which
// Chromium offers through DevTools: it holds passkeys and always says yes
async function addAuthenticator(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  return { cdp, authenticatorId };
}

async function signInWithCode(page: Page, email: string) {
  await page.goto("/");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel("One-time code").fill(await latestCode(email));
  await page.getByRole("button", { name: "Verify" }).click();
}

const greeting = (page: Page, name: string) => page.getByText(new RegExp(`Good (morning|afternoon|evening), ${name}`));

test("a member makes a passkey, signs back in with it, then removes it", async ({ page }) => {
  const device = await addAuthenticator(page);
  const visited: string[] = [];
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) visited.push(new URL(frame.url()).pathname);
  });
  await signInWithCode(page, SEVDA);

  await page.waitForURL("**/passkey");
  // straight there: Home never shows first
  expect(visited).not.toContain("/home");
  await expect(page.getByRole("heading", { name: "Get a passkey" })).toBeVisible();
  await page.getByRole("button", { name: "Create a passkey" }).click();
  await expect(page.getByRole("heading", { name: "You’re all set" })).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL("**/home");

  await page.getByRole("button", { name: "You", exact: true }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page.getByRole("button", { name: "Send code" })).toBeVisible();

  // no email typed, no code
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await page.waitForURL("**/home");
  await expect(greeting(page, "Sevda")).toBeVisible();

  // a second device the passkey has synced to, signed in with it too
  const elsewhere = await page.context().browser()!.newContext();
  const other = await elsewhere.newPage();
  const second = await addAuthenticator(other);
  const { credentials } = await device.cdp.send("WebAuthn.getCredentials", { authenticatorId: device.authenticatorId });
  await second.cdp.send("WebAuthn.addCredential", { authenticatorId: second.authenticatorId, credential: credentials[0]! });
  await other.goto("/");
  await other.getByRole("button", { name: "Sign in with a passkey" }).click();
  await other.waitForURL("**/home");

  await page.goto("/settings/passkeys");
  await page.getByRole("button", { name: "Remove" }).click();
  await page.getByRole("button", { name: "Remove" }).last().click();
  await expect(page.getByText("Your passkeys will appear here.")).toBeVisible();

  // the other device is signed out; this one isn't
  await other.goto("/settings");
  await expect(other.getByRole("button", { name: "Send code" })).toBeVisible();
  await elsewhere.close();
  await page.reload();
  await expect(page.getByText("Your passkeys will appear here.")).toBeVisible();

  // the device still offers the removed passkey, which no longer signs in
  await page.context().clearCookies();
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page.getByText("That passkey didn't work.", { exact: false })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});

test("Not now goes Home and is remembered on the device", async ({ page }) => {
  await addAuthenticator(page);
  await signInWithCode(page, YUKI);

  await page.waitForURL("**/passkey");
  await page.getByRole("button", { name: "Not now" }).click();
  await page.waitForURL("**/home");
  await expect(greeting(page, "Yuki")).toBeVisible();
  const remembered = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("circles.passkeyPromptAnswered.")));
  expect(remembered).toHaveLength(1);
});
