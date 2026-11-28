// Powtórki i karta sektora przy douczaniu: lista „W toku" opisuje rodzaj
// (Douczanie), krok, termin sektora i ma przycisk, gdy test gotowy; karta
// sektora pokazuje kroki zamiast mylącego „nowe: N"; puste „Na dziś" mówi,
// co dalej.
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
await page.evaluate(() => localStorage.setItem('ui.nauka.przerwa', '0'))

const D = 86400000
// sektor z terminem jutro; douczanie: 2 nowe + 1 zmieniony, po przerwie (test gotowy)
await page.evaluate(async (D) => {
  const req = indexedDB.open('kompendium')
  await new Promise((r) => (req.onsuccess = r))
  const db = req.result
  const T = db.transaction(['concepts', 'versions', 'paths', 'nauka', 'pamiec'], 'readwrite')
  const now = new Date().toISOString()
  const jutro = new Date(Date.now() + D).toISOString()
  const nodes = []
  for (const [id, n] of [['c1', 'Alfa'], ['c2', 'Beta'], ['c3', 'Gamma'], ['c4', 'Delta']]) {
    T.objectStore('concepts').put({ id, name: n, type: 'definicja', currentVersionId: 'v' + id, folderId: null, tags: [], createdAt: now, updatedAt: now, order: 1 })
    T.objectStore('versions').put({ id: 'v' + id, conceptId: id, version: 1, content: 'Treść ' + n, sourceRefs: [], createdAt: now, updatedAt: now })
    nodes.push({ id: 'n' + id, kind: 'block', conceptId: id, versionId: null, subpageId: null, x: 0, y: nodes.length * 100 })
  }
  T.objectStore('paths').put({ id: 'p', name: 'Logika', folderId: null, order: 0, nodes, edges: [], createdAt: now, updatedAt: now })
  const karta = { due: jutro, stability: 5, difficulty: 5, scheduled_days: 5, reps: 2, lapses: 0, learning_steps: 0, state: 2, last_review: now }
  T.objectStore('nauka').put({
    id: 's1', rodzaj: 'sektor', pathId: 'p', nazwa: 'Prawa', wezly: ['nc1', 'nc2', 'nc3', 'nc4'], kolor: '#5b8def', etap: 'powtorki', karta, termin: jutro, powtorek: 2, ostatniaRozszerzona: 0, ostatnia: now,
    douczanie: { wezly: ['nc2', 'nc3', 'nc4'], zadania: [], zmienione: ['nc4'], etap: 'przerwa', od: new Date(Date.now() - 3600000).toISOString() },
    utworzono: now, zmieniono: now,
  })
  T.objectStore('pamiec').put({ klucz: 'c1', karta, slaby: false, termin: jutro, wpadki: 0, jednostkaId: 's1', pathId: 'p', nodeId: 'nc1', zmieniono: now })
  await new Promise((r) => (T.oncomplete = r))
}, D)
await page.reload()
await page.waitForSelector('text=Kompendium')
await page.waitForTimeout(700)

await page.click('.sidebar-powtorki')
await page.waitForSelector('.powtorki-wtoku', { timeout: 8000 })
const wiersz = await page.locator('.powtorki-wtoku').textContent()
check('wiersz: rodzaj „Douczanie", nie „powtórka zero"', wiersz.includes('Douczanie') && !(await page.locator('.powtorki-tresc').textContent()).includes('powtórka zero'))
check('wiersz: składniki i krok', wiersz.includes('2 nowe i 1 zmieniony') && wiersz.includes('krok 3 z 3'), wiersz)
check('wiersz: termin sektora osobno', wiersz.includes('powtórka sektora: jutro'), wiersz)
check('przycisk „Test nowych" gotowy', (await page.locator('.powtorki-wtoku button:has-text("Test nowych")').count()) === 1)
const karty = await page.locator('.powtorki-podsumowanie').textContent()
check('karta „W toku" z liczbą gotowych', karty.includes('W toku') && karty.includes('gotowe do zrobienia: 1'), karty)
check('puste „Na dziś" wyjaśnia, co dalej', (await page.locator('.powtorki-tresc .hint').first().textContent()).includes('tylko to, co w toku'))
check('lista „Jutro" rozwinięta, gdy na dziś pusto', await page.locator('.powtorki-jutro').evaluate((e) => e.open))

// przerwa jeszcze trwa → wiersz bez przycisku testu, z odliczaniem
await page.evaluate(() => localStorage.setItem('ui.nauka.przerwa', '150'))
await page.reload()
await page.waitForSelector('.powtorki-wtoku, .sidebar-powtorki')
await page.click('.sidebar-powtorki')
await page.waitForSelector('.powtorki-wtoku')
check('w przerwie: przycisk nieaktywny z odliczaniem', (await page.locator('.powtorki-wtoku button[disabled]:has-text("Test za")').count()) === 1 &&
  (await page.locator('.powtorki-wtoku button:has-text("Test nowych")').count()) === 0)
await page.click('.powtorki .btn:has-text("Wróć")')

// karta sektora
await page.evaluate(() => localStorage.setItem('ui.nauka.przerwa', '0'))
await page.reload()
await page.waitForSelector('text=Kompendium')
await page.click('.path-item:has-text("Logika")')
await page.click('.view-switch button:has-text("Nauka")')
await page.waitForSelector('.karta-douczanie')
const karta = await page.locator('.karta-sektora').textContent()
check('karta: opis douczania z krokiem i terminem sektora', karta.includes('Douczanie: 2 nowe i 1 zmieniony') && karta.includes('Krok 3 z 3') && karta.includes('Termin sektora'), karta)
check('karta: znaczek „douczanie", bez mylącego „nowe: N"', karta.includes('douczanie: 3') && !karta.includes('nowe: '), karta)
check('karta: przycisk testu z liczbą', (await page.locator('.karta-douczanie button:has-text("Test nowych (3)")').count()) === 1)

console.log('')
console.log(`BŁĘDY KONSOLI: ${errors.length === 0 ? 'brak' : errors.length}`)
for (const e of errors.slice(0, 5)) console.log(`   ${e.slice(0, 200)}`)
console.log(problems.length === 0 ? '>>> WSZYSTKO POPRAWNE' : `>>> NIEPOPRAWNE (${problems.length}): ${problems.join('; ')}`)
await browser.close()
if (problems.length || errors.length) process.exit(1)
