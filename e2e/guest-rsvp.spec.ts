import { expect, test, type Browser } from "@playwright/test";
import { MIRA, fillField, latestLink, pageFor } from "./helpers";

function tomorrow(): string {
  const d = new Date(Date.now() + 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// a new event of Mira's, and the link they'd share it with
async function sharedEvent(browser: Browser, title: string): Promise<string> {
  const { context, page } = await pageFor(browser, MIRA);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/events/new");
  await fillField(page.getByLabel("Title"), title);
  await fillField(page.getByLabel("Date"), tomorrow());
  await fillField(page.getByLabel("Location"), "The porch");
  await page.getByRole("button", { name: "Review" }).click();
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/(?!new)[^/]+$/);
  // the "created" toast covers the menu until it goes
  await page.reload();
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Share" }).click();
  let shared = "";
  await expect.poll(async () => (shared = await page.evaluate(() => navigator.clipboard.readText()))).toContain("/e/");
  await context.close();
  return shared;
}

// answers as a guest, and hands back the link they're emailed
async function answer(browser: Browser, shared: string, choice: "Going" | "Can’t go", note?: string) {
  const guest = await browser.newContext();
  const page = await guest.newPage();
  await page.goto(shared);
  await page.getByRole("button", { name: "RSVP" }).click();
  await page.getByRole("menuitem", { name: choice }).click();
  const email = `guest-${Date.now()}@example.test`;
  await fillField(page.getByLabel("Your name"), "Ona Park");
  await fillField(page.getByLabel("Email"), email);
  if (note) await fillField(page.getByRole("dialog").locator("textarea"), note);
  await page.getByRole("button", { name: "Send email" }).click();
  await expect(page.getByLabel("Code")).toBeVisible();
  return { guest, link: await latestLink(email) };
}

test("a guest confirms an RSVP from the link in their email", async ({ browser }) => {
  const { guest, link } = await answer(browser, await sharedEvent(browser, "E2E porch concert"), "Going");
  const mail = await guest.newPage();
  await mail.goto(link);
  await expect(mail.getByText("RSVP as Ona Park?")).toBeVisible();
  await mail.getByRole("button", { name: "Confirm RSVP" }).click();
  await expect(mail.getByText("You’re going, Ona.")).toBeVisible();
  // closing shows the RSVP without a reload, and a reload keeps it
  await mail.getByRole("button", { name: "Close" }).click();
  await expect(mail.getByRole("button", { name: /You’re going/ })).toBeVisible();
  await mail.reload();
  await expect(mail.getByRole("button", { name: /You’re going/ })).toBeVisible();
  await guest.close();
});

test("a guest sees their note first, and the link's code leaves the address bar for good", async ({ browser }) => {
  const { guest, link } = await answer(browser, await sharedEvent(browser, "E2E stoop sale"), "Can’t go", "Away that week");
  const mail = await guest.newPage();
  await mail.goto(link);
  await expect(mail.getByText("Say you can’t go as Ona Park?")).toBeVisible();
  await expect(mail.getByText("Away that week")).toBeVisible();
  // closing refreshes the page, which mustn't put the code back
  const page = new URL(link).pathname;
  const refreshed = mail.waitForResponse((r) => r.request().headers()["rsc"] === "1" && new URL(r.url()).pathname === page);
  await mail.getByRole("button", { name: "Close" }).click();
  await refreshed;
  // nothing on screen changes, and the response can't be waited to its end:
  // Chromium may count one Next has read as aborted
  await mail.waitForTimeout(1000);
  expect(mail.url()).not.toContain("#");

  await mail.goto("about:blank");
  await mail.goto(link);
  await mail.getByRole("button", { name: "Send my answer" }).click();
  await expect(mail.getByText("Thanks for letting us know, Ona.")).toBeVisible();
  await guest.close();
});
