// @ts-check
import { test, expect } from '@playwright/test';
import { openOverview } from './orgOverviewMock.js';

async function open(page, options) {
  const requests = await openOverview(page, options);
  const section = page.locator('#gender-analytics');
  const rows = section.locator('tbody tr');
  await expect(rows).toHaveCount(3);
  await expect(section.locator('li')).toHaveCount(3);
  const cells = () => rows.evaluateAll((list) => list.map((tr) => [...tr.cells].map((td) => td.innerText.replace(/\s+/g, ' ').trim())));
  const pies = () => section.locator('li').evaluateAll((list) => list.map((li) => [li.querySelector('button').innerText, li.querySelector('[role=img]')?.getAttribute('aria-label') ?? li.innerText.split('\n')[0]]));
  return { requests, section, rows, cells, pies, table: section.locator('table') };
}

test('starts with a pie per country and expands to locations and stores', async ({ page }) => {
  const { requests, section, rows, cells, pies, table } = await open(page);
  expect(await pies()).toEqual([
    ['Kuwait', 'Male: 63 (30%), Female: 147 (70%)'], ['India', 'Male: 35 (100%), Female: 0 (0%)'], ['Bahrain', 'Male: 0 (0%), Female: 7 (100%)'],
  ]);
  await expect(section.locator('li').first().locator('svg text')).toHaveText(['30%', '70%']);
  const before = requests.length;
  await table.getByRole('button', { name: 'Expand Kuwait' }).click();
  await table.getByRole('button', { name: 'Expand Avenues' }).click();
  expect(await cells()).toEqual([
    ['KW Kuwait', '63 30%', '147 70%', '210'],
    ['Avenues', '63 30%', '147 70%', '210'],
    ['Beta', '35 25%', '105 75%', '140'],
    ['Alpha', '28 40%', '42 60%', '70'],
    ['Marina', '0', '0', '0'],
    ['IN India', '35 100%', '0 0%', '35'],
    ['BH Bahrain', '0 0%', '7 100%', '7'],
  ]);
  await table.getByRole('button', { name: 'Collapse Avenues' }).click();
  await expect(rows).toHaveCount(5);
  await table.getByRole('button', { name: 'Collapse Kuwait' }).click();
  await expect(rows).toHaveCount(3);
  expect(requests.length).toBe(before);
});

test('selecting a country, location or store charts it and filters the dashboard', async ({ page }) => {
  const { requests, pies, table } = await open(page);
  const before = requests.length;
  const chips = page.getByRole('region', { name: 'Filters' });
  const footfall = page.getByRole('button', { name: /footfall/i }).first();
  await expect(footfall).toContainText('252');
  await table.getByRole('button', { name: 'Kuwait', exact: true }).click();
  await expect(chips).toContainText('Country: Kuwait');
  await expect(footfall).toContainText('210');
  await table.getByRole('button', { name: 'Avenues', exact: true }).click();
  await expect(chips).toContainText('Location: Avenues');
  expect(await pies()).toEqual([['Avenues', 'Male: 63 (30%), Female: 147 (70%)']]);
  await table.getByRole('button', { name: 'Alpha' }).click();
  await expect(chips).toContainText('Store: Alpha');
  await expect(footfall).toContainText('70');
  expect(await pies()).toEqual([['Alpha', 'Male: 28 (40%), Female: 42 (60%)']]);
  // Again: back to the whole organization.
  await table.getByRole('button', { name: 'Alpha' }).click();
  await expect(footfall).toContainText('252');
  expect((await pies()).length).toBe(3);
  expect(requests.length).toBe(before);
});

test('says so when there are no visitors or no gender data', async ({ page }) => {
  const { cells, pies, table } = await open(page, { male: { 1: 4, 2: 5, 4: null } });
  expect(await pies()).toContainEqual(['India', 'No gender data']);
  expect(await cells()).toContainEqual(['IN India', '—', '—', '—']);
  await table.getByRole('button', { name: 'Expand Kuwait' }).click();
  await table.getByRole('button', { name: 'Marina', exact: true }).click();
  await expect.poll(pies).toEqual([['Marina', 'No visitors']]);
});

test('tooltips give the count, percentage and the sensor note', async ({ page }) => {
  const { section } = await open(page);
  const pie = section.locator('li').first().getByRole('img').first();
  await pie.scrollIntoViewIfNeeded();
  const box = await pie.boundingBox();
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.4);
  await expect(section.locator('.recharts-tooltip-wrapper').first()).toContainText('Male : 63 (30%)');
  await expect(section.getByRole('tooltip')).toBeHidden();
  await section.getByRole('button', { name: 'About these figures' }).hover();
  await expect(section.getByRole('tooltip')).toContainText('cannot classify');
});

test('works in Arabic, right to left, on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  const { rows, table } = await open(page, { language: 'ar' });
  await table.getByRole('button', { name: 'توسيع الكويت' }).click();
  await table.getByRole('button', { name: 'توسيع Avenues' }).click();
  await expect(rows).toHaveCount(7);
  const right = (row) => rows.nth(row).locator('bdi').evaluate((el) => el.closest('button').getBoundingClientRect().right);
  expect(await right(2)).toBeLessThan(await right(1)); // indented from the right
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
