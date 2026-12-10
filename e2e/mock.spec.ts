import { expect, test, type Page } from '@playwright/test';
import { PROGRESS_KEY, seedEverythingPlan } from './helpers.ts';

test.beforeEach(async ({ page }) => {
  await seedEverythingPlan(page);
});

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('Failed to load resource')) errors.push(message.text());
  });
  return errors;
}

async function startBackendRound(page: Page): Promise<void> {
  await page.goto('/#mock');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Practice a friendly mock interview');
  await page.getByRole('radio', { name: /^Backend/ }).check();
  await page.getByRole('button', { name: /^Start with 8 questions/ }).click();
  await expect(page.getByText('Question 1 of 8')).toBeVisible();
}

test('a gentle round: pick a role, answer out loud, rate yourself, see encouraging results, keep them', async ({ page }) => {
  const errors = collectErrors(page);
  await startBackendRound(page);

  // The question is shown without its answer or hint, and the timer is a guide, not a rule.
  await expect(page.locator('.mock-question .callout-prompt')).toBeVisible();
  await expect(page.locator('.answer-reveal')).toHaveCount(0);
  await expect(page.locator('.mock-timer-note')).toHaveText('Take your time');
  await expect(page.locator('.mock-timer-clock')).toContainText('of about');

  // Pausing stops the clock and says so kindly; hiding it keeps the rest working.
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.locator('.mock-timer-note')).toHaveText('Paused. Take as long as you like');
  await page.getByRole('button', { name: 'Resume' }).click();
  await page.getByRole('button', { name: 'Hide timer' }).click();
  await expect(page.locator('.mock-timer-clock')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show timer' }).click();

  // Reveal the model answer, then say how it felt. That moves on to question 2.
  await page.getByRole('button', { name: /I am ready, show the answer/ }).click();
  await expect(page.locator('.answer-reveal')).toBeVisible();
  await expect(page.getByRole('group', { name: 'How did that feel?' })).toBeVisible();
  await page.getByRole('button', { name: 'Nailed it' }).click();
  await expect(page.getByText('Question 2 of 8')).toBeVisible();

  // Skipping is fine and is simply not counted. Then one more answer.
  await page.getByRole('button', { name: 'Skip this one' }).click();
  await expect(page.getByText('Question 3 of 8')).toBeVisible();
  await page.getByRole('button', { name: /I am ready, show the answer/ }).click();
  await page.getByRole('button', { name: 'Getting there' }).click();
  await expect(page.getByText('Question 4 of 8')).toBeVisible();

  // Wrap up whenever you like: what you answered is kept, with kind wording.
  await page.getByRole('button', { name: 'Wrap up here' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/round|start|easier/i);
  await expect(page.locator('.mock-tally li[data-feeling="solid"]')).toContainText('1 Nailed it');
  await expect(page.locator('.mock-tally li[data-feeling="getting-there"]')).toContainText('1 Getting there');
  await expect(page.locator('.mock-items li')).toHaveCount(2);
  await expect(page.locator('.mock-results')).not.toContainText(/fail|wrong|poor|bad score/i);

  // The result is saved in the progress document, and shows up as history after leaving.
  await page.getByRole('button', { name: 'Back to start' }).click();
  await expect(page.getByRole('heading', { name: 'Your earlier rounds' })).toBeVisible();
  await expect(page.locator('.mock-history-list li')).toHaveCount(1);
  await expect(page.locator('.mock-history-list li').first()).toContainText('Felt solid on 1 of 2');
  const stored = await page.evaluate((key) => JSON.parse(window.localStorage.getItem(key) ?? '{}'), PROGRESS_KEY);
  expect(Object.keys(stored.mocks)).toHaveLength(1);

  await page.reload();
  await expect(page.locator('.mock-history-list li')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('closing the tab mid-round resumes where you were, with the clock paused', async ({ page }) => {
  await startBackendRound(page);
  await page.getByRole('button', { name: /I am ready, show the answer/ }).click();
  await page.getByRole('button', { name: 'Nailed it' }).click();
  await expect(page.getByText('Question 2 of 8')).toBeVisible();

  await page.reload();
  await expect(page.getByText('Question 2 of 8')).toBeVisible();
  await expect(page.locator('.mock-timer-note')).toHaveText('Paused. Take as long as you like');
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect(page.locator('.mock-timer-note')).toHaveText('Take your time');
});

test('ending before answering anything saves nothing and says so kindly', async ({ page }) => {
  await startBackendRound(page);
  await page.getByRole('button', { name: 'End the interview' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('No worries, nothing was saved');
  await page.getByRole('button', { name: 'Back to start' }).click();
  await expect(page.getByRole('heading', { name: 'Your earlier rounds' })).toHaveCount(0);
});

test('without the server, written feedback is explained rather than hidden', async ({ page }) => {
  await page.goto('/#mock');
  const writeIt = page.getByRole('radio', { name: /^Write it down/ });
  await expect(writeIt).toBeDisabled();
  await expect(page.locator('.mock-choice', { hasText: 'Write it down' })).toContainText('online version');
  await expect(page.getByRole('radio', { name: /^Say it out loud/ })).toBeChecked();
});

test('the mock interview is reachable from the sidebar', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'mobile', 'the sidebar is a drawer on phones');
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Mock interview' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Practice a friendly mock interview');
});
