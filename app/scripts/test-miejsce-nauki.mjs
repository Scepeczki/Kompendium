// Miejsce w widoku Nauka zostaje jak w Linii: po przejściu do Linii i z powrotem
// oraz po ponownym otwarciu programu widok stoi na tym samym kafelku.
import { chromium } from 'playwright'

const problems = []
const check = (nazwa, ok, szczegol = '') => {
  console.log(`${ok ? '✓' : '✗ BŁĄD:'} ${nazwa}${szczegol ? ` — ${szczegol}` : ''}`)
  if (!ok) problems.push(nazwa)
}
const browser = await chromium.launch({
  executablePath: process.env.KOMP_PRZEGLADARKA ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: true,
})
const page = await browser.newPage({ viewport: { width: 1400, height: 800 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto('http://localhost:5173')
await page.waitForSelector('text=Kompendium')
await page.evaluate(async () => {
  const req = indexedDB.open('kompendium')
  await new Promise((r) => (req.onsuccess = r))
  const db = req.result
  const T = db.transaction(['concepts', 'versions', 'paths', 'nauka'], 'readwrite')
  const now = new Date().toISOString()
  const nodes = []
  for (let i = 0; i < 80; i++) {
    const id = 'm' + i
    if (i % 10 === 0) nodes.push({ id: 'h' + i, kind: 'heading', text: 'Rozdział ' + i, level: 1, x: 0, y: 0 })
    T.objectStore('concepts').put({ id, name: 'Kafelek ' + i, type: 'definicja', pathId: 'pm', currentVersionId: 'v' + id, folderId: null, tags: [], createdAt: now, updatedAt: now, order: i })
    T.objectStore('versions').put({ id: 'v' + id, conceptId: id, version: 1, content: 'Treść ' + i, sourceRefs: [], createdAt: now, updatedAt: now })
    nodes.push({ id: 'n' + id, kind: 'block', conceptId: id, versionId: null, subpageId: null, x: 0, y: 0 })
  }
  const edges = nodes.slice(1).map((n, i) => ({ id: 'e' + i, from: nodes[i].id, to: n.id }))
  T.objectStore('paths').put({ id: 'pm', name: 'Długa', folderId: null, order: 0, nodes, edges, createdAt: now, updatedAt: now })
  await new Promise((r) => (T.oncomplete = r))
})
await page.reload()
await page.waitForSelector('text=Kompendium')
await page.waitForTimeout(600)
await page.click('.path-item:has-text("Długa")')
await page.click('.view-switch button:has-text("Nauka")')
await page.waitForSelector('.widok-sektorow li[data-seg="nm40"]')
await page.locator('.widok-sektorow').hover()
for (let i = 0; i < 30 && (await page.evaluate(() => { const el = document.querySelector('.widok-sektorow'); const r = document.querySelector('li[data-seg="nm40"]').getBoundingClientRect(); return r.top - el.getBoundingClientRect().top })) > 5; i++) await page.mouse.wheel(0, 120)
await page.waitForTimeout(400)
const gora = () => page.evaluate(() => {
  const el = document.querySelector('.widok-sektorow')
  const g = el.getBoundingClientRect().top
  return [...el.querySelectorAll('li[data-seg]')].find((w) => w.getBoundingClientRect().bottom > g + 1)?.dataset.seg
})
const przed = await gora()
check('przewinięte w głąb', przed && przed !== 'h0', przed)
await page.click('.view-switch button:has-text("Linia")')
await page.waitForTimeout(500)
await page.click('.view-switch button:has-text("Nauka")')
await page.waitForSelector('.widok-sektorow li[data-seg]')
await page.waitForTimeout(500)
check('po Linii i z powrotem ten sam kafelek u góry', (await gora()) === przed, await gora())
await page.reload()
await page.waitForSelector('text=Kompendium')
await page.waitForTimeout(800)
if (!(await page.locator('.widok-sektorow').count())) {
  await page.click('.path-item:has-text("Długa")')
  if (!(await page.locator('.widok-sektorow').count())) await page.click('.view-switch button:has-text("Nauka")')
}
await page.waitForSelector('.widok-sektorow li[data-seg]')
await page.waitForTimeout(600)
check('po ponownym otwarciu ten sam kafelek u góry', (await gora()) === przed, await gora())
await page.evaluate(() => indexedDB.deleteDatabase('kompendium'))
await browser.close()
console.log(errors.length ? 'BŁĘDY: ' + errors.join('; ') : '')
console.log(problems.length ? `>>> NIEPOPRAWNE (${problems.length})` : '>>> WSZYSTKO POPRAWNE')
process.exit(problems.length ? 1 : 0)
