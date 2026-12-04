import { expect, test, type Page } from '@playwright/test';

/**
 * The static edition, as GitHub Pages serves it. These run before every
 * publication; if one fails, nothing is published and the live site is unchanged.
 */

const LOCALES = ['ne', 'en'] as const;

const PAGES = [
  { path: '', ne: 'रसुवा–भोटेकोशी', en: 'Rasuwa–Bhotekoshi' },
  { path: 'contributions/', ne: 'प्राप्त सहयोग', en: 'Contributions Received' },
  { path: 'foreign/', ne: 'वैदेशिक सहयोग', en: 'Foreign Assistance' },
  { path: 'rescue/', ne: 'उद्धार तथा राहत', en: 'Rescue & Relief' },
  { path: 'initiatives/', ne: 'सरकारबाट भएका पहल', en: 'Government initiatives' },
  { path: 'plans/', ne: 'सरकारका कार्ययोजना', en: 'Government Action Plans' },
  { path: 'revenue/', ne: 'राजस्व', en: 'Revenue' },
  { path: 'contact/', ne: 'सम्पर्क विवरण', en: 'contact details' },
] as const;

/**
 * Opens a page and waits until React has taken it over — the Nepal-time clock is
 * only rendered in the browser. Waiting for `load` instead would wait on the live
 * NDRRMA embed, a third-party page that can take most of a minute.
 */
async function open(page: Page, path: string) {
  const response = await page.goto(path, { waitUntil: 'domcontentloaded' });
  await page.locator('.ticker .clock').waitFor();
  return response;
}

/** The live NDRRMA embed and the map are third-party pages; their failures are not ours. */
function collectOwnFailures(page: Page): string[] {
  const failures: string[] = [];
  page.on('pageerror', (error) => failures.push(`pageerror: ${error.message}`));
  page.on('response', (response) => {
    const url = response.url();
    if (response.status() >= 400 && url.startsWith('http://localhost')) {
      failures.push(`${response.status()} ${url}`);
    }
  });
  return failures;
}

for (const locale of LOCALES) {
  for (const target of PAGES) {
    test(`${locale}/${target.path} renders without errors or sideways scrolling`, async ({
      page,
    }) => {
      const failures = collectOwnFailures(page);
      const response = await open(page, `${locale}/${target.path}`);
      expect(response?.status()).toBe(200);
      await expect(page.locator('main')).toContainText(target[locale]);
      await expect(page.locator('footer')).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(1);
      expect(failures).toEqual([]);
    });
  }
}

test('the site root opens the Nepali edition', async ({ page }) => {
  await page.goto('', { waitUntil: 'load' });
  await expect(page).toHaveURL(/\/ne\/$/);
});

test('the language toggle keeps the reader on the same page', async ({ page }, testInfo) => {
  await open(page, 'ne/contributions/');
  // On a phone the toggle sits beside the search, without opening the menu.
  const toggle = page.locator(testInfo.project.name === 'mobile' ? '.srow .lang' : '.tools .lang');
  await expect(toggle).toBeVisible();
  await toggle.getByRole('button', { name: 'EN' }).click();
  await expect(page).toHaveURL(/\/en\/contributions\/$/);
  await expect(page.locator('main h1')).toContainText('Contributions Received');
});

test('the rescue page shows the latest report; earlier dates open from the archive', async ({
  page,
}) => {
  await open(page, 'ne/rescue/');
  // No row of date cards above the figures: the latest report is what the page shows.
  await expect(page.locator('.tabs')).toHaveCount(0);
  const dates = page.locator('table.tbl td.nm a');
  expect(await dates.count()).toBeGreaterThan(1);
  await expect(dates.first()).toHaveAttribute('aria-current', 'page');
  await dates.nth(1).click();
  await expect(page).toHaveURL(/\/ne\/rescue\/\d{4}-\d{2}-\d{2}\/$/);
  await expect(page.locator('table.tbl td.nm a').nth(1)).toHaveAttribute('aria-current', 'page');
});

