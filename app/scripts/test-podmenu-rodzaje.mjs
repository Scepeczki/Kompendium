// Menu pod prawym przyciskiem w ścieżce: lista rodzajów kafelka nie może
// znikać, gdy myszka jedzie do niej przez szparę albo na skos przez sąsiednią
// pozycję (zgłoszenie z 15.12: znikała natychmiast po zjechaniu z „Kafelek").
import { chromium } from 'playwright'
import { nazwij } from './lib.mjs'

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

await page.click('button[title*="Nowa ścieżka"]')
await nazwij(page, 'Ścieżka')
// widok Mapa zdjęty (1.1.1) — to samo menu rodzajów jest w Linii, w pasku „Dołóż”
await page.waitForSelector('.linear-append')
const flow = await page.locator('.linear-append').boundingBox()
const przycisk = '.linear-append .dodaj-kafelek-pasek > .btn-dolacz:has-text("Kafelek")'

const otworzMenu = async () => {
  await page.mouse.move(5, 5)
  await page.waitForTimeout(600)
}
const rodzaje = '.linear-append .dodaj-kafelek-pasek:has(> .btn-dolacz:has-text("Kafelek")) .dodaj-kafelek-rodzaje'

// 1. najazd na „Kafelek”, potem powoli na skos w dół do 3. rodzaju na liście
await otworzMenu()
const kafelek = { ...(await page.locator(przycisk).boundingBox()) }
await page.mouse.move(kafelek.x + kafelek.width / 2, kafelek.y + kafelek.height / 2)
await page.waitForSelector(rodzaje, { state: 'visible' })
const cel = page.locator(`${rodzaje} .tree-menu-item`).nth(2)
const celNazwa = (await cel.innerText()).trim()
const c = await cel.boundingBox()
// 25 kroków co ~16 ms: tak jedzie zwykła ręka, przez szparę i sąsiednie pozycje
await page.mouse.move(c.x + 20, c.y + c.height / 2, { steps: 25 })
check('lista rodzajów została po przejeździe na skos', await page.locator(rodzaje).isVisible())
await page.mouse.click(c.x + 20, c.y + c.height / 2)
await page.waitForTimeout(400)
check('klik w rodzaj tworzy kafelek', (await page.locator('.linear-seg').count()) === 1, celNazwa)

// 2. krótkie zjechanie poza listę (np. o kilka pikseli) nie zamyka jej od razu
await otworzMenu()
// pasek „Dołóż” zjechał niżej pod nowy kafelek
Object.assign(kafelek, await page.locator(przycisk).boundingBox())
await page.mouse.move(kafelek.x + kafelek.width / 2, kafelek.y + kafelek.height / 2)
await page.waitForSelector(rodzaje, { state: 'visible' })
const lista = await page.locator(rodzaje).boundingBox()
await page.mouse.move(lista.x + lista.width + 6, lista.y + 20)
await page.waitForTimeout(150)
check('chwilowe wyjście poza listę jej nie zamyka', await page.locator(rodzaje).isVisible())
await page.mouse.move(lista.x + 20, lista.y + 20)
await page.waitForTimeout(600)
check('powrót na listę ją utrzymuje', await page.locator(rodzaje).isVisible())

// 3. dłuższe wyjście zamyka listę (nie zostaje wisząca)
await page.mouse.move(5, 5)
await page.waitForTimeout(700)
check('dłuższe wyjście zamyka listę', !(await page.locator(rodzaje).isVisible()))

check('bez błędów w konsoli', errors.length === 0, errors.slice(0, 3).join(' | '))
await browser.close()
if (problems.length) {
  console.log(`\n${problems.length} problem(y)`)
  process.exit(1)
}
console.log('\nWszystko w porządku.')
