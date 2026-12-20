// @ts-check
const { test, expect } = require('@playwright/test');
const { mockApi } = require('./support');

// Whole journeys in a real browser against the built app (the API is faked, see support.js): a visitor signs in and reaches the dashboard,
// a wrong password keeps them on the form with the server's message, and a signed-in person who signs out is sent to the sign-in page.
test.describe('journeys', () => {
  test('a visitor signs in with the form and lands on their dashboard', async ({ page }) => {
    // Everything answers as the signed-in seeker (so no dashboard request gets a 401 that would send the page back to /login), except that
    // there is no session until the login call succeeds.
    await mockApi(page, 'seeker');
    let signedIn = false;
    await page.route('**/api/v1/auth/refresh', (route) =>
      signedIn
        ? route.fallback()
        : route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'UNAUTHENTICATED', message: 'No session' }) })
    );
    await page.route('**/api/v1/auth/login', (route) => {
      signedIn = true;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ accessToken: 'test-token', user: { id: 'u1', name: 'Sam Seeker', email: 'sam@example.test' } }),
      });
    });
    await page.goto('/login');
    await page.getByLabel('Email').fill('sam@example.test');
    await page.getByLabel('Password').fill('a-long-password');
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page).toHaveURL(/\/app\/dashboard/);
    await expect(page.getByRole('heading', { name: /welcome back, sam/i })).toBeVisible();
  });

  test('a wrong password shows the server message and stays on the form', async ({ page }) => {
    await mockApi(page, null);
    await page.route('**/api/v1/auth/login', (route) =>
      route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' }),
      })
    );
    await page.goto('/login');
    await page.getByLabel('Email').fill('sam@example.test');
    await page.getByLabel('Password').fill('wrong-password-1');
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText('Invalid email or password')).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test('an empty form is checked in the page before anything is sent', async ({ page }) => {
    await mockApi(page, null);
    let sent = false;
    await page.route('**/api/v1/auth/login', (route) => {
      sent = true;
      return route.abort();
    });
    await page.goto('/login');
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText(/required|valid|enter/i).first()).toBeVisible();
    expect(sent).toBe(false);
  });

  test('a signed-in person who logs out through the account menu is sent to sign in', async ({ page }) => {
    await mockApi(page, 'seeker');
    await page.route('**/api/v1/auth/logout', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }));
    await page.goto('/app/dashboard');
    await page.getByRole('button', { name: /account|sam seeker/i }).first().click();
    await page.getByRole('menuitem', { name: /log ?out|sign out/i }).click();
    await expect(page).toHaveURL(/\/(login)?$/);
  });
});