test('the foreign register lists the Prime Minister’s Office support beside verified deposits, by source', async ({
  page,
}) => {
  await open(page, 'en/foreign/');
  await expect(page.locator('.kpi')).toHaveCount(4);
  await expect(page.locator('body')).not.toContainText('Awaiting attribution');
  await expect(page.locator('body')).not.toContainText('Reported by');
  const register = page.locator('#register');
  await register.scrollIntoViewIfNeeded();
  // One register, categorised: countries, organisations, companies.
  await register.getByRole('tab', { name: 'Companies' }).click();
  await expect(register.locator('tbody tr')).toHaveCount(6);
  await register.getByRole('tab', { name: 'Organisations' }).click();
  await expect(register).toContainText('Fund for Responding to Loss and Damage');
  await expect(register).toContainText('Ministry of Agriculture, Forest and Environment');
  await register.getByRole('tab', { name: 'Countries' }).click();
  await expect(register).toContainText('United Arab Emirates');
  // The only mark of origin is the source column.
  await expect(register.locator('tbody .chip.n').first()).toHaveText("Prime Minister's Office");
  // With the country chip still active, the Fund's own rows are the two embassies.
  await register.locator('select').first().selectOption({ label: 'Ministry of Finance' });
  await expect(register.locator('tbody tr')).toHaveCount(2);
});

test('the missing declared dead are shown as the notice prints them, beside the daily report', async ({
  page,
}) => {
  await open(page, 'en/rescue/');
  const notice = page.locator('#declared-dead');
  await expect(notice.locator('h2')).toHaveText(
    'Persons Missing in the Rasuwa–Bhotekoshi Flood Declared Dead',
  );
  await expect(notice).toContainText('National Disaster Risk Reduction and Management Authority');
  await expect(notice).toContainText('1 December 2026 (15 Mangsir 2083)');
  // 3,292 Nepali nationals + 623 foreign nationals = 3,915.
  await expect(notice.locator('.dtotal b')).toHaveText('3,915');
  await expect(notice.locator('.dpart b')).toHaveText(['3,292', '623']);
  await expect(notice.locator('.dpart i')).toHaveText(['from 48 districts', 'from 19 countries']);
  await expect(notice.locator('.registration')).toContainText(
    'Department of National ID and Civil Registration',
  );
  // The notice is not added to the daily report: both stand as published.
  await expect(notice.locator('.note')).toContainText('5,786 persons reported missing');
  await expect(notice.locator('.note')).toContainText('1,451 deaths');
  await expect(page.locator('.kpi', { hasText: 'Missing' }).first()).toContainText('5,786');
  await expect(page.locator('.kpi', { hasText: 'Casualties' }).first()).toContainText('1,451');
  // An earlier day's report stands on its own.
  await open(page, 'en/rescue/2026-09-08/');
  await expect(page.locator('#declared-dead')).toHaveCount(0);

  // The home page carries the figures and leads to the full notice.
  await open(page, 'ne/');
  const home = page.locator('#declared-dead');
  await expect(home.locator('.dtotal b')).toHaveText('३,९१५');
  await expect(home.locator('.dpart b')).toHaveText(['३,२९२', '६२३']);
  await expect(home).toContainText('२०८३ मंसिर १५');
  await expect(home.locator('.registration')).toHaveCount(0);
  await home.locator('.more a').click();
  await expect(page).toHaveURL(/\/ne\/rescue\/#declared-dead$/);
  await expect(page.locator('#declared-dead .registration')).toBeVisible();
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over).toBeLessThanOrEqual(1);
});

test('the Updated stamp carries the date of the newest source, and no hour the source does not give', async ({
  page,
}) => {
  // The newest source is the notice of 1 December 2026, which is dated and not timed.
  await open(page, 'en/');
  const hero = page.locator('.hero .asof');
  await expect(hero).toContainText('Updated: Mangsir 15, 2083 · 1 Dec 2026');
  await expect(hero).not.toContainText(/\d{1,2}:\d{2}/);
  await expect(page.locator('.hero .asof')).not.toContainText('27 Oct');
  // The table of sources names the notice, so the date can be traced.
  const sources = page.locator('table.tbl', { hasText: 'Declared Dead' });
  await expect(sources.locator('tr', { hasText: 'Declared Dead' })).toContainText('1 Dec 2026');
  // The money keeps its own cut-off.
  await expect(sources.locator('tr', { hasText: 'NCHL' }).first()).toContainText('27 Oct 2026');
  await open(page, 'ne/rescue/');
  await expect(page.locator('body')).toContainText('अद्यावधिक: २०८३ मंसिर १५ · 1 Dec 2026');
});

