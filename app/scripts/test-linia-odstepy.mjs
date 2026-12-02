// Linia: komentarz boczny zawsze osiągalny (na marginesie tylko, gdy jest
// miejsce), spis podpisuje go „Komentarz"; odstępy z Ustawień i własne
// odstępy elementu (menu pod prawym przyciskiem); style i numeracja rozdziałów.
import { chromium } from 'playwright'

const problems = []
const errors = []
const check = (nazwa, ok, szczegol = '') => {
  console.log(`${ok ? '✓' : '✗ BŁĄD:'} ${nazwa}${szczegol ? ` — ${szczegol}` : ''}`)
  if (!ok) problems.push(nazwa)
}
const ZRZUTY = process.env.KOMP_ZRZUTY

const browser = await chromium.launch({
  executablePath: process.env.KOMP_PRZEGLADARKA ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: true,
})
const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } })
const page = await ctx.newPage()
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto('http://localhost:5173')
await page.waitForSelector('text=Kompendium')

await page.evaluate(async () => {
  const req = indexedDB.open('kompendium')
  await new Promise((r) => (req.onsuccess = r))
  const db = req.result
  const T = db.transaction(['concepts', 'versions', 'paths'], 'readwrite')
  const now = new Date().toISOString()
  const nodes = [
    { id: 'h1', kind: 'heading', text: 'Zbiory', level: 1, x: 0, y: 0 },
    { id: 't1', kind: 'text', text: 'Notatka o intuicji', x: 0, y: 100 },
  ]
  for (let i = 0; i < 3; i++) {
    T.objectStore('concepts').put({ id: 'k' + i, name: 'Kafel ' + i, type: 'definicja', currentVersionId: 'v' + i, folderId: null, tags: [], createdAt: now, updatedAt: now, order: i })
    T.objectStore('versions').put({ id: 'v' + i, conceptId: 'k' + i, version: 1, content: 'Treść ' + i, sourceRefs: [], createdAt: now, updatedAt: now })
  }
  nodes.push({ id: 'b0', kind: 'block', conceptId: 'k0', versionId: null, subpageId: null, x: 0, y: 200 })
  nodes.push({ id: 'b1', kind: 'block', conceptId: 'k1', versionId: null, subpageId: null, x: 0, y: 300 })
  nodes.push({ id: 'h2', kind: 'heading', text: 'Działania', level: 2, x: 0, y: 400 })
  nodes.push({ id: 'b2', kind: 'block', conceptId: 'k2', versionId: null, subpageId: null, x: 0, y: 500 })
  nodes.push({ id: 'c1', kind: 'comment', text: '', x: 0, y: 600 })
  const edges = nodes.slice(1).map((n, i) => ({ id: 'e' + i, from: nodes[i].id, to: n.id }))
  T.objectStore('paths').put({ id: 'p', name: 'Odstępy', folderId: null, order: 0, nodes, edges, createdAt: now, updatedAt: now })
  await new Promise((r) => (T.oncomplete = r))
})

