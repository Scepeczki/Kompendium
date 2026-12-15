// Zmieniona treść kafelka w nauczonym sektorze: lista zmienionych na karcie,
// Douczanie zmienionych i nowych razem: po „Doucz zmienione" nowe kafelki
// nie znikają z karty — dołączają do trwającego douczania (i odwrotnie).
// od zera (jak nowe), termin sektora zostaje.
import { chromium } from 'playwright'

const problems = []
const errors = []
const check = (nazwa, ok, szczegol = '') => {
  console.log(`${ok ? '✓' : '✗ BŁĄD:'} ${nazwa}${szczegol ? ` — ${szczegol}` : ''}`)
  if (!ok) problems.push(nazwa)
}

const browser = await chromium.launch({
  executablePath: process.env.KOMP_PRZEGLADARKA ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: true,
})
const page = await browser.newPage({ viewport: { width: 1500, height: 950 } })
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto('http://localhost:5173')
await page.waitForSelector('text=Kompendium')
// bez czekania 20 minut na przerwę
await page.evaluate(() => localStorage.setItem('ui.nauka.przerwa', '0'))

const baza = () =>
  page.evaluate(async () => {
    const req = indexedDB.open('kompendium')
    await new Promise((r) => (req.onsuccess = r))
    const db = req.result
    const wez = (t) => new Promise((r) => { const q = db.transaction(t).objectStore(t).getAll(); q.onsuccess = () => r(q.result) })
    const [nauka, pamiec, historia] = [await wez('nauka'), await wez('pamiec'), await wez('historia')]
    db.close()
    return { nauka, pamiec, historia }
  })

const D = 86400000
const termin = new Date(Date.now() + 10 * D).toISOString()
await page.evaluate(async ({ termin, D }) => {
  const req = indexedDB.open('kompendium')
  await new Promise((r) => (req.onsuccess = r))
  const db = req.result
  const T = db.transaction(['concepts', 'versions', 'paths', 'nauka', 'pamiec', 'historia'], 'readwrite')
  const now = new Date().toISOString()
  const wczoraj = new Date(Date.now() - D).toISOString()
  const dawno = new Date(Date.now() - 3 * D).toISOString()
  const nodes = []
  // c1 i c2 zmienione po teście, c3 nie
  for (const [id, n, zm] of [['c1', 'Kula', now], ['c2', 'Otoczenie', now], ['c3', 'Zbiór domknięty', dawno], ['c4', 'Nowy kafelek', now]]) {
    T.objectStore('concepts').put({ id, name: n, type: 'definicja', currentVersionId: 'v' + id, folderId: null, tags: [], createdAt: dawno, updatedAt: zm, order: 1 })
    T.objectStore('versions').put({ id: 'v' + id, conceptId: id, version: 1, content: 'Treść: ' + n, sourceRefs: [], createdAt: dawno, updatedAt: zm })
    nodes.push({ id: 'n' + id, kind: 'block', conceptId: id, versionId: null, subpageId: null, x: 0, y: nodes.length * 100 })
  }
  const edges = nodes.slice(1).map((n, i) => ({ id: 'e' + i, from: nodes[i].id, to: n.id }))
  T.objectStore('paths').put({ id: 'p', name: 'Topologia', folderId: null, order: 0, nodes, edges, createdAt: dawno, updatedAt: dawno })
  const karta = { due: termin, stability: 10, difficulty: 5, scheduled_days: 10, reps: 4, lapses: 0, learning_steps: 0, state: 2, last_review: wczoraj }
  T.objectStore('nauka').put({ id: 's1', rodzaj: 'sektor', pathId: 'p', nazwa: 'Kule', wezly: ['nc1', 'nc2', 'nc3', 'nc4'], kolor: '#5b8def', etap: 'powtorki', karta, termin, powtorek: 3, ostatniaRozszerzona: 0, ostatnia: wczoraj, utworzono: dawno, zmieniono: wczoraj })
  for (const k of ['c1', 'c2', 'c3']) T.objectStore('pamiec').put({ klucz: k, karta, slaby: false, termin, wpadki: 0, jednostkaId: 's1', pathId: 'p', nodeId: 'n' + k, zmieniono: wczoraj })
  T.objectStore('historia').put({ id: 'h1', kiedy: wczoraj, jednostkaId: 's1', typ: 'powtorka', ocena: 3, kafelki: { c1: 'tak', c2: 'tak', c3: 'tak' } })
  await new Promise((r) => (T.oncomplete = r))
}, { termin, D })
await page.reload()
await page.waitForSelector('text=Kompendium')
await page.waitForTimeout(700)

await page.click('.path-item:has-text("Topologia")')
await page.click('.view-switch button:has-text("Nauka")')
await page.waitForSelector('.karta-sektora-zmienione')
check('na karcie: „Doucz nowe (1)" i „Doucz zmienione (2)"', (await page.locator('.karta-sektora-nowe button:has-text("Doucz nowe (1)")').count()) === 1 &&
  (await page.locator('.karta-sektora-zmienione button:has-text("Doucz zmienione (2)")').count()) === 1)

// najpierw zmienione — mapowanie się otwiera; zamykamy okno, douczanie trwa
await page.click('.karta-sektora-zmienione button:has-text("Doucz zmienione")')
await page.waitForSelector('.tm')
await page.click('.tm-glowa button[title*="Zamknij"], .tm-glowa button:has-text("✕"), .tm-glowa button[aria-label*="Zamknij"]').catch(async () => page.keyboard.press('Escape'))
await page.waitForSelector('.tm', { state: 'detached' }).catch(() => {})
await page.waitForSelector('.karta-douczanie')
const nowe = page.locator('.karta-sektora-nowe')
check('w trakcie douczania zmienionych nowe nie znikają: „Dołącz do douczania (1)"', (await nowe.count()) === 1 && (await nowe.innerText()).includes('Dołącz do douczania (1)'), await nowe.innerText().catch(() => 'brak'))
await nowe.locator('button').click()
await page.waitForSelector('.tm')
await page.waitForSelector('.tm-lista-poz:has-text("Nowy kafelek")')
const lista = await page.locator('.tm-lista').innerText()
check('mapowanie douczania: zmienione i nowy razem', lista.includes('Kula') && lista.includes('Otoczenie') && lista.includes('Nowy kafelek') && !lista.includes('Zbiór'), lista)
let d = await baza()
const dz = d.nauka.find((j) => j.id === 's1').douczanie
check('douczanie obejmuje oba (zmienione zostają zmienionymi)', dz.wezly.includes('nc4') && dz.wezly.includes('nc1') && dz.zmienione.includes('nc1') && !dz.zmienione.includes('nc4'), JSON.stringify(dz))
await page.click('.tm-glowa button:has-text("Skończyłem mapowanie")')
await page.waitForSelector('.tm', { state: 'detached' })
check('po dołączeniu nie ma już osobnej ramki nowych', (await page.locator('.karta-sektora-nowe').count()) === 0)
await page.click('.karta-douczanie button:has-text("Test nowych")')
await page.waitForSelector('.sesja-element')
check('test douczania: 3 kafelki (2 zmienione + nowy)', (await page.locator('.sesja-element').count()) === 3, String(await page.locator('.sesja-element').count()))

console.log('BŁĘDY KONSOLI:', errors.length ? errors.join(' | ') : 'brak')
console.log(problems.length ? '>>> NIEPOPRAWNE: ' + problems.join('; ') : '>>> WSZYSTKO POPRAWNE')
await browser.close()
