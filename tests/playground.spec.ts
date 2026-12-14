import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { runFixture } from '../packages/agent/index'
import { replay, type Trace } from '../packages/engine/index'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const branch = (page: Page, name: string) =>
  page.getByTitle('Inspect this history').filter({ hasText: name })
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })

async function download(page: Page, name: string) {
  const [file] = await Promise.all([page.waitForEvent('download'), button(page, name).click()])
  return readFile(await file.path(), 'utf8')
}

async function upload(page: Page, input: unknown) {
  await page.getByLabel('Import JSON').setInputFiles({
    name: 'clara.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(input)),
  })
}

// Make verdict assertions independent of animation frame rates. The transport
// test below separately exercises the real play, pause and scrub controls.
test.use({ reducedMotion: 'reduce' })
test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(heading(page, 'Request timed out')).toBeVisible()
})

test('retry reveals a duplicate, and safe retries reuse the original ticket', async ({ page }) => {
  await button(page, 'Retry').click()
  await expect(branch(page, 'Reply delayed')).toContainText('2 tickets')
  await expect(branch(page, 'Request lost')).toContainText('1 ticket')
  await button(page, 'Apply fix').click()
  await expect(heading(page, 'One ticket in both histories')).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Safe retries' })).toBeChecked()
  await expect(branch(page, 'Reply delayed')).toContainText('1 ticket')
  await expect(branch(page, 'Request lost')).toContainText('1 ticket')
  await branch(page, 'Reply delayed').click()
  await expect(page.getByText('1 committed', { exact: true })).toBeVisible()
  await expect(page.getByRole('complementary').getByText('Duplicate blocked')).toBeVisible()
  await button(page, 'Switch').click()
  await expect(page.getByText('Alternate history')).toBeVisible()
  await expect(page.getByRole('complementary').getByText('Request dropped')).toBeVisible()
})

test('giving up exports the failing alternate history and verifies the saved trace', async ({
  page,
}) => {
  await button(page, 'Give up').click()
  await expect(branch(page, 'Reply delayed')).toContainText('1 ticket')
  await expect(branch(page, 'Request lost')).toContainText('0 tickets')
  await button(page, 'Export test').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Alternate history')
  await expect(dialog).toContainText('This test fails')
  const spec = await download(page, 'Vitest file')
  expect(spec).toContain("from '@clara/sdk/vitest'")
  expect(spec).toContain("'twin'")
  expect(spec).toContain('"decision": "stop"')
  const trace = replay(await download(page, 'Trace JSON'))
  expect(trace.world).toBe('twin')
  expect(trace.passed).toBe(false)
  expect(trace.bookings).toHaveLength(0)
  await button(page, 'Close').click()
  await button(page, 'Reset experiment').click()
  await button(page, 'Run your own agent').click()
  await upload(page, trace)
  await expect(heading(page, 'No ticket was issued.')).toBeVisible()
  await button(page, 'Inspector').click()
  await expect(page.getByText('Alternate history')).toBeVisible()
  await expect(page.getByText('0 committed', { exact: true })).toBeVisible()
})

test('a status lookup recovers a delayed receipt but can miss an in-flight commit', async ({
  page,
}) => {
  await button(page, 'Check status').click()
  await expect(heading(page, 'One ticket in both histories')).toBeVisible()
  await button(page, 'Previous experiment').click()
  await expect(heading(page, 'Late confirmation')).toBeVisible()
  await button(page, 'Check status').click()
  await expect(branch(page, 'Write delayed')).toContainText('2 tickets')
  await expect(branch(page, 'Request lost')).toContainText('1 ticket')
  await branch(page, 'Write delayed').click()
  await expect(page.getByText('2 committed', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: /^Nothing found/ }).click()
  await expect(page.getByText('0 committed', { exact: true })).toBeVisible()
  await page.getByRole('slider', { name: 'Simulation time' }).press('End')
  await expect(page.getByText('2 committed', { exact: true })).toBeVisible()
})

test('last seat compares two competing agents with serialized reservations', async ({ page }) => {
  await button(page, 'Next experiment').click()
  await expect(heading(page, 'The last seat')).toBeVisible()
  await button(page, 'Start race').click()
  await expect(branch(page, 'Overlapping requests')).toContainText('2 tickets')
  await expect(branch(page, 'Sequential requests')).toContainText('1 ticket')
  await button(page, 'Apply fix').click()
  await expect(page.getByRole('switch', { name: 'Atomic booking' })).toBeChecked()
  await expect(branch(page, 'Overlapping requests')).toContainText('1 ticket')
  await button(page, 'View code').click()
  await expect(page.getByRole('dialog')).toContainText('bookings.length === 0')
  await button(page, 'Close').click()
  await branch(page, 'Overlapping requests').click()
  await expect(page.getByRole('complementary').getByText('Reservation declined')).toBeVisible()
})