test('the foreign page adds up only what the Fund has verified', async ({ page }) => {
  await open(page, 'en/foreign/');
  // The named deposits are part of the total; the rest is stated, not left to be guessed.
  // 29,905,396 deposited − 11,215,654 named = 18,689,742.
  const unnamed = page.locator('main .note').first();
  await expect(unnamed).toContainText('USD 29,905,396');
  await expect(unnamed).toContainText('USD 11,215,654');
  await expect(unnamed).toContainText('USD 18,689,742');
  // The chart draws verified deposits only: 10,000,000 + 1,200,000 + 15,654 = 11,215,654.
  // Sri Lanka's USD 1,000,000 is also on the Prime Minister's Office list, and is not
  // counted a second time.
  const byType = page.locator('.card', { hasText: 'Verified in the Fund, by contributor type' });
  await expect(byType.locator('.chips .chip')).toHaveText([
    'Corporation: USD 10,000,000',
    'Government / Embassy: USD 1,200,000',
    'Institutional: USD 15,654',
  ]);
  await expect(byType).not.toContainText('Multilateral');
  await expect(byType.locator('.note')).toContainText('USD 11,215,654');
  // The register's footer totals the Fund's own rows only:
  // 1,508,800,000 + 152,410,000 + 30,176,000 + 2,361,875.52 = 1,693,747,875.52.
  const register = page.locator('#register');
  await expect(register.locator('.tfoot')).toContainText(
    'Verified in the Fund: NPR 1,69,37,47,876',
  );
  // Rows from the Prime Minister's Office add nothing to it, whatever they state in rupees.
  await register.locator('select').first().selectOption({ label: "Prime Minister's Office" });
  await expect(register).toContainText('NPR 1,00,00,000');
  await expect(register.locator('.tfoot')).toContainText('Verified in the Fund: NPR 0');
});

test('announced domestic support is listed on the contributions page and never counted', async ({
  page,
}) => {
  await open(page, 'en/contributions/');
  await expect(page.locator('.kpi').first()).toContainText('NPR 17,63,17,32,051');
  const card = page.locator('#announced');
  await card.scrollIntoViewIfNeeded();
  await expect(card.locator('.kpi')).toHaveCount(3);
  await expect(card.locator('.kpi').first()).toContainText('NPR 55,18,30,000');
  await expect(card.locator('table.tbl tbody tr')).toHaveCount(9);
  await expect(card).toContainText('Armed Police Force');
  await card.getByRole('tab', { name: 'Pledged' }).click();
  await expect(card.locator('table.tbl tbody tr')).toHaveCount(7);
});

test('the revenue page shows customs and inland revenue as printed, each in its own section', async ({
  page,
}) => {
  await open(page, 'en/revenue/');
  const customs = page.locator('#customs');
  await expect(customs.locator('.kpi')).toHaveCount(4);
  await expect(customs.locator('.kpi').nth(0)).toContainText('NPR 628 billion');
  await expect(customs.locator('.kpi').nth(1)).toContainText('NPR 102 billion');
  // The Department prints 527 billion where the arithmetic gives 526; the print wins.
  await expect(customs.locator('.kpi').nth(2)).toContainText('NPR 527 billion');
  await expect(customs.locator('#progress .mini > div')).toHaveCount(2);
  await expect(customs).toContainText('Tatopani Customs Office');
  const ird = page.locator('#ird');
  await expect(ird.locator('.kpi')).toHaveCount(4);
  await expect(ird.locator('.kpi').nth(0)).toContainText('NPR 1,580.32 billion');
  await expect(ird.locator('.kpi').nth(1)).toContainText('NPR 202.72 billion');
  await expect(ird.locator('.kpi').nth(1)).toContainText('61.39%');
  await expect(ird.locator('#ird-progress .mini > div')).toHaveCount(4);
  await expect(ird.locator('table.tbl tbody tr')).toHaveCount(4);
  await expect(ird).toContainText('2082/83');
  // The home dashboard carries both departments in the source's own words.
  await open(page, 'ne/');
  await expect(page.locator('#revenue')).toContainText('रु. ६ खर्ब २८ अर्ब');
  await expect(page.locator('#revenue')).toContainText('रु. १५ खर्ब ८० अर्ब ३२ करोड');
});

