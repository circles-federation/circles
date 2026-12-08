import { expect, test } from "@playwright/test";
import { MIRA, fillField, latestLink, pageFor } from "./helpers";

function tomorrow(): string {
  const d = new Date(Date.now() + 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

test("a guest confirms an RSVP from the link in their email", async ({ browser }) => {
  const { context: member, page } = await pageFor(browser, MIRA);
  await member.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/events/new");
  await fillField(page.getByLabel("Title"), "E2E porch concert");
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
  await member.close();

  const guest = await browser.newContext();
  const form = await guest.newPage();
  await form.goto(shared);
  await form.getByRole("button", { name: "RSVP" }).click();
  await form.getByRole("menuitem", { name: "Going" }).click();
  const email = `guest-${Date.now()}@example.test`;
  await fillField(form.getByLabel("Your name"), "Ona Park");
  await fillField(form.getByLabel("Email"), email);
  await form.getByRole("button", { name: "Send email" }).click();
  await expect(form.getByLabel("Code")).toBeVisible();

  const mail = await guest.newPage();
  await mail.goto(await latestLink(email));
  await expect(mail.getByText("RSVP as Ona Park?")).toBeVisible();
  await mail.getByRole("button", { name: "Confirm RSVP" }).click();
  await expect(mail.getByText("You’re going, Ona.")).toBeVisible();
  await expect(mail).toHaveURL(/\/e\/[^#]+$/);
  await mail.reload();
  await expect(mail.getByRole("button", { name: /You’re going/ })).toBeVisible();
  await guest.close();
});
