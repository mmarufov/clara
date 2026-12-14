// Record actual browser interaction. The pointer is a visual overlay only.
import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'

await mkdir('.context/tmp/video', { recursive: true })
const browser = await chromium.launch()
const size = { width: 1280, height: 800 }
const context = await browser.newContext({
  viewport: size,
  recordVideo: { dir: '.context/tmp/video', size },
  reducedMotion: 'no-preference',
})
const page = await context.newPage()
try {
  await page.goto(process.env.CLARA_BASE_URL || 'http://localhost:3572', {
    waitUntil: 'networkidle',
  })
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: '.context/clara.png' })
  await page.evaluate(() => {
    const cursor = document.createElement('div')
    cursor.id = 'pointer'
    cursor.style.cssText =
      'position:fixed;top:0;left:0;width:25px;height:30px;z-index:9999;pointer-events:none;filter:drop-shadow(0 2px 2px #0004);transform:translate(788px,454px);transition:transform 0.48s cubic-bezier(0.38,0.05,0.22,1)'
    cursor.innerHTML =
      '<svg width="23" height="28" viewBox="0 0 23 28"><path d="M2 2L3 24L9 18L14 26L18 24L13 16L21 15Z" fill="#161820" stroke="white" stroke-width="1.8" stroke-linejoin="round"/></svg>'
    document.body.append(cursor)
    document.addEventListener('pointerdown', () => {
      cursor.animate([{ scale: 1 }, { scale: 0.83 }, { scale: 1 }], { duration: 300 })
    })
  })
  const wait = (t) => page.waitForTimeout(t)
  const cue = async (name, after, role = 'button') => {
    const el = page.getByRole(role, { name, exact: true }).first()
    await el.waitFor({ state: 'visible', timeout: 8000 })
    const box = await el.boundingBox()
    const loc = { x: box.x + box.width * 0.68, y: box.y + box.height * 0.58 }
    if (loc.y > size.height) throw new Error('Offscreen ' + name)
    await page.evaluate(
      ({ x, y }) =>
        (document.querySelector('#pointer').style.transform = 'translate(' + x + 'px,' + y + 'px)'),
      loc,
    )
    await wait(500)
    await page.mouse.click(loc.x, loc.y)
    await wait(after)
  }
  await wait(2300)
  await cue('Retry', 3950)
  await page.getByText('2 tickets', { exact: true }).waitFor({ timeout: 4000 })
  await page.screenshot({ path: '.context/comparison.png' })
  await cue('Find a failure', 1850)
  await cue('Export test', 2400)
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 5000 }),
    cue('Vitest file', 850),
  ])
  await download.saveAs('.context/tmp/double-booking.test.ts')
  await cue('Close', 800)
  await cue('Compare choices', 2850)
  await cue('Preview safe retries', 2100, 'switch')
  await cue('Replay Retry', 3650)
  await page.getByText('One ticket in both histories', { exact: true }).waitFor({ timeout: 4000 })
  await cue('Find a failure', 2550)
  await page.getByText(/^0 failures in/).waitFor({ timeout: 4000 })
} finally {
  await context.close()
  await browser.close()
}
const video = await page.video().path()
const seconds = Number(
  execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', video],
    { encoding: 'utf8' },
  ),
)
console.log('Raw browser capture', seconds, 'seconds')
const output = '.context/clara-demo.mp4'
execFileSync('ffmpeg', [
  '-loglevel',
  'error',
  '-y',
  '-ss',
  '0.5',
  '-i',
  video,
  '-vf',
  'setpts=' + 30 / (seconds - 0.5) + '*PTS,fps=30',
  '-an',
  '-c:v',
  'libx264',
  '-preset',
  'fast',
  '-crf',
  '15',
  '-pix_fmt',
  'yuv420p',
  '-movflags',
  '+faststart',
  output,
])
console.log('Wrote', output)