test('the navigation keeps its eight items on one row at every desktop width', async ({ page }) => {
  for (const width of [1920, 1440, 1280, 1120]) {
    await page.setViewportSize({ width, height: 900 });
    for (const locale of ['en', 'ne']) {
      await open(page, `${locale}/`);
      const tops = await page
        .locator('nav.main .wrap > a')
        .evaluateAll((links) => links.map((link) => (link as HTMLElement).offsetTop));
      expect(tops.length, `${locale} ${width}`).toBe(8);
      expect(new Set(tops).size, `${locale} ${width}: ${tops.join(',')}`).toBe(1);
    }
  }
});

test('the home foreign card lists only deposits verified in the Fund, never a zero', async ({
  page,
}) => {
  await open(page, 'en/');
  // The card that lists the deposits by name, not the account-status card that mentions them.
  const card = page.locator('.card', { hasText: 'NVIDIA Corporation' }).first();
  await card.scrollIntoViewIfNeeded();
  await expect(card).toContainText('Foreign assistance');
  await expect(card).not.toContainText('USD 0');
  await expect(card).toContainText('more pledges and support');
  await expect(card).toContainText('Fund for Responding to Loss and Damage');
  await expect(card).toContainText('USD 20,000,000');
  await expect(page.locator('body')).not.toContainText('USD 0 ');
});

test('the fund usage card shows the transfer out of the Fund and every onward disbursement', async ({
  page,
}) => {
  await open(page, 'en/contributions/');
  const card = page.locator('#usage');
  await card.scrollIntoViewIfNeeded();
  await expect(card.locator('.kpi')).toHaveCount(4);
  await expect(card.locator('.flow > div')).toHaveCount(4);
  // The transfer out of the Fund is the statement's fund-usage figure.
  await expect(card.locator('.kpi').nth(1)).toContainText('NPR 1,00,00,00,000');
  // One transfer plus the four onward disbursements of the Bhadra 21 report.
  await expect(card.locator('table.tbl tbody tr')).toHaveCount(5);
  await expect(card).toContainText('15 affected local governments');
});

test('the action plan shows every action, and its roadmap filters them', async ({ page }) => {
  await open(page, 'en/plans/');
  await expect(page.locator('h1')).toContainText('Government Action Plans');
  // The plan opens as cards: every numbered action, in the plan's own numbering.
  const view = page.locator('.planfilters .tabs.view button');
  await expect(view).toHaveText(['Cards', 'Walk-through', 'Table']);
  await expect(view.first()).toHaveClass(/on/);
  await expect(page.locator('.story')).toHaveCount(0);
  const cards = page.locator('.plan-actions > li');
  const total = await cards.count();
  expect(total).toBeGreaterThanOrEqual(21);
  await expect(cards.first().locator('.no')).toHaveText('1');
  // The roadmap has one column per deadline; the numbers in it add up to the actions.
  const columns = page.locator('.roadmap .col');
  expect(await columns.count()).toBeGreaterThan(3);
  const counted = await columns
    .locator('.head em')
    .allInnerTexts()
    .then((texts) => texts.reduce((sum, text) => sum + Number(text.replace(/,/g, '')), 0));
  expect(counted).toBe(total);
  // Choosing a deadline column narrows the actions to that column's.
  const first = columns.first();
  const inColumn = await first.locator('.num').count();
  await first.locator('.head').click();
  await expect(cards).toHaveCount(inColumn);
  // The walk-through is one tap away, and keeps the filter.
  await view.nth(1).click();
  const steps = page.locator('.story-step');
  await expect(steps).toHaveCount(inColumn);
  await expect(page.locator('.plan-actions')).toHaveCount(0);
  await page.locator('.planfilters .btn').click();
  await expect(steps).toHaveCount(total);
  await expect(page.locator('.story-rail .dots button')).toHaveCount(total);
  // Back on the cards, one opens to its full wording and its body.
  await view.first().click();
  await expect(cards).toHaveCount(total);
  await cards.nth(6).locator('.ttl').click();
  await expect(cards.nth(6).locator('.detail')).toContainText('Responsible');
  // And as a table.
  await view.nth(2).click();
  await expect(page.locator('.plan-table tbody tr')).toHaveCount(total);
});

