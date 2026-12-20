import { expect, type Page } from '@playwright/test';

export async function reviewAudit(page: Page) {
  await page.getByRole('button', { name: 'Independent audit', exact: true }).click();
  await expect(page.locator('.audit-summary')).toContainText('PDF amounts, dates', { timeout: 30000 });
  const reviews = page.locator('.audit-finding.review');
  for (let i = 0; i < await reviews.count(); i++) {
    const card = reviews.nth(i);
    await card.getByLabel('Reviewer', { exact: true }).fill('Test human reviewer');
    await card.getByLabel('Evidence and conclusion (at least 20 characters)').fill('Compared all fictional W-2 and brokerage statements, supplemental basis records, and the complete test document inventory. No other tax situations apply to this fixture.');
    await card.getByRole('button', { name: 'Record review', exact: true }).click();
    await expect(card.getByText('Human review recorded', { exact: true })).toBeVisible();
  }
  await expect(page.getByRole('heading', { name: 'Ready for your final draft approval' })).toBeVisible();
}
