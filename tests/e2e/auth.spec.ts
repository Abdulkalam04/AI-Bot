import { test, expect } from "@playwright/test";
import { openSettings, waitForHome } from "./helpers";

test.describe("sign-in page and guest mode", () => {
  test("signed-out visitors are sent to /signin, which offers guest mode only", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/signin$/);
    await expect(page.getByRole("heading", { name: "Welcome to Puddle" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue as guest" })).toBeVisible();
    // Google OAuth isn't configured for the test server, so its button must not be offered.
    await expect(page.getByRole("button", { name: "Sign in with Google" })).toHaveCount(0);
    await expect(page.getByText("Guest mode is on for local testing")).toBeVisible();
  });

  test("guest sign-in lands on home; signing out returns to /signin", async ({ page }) => {
    await page.goto("/signin");
    await page.getByRole("button", { name: "Continue as guest" }).click();
    await expect(page).toHaveURL(/\/$/);
    await waitForHome(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Good (morning|afternoon|evening)\./);

    // A signed-in visitor is bounced away from /signin.
    await page.goto("/signin");
    await expect(page).toHaveURL(/\/$/);
    await waitForHome(page);

    await openSettings(page);
    await expect(page.getByRole("dialog", { name: "Settings" }).getByText("Guest", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/signin/);
  });

  test("/api/chat refuses requests without a session", async ({ request }) => {
    const res = await request.post("/api/chat", { data: { messages: [{ role: "user", text: "hi" }] } });
    expect(res.status()).toBe(401);
    expect((await res.json()).error).toMatch(/sign in/i);
  });
});
