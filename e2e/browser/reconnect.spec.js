// @ts-check
const { test, expect } = require("@playwright/test");
const { mockApi } = require("./support");

// A reload, or a new tab, asks the server whether the session is still there. Only a 401 means it is not. A 429, a 503 or no answer at all
// must not show a signed-in person the sign-in page: the page says it is reconnecting, offers a retry, and the browser keeps remembering
// that the person was signed in. Run in a real browser against the production build.
/** @param {import('@playwright/test').Page} page @param {{ first: (route: import('@playwright/test').Route) => Promise<void> }} answers */
async function refreshAnswers(page, answers) {
  let calls = 0;
  await page.route("**/api/v1/auth/refresh", async (route) => {
    calls += 1;
    if (calls === 1) return answers.first(route);
    return route.fallback(); // later calls: the mocked API says the session is fine
  });
  return () => calls;
}

const asJson =
  (
    /** @type {number} */ status,
    /** @type {Record<string, string>} */ headers = {},
  ) =>
  (/** @type {import('@playwright/test').Route} */ route) =>
    route.fulfill({
      status,
      headers,
      contentType: "application/json",
      body: JSON.stringify({ code: "X", message: "not now" }),
    });

test.describe("the start-up refresh", () => {
  for (const [
    name,
    first,
  ] of /** @type {[string, (r: import('@playwright/test').Route) => Promise<void>][]} */ ([
    ["429 with Retry-After", asJson(429, { "retry-after": "30" })],
    ["503 busy", asJson(503, { "retry-after": "3" })],
    [
      "no answer at all (offline)",
      (route) => route.abort("internetdisconnected"),
    ],
  ])) {
    test(`${name}: reconnecting, not signed out; Try again brings the page back`, async ({
      page,
    }) => {
      await mockApi(page, "recruiter");
      await refreshAnswers(page, { first });
      await page.goto("/app/dashboard");

      await expect(page.getByText("Reconnecting…")).toBeVisible();
      await expect(page).toHaveURL(/\/app\/dashboard$/); // the sign-in page was not shown
      expect(
        await page.evaluate(() => localStorage.getItem("sessionHint")),
      ).toBe("1");

      await page.getByRole("button", { name: "Try again" }).click();
      await expect(
        page.getByRole("link", { name: "Jobs", exact: true }).first(),
      ).toBeVisible();
      await expect(page.getByText("Reconnecting…")).toHaveCount(0);
    });
  }

  test("503: the page comes back by itself, without a click, when the server answers again", async ({
    page,
  }) => {
    await mockApi(page, "recruiter");
    const calls = await refreshAnswers(page, {
      first: asJson(503, { "retry-after": "1" }),
    });
    await page.goto("/app/dashboard");
    // the page's own retry (first wait 2 s) is what brings it back: nothing is clicked
    await expect(
      page.getByRole("link", { name: "Jobs", exact: true }).first(),
    ).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Reconnecting…")).toHaveCount(0);
    expect(calls()).toBeGreaterThanOrEqual(2);
  });

  test("401: the sign-in page, and the browser forgets the session", async ({
    page,
  }) => {
    await mockApi(page, "recruiter");
    await refreshAnswers(page, { first: asJson(401) });
    await page.goto("/app/dashboard");
    await expect(page).toHaveURL(/\/login/);
    expect(
      await page.evaluate(() => localStorage.getItem("sessionHint")),
    ).toBeNull();
  });
});