test('the reform programme dates its day-count deadlines, and the earlier plan stays reachable', async ({
  page,
}) => {
  await open(page, 'en/plans/');
  // The latest plan leads the page: the 25-point programme of Mangsir 14, 2083.
  await expect(page.locator('body')).toContainText('25-point Economic Reform Programme');
  await expect(page.locator('.plan-actions > li')).toHaveCount(25);
  // Three deadlines within a day of each other share one mark, a row for each.
  const cluster = page.locator('.roadmap .col.cluster');
  await expect(cluster).toHaveCount(1);
  await expect(cluster.locator('.pill')).toHaveText([
    'Within 15 days',
    'End of Mangsir',
    'From Poush 1',
  ]);
  // "Within 30 days" runs from the announcement: 30 November + 30 days.
  await page.locator('.planfilters select').nth(2).selectOption({ label: 'Within 30 days' });
  await expect(page.locator('.plan-actions > li')).toHaveCount(6);
  await expect(page.locator('.plan-actions > li').first()).toContainText('30 Dec 2026');
  // The capital market plan keeps its own page.
  await open(page, 'en/plans/capital-market-action-plan-2083/');
  await expect(page.locator('.plan-actions > li')).toHaveCount(21);
  await expect(page.locator('.roadmap .col.cluster')).toHaveCount(0);
});

test('an action of the plan can be deep-linked', async ({ page }) => {
  // On its own, a link to an action opens that action's card.
  await open(page, 'ne/plans/?a=21');
  await expect(page.locator('#action-21')).toBeInViewport();
  await expect(page.locator('#action-21.open .detail')).toBeVisible();
  await expect(page.locator('#action-21 .detail')).toContainText('नेपाल राष्ट्र बैंक');
  // With `v=story` the same link opens the walk-through at that point.
  await open(page, 'ne/plans/?a=21&v=story');
  await expect(page.locator('#action-21')).toBeInViewport();
  await expect(page.locator('#action-21.on')).toHaveCount(1);
  await expect(page.locator('#action-21 .wording')).toContainText('विदेशमा लगानी');
  await expect(page.locator('#action-21 .who')).toContainText('नेपाल राष्ट्र बैंक');
});

test('the walk-through draws each point beside its own wording', async ({ page }, testInfo) => {
  const phone = testInfo.project.name === 'mobile';
  // Beside the list on a wide screen; above each point's wording on a phone.
  const panel = (no: number) =>
    phone ? page.locator(`#action-${no} .story-inline`) : page.locator('.story-stage');
  await open(page, 'en/plans/?a=17&v=story');
  await expect(page.locator('#action-17.on')).toHaveCount(1);
  await expect(page.locator('.story-stage')).toBeVisible({ visible: !phone });
  await expect(panel(17).locator('.pv-no b')).toHaveText('17');
  // The figures drawn are the point's own, and are marked in its wording.
  await expect(panel(17).locator('.pv-figs b')).toHaveText(['80%', '40 years']);
  await expect(page.locator('#action-17 .wording mark')).toHaveText(['80 per cent', '40 years']);
  // "Within 60 days" of 30 November 2026.
  await expect(panel(17).locator('.dtrack')).toContainText('Within 60 days');
  await expect(panel(17).locator('.dtrack')).toContainText('29 Jan 2027');
  // The original Nepali stands behind the English rendering.
  await page.locator('#action-17 .original summary').click();
  await expect(page.locator('#action-17 .original')).toContainText('८० प्रतिशतसम्म');
  // The rail moves the walk-through on to another point.
  await page.locator('.story-rail .dots button', { hasText: /^18$/ }).click();
  await expect(page.locator('#action-18.on')).toHaveCount(1);
  await expect(panel(18).locator('.pv-no b')).toHaveText('18');
  await page.locator('.story-rail .turn').last().click();
  await expect(page.locator('#action-19.on')).toHaveCount(1);

  // In Nepali the figure is the announcement's own words.
  await open(page, 'ne/plans/?a=6&v=story');
  await expect(panel(6).locator('.pv-figs b').first()).toHaveText('रु. ८ लाख');
  await expect(page.locator('#action-6 .wording mark').first()).toHaveText('रु. ८ लाख');
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over).toBeLessThanOrEqual(1);
});

