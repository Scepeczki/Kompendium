// Lista zadań na końcu sektora:
// - zadania jako zwarte wiersze, rozwijane pojedynczo i wszystkie naraz,
// - kolejność strzałkami ↑ ↓,
// - po zmianie kolejności lista nie znika ani na chwilę,
// - przewijanie w trakcie przeciągania (przeglądarka przewija przy brzegu)
//   nie jest cofane przez Linię.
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
const page = await (await browser.newContext({ viewport: { width: 1500, height: 900 } })).newPage()
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto('http://localhost:5173')
await page.waitForSelector('text=Kompendium')

await page.evaluate(async () => {
  const req = indexedDB.open('kompendium')
  await new Promise((r) => (req.onsuccess = r))
  const db = req.result
  const T = db.transaction(['concepts', 'versions', 'paths', 'nauka', 'subpages'], 'readwrite')
  const now = new Date().toISOString()
  const kafelek = (id, name, type, tresc) => {
    T.objectStore('concepts').put({ id, name, type, pathId: 'p', currentVersionId: 'v' + id, folderId: null, tags: [], createdAt: now, updatedAt: now, order: 1, ...(type === 'zadanie' ? { mainPageName: 'Polecenie' } : {}) })
    T.objectStore('versions').put({ id: 'v' + id, conceptId: id, version: 1, content: tresc, sourceRefs: [], createdAt: now, updatedAt: now })
  }
  const dlugi = (k) => Array.from({ length: 8 }, (_, i) => `Akapit ${i + 1} kafelka ${k}. Trochę tekstu, żeby kafelek był wysoki.`).join('\n\n')
  const ids = []
  for (let k = 1; k <= 10; k++) {
    kafelek('c' + k, 'Kafelek ' + k, 'definicja', dlugi(k))
    ids.push('c' + k)
  }
  for (let k = 1; k <= 5; k++) kafelek('z' + k, 'Zadanie ' + k, 'zadanie', 'Polecenie ' + k + '.')
  const nodes = [{ id: 'nh', kind: 'heading', text: 'Rozdział A', level: 1, x: 0, y: -200 }, ...ids.map((c, i) => ({ id: 'n' + c, kind: 'block', conceptId: c, versionId: null, subpageId: null, x: 0, y: i * 200 }))]
  const edges = [{ id: 'eh', from: 'nh', to: 'nc1' }, ...ids.slice(1).map((c, i) => ({ id: 'e' + i, from: 'n' + ids[i], to: 'n' + c }))]
  T.objectStore('paths').put({ id: 'p', name: 'Lista', folderId: null, order: 0, nodes, edges, createdAt: now, updatedAt: now })
  T.objectStore('nauka').put({ id: 's1', rodzaj: 'sektor', pathId: 'p', nazwa: 'Sektor', wezly: ['nc1', 'nc2', 'nc3'], kolor: '#5b8def', etap: 'zadania', powtorek: 0, ostatniaRozszerzona: 0, zadania: ['z1', 'z2', 'z3', 'z4', 'z5'], utworzono: now, zmieniono: now })
  await new Promise((r) => (T.oncomplete = r))
})
await page.reload()
await page.waitForSelector('text=Kompendium')
await page.click('.path-item:has-text("Lista")')
await page.click('.view-switch button:has-text("Linia")')
const P = '[data-pasek-zadan="s1"]'
await page.waitForSelector(P)
const listaZadan = () =>
  page.evaluate(async () => {
    const req = indexedDB.open('kompendium')
    await new Promise((r) => (req.onsuccess = r))
    const q = req.result.transaction('nauka').objectStore('nauka').get('s1')
    const j = await new Promise((r) => (q.onsuccess = () => r(q.result)))
    req.result.close()
    return j.zadania.join(',')
  })