test('delay input, background schedule search and fix all use the active policy', async ({
  page,
}) => {
  const delay = page.getByRole('slider', { name: 'Response delay' })
  await delay.press('Home')
  await expect(delay).toHaveValue('100')
  await button(page, 'Run experiment').click()
  await expect(heading(page, 'Exactly one ticket was issued.')).toBeVisible()
  await button(page, 'Find a failure').click()
  const inspect = button(page, 'Inspect first failure at 1,000 ms')
  await expect(inspect).toBeVisible({ timeout: 15000 })
  await inspect.click()
  await expect(delay).toHaveValue('1000')
  await expect(heading(page, 'One request produced multiple tickets.')).toBeVisible()
  await page.getByRole('switch', { name: 'Safe retries' }).click()
  await button(page, 'Find a failure').click()
  await expect(page.getByText(/^0 failures in [\d,]+ runs$/)).toBeVisible()
  await expect(inspect).toHaveCount(0)
})

test('timeline reveals the ledger at the cursor and supports keyboard playback', async ({
  page,
}) => {
  const clock = page.getByRole('slider', { name: 'Simulation time' })
  await expect(clock).toHaveAttribute('aria-valuenow', '1000')
  await clock.press('Home')
  await button(page, 'Inspector').click()
  await expect(page.getByText('0 committed', { exact: true })).toBeVisible()
  await clock.press('ArrowRight')
  await expect(clock).toHaveAttribute('aria-valuenow', '25')
  await button(page, 'Next event').click()
  await expect(clock).toHaveAttribute('aria-valuenow', '50')
  await expect(page.getByText('1 committed', { exact: true })).toBeVisible()
  await clock.press('End')
  await expect(page.getByText('2 committed', { exact: true })).toBeVisible()
  await button(page, 'Previous event').click()
  await expect(clock).toHaveAttribute('aria-valuenow', '1100')
  await clock.press('Home')
  const bar = page.getByRole('region', { name: 'Execution timeline' })
  await bar.getByRole('button', { name: 'Play', exact: true }).click()
  await bar.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect(button(page, 'Resume')).toBeVisible()
})

test('the shared URL reconstructs a corrected late purchase in a fresh page', async ({
  page,
  context,
}) => {
  await button(page, 'Previous experiment').click()
  await page.getByRole('slider', { name: 'Commit delay' }).press('End')
  await button(page, 'Check status').click()
  await button(page, 'Apply fix').click()
  await button(page, 'Share').click()
  const url = await page.getByLabel('Experiment link').inputValue()
  const other = await context.newPage()
  await other.goto(url)
  await expect(heading(other, 'Late confirmation')).toBeVisible()
  await expect(heading(other, 'One ticket in both histories')).toBeVisible()
  await expect(other.getByRole('slider', { name: 'Commit delay' })).toHaveValue('3000')
  await expect(other.getByRole('switch', { name: 'Safe retries' })).toBeChecked()
  await other.close()
})

test('a real SDK fixture imports locally and a falsified booking record is rejected', async ({
  page,
}) => {
  const recording = await runFixture('check', {
    scenario: 'late',
    seed: 11,
    delay: 1750,
    safe: false,
  })
  await button(page, 'Run your own agent').click()
  const altered: Trace = { ...recording.trace, bookings: [] }
  await upload(page, { ...recording, trace: altered })
  await expect(page.getByText('Invalid or incompatible Clara recording')).toBeVisible()
  await expect(page.getByRole('dialog')).toBeVisible()
  await upload(page, recording)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(
    page.getByRole('region', { name: 'Experiment', exact: true }).getByText('Recorded fixture'),
  ).toBeVisible()
  await expect(page.getByRole('slider', { name: 'Commit delay' })).toHaveValue('1750')
  await expect(branch(page, 'Write delayed')).toContainText('2 tickets')
  await expect(branch(page, 'Request lost')).toContainText('1 ticket')
})

test('a local SDK report opens as read-only evidence with a separate CLI check', async ({
  page,
}) => {
  const { check } = await import('../packages/sdk/src/index')
  const sample = (await import('../packages/sdk/examples/notifications')).default
  const report = await check({ ...sample, faults: ['late-commit'] })
  await button(page, 'Developer kit').click()
  await upload(page, report.trials[0])
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Expected one email, got 2')
  await expect(dialog).toContainText('Only the CLI can verify')
  await expect(dialog.getByText('Service commit')).toHaveCount(2)
  await button(page, 'Close').click()
  await expect(heading(page, 'Request timed out')).toBeVisible()
})