test('the relief measures open as a grid, with the walk-through one tap away', async ({
  page,
}, testInfo) => {
  const phone = testInfo.project.name === 'mobile';
  await open(page, 'ne/initiatives/');
  const view = page.locator('.filters .tabs.view button');
  await expect(view).toHaveCount(2);
  await expect(view.first()).toHaveClass(/on/);
  await expect(page.locator('.meas .m')).toHaveCount(18);
  await expect(page.locator('.story')).toHaveCount(0);
  // The walk-through carries the Cabinet's wording; its panel says who the measure is for.
  await view.nth(1).click();
  const steps = page.locator('.story-step');
  await expect(steps).toHaveCount(18);
  await expect(page.locator('.story-rail .dots button')).toHaveCount(18);
  await expect(steps.first().locator('.wording')).toContainText('मन्त्रिपरिषद् निर्णयको व्यहोरा');
  const panel = phone ? steps.first().locator('.story-inline') : page.locator('.story-stage');
  await expect(panel.locator('.pv-no b')).toHaveText('१');
  await expect(panel).toContainText('कसलाई');
  // A category narrows the walk-through; the grid shows the same measures.
  await page.locator('.cats .cat').first().click();
  await expect(steps).toHaveCount(3);
  await view.first().click();
  await expect(page.locator('.meas .m')).toHaveCount(3);
  // `v=story` links straight into the walk-through.
  await open(page, 'ne/initiatives/?v=story');
  await expect(page.locator('.story-step')).toHaveCount(18);
});

test('a relief measure can be deep-linked and opens its drawer', async ({ page }) => {
  await open(page, 'ne/initiatives/?m=1');
  const drawer = page.locator('.drawer.open');
  await expect(drawer).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
});

test('the register opens filtered from a deep link', async ({ page }) => {
  await open(page, 'en/contributions/?sector=bank#register');
  await expect(page.locator('#register tbody tr').first()).toContainText('Banks');
});

test('header search finds a contributor and opens the register on them', async ({
  page,
}, testInfo) => {
  await open(page, 'en/');
  const search = page.locator('.gsearch input');
  // Wide enough to read what is typed: on a desktop it was once squeezed beside the
  // title. On a phone it shares its row with the language toggle.
  const minimum = testInfo.project.name === 'mobile' ? 200 : 600;
  expect((await search.boundingBox())?.width ?? 0).toBeGreaterThan(minimum);
  await search.fill('Kumari');
  const hit = page.locator('.gsr a').first();
  await expect(hit).toContainText('Kumari');
  await hit.click();
  await expect(page).toHaveURL(/\/en\/contributions\/\?q=/);
  await expect(page.locator('#register tbody tr').first()).toContainText('Kumari');
});

test('the contact page offers the official email in place of the form', async ({ page }) => {
  await open(page, 'en/contact/');
  await expect(page.locator('a[href^="mailto:"]').first()).toBeVisible();
  await expect(page.locator('form')).toHaveCount(0);
});

test('the open-data summary ties: A + B + C × FX', async ({ request }) => {
  const response = await request.get('open-data/summary.json');
  expect(response.status()).toBe(200);
  const body = await response.json();
  expect(body.grand_total_npr).toBeGreaterThan(0);
  expect(body.categories.D_identified_contributors.total_usd).toBeLessThanOrEqual(
    body.categories.C_foreign_assistance.total_usd,
  );
  const expected =
    body.categories.A_online_channels.total_npr +
    body.categories.B_handovers.total_npr +
    body.categories.C_foreign_assistance.total_usd * body.fx_rate_usd_npr;
  expect(Math.abs(body.grand_total_npr - expected)).toBeLessThan(0.01);
});

