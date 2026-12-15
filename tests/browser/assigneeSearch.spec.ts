import { expect, test, type Page } from "@playwright/test";
import type {} from "./fixtures/exportAssets";

async function chooseSearchField(page: Page, name: string) {
  await page.getByRole("combobox", { name: "Search field", exact: true }).click();
  await page.getByRole("option", { name, exact: true }).click();
}

test("searches assignment names from the title bar and clears unmatched searches", async ({ page }) => {
  await page.goto("/tests/browser/fixtures/exportAssets.html?mode=search");
  for (const [field, device] of [["Assigned to Employee", "Device 1"], ["Assigned to Student", "Device 2"]]) {
    await chooseSearchField(page, field);
    const input = page.getByPlaceholder(`Search ${field}`, { exact: true });
    await input.fill("aLeX");
    await expect(page.getByText("Showing 1 Devices objects", { exact: false })).toBeVisible();
    await expect(page.getByText(device, { exact: true })).toBeVisible();
    const predicate = `("${field}" = "aLeX" OR "${field}".label LIKE "aLeX")`;
    await expect.poll(() => page.evaluate((clause) => window.exportFixture.counts.at(-1)?.includes(clause), predicate)).toBe(true);
    await input.fill("Nobody matches");
    await expect(page.getByText("No objects match", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: "Clear search", exact: true }).click();
    await expect(page.getByText("Showing 3 Devices objects", { exact: false })).toBeVisible();
  }
  await chooseSearchField(page, "Assigned to Student");
  await page.getByPlaceholder("Search Assigned to Student", { exact: true }).fill("STUDENT-1");
  await expect(page.getByText("Showing 1 Devices objects", { exact: false })).toBeVisible();
  await expect(page.getByText("Device 2", { exact: true })).toBeVisible();
});

test("all-fields assignee search drives pagination, counts, select-all and export", async ({ page }) => {
  await page.goto("/tests/browser/fixtures/exportAssets.html?mode=search");
  await page.getByPlaceholder("Search all fields", { exact: true }).fill("Alex");
  await expect(page.getByText("Showing 2 Devices objects", { exact: false })).toBeVisible();
  await expect(page.getByText("Device 1", { exact: true })).toBeVisible();
  await expect(page.getByText("Device 2", { exact: true })).toBeVisible();
  await expect(page.getByText("Device 3", { exact: true })).toHaveCount(0);
  const query = await page.evaluate(() => window.exportFixture.counts.at(-1)!);
  expect(query).toContain('"Assigned to Employee".label LIKE "Alex"');
  expect(query).toContain('"Assigned to Student".label LIKE "Alex"');
  await expect.poll(() => page.evaluate((where) => window.exportFixture.searches.some((s) => s.startAt === 1 && s.query === `${where} ORDER BY Key ASC`), query)).toBe(true);

  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("dialog", { name: "Export assets" }).getByRole("button", { name: "Export CSV", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.exportFixture.writes.length)).toBe(1);
  expect(await page.evaluate(() => window.exportFixture.searches.at(-1)?.query)).toBe(`${query} ORDER BY Key ASC`);
  const csv = await page.evaluate(() => window.exportFixture.writes[0].content);
  expect(csv).toContain("Device 1");
  expect(csv).toContain("Device 2");
  expect(csv).not.toContain("Device 3");

  await page.getByRole("checkbox", { name: "Select row", exact: true }).first().check();
  await page.getByRole("button", { name: "Select all 2 matching", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "Select row", exact: true }).nth(1)).toBeChecked();
  expect(await page.evaluate(() => window.exportFixture.searches.at(-1)?.query)).toBe(`${query} ORDER BY Key ASC`);
});

test("keeps live name matches when a deletion marker is configured", async ({ page }) => {
  await page.goto("/tests/browser/fixtures/exportAssets.html?mode=search&softDelete");
  await chooseSearchField(page, "Assigned to Employee");
  await page.getByPlaceholder("Search Assigned to Employee", { exact: true }).fill("Alex");
  await expect(page.getByText("Showing 1 Devices objects", { exact: false })).toBeVisible();
  await expect(page.getByText("Device 1", { exact: true })).toBeVisible();
  await expect(page.getByText("Deleted device", { exact: true })).toHaveCount(0);

  await chooseSearchField(page, "All fields");
  await expect(page.getByText("Showing 2 Devices objects", { exact: false })).toBeVisible();
  await expect(page.getByText("Device 2", { exact: true })).toBeVisible();
  const where = await page.evaluate(() => window.exportFixture.counts.at(-1)!);
  expect(where).toMatch(/^objectTypeId = 1 AND /);
  expect(where).toContain('"Assigned to Employee".label LIKE "Alex"');
  expect(where).toContain('"Assigned to Student".label LIKE "Alex"');
  expect(where).toContain('AND ("Asset Tag" IS EMPTY OR "Asset Tag" != "DELETE")');
  expect(where).not.toContain("objectTypeId !=");
  await expect.poll(() => page.evaluate((query) => window.exportFixture.searches.some((s) => s.startAt === 1 && s.query === `${query} ORDER BY Key ASC`), where)).toBe(true);

  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("dialog", { name: "Export assets" }).getByRole("button", { name: "Export CSV", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.exportFixture.writes.length)).toBe(1);
  expect(await page.evaluate(() => window.exportFixture.searches.at(-1)?.query)).toBe(`${where} ORDER BY Key ASC`);
  const csv = await page.evaluate(() => window.exportFixture.writes[0].content);
  expect(csv).toContain("Device 1");
  expect(csv).toContain("Device 2");
  expect(csv).not.toContain("DEV-4");
});