test('normal playback finishes, the presentation view closes, and the theme persists', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await button(page, 'Toggle theme').click()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await button(page, 'Expand experiment').click()
  await button(page, 'Retry').click()
  await expect(branch(page, 'Reply delayed')).toContainText('2 tickets', { timeout: 8000 })
  await page.keyboard.press('Escape')
  await expect(button(page, 'Expand experiment')).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true)
})

test('a shared cursor opens the same intermediate commit, including a paused replay', async ({
  page,
  context,
}) => {
  const slider = page.getByRole('slider', { name: 'Simulation time' })
  await slider.press('Home')
  await slider.press('ArrowRight')
  await slider.press('ArrowRight')
  await button(page, 'Share').click()
  const url = await page.getByLabel('Experiment link').inputValue()
  const fresh = await context.newPage()
  await fresh.goto(url)
  await expect(fresh.getByRole('slider', { name: 'Simulation time' })).toHaveAttribute(
    'aria-valuenow',
    '50',
  )
  await expect(heading(fresh, 'Ticket issued')).toBeVisible()
  await fresh.close()
})

test('decision preview runs both histories and only commits the previewed policy on replay', async ({
  page,
}) => {
  await button(page, 'Retry').focus()
  await page.keyboard.press('1')
  await expect(branch(page, 'Reply delayed')).toContainText('$240')
  await expect(branch(page, 'Request lost')).toContainText('$120')
  await button(page, 'Compare choices').click()
  const table = page.getByRole('table', { name: 'Order totals by decision' })
  const totals = table.getByRole('cell').locator('div')
  const tickets = table.getByRole('cell').locator('small')
  await expect(totals).toHaveText(['$240', '$120', '$120', '$120', '$120', '$0'])
  await expect(tickets).toHaveText([
    '2 tickets',
    '1 ticket',
    '1 ticket',
    '1 ticket',
    '1 ticket',
    '0 tickets',
  ])
  const preview = page.getByRole('switch', { name: 'Preview safe retries' })
  await preview.click()
  await expect(totals).toHaveText(Array(6).fill('$120'))
  await expect(tickets).toHaveText(Array(6).fill('1 ticket'))
  await button(page, 'Close').click()
  await expect(page.getByRole('switch', { name: 'Safe retries' })).not.toBeChecked()
  await expect(branch(page, 'Reply delayed')).toContainText('$240')
  await button(page, 'Compare choices').click()
  await preview.click()
  await button(page, 'Replay Give up').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(heading(page, 'One ticket in both histories')).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Safe retries' })).toBeChecked()
  await expect(branch(page, 'Request lost')).toContainText('$120')
})

test('the agent view keeps the hidden purchase private until the history opens', async ({
  page,
}) => {
  await button(page, 'Inspector').click()
  const panel = page.getByRole('complementary')
  await expect(panel.getByText('No receipt')).toBeVisible()
  await expect(panel.getByText('Ticket issued')).toHaveCount(0)
  await button(page, 'Reveal history').click()
  await expect(page.getByText('2 committed', { exact: true })).toBeVisible()
  await expect(panel.getByText('Ticket issued')).toHaveCount(2)
  await button(page, 'Compare histories').click()
  await expect(branch(page, 'Reply delayed')).toContainText('2 tickets')
})

test('the delay can cross the deadline by one millisecond without triggering a shortcut', async ({
  page,
}) => {
  const field = page.getByRole('textbox', { name: 'Delay in milliseconds' })
  const slider = page.getByRole('slider', { name: 'Response delay' })
  await field.fill('999')
  await field.press('Enter')
  await expect(slider).toHaveValue('999')
  await expect(button(page, 'Run experiment')).toBeVisible()
  await field.fill('1000')
  await field.press('Escape')
  await expect(slider).toHaveValue('999')
  await field.fill('1000')
  await field.press('Enter')
  await expect(slider).toHaveValue('1000')
  await expect(heading(page, 'Request timed out')).toBeVisible()
  await button(page, 'Retry').focus()
  await page.keyboard.press('2')
  await expect(heading(page, 'One ticket in both histories')).toBeVisible()
  await button(page, 'Previous experiment').click()
  await page.keyboard.press('3')
  await expect(branch(page, 'Request lost')).toContainText('$0')
  await button(page, 'Compare choices').click()
  await expect(page.getByRole('dialog')).toContainText('Every choice can fail')
  await expect(page.getByRole('row').filter({ hasText: 'Check status' })).toContainText('$240')
})