if (!(await page.locator(`${P}.otwarty`).count())) await page.click(`${P} .zadania-pasek-glowa`)
// TYLKO_PRZEWIJANIE=1 — sama część 4 (np. na starej wersji)
if (!process.env.TYLKO_PRZEWIJANIE) {
// 1. zwarte wiersze
if (!(await page.locator(`${P}.otwarty`).count())) await page.click(`${P} .zadania-pasek-glowa`)
await page.waitForSelector(`${P} .zadania-wiersz`)
check('lista: zadania jako zwarte wiersze (5), bez pełnych kafelków',
  (await page.locator(`${P} .zadania-wiersz`).count()) === 5 && (await page.locator(`${P} .script-block`).count()) === 0)
const wys = (await page.locator(`${P} .zadania-wiersz`).first().boundingBox()).height
check('wiersz jest niski', wys < 48, `${Math.round(wys)} px`)

if (process.env.SHOT) await page.locator(P).screenshot({ path: process.env.SHOT })
// 2. rozwijanie jednego i wszystkich
await page.click(`${P} [data-zadanie="z2"] .zadania-wiersz-rozwin`)
await page.waitForTimeout(300)
check('klik w wiersz rozwija to jedno zadanie', (await page.locator(`${P} [data-zadanie="z2"] .script-block`).count()) === 1 &&
  (await page.locator(`${P} .script-block`).count()) === 1)
await page.click(`${P} [data-zadanie="z2"] .zadania-zwin`)
await page.waitForTimeout(300)
check('„zwiń" wraca do wiersza', (await page.locator(`${P} .script-block`).count()) === 0)
await page.click(`${P} .zadania-pasek-opcje button:has-text("Rozwiń wszystkie")`)
await page.waitForTimeout(400)
check('„Rozwiń wszystkie"', (await page.locator(`${P} .script-block`).count()) === 5)
await page.click(`${P} .zadania-pasek-opcje button:has-text("Zwiń wszystkie")`)
await page.waitForTimeout(300)
check('„Zwiń wszystkie"', (await page.locator(`${P} .script-block`).count()) === 0)

// 3. strzałki + lista nie znika w trakcie
await page.evaluate((P) => {
  window.__puste = 0
  window.__klatki = 0
  const krok = () => {
    window.__klatki++
    if (document.querySelectorAll(`${P} .zadania-wiersz`).length < 5) window.__puste++
    if (window.__klatki < 90) requestAnimationFrame(krok)
  }
  requestAnimationFrame(krok)
}, P)
await page.click(`${P} [data-zadanie="z1"] button[title="Niżej"]`)
await page.waitForTimeout(400)
await page.click(`${P} [data-zadanie="z5"] button[title="Wyżej"]`)
await page.waitForTimeout(1200)
check('strzałki zmieniają kolejność', (await listaZadan()) === 'z2,z1,z3,z5,z4', await listaZadan())
const puste = await page.evaluate(() => window.__puste)
check('po zmianie kolejności lista nie znika ani na klatkę', puste === 0, `klatek bez listy: ${puste}`)
const kolejnoscNaEkranie = await page.$$eval(`${P} .zadania-pasek-zadanie`, (els) => els.map((e) => e.dataset.zadanie).join(','))
check('na ekranie ta sama kolejność', kolejnoscNaEkranie === 'z2,z1,z3,z5,z4', kolejnoscNaEkranie)

}

// 4. przewijanie w trakcie przeciągania nie jest cofane
const wynik = await page.evaluate(async () => {
  const czekaj = (ms) => new Promise((r) => setTimeout(r, ms))
  const grip = document.querySelector('[data-pasek-zadan="s1"] .zadania-grip')
  const widok = (() => {
    let e = grip.parentElement
    while (e && !(e.scrollHeight > e.clientHeight + 10 && getComputedStyle(e).overflowY !== 'visible')) e = e.parentElement
    return e
  })()
  widok.scrollTop = 0
  await czekaj(400)
  const dt = new DataTransfer()
  const r = grip.getBoundingClientRect()
  grip.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, clientX: r.x, clientY: r.y, dataTransfer: dt }))
  const start = widok.scrollTop
  // przeglądarka przewija przy brzegu, a dragover przychodzi co chwilę
  for (let i = 0; i < 15; i++) {
    const w = widok.getBoundingClientRect()
    document.elementFromPoint(w.x + w.width / 2, w.bottom - 10)?.dispatchEvent(
      new DragEvent('dragover', { bubbles: true, cancelable: true, clientX: w.x + w.width / 2, clientY: w.bottom - 10, dataTransfer: dt }),
    )
    widok.scrollTop += 40
    await czekaj(50)
  }
  await czekaj(300)
  const koniec = widok.scrollTop
  document.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }))
  await czekaj(600)
  return { start, koniec, poPuszczeniu: widok.scrollTop }
})
check('przewijanie w trakcie przeciągania zostaje (nie skacze z powrotem)', wynik.koniec - wynik.start > 580, JSON.stringify(wynik))
check('po puszczeniu widok stoi tam, gdzie był', Math.abs(wynik.poPuszczeniu - wynik.koniec) < 30, JSON.stringify(wynik))

