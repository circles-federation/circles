import { expect, test, type Page } from "@playwright/test";
import { fillField, pageFor } from "./helpers";

// each the only member of their co-op, and used by no other test
const ESPERANZA = "1hh8c8h@duck.com";
const MARISOL = "df5rzwg@duck.com";

// from Home's Needs you to the circle's Roles page, where it's chosen; a circle
// of one decides it at once
async function chooseDelegate(page: Page, member: number) {
  await page.goto("/home");
  await page.getByRole("link", { name: /Choose a delegate/ }).click();
  const select = page.getByLabel("Member for Delegate");
  await select.selectOption(String(member));
  const saved = page.waitForResponse((r) => r.request().method() === "POST");
  await page.getByRole("button", { name: "Propose changes" }).click();
  await saved;
}

test("two co-ops form a federation, then each chooses its delegate", async ({ browser }) => {
  const { page } = await pageFor(browser, ESPERANZA);
  await page.goto("/circles/sol-power/manage");
  await page.getByRole("link", { name: /Federate/ }).click();
  await fillField(page.getByLabel("Name"), "Providence Co-op Alliance");

  await page.getByRole("button", { name: "Add circle" }).click();
  const explorer = page.getByRole("dialog");
  await fillField(explorer.getByPlaceholder("Search all circles"), "Four Buds");
  await explorer.getByRole("button", { name: /Four Buds/ }).click();
  await explorer.getByRole("button", { name: "Done" }).click();

  await page.getByRole("button", { name: "Propose federation" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Propose federation" }).click();
  await page.waitForURL(/\/proposals\/[^/]+$/);
  const proposalUrl = page.url();

  const { context, page: marisol } = await pageFor(browser, MARISOL);
  await marisol.goto(proposalUrl);
  await marisol.getByRole("button", { name: "Like this" }).click();
  await marisol.getByRole("button", { name: "Confirm" }).click();
  await expect(marisol.getByRole("status").getByText("Passed", { exact: true })).toBeVisible();

  // it holds both co-ops, and waits for their delegates
  await marisol.getByRole("button", { name: "Go to Providence Co-op Alliance" }).click();
  await marisol.waitForURL(/\/circles\/providence-co-op-alliance/);
  await expect(marisol.getByText("Waiting for delegates")).toBeVisible();
  await expect(marisol.getByText("Sol Power Solar").first()).toBeVisible();
  await expect(marisol.getByText("Four Buds Floral Studio").first()).toBeVisible();

  await chooseDelegate(marisol, 24);
  await chooseDelegate(page, 22);

  await expect(async () => {
    await marisol.goto("/circles/providence-co-op-alliance/members");
    await expect(marisol.getByText("Esperanza").first()).toBeVisible({ timeout: 1000 });
    await expect(marisol.getByText("Marisol").first()).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(marisol.getByText("Waiting for delegates")).toHaveCount(0);
  await context.close();
});
