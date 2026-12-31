// @ts-check
import { test, expect } from '@playwright/test';
import { openOverview } from './orgOverviewMock.js';

async function open(page, language) {
  const requests = await openOverview(page, { language });
  const rows = page.locator('#country-table tbody tr');
  await expect(rows).toHaveCount(3);
  const cells = () => rows.evaluateAll((list) => list.map((tr) => [...tr.cells].map((td) => td.innerText.replace(/\s+/g, ' ').trim())));
  return { requests, rows, cells, table: page.locator('#country-table'), chips: page.getByRole('region', { name: 'Filters' }) };
}

const KUWAIT = ['KW Kuwait', '210', '0%', '3', '15', '83.3%'];
const AVENUES = ['Avenues', '210', '0%', '2', '15', '83.3%'];
const MARINA = ['Marina', '0', '—', '1', '—', '0%'];
const INDIA = ['IN India', '35', '0%', '1', '5', '13.9%'];
const BAHRAIN = ['BH Bahrain', '7', '0%', '1', '1', '2.8%'];

test('the arrow expands and collapses locations without filtering or requesting anything', async ({ page }) => {
  const { requests, rows, cells, table } = await open(page);
  expect(await cells()).toEqual([KUWAIT, INDIA, BAHRAIN]);
  const before = requests.length;
  await table.getByRole('button', { name: 'Expand Kuwait' }).click();
  // The country keeps its own total: its locations add up to it and are not added again.
  expect(await cells()).toEqual([KUWAIT, AVENUES, MARINA, INDIA, BAHRAIN]);
  // Nothing to expand to when no store has a location.
  await expect(table.getByRole('button', { name: 'Expand Bahrain' })).toHaveCount(0);
  await table.getByRole('button', { name: 'Collapse Kuwait' }).click();
  await expect(rows).toHaveCount(3);
  expect(requests.length).toBe(before);
});

test('sorting orders countries, and locations inside their country', async ({ page }) => {
  const { cells, table } = await open(page);
  await table.getByRole('button', { name: 'Expand Kuwait' }).click();
  await table.getByRole('button', { name: 'Visitors', exact: true }).click();
  expect((await cells()).map((c) => c[0])).toEqual(['BH Bahrain', 'IN India', 'KW Kuwait', 'Marina', 'Avenues']);
});

test('selecting a country or location filters the dashboard', async ({ page }) => {
  const { requests, rows, cells, table, chips } = await open(page);
  const before = requests.length;
  const footfall = page.getByRole('button', { name: /footfall/i }).first();
  await expect(footfall).toContainText('252');

  await table.getByRole('button', { name: 'Kuwait', exact: true }).click();
  await expect(rows).toHaveCount(3);
  expect((await cells()).map((c) => c[0])).toEqual(['KW Kuwait', 'Avenues', 'Marina']);
  await expect(chips).toContainText('Country: Kuwait');
  await expect(footfall).toContainText('210');

  // Again: back to every country, collapsed.
  await table.getByRole('button', { name: 'Kuwait', exact: true }).click();
  expect((await cells()).map((c) => c[0])).toEqual(['KW Kuwait', 'IN India', 'BH Bahrain']);

  await table.getByRole('button', { name: 'Expand India' }).click();
  await table.getByRole('button', { name: 'Pune' }).click();
  await expect(chips).toContainText('Location: Pune');
  await expect(footfall).toContainText('35');
  expect((await cells()).map((c) => c[0])).toEqual(['IN India', 'Pune']);
  expect(requests.length).toBe(before);
});

test('works in Arabic, right to left, on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  const { rows, table } = await open(page, 'ar');
  await table.getByRole('button', { name: 'توسيع الكويت' }).click();
  await expect(rows).toHaveCount(5);
  const right = (row) => rows.nth(row).locator('bdi').first().evaluate((el) => el.closest('button').parentElement.getBoundingClientRect().right);
  expect(await right(1)).toBeLessThan(await right(0)); // indented from the right
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('every country can be ticked in Choose scope, including the last one', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Choose scope' }).click();
  const box = (name) => page.getByRole('checkbox', { name: `Country: ${name}` });
  for (const name of ['Kuwait', 'India', 'Bahrain']) {
    await box(name).click();
    await expect(box(name)).toBeChecked();
  }
  await expect(box('Kuwait')).toBeChecked();
  await expect(page.getByText('Total organization footfall')).toBeVisible();
  await box('India').click();
  await expect(box('India')).not.toBeChecked();
  await expect(box('Kuwait')).toBeChecked();
});