// 5. pisanie w rozwiniętym zadaniu — jak w Linii
const bazaZad = (id) =>
  page.evaluate(async (id) => {
    const req = indexedDB.open('kompendium')
    await new Promise((r) => (req.onsuccess = r))
    const T = req.result.transaction(['concepts', 'versions'])
    const c = await new Promise((r) => { const q = T.objectStore('concepts').get(id); q.onsuccess = () => r(q.result) })
    const v = await new Promise((r) => { const q = T.objectStore('versions').get(c.currentVersionId); q.onsuccess = () => r(q.result) })
    req.result.close()
    return { nazwa: c.name, tresc: v.content }
  }, id)
await page.locator(`${P} [data-zadanie="z3"] .zadania-wiersz-rozwin`).scrollIntoViewIfNeeded()
await page.click(`${P} [data-zadanie="z3"] .zadania-wiersz-rozwin`)
await page.waitForTimeout(400)
const pole = page.locator(`${P} [data-zadanie="z3"] .script-block-body`).first()
await pole.click()
await page.waitForTimeout(300)
const edytowalne = await page.locator(`${P} [data-zadanie="z3"] [contenteditable="true"]`).count()
await page.keyboard.press('End')
await page.keyboard.type(' Dopisane w liście.')
await page.waitForTimeout(1500)
const po = await bazaZad('z3')
check('rozwinięte zadanie da się edytować jak w Linii', edytowalne > 0 && po.tresc.includes('Dopisane w liście.'), JSON.stringify(po))

// 6. spis szczegółowy: kuleczka zadań w zwiniętym rozdziale, zmniejszona lista w rozwiniętym
await page.click('.outline-rodzaj button[aria-label="Spis szczegółowy"]')
await page.waitForTimeout(400)
if (process.env.SHOT_SPIS) await page.locator('.outline').screenshot({ path: process.env.SHOT_SPIS })
if (!(await page.locator('.outline-kropki').count())) await page.click('.outline-chev.open')
await page.waitForTimeout(300)
const kulki = await page.locator('.outline-kropki .outline-kropka-zadania').count()
check('zwinięty rozdział: mała kuleczka zadań w rzędzie', kulki === 1, String(kulki))
await page.click('.outline-kropki')
await page.waitForTimeout(400)
const wSpisie = await page.locator('.outline-zadania .outline-zadanie').count()
check('rozwinięty rozdział: zmniejszona lista zadań pod ostatnim kafelkiem sektora', wSpisie === 5, String(wSpisie))
const rozm = await page.evaluate(() => {
  const z = document.querySelector('.outline-zadanie')
  const k = document.querySelector('.outline-kafelek')
  return [parseFloat(getComputedStyle(z).fontSize), parseFloat(getComputedStyle(k).fontSize)]
})
check('zadania w spisie mniejsze niż kafelki', rozm[0] < rozm[1], rozm.join(' < '))
if (process.env.SHOT_SPIS) await page.locator('.outline').screenshot({ path: process.env.SHOT_SPIS })
// klik w zadanie w spisie: lista rozwinięta, zadanie otwarte
await page.click(`${P} .zadania-pasek-glowa`)
await page.waitForTimeout(300)
await page.locator('.outline-zadanie', { hasText: 'Zadanie 4' }).click()
await page.waitForTimeout(900)
check('klik w zadanie w spisie: lista się rozwija i to zadanie też',
  (await page.locator(`${P}.otwarty`).count()) === 1 && (await page.locator(`${P} [data-zadanie="z4"] .script-block`).count()) === 1)
await page.click('.outline-przelacz-zadania')
await page.waitForTimeout(300)
check('przełącznik Z chowa zadania w spisie', (await page.locator('.outline-zadania').count()) === 0)
await page.click('.outline-przelacz-zadania')

check('brak błędów w konsoli', errors.length === 0, errors.join(' | '))
console.log(problems.length ? `\n${problems.length} problem(ów)` : '\nWszystko OK')
await browser.close()
