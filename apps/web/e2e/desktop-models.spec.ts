import { expect, test } from "@playwright/test";

test.skip(process.env.PW_INSTALLED_MODEL_TEST !== "1", "Requires the installed Windows package with an empty model directory");

test("Windows models download inside the editor, then run locally", async ({ page, context, request, baseURL }) => {
  const configuredApi = "http://127.0.0.1:18419";
  const api = process.env.PW_INSTALLED_API ?? configuredApi;
  const origin = new URL(baseURL!).origin;
  // The browser must only talk to the local services. Use alternate ports on a PC
  // where the normal DesignStudio release is open so we leave that session alone.
  await context.route(/^https?:\/\//, async (route) => {
    const url = route.request().url();
    if (url.startsWith(configuredApi + "/") && api !== configuredApi) {
      const upstream = await route.fetch({ url: api + url.slice(configuredApi.length) });
      return route.fulfill({ response: upstream });
    }
    return url.startsWith(origin + "/") || url.startsWith(api + "/") ? route.continue() : route.abort();
  });
  const create = (id: string, source?: string) => request.post(api + "/desktop/models/" + id, { headers: source ? { origin: source } : {} });
  expect((await create("u2netp", "https://example.invalid")).status()).toBe(403);
  expect((await create("u2netp")).status()).toBe(403);
  expect((await create("mediapipe-selfie-multiclass", origin)).status()).toBe(404);

  await page.goto("/editor/new");
  await expect(page.locator('[data-engine-status="ready"]')).toBeVisible();
  await page.getByRole("tab", { name: "AI Tools" }).click();
  await page.getByRole("button", { name: "AI models on this device" }).click();
  const dialog = page.getByRole("dialog", { name: "AI models on this device" });
  await expect(dialog).toBeVisible();
  expect(context.pages()).toHaveLength(1);
  expect(new URL(page.url()).pathname).toBe("/editor/new");
  const cutout = dialog.getByRole("listitem").filter({ hasText: "Subject Cutout" });
  await cutout.getByRole("button", { name: "Download Subject Cutout" }).click();
  await dialog.getByRole("button", { name: "Close AI models" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "AI models on this device" }).click();
  await expect(cutout.getByText("Ready offline")).toBeVisible({ timeout: 60_000 });
  const face = dialog.getByRole("listitem").filter({ hasText: "Face Detection" });
  await face.getByRole("button", { name: "Download Face Detection" }).click();
  await expect(face.getByText("Ready offline")).toBeVisible({ timeout: 60_000 });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await page.goto("/settings/ai-models");
  await expect(page.getByText("Ready offline")).toHaveCount(2);
  const created = await page.evaluate(async (endpoint) => {
    const picture = document.createElement("canvas");
    picture.width = 96;
    picture.height = 96;
    const ctx = picture.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 96, 96);
    ctx.fillStyle = "#2099ce";
    ctx.fillRect(26, 16, 42, 66);
    const blob = await new Promise<Blob>((resolve) => picture.toBlob((value) => resolve(value!)));
    const form = new FormData();
    form.append("task", "select-subject");
    form.append("tier", "fast");
    form.append("image", blob, "subject.png");
    const res = await fetch(endpoint + "/ai/jobs", { method: "POST", body: form });
    return { code: res.status, job: await res.json() };
  }, api);
  expect(created.code, JSON.stringify(created.job)).toBe(202);
  await expect.poll(async () => (await (await request.get(api + "/ai/jobs/" + created.job.id)).json()).status, { timeout: 45_000 }).toBe("succeeded");
  const result = await request.get(api + "/ai/jobs/" + created.job.id + "/result");
  expect(result.ok()).toBeTruthy();
  expect(result.headers()["content-type"]).toContain("image/png");
});