test('share cards and the register CSV are published as files', async ({ request }) => {
  const card = await request.get('og/home-en.png');
  expect(card.status()).toBe(200);
  expect(card.headers()['content-type']).toContain('image/png');
  const csv = await request.get('open-data/contributions.csv');
  expect(csv.status()).toBe(200);
  expect((await csv.text()).split('\n').length).toBeGreaterThan(10);
});

test('the static edition carries no admin area, and unknown pages say so', async ({ page }) => {
  const response = await page.goto('admin/', { waitUntil: 'load' });
  expect(response?.status()).toBe(404);
  await expect(page.locator('h1')).toContainText('Page not found');
});

test('on a phone nothing runs off the screen or out of its chart', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'a phone-width check');
  for (const width of [320, 375, 414]) {
    await page.setViewportSize({ width, height: 800 });
    for (const locale of LOCALES) {
      for (const target of PAGES) {
        await open(page, `${locale}/${target.path}?static=1`);
        // Charts are drawn after the page loads.
        await page.waitForTimeout(800);
        const problems = await page.evaluate(() => {
          const found: string[] = [];
          const screen = document.documentElement.clientWidth;
          const name = (el: Element) =>
            `${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 40)}"`;
          const scrolls = (el: Element) => {
            for (let up = el.parentElement; up; up = up.parentElement) {
              const overflow = getComputedStyle(up).overflowX;
              if (overflow === 'auto' || overflow === 'scroll') return true;
            }
            return false;
          };
          for (const el of document.querySelectorAll('.top *, .ticker *, main *, footer *')) {
            if (el.closest('iframe, nav.main, .gsr, .drawer')) continue;
            const style = getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') continue;
            const box = el.getBoundingClientRect();
            if (!box.width || !box.height || scrolls(el)) continue;
            if (box.right > screen + 1 || box.left < -1) found.push(`off the screen: ${name(el)}`);
          }
          for (const text of document.querySelectorAll('svg text')) {
            const svg = text.closest('svg')!.getBoundingClientRect();
            const box = text.getBoundingClientRect();
            if (box.width && (box.left < svg.left - 1 || box.right > svg.right + 1)) {
              found.push(`outside its chart: ${name(text)}`);
            }
          }
          // The figure in a donut stays inside the ring's hole (68% of its width).
          for (const donut of document.querySelectorAll('.donutbox .cv')) {
            const hole = donut.getBoundingClientRect().width * 0.68;
            const figure = donut.querySelector('.c b')?.getBoundingClientRect().width ?? 0;
            if (figure > hole)
              found.push(`donut figure ${Math.round(figure)}px in a ${Math.round(hole)}px hole`);
          }
          return [...new Set(found)];
        });
        expect(problems, `${width}px ${locale}/${target.path}`).toEqual([]);
      }
    }
  }
});

test('on a phone, home is one tap away and the emblem leads home too', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'a phone-width check');
  await open(page, 'en/contributions/');
  const home = page.locator('.tools .homebtn');
  await expect(home).toBeVisible();
  await home.click();
  await expect(page).toHaveURL(/\/en\/$/);
  await expect(page.locator('.tools .homebtn')).toHaveAttribute('aria-current', 'page');

  await open(page, 'ne/rescue/');
  await page.locator('.brand').click();
  await expect(page).toHaveURL(/\/ne\/$/);
});

test('downloads are switched off: no CSV or JSON links, only print', async ({ page }) => {
  await open(page, 'en/contributions/');
  await expect(page.getByRole('button', { name: /CSV/ })).toHaveCount(0);
  await expect(page.locator('a[href$=".csv"], a[href$=".json"], a[href*="/api/"]')).toHaveCount(0);
  await expect(
    page.locator('footer').getByRole('button', { name: /Print or save as PDF/ }),
  ).toBeVisible();
});

test('the ticker shows the current date and time in Nepal', async ({ page }) => {
  await open(page, 'en/');
  const clock = page.locator('.ticker .clock');
  await expect(clock).toContainText('Nepal time');
  const year = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Kathmandu',
    year: 'numeric',
  }).format(new Date());
  await expect(clock).toContainText(year);
});

