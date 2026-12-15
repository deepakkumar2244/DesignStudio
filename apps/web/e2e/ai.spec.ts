import { expect, test } from "@playwright/test";

// Works with or without the Python AI service running: it only checks the framework UI.
test("AI Studio tab and AI models page", async ({ page }) => {
  await page.goto("/editor/new");
  await expect(page.locator('[data-engine-status="ready"]')).toBeVisible();
  await page.getByRole("tab", { name: "AI Tools" }).click();
  const panel = page.getByRole("tabpanel");
  for (const group of ["Remove", "Generate", "Enhance", "Select", "Text", "Design"]) {
    await expect(panel.getByRole("heading", { name: group, exact: true })).toBeVisible();
  }
  await expect(panel.getByText("Background Remover")).toBeVisible();
  await expect(panel.getByText(/AI service (online|offline)/)).toBeVisible();

  await page.goto("/settings/ai-models");
  await expect(page.getByRole("heading", { name: "AI models", exact: true })).toBeVisible();
  if (process.env.PW_DESKTOP_GUIDE === "1") {
    await expect(page.getByRole("heading", { name: "Install optional AI models", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Check installed models" })).toBeEnabled();
  }
  const lama = page.locator("li", { has: page.getByText("LaMa inpainting (OpenCV Zoo build, 2025jan)", { exact: true }) });
  await expect(lama.getByText("Apache-2.0")).toBeVisible();
  const selfie = page.locator("li", { has: page.getByText("MediaPipe selfie multiclass segmentation 256x256", { exact: true }) });
  await expect(selfie.getByText(/to confirm/)).toBeVisible();
  await expect(selfie.getByRole("button", { name: /Download/ })).toBeDisabled();
});

// Color select runs fully in the browser, so this works without the Python AI service.
test("Color Select cuts a region out to a new layer", async ({ page }) => {
  await page.goto("/editor/new");
  await expect(page.locator('[data-engine-status="ready"]')).toBeVisible();
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 200;
    c.height = 100;
    const g = c.getContext("2d")!;
    g.fillStyle = "#2563eb";
    g.fillRect(0, 0, 100, 100);
    g.fillStyle = "#f59e0b";
    g.fillRect(100, 0, 100, 100);
    return c.toDataURL("image/png").split(",")[1]!;
  });
  await page.getByRole("tab", { name: "Uploads" }).click();
  await page.getByTestId("image-input").setInputFiles({ name: "two.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await page.getByRole("tab", { name: "Layers" }).click();
  await page.getByRole("listbox", { name: "Layers" }).getByRole("option").first().click();
  await page.getByRole("tab", { name: "AI Tools" }).click();
  await page.getByRole("button", { name: /^Color Select/ }).click();
  const dialog = page.getByRole("dialog", { name: "Color Select" });
  const canvas = dialog.getByTestId("mask-canvas");
  const box = (await canvas.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.25, box.y + box.height * 0.5);
  await expect
    .poll(() =>
      canvas.evaluate((c: HTMLCanvasElement) => {
        const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 3; i < d.length; i += 4) if (d[i]! > 0) n++;
        return Math.round((n / (c.width * c.height)) * 100);
      }),
    )
    .toBe(50);
  await dialog.getByRole("button", { name: "Cut out selection" }).click();
  await expect(dialog.getByRole("slider", { name: "Compare before and after" })).toBeVisible();
  await dialog.getByRole("button", { name: "Add as new layer" }).click();
  await page.getByRole("tab", { name: "Layers" }).click();
  await expect(page.getByRole("listbox", { name: "Layers" }).getByRole("option")).toHaveCount(2);
});
