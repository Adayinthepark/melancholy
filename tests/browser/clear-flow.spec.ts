import { expect, test } from "@playwright/test";

const WORKSPACE_KEY = "test-workspace-key-at-least-32-characters-long";

test("Clear list capture, aggressive auto-drive, approval flow, resources pool, and mobile layout", async ({
  page,
}) => {
  await page.goto("/");

  // Sign in with workspace key
  await page.getByRole("textbox", { name: "Workspace key" }).fill(WORKSPACE_KEY);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Capture an idea")).toBeVisible();

  // Capture first idea under default aggressive auto-drive
  const ideaTitle = `Ship billing tracker ${Date.now()}`;
  await page.getByLabel("Capture an idea").fill(ideaTitle);
  await page.getByLabel("Capture an idea").press("Enter");

  // Aggressive auto-drive runs lightweight Pi pass and surfaces into Needs you
  const needsSection = page.getByRole("region", { name: "Needs you" });
  await expect(needsSection.getByText(ideaTitle)).toBeVisible({ timeout: 15_000 });

  // Open project detail, verify brief, action dots dialog, and resolve decision
  await needsSection.getByText(ideaTitle).click();
  await expect(page.getByRole("heading", { name: ideaTitle })).toBeVisible();
  await expect(page.getByText("Living Brief")).toBeVisible();

  // Open compact 8px action dots dialog
  await page.locator(".action-dots-btn").first().click();
  await expect(page.getByRole("dialog", { name: "Action details" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Answer pending question (also verify approval card is not squished by flex scroll)
  const answerBtn = page.getByRole("button", { name: "Refine plan & research" });
  await expect(answerBtn).toBeVisible();
  const cardBox = await page.locator('[data-slot="card"]', { hasText: "Decision needed" }).boundingBox();
  expect(cardBox?.height ?? 0).toBeGreaterThan(100);
  await answerBtn.click();
  await expect(page.getByText(/Answered by Owner/)).toBeVisible();

  // Return to Clear list and check Resources pool
  await page.getByRole("button", { name: "Back to list" }).click();
  await page.getByRole("button", { name: "Open AI resources" }).click();
  await expect(page.getByRole("heading", { name: "AI Resources" })).toBeVisible();

  // Built-in server is listed and renameable
  await expect(page.getByText("Built-in", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Rename Server" }).click();
  await page.getByLabel("Rename machine").fill("Tokyo");
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(page.getByText("Tokyo", { exact: true })).toBeVisible();

  // Register a machine and verify one-time token command appears
  await page.getByPlaceholder("Machine name (e.g. Mac Studio)").fill("Mac Studio");
  await page.getByRole("button", { name: "Add machine" }).click();
  await expect(page.getByText(/MELANCHOLY_RUNNER_TOKEN="mlr_/)).toBeVisible();

  // Switch default Auto-Drive policy to conservative via shadcn Select
  await page.getByRole("combobox", { name: "Default auto-drive behavior" }).click();
  await page.getByRole("option", { name: /Conservative/ }).click();
  await page.getByRole("button", { name: "Save policy" }).click();
  await expect(page.getByText("Auto-drive policy updated.")).toBeVisible();

  // Go back and verify conservative mode places new idea into Ideas & Paused
  await page.getByRole("button", { name: "Back to list" }).click();
  const conservativeTitle = `Quiet backlog idea ${Date.now()}`;
  await page.getByLabel("Capture an idea").fill(conservativeTitle);
  await page.getByLabel("Capture an idea").press("Enter");
  await expect(
    page.getByRole("region", { name: "Ideas and paused" }).getByText(conservativeTitle),
  ).toBeVisible();

  // Phone viewport check: zero horizontal overflow
  await page.setViewportSize({ width: 390, height: 844 });
  const fitsWidth = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );
  expect(fitsWidth).toBe(true);
});
