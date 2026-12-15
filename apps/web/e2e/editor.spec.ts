import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

/** Reads width/height and DPI from PNG bytes. */
function pngInfo(bytes: Buffer): { width: number; height: number; dpi: number | null } {
  const u32 = (o: number) => bytes.readUInt32BE(o);
  let dpi: number | null = null;
  let offset = 8;
  while (offset < bytes.length) {
    const length = u32(offset);
    if (bytes.toString("latin1", offset + 4, offset + 8) === "pHYs") dpi = Math.round(u32(offset + 8) * 0.0254);
    offset += 12 + length;
  }
  return { width: u32(16), height: u32(20), dpi };
}

test("open editor → add text → add shape → apply filter → export PNG", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  await page.goto("/editor/new");
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await expect(page.locator('[data-engine-status="ready"]')).toBeVisible();

  // Add text and type on it in the Properties panel.
  await page.getByRole("tab", { name: "Text" }).click();
  await page.getByRole("button", { name: "Add a heading" }).click();
  await page.getByLabel("Content", { exact: true }).fill("Smoke test");
  await expect(page.getByTestId("selection-summary")).toHaveText("Heading");

  // Add a shape.
  await page.getByRole("tab", { name: "Elements" }).click();
  await page.getByRole("button", { name: "Star", exact: true }).click();
  await expect(page.getByTestId("selection-summary")).toHaveText("Star 1");

  // Add an image (generated in the page) and apply a filter preset.
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 400;
    c.height = 300;
    const ctx = c.getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    ctx.fillStyle = "#ef4444";
    ctx.fillRect(0, 0, 400, 300);
    return c.toDataURL("image/png").split(",")[1] ?? "";
  });
  await page.getByRole("tab", { name: "Uploads" }).click();
  await page.getByTestId("image-input").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await expect(page.getByTestId("selection-summary")).toHaveText("photo");
  await page.getByRole("tab", { name: "Filters" }).click();
  await page.getByRole("radio", { name: "Mono", exact: true }).click();
  await expect(page.getByRole("radio", { name: "Mono", exact: true })).toHaveAttribute("aria-checked", "true");

  // Pro photo tools: auto enhance, then an art style and a vignette (all undoable settings).
  await page.getByRole("button", { name: "Auto enhance" }).click();
  await expect(page.getByRole("button", { name: "Auto enhance" })).toBeEnabled();
  await page.getByRole("tab", { name: "Effects" }).click();
  await page.locator("summary", { hasText: "Art styles" }).click();
  await page.getByRole("radio", { name: "Oil paint" }).click();
  await expect(page.getByRole("radio", { name: "Oil paint" })).toHaveAttribute("aria-checked", "true");
  await page.locator("summary", { hasText: "Vignette" }).click();
  await page.getByLabel("Vignette", { exact: true }).fill("-60");
  await page.keyboard.press("Control+z");
  await expect(page.getByLabel("Vignette", { exact: true })).toHaveValue("0");

  // Layers exist in the layers panel, top first.
  await page.getByRole("tab", { name: "Layers" }).click();
  await expect(page.getByRole("listbox", { name: "Layers" }).getByRole("option")).toHaveText(["photo", "Star 1", "Heading"]);

  // Export a 2× PNG at 300 DPI.
  await page.getByRole("button", { name: "Export" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: "2×" }).click();
  await dialog.getByRole("radio", { name: "300 (print)" }).click();
  await expect(dialog.getByTestId("export-estimate")).toHaveText(/B$/);
  const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Download PNG" }).click()]);
  expect(download.suggestedFilename()).toBe("Untitled-design.png");
  const bytes = readFileSync(await download.path());
  expect(pngInfo(bytes)).toEqual({ width: 2160, height: 2160, dpi: 300 });

  // The design was saved in this browser and comes back after a reload.
  await expect(page.getByTestId("save-status")).toHaveText(/Saved/);
  await page.reload();
  await expect(page.locator('[data-engine-status="ready"]')).toBeVisible();
  await page.getByRole("tab", { name: "Layers" }).click();
  await expect(page.getByRole("listbox", { name: "Layers" }).getByRole("option")).toHaveText(["photo", "Star 1", "Heading"]);

  expect(errors).toEqual([]);
});
