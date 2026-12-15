import { expect, test } from "@playwright/test";

test("local Python outpainting returns an expanded layer without replacing the original", async ({ page }) => {
  test.skip(process.env.PW_REAL_AI !== "1", "Requires the running local Python service");
  await page.goto("/editor/new");
  await expect(page.locator('[data-engine-status="ready"]')).toBeVisible();
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 200;
    c.height = 120;
    const ctx = c.getContext("2d");
    if (!ctx) throw new Error("Canvas is unavailable");
    ctx.fillStyle = "#568ab7";
    ctx.fillRect(0, 0, 200, 120);
    ctx.fillStyle = "#184e52";
    ctx.fillRect(45, 75, 100, 45);
    return c.toDataURL("image/png").split(",")[1] ?? "";
  });
  await page.getByRole("tab", { name: "Uploads" }).click();
  await page.getByTestId("image-input").setInputFiles({ name: "fixture.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await page.getByRole("tab", { name: "Layers" }).click();
  const layers = page.getByRole("listbox", { name: "Layers" }).getByRole("option");
  await expect(layers).toHaveCount(1);
  await layers.first().click();

  await page.getByRole("tab", { name: "AI Tools" }).click();
  await expect(page.getByText("AI service online", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^Expand Image/ }).click();
  const dialog = page.getByRole("dialog", { name: "Expand Image" });
  await dialog.getByRole("radio", { name: "Fast", exact: true }).click();
  await dialog.getByRole("button", { name: "Run", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Add as new layer" })).toBeEnabled({ timeout: 45_000 });
  await dialog.getByRole("button", { name: "Add as new layer" }).click();
  await page.getByRole("tab", { name: "Layers" }).click();
  await expect(layers).toHaveCount(2);
});