test('every bar in every chart carries its label', async ({ page }) => {
  for (const path of [
    'en/',
    'ne/contributions/',
    'en/contributions/',
    'en/foreign/',
    'ne/rescue/',
    'en/initiatives/',
  ]) {
    await open(page, `${path}?static=1`);
    // Charts are drawn once scrolled into view; bring each one on screen first.
    for (const chart of await page.locator('.recharts-wrapper').all()) {
      await chart.scrollIntoViewIfNeeded();
    }
    await page.waitForTimeout(800);
    const missing = await page.evaluate(() =>
      [...document.querySelectorAll('.recharts-wrapper')].flatMap((chart) => {
        const bars = [...chart.querySelectorAll('.recharts-bar-rectangle')];
        if (!bars.length) return [];
        // Horizontal bars share a left edge, so their names are on the y axis. The
        // chart library draws axis labels in a layer of their own, beside the axis.
        const lefts = new Set(bars.map((bar) => Math.round(bar.getBoundingClientRect().left)));
        const axis = lefts.size === 1 && bars.length > 1 ? 'recharts-yAxis' : 'recharts-xAxis';
        const labels = chart.querySelectorAll(`.${axis}-tick-labels text`);
        const title = chart.closest('.card')?.querySelector('h2, h3, .sh b, b')?.textContent ?? '';
        return labels.length >= bars.length
          ? []
          : [`${title.trim()}: ${labels.length} labels for ${bars.length} bars`];
      }),
    );
    expect(missing, path).toEqual([]);
  }
});

test('the emblem favicon, app icons and web manifest are published', async ({ request }) => {
  for (const [file, type] of [
    ['favicon.ico', 'image/'],
    ['img/favicon-16.png', 'image/png'],
    ['img/favicon-32.png', 'image/png'],
    ['img/favicon-48.png', 'image/png'],
    ['img/icon-192.png', 'image/png'],
    ['img/icon-512.png', 'image/png'],
    ['img/apple-touch-icon.png', 'image/png'],
  ] as const) {
    const response = await request.get(file);
    expect(response.status(), file).toBe(200);
    expect(response.headers()['content-type'], file).toContain(type);
  }
  const manifest = await request.get('manifest.webmanifest');
  expect(manifest.status()).toBe(200);
  const body = JSON.parse(await manifest.text()) as { icons: { sizes: string }[] };
  expect(body.icons.map((icon) => icon.sizes)).toEqual(['192x192', '512x512']);
});

test('every page, and the bare site address, carries its favicon and a full link preview', async ({
  request,
}) => {
  const origin = new URL(test.info().project.use.baseURL ?? 'http://localhost').origin;
  const tag = (html: string, key: string) =>
    new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`).exec(html)?.[1] ?? '';

  for (const target of [
    '',
    'ne/',
    'en/',
    'en/contributions/',
    'ne/foreign/',
    'en/rescue/',
    'ne/initiatives/',
    'en/contact/',
  ]) {
    const html = await (await request.get(target)).text();
    const where = target || '(site root)';

    expect(html, `${where}: favicon`).toMatch(/<link rel="icon" href="[^"]*\/favicon\.ico"/);
    expect(html, `${where}: manifest`).toMatch(
      /<link rel="manifest" href="[^"]*\/manifest\.webmanifest"/,
    );
    expect(tag(html, 'og:title'), `${where}: og:title`).not.toBe('');
    expect(tag(html, 'og:description'), `${where}: og:description`).not.toBe('');
    expect(tag(html, 'og:site_name'), `${where}: og:site_name`).not.toBe('');
    expect(tag(html, 'og:url'), `${where}: og:url`).toMatch(new RegExp(`/${target}$`));
    expect(tag(html, 'twitter:card'), `${where}: twitter:card`).toBe('summary_large_image');

    // The preview image is an absolute address; it must exist in this build.
    const image = tag(html, 'og:image');
    expect(image, `${where}: og:image`).toMatch(/^https?:\/\/.+\/og\/[a-z]+-(ne|en)\.png$/);
    const card = await request.get(`${origin}${new URL(image).pathname}`);
    expect(card.status(), `${where}: ${image}`).toBe(200);
    expect(card.headers()['content-type']).toContain('image/png');
  }
});
