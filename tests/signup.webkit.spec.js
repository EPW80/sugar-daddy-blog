import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

const email = 'webkit@example.com';
const dialog = (page) => page.getByRole('dialog');
const trigger = (page) =>
  page.locator('.sd-announce').getByRole('link', { name: 'Inner Circle newsletter' });

async function visit(page, path = '/?sd_popup=0&sd_intro=0') {
  await page.goto(path);
  await page.evaluate(() => window.SDSignup.init({ demo: true }));
}

test('mobile modal opens from the announcement link and returns focus on Escape', async ({
  page,
}) => {
  await visit(page);
  await trigger(page).tap();
  await expect(dialog(page)).toBeVisible();
  await expect(page.getByLabel('Email address')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  await expect(trigger(page)).toBeFocused();
});

test('mobile validation and demo success stay in the bottom sheet', async ({ page }) => {
  await visit(page);
  await trigger(page).tap();
  await page.getByRole('button', { name: 'Request entry', exact: true }).tap();
  await expect(page.getByRole('alert')).toHaveText('Enter your email address to join.');
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Request entry', exact: true }).tap();
  await expect(page.getByRole('heading', { name: 'Demo complete' })).toBeFocused();
  expect(await page.evaluate(() => localStorage.getItem('sd_signup_v1'))).toBeNull();
});

test('the standalone form completes on mobile WebKit', async ({ page }) => {
  await page.goto('/inner-circle/');
  await page.evaluate(() => window.SDSignup.init({ demo: true }));
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Request entry', exact: true }).tap();
  await expect(page.getByRole('heading', { name: 'Demo complete' })).toBeFocused();
  await expect(page.locator('[inert]')).toHaveCount(0);
});

test('an unconfigured build disables the form without a misleading success', async ({ page }) => {
  await page.goto('/inner-circle/');
  await expect(page.getByRole('status')).toHaveText('Sign-up coming soon');
  await expect(page.getByLabel('Email address')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Request entry', exact: true })).toBeDisabled();
});