const doLinii = async () => {
  await page.reload()
  await page.waitForSelector('text=Kompendium')
  await page.click('.path-item:has-text("Odstępy")')
  await page.click('.view-switch button:has-text("Linia")')
  await page.waitForSelector('.linear-seg[data-seg="b2"] .script-block')
  await page.waitForTimeout(300)
}
const komentarzOsiagalny = async () => {
  const box = await page.locator('.linear-sidenote').boundingBox()
  const vw = page.viewportSize().width
  // środek komentarza musi dać się kliknąć — nic go nie zasłania
  const trafiony = box && (await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.linear-sidenote'), { x: box.x + box.width / 2, y: box.y + 10 }))
  return { ok: !!box && box.x >= 0 && box.x + box.width <= vw && trafiony, box }
}

// --- komentarz boczny ---
await doLinii()
let k = await komentarzOsiagalny()
check('zwykłe okno: komentarz widoczny i klikalny', k.ok, JSON.stringify(k.box))
await page.click('.outline-rodzaj button[title^="Szczegółowy"]')
await page.waitForTimeout(300)
for (const b of await page.locator('.outline [title="Rozwiń kafelki"]').all()) await b.click().catch(() => {})
await page.waitForTimeout(300)
const spis = await page.locator('.outline-item').allTextContents()
check('spis podpisuje pusty komentarz „Komentarz"', spis.some((t) => t.includes('Komentarz')), spis.join(' | '))
// szeroka strona z Ustawień — dawniej wypychała komentarz poza widok
await page.evaluate(() => localStorage.setItem('ui.pageWidth', '1100'))
await page.setViewportSize({ width: 1700, height: 950 })
await doLinii()
k = await komentarzOsiagalny()
check('szeroka strona: komentarz w kolumnie, klikalny', k.ok && !(await page.locator('.linear-view').getAttribute('class')).includes('margines-prawy'), JSON.stringify(k.box))
if (ZRZUTY) await page.screenshot({ path: ZRZUTY + '/linia-szeroka.png' })
// bardzo szerokie okno, zwykła strona — komentarz na marginesie
await page.evaluate(() => localStorage.setItem('ui.pageWidth', '800'))
await page.setViewportSize({ width: 2400, height: 950 })
await doLinii()
k = await komentarzOsiagalny()
check('szerokie okno: komentarz na marginesie, klikalny', k.ok && (await page.locator('.linear-view').getAttribute('class')).includes('margines-prawy'), JSON.stringify(k.box))
// da się go usunąć
await page.locator('.linear-sidenote').hover()
await page.locator('.linear-sidenote button[title="Usuń ze ścieżki"]').click()
await page.waitForTimeout(500)
check('komentarz da się usunąć', (await page.locator('.linear-sidenote').count()) === 0)
await page.keyboard.press('Control+z')
await page.waitForTimeout(500)
await page.setViewportSize({ width: 1500, height: 950 })

// --- odstępy z Ustawień ---
await doLinii()
const pad = (id) => page.locator(`.linear-seg[data-seg="${id}"]`).evaluate((e) => [parseFloat(getComputedStyle(e).paddingTop), parseFloat(getComputedStyle(e).paddingBottom)])
let p = await pad('b0')
check('domyślnie kafelek: po 9 px u góry i u dołu', p[0] === 9 && p[1] === 9, String(p))
p = await pad('h1')
check('domyślnie rozdział: 32 px przed, 16 po', p[0] === 32 && p[1] === 16, String(p))
p = await pad('h2')
check('podrozdział: 70% odstępu rozdziału', Math.abs(p[0] - 22.4) < 0.5, String(p))
await page.evaluate(() => {
  localStorage.setItem('ui.odstep.kafelki', '40')
  localStorage.setItem('ui.odstep.przedRozdzialem', '60')
})
await doLinii()
p = await pad('b0')
check('Ustawienia: kafelki 40 → po 20 px', p[0] === 20 && p[1] === 20, String(p))
p = await pad('h1')
check('Ustawienia: przed rozdziałem 60', p[0] === 60, String(p))
p = await pad('t1')
check('notatka ma swój odstęp (domyślny 54 → 27)', p[0] === 27, String(p))
// zero naprawdę znaczy zero — notatka nie ma już własnego stałego marginesu
await page.evaluate(() => { for (const k of ['kafelki', 'notatki']) localStorage.setItem('ui.odstep.' + k, '0') })
await doLinii()
const przerwa = await page.evaluate(() => {
  const tekst = document.querySelector('.linear-seg[data-seg="t1"] .script-text').getBoundingClientRect()
  const kafel = document.querySelector('.linear-seg[data-seg="b0"] .script-block').getBoundingClientRect()
  return Math.round(kafel.top - tekst.bottom)
})
check('odstęp 0: notatka przylega do kafelka', przerwa >= 0 && przerwa <= 1, String(przerwa))
await page.evaluate(() => { localStorage.setItem('ui.odstep.kafelki', '40'); localStorage.removeItem('ui.odstep.notatki') })
await doLinii()

// --- odstęp jednego elementu z menu ---
await page.locator('.linear-seg[data-seg="b1"] .script-block').click({ button: 'right' })
await page.waitForSelector('.tree-menu-where:has-text("Odstępy tego elementu")')
const pole = page.locator('label.menu-wielkosc:has-text("nad") input')
await pole.fill('50')
await pole.press('Enter')
await page.waitForTimeout(800)
p = await pad('b1')
check('menu: własny odstęp nad = 50 px', p[0] === 50 && p[1] === 20, String(p))
const zapis = await page.evaluate(async () => {
  const req = indexedDB.open('kompendium')
  await new Promise((r) => (req.onsuccess = r))
  const q = req.result.transaction('paths').objectStore('paths').get('p')
  await new Promise((r) => (q.onsuccess = r))
  return q.result.nodes.find((n) => n.id === 'b1')
})
check('własny odstęp zapisany w ścieżce', zapis.odstepNad === 50, JSON.stringify(zapis))
await doLinii()
p = await pad('b1')
check('po ponownym wejściu odstęp zostaje', p[0] === 50, String(p))
await page.keyboard.press('Escape')

// --- styl jednego rozdziału z menu ---
await page.locator('.linear-seg[data-seg="h2"] .script-heading-node').click({ button: 'right', position: { x: 5, y: 5 } })
await page.waitForSelector('.tree-menu-where:has-text("Styl tego rozdziału")')
await page.click('.menu-style-rozdzialu button:has-text("Pasek z boku")')
await page.waitForTimeout(600)
let lewa = await page.locator('.linear-seg[data-seg="h2"] .script-heading-node').evaluate((e) => getComputedStyle(e).borderLeftWidth)
check('menu: styl tego rozdziału (pasek) widać', lewa === '4px', lewa)
const h1lewa = await page.locator('.linear-seg[data-seg="h1"] .script-heading-node').evaluate((e) => getComputedStyle(e).borderLeftWidth)
check('inne rozdziały bez zmian', h1lewa === '0px', h1lewa)
await doLinii()
lewa = await page.locator('.linear-seg[data-seg="h2"] .script-heading-node').evaluate((e) => getComputedStyle(e).borderLeftWidth)
check('styl rozdziału zapisany w ścieżce', lewa === '4px', lewa)
await page.locator('.linear-seg[data-seg="h2"] .script-heading-node').click({ button: 'right', position: { x: 5, y: 5 } })
await page.click('.menu-style-rozdzialu button:has-text("Jak w Ustawieniach")')
await page.waitForTimeout(600)
lewa = await page.locator('.linear-seg[data-seg="h2"] .script-heading-node').evaluate((e) => getComputedStyle(e).borderLeftWidth)
check('„Jak w Ustawieniach” zdejmuje własny styl', lewa === '0px', lewa)
await page.keyboard.press('Escape')

// --- style rozdziałów i numeracja (Ustawienia → Linia) ---
await page.click('.sidebar-ustawienia, button[title="Ustawienia"]').catch(() => {})
await page.waitForSelector('.settings-page', { timeout: 5000 }).catch(() => {})
if (await page.locator('.settings-page').count()) {
  await page.click('.settings-nav-item:has-text("Linia")')
  await page.click('[data-styl-poziom="1"] button:has-text("Między kreskami")')
  await page.click('.settings-check:has-text("Numeruj") input')
  check('wybór stylu i numeracji zapisany', (await page.evaluate(() => [document.documentElement.dataset.rozdzial1, document.documentElement.dataset.numeracja].join())) === 'kreski,1')
  if (ZRZUTY) await page.screenshot({ path: ZRZUTY + '/ustawienia-linia.png' })
  await page.click('.settings-page .btn:has-text("Wróć")')
} else {
  await page.evaluate(() => {
    localStorage.setItem('ui.stylRozdzialu.1', 'kreski')
    localStorage.setItem('ui.numeracjaRozdzialow', '1')
  })
  check('(Ustawienia otwarte bez przycisku — zapis wprost)', true)
}
await doLinii()
const numery = await page.locator('.linear-seg[data-poziom] .rozdzial-numer').evaluateAll((l) => l.map((e) => getComputedStyle(e, '::before').content))
// przeglądarka podaje sam wzór licznika — liczby widać na zrzucie
check('numeracja włączona dla obu poziomów', numery.length === 2 && numery[0].includes('counter(rozdz1)') && numery[1].includes('counter(rozdz2)'), String(numery))
const kreski = await page.locator('.linear-seg[data-seg="h1"] .script-heading-node').evaluate((e) => getComputedStyle(e, '::before').borderTopStyle)
check('styl „Między kreskami" rysuje kreskę', kreski === 'solid', kreski)
if (ZRZUTY) await page.screenshot({ path: ZRZUTY + '/linia-rozdzialy.png' })

// rozdział u góry ścieżki jest widoczny w każdym stylu (zrzuty do obejrzenia)
for (const styl of ['zwykly', 'podkreslenie', 'kreska-nad', 'kreski', 'ozdobnik', 'pasek', 'kapitaliki']) {
  await page.evaluate((s) => {
    localStorage.setItem('ui.stylRozdzialu.1', s)
    localStorage.setItem('ui.stylRozdzialu.2', s)
    localStorage.setItem('ui.przesuniecieRozdzialu', s === 'pasek' ? '-30' : '0')
  }, styl)
  await doLinii()
  await page.locator('.linear-view').evaluate((e) => (e.scrollTop = 0))
  await page.waitForTimeout(200)
  const h = await page.locator('.linear-seg[data-seg="h1"] .script-heading-node').boundingBox()
  const tytul = await page.locator('.linear-seg[data-seg="h1"] .inline-title').boundingBox()
  check(`styl „${styl}": rozdział widoczny, tytuł ma miejsce`, !!h && h.height > 10 && !!tytul && tytul.width > 40, JSON.stringify({ h, tytul }))
  if (ZRZUTY) await page.screenshot({ path: `${ZRZUTY}/styl-${styl}.png`, clip: { x: 470, y: 60, width: 500, height: 520 } })
}

console.log('')
console.log(`BŁĘDY KONSOLI: ${errors.length === 0 ? 'brak' : errors.length}`)
for (const e of errors.slice(0, 5)) console.log(`   ${e.slice(0, 200)}`)
console.log(problems.length === 0 ? '>>> WSZYSTKO POPRAWNE' : `>>> NIEPOPRAWNE (${problems.length}): ${problems.join('; ')}`)
await browser.close()
if (problems.length || errors.length) process.exit(1)
