// Plan nauki: tworzenie planu, czas, przedmioty (równolegle / po kolei),
// dziennik, postęp z wykresami, progi pośrednie, zapis po odświeżeniu, Ctrl+Z.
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

const otworz = async () => {
  await page.click('button[title^="Plan nauki"]')
  await page.waitForSelector('.plan')
}
await otworz()
await page.click('text=Utwórz plan')
await page.waitForSelector('.plan-karta')

await page.locator('.plan-czas-pola label:has-text("Od") input').fill('2027-02-22')
await page.locator('.plan-czas-pola label:has-text("Do") input').fill('2027-06-06')
await page.waitForTimeout(200)
const okres = await page.locator('.plan-kafel:has-text("Okres")').innerText()
check('okres 15 tygodni, 75 dni nauki', okres.includes('15 tyg') && okres.includes('105 dni, w tym 75'), okres.replace(/\n/g, ' | '))

for (let i = 0; i < 3; i++) await page.click('text=+ Przedmiot')
const nazwy = ['Analiza', 'Algebra', 'Logika']
for (let i = 0; i < 3; i++) {
  const pole = page.locator('.plan-pole-nazwa').nth(i)
  await pole.fill(nazwy[i])
  await pole.press('Enter')
}
const poziomy = page.locator('.plan-tabela').first().locator('select')
await poziomy.nth(0).selectOption('trudny')
await poziomy.nth(1).selectOption('trudny')
await page.waitForTimeout(200)
const stale = await page.locator('.plan-kafel:has-text("Stałe godziny")').innerText()
check('2 trudne + 1 średni: 340 h, 4,5 h dziennie', stale.includes('4,5 h'), stale.replace(/\n/g, ' | '))
const trud = await page.locator('.plan-kafel:has-text("Trudność łącznie")').innerText()
check('trudność łącznie 340 h', trud.includes('340 h'), trud.replace(/\n/g, ' | '))

await page.click('.plan-przelacznik >> text=Po kolei')
await page.waitForTimeout(200)
const okno2 = await page.locator('.plan-tabela').first().locator('tbody tr').nth(1).locator('.plan-okno').innerText()
check('po kolei: Algebra od 1 kwietnia', okno2.startsWith('1 kwi'), okno2)
check('harmonogram ma 3 wiersze', (await page.locator('.plan-harm-wiersz').count()) === 3)

// dni w przedmiocie: 20 dni × limit 5 = 100 h
const dniPole = page.locator('.plan-tabela').first().locator('tbody tr').nth(2).locator('td.num input').nth(1)
await dniPole.fill('20')
await dniPole.press('Enter')
await page.waitForTimeout(200)
const godz3 = await page.locator('.plan-tabela').first().locator('tbody tr').nth(2).locator('td.num input').first().inputValue()
check('20 dni przy limicie 5 h = 100 h', godz3 === '100', godz3)

// dziennik
const wpisz = async (dataS, nazwa, g, p) => {
  const f = page.locator('.plan-formularz').first()
  await f.locator('input[type=date]').fill(dataS)
  await f.locator('select').selectOption({ label: nazwa })
  await f.locator('input[placeholder="godziny"]').fill(String(g))
  await f.locator('input[placeholder^="%"]').fill(String(p))
  await f.locator('text=Dodaj wpis').click()
}
await wpisz('2027-02-22', 'Analiza', 2, 2)
await wpisz('2027-02-23', 'Analiza', 2, 3)
await page.waitForTimeout(200)
const wiersz = await page.locator('.plan-karta:has(h3:text("Postęp")) tbody tr').first().innerText()
check('tempo 0,75%/h i realna trudność 133 h', wiersz.includes('0,75%/h') && wiersz.includes('133 h'), wiersz.replace(/\s+/g, ' '))
check('dwa wykresy', (await page.locator('.plan-wykres svg').count()) === 2)
check('2 wpisy w dzienniku', (await page.locator('.plan-wpisy li').count()) === 2)

// dymek na wykresie
const svg = page.locator('.plan-wykres svg').first()
await svg.scrollIntoViewIfNeeded()
const b = await svg.boundingBox()
await page.mouse.move(b.x + b.width * 0.1, b.y + b.height / 2)
check('dymek po najechaniu', await page.locator('.plan-dymek').isVisible())

// progi
const fp = page.locator('.plan-karta:has(h3:text("Progi")) .plan-formularz')
await fp.locator('select').selectOption({ label: 'Analiza' })
await fp.locator('input[placeholder="cel %"]').fill('30')
await fp.locator('input[type=date]').fill('2027-03-19')
await fp.locator('text=Dodaj próg').click()
await page.waitForTimeout(200)
const prog = await page.locator('.plan-karta:has(h3:text("Progi")) tbody tr').first().innerText()
check('próg: brakuje 27%, ocena mieści się', prog.includes('27%') && /tak|nie/.test(prog), prog.replace(/\s+/g, ' '))
check('próg na harmonogramie', (await page.locator('.plan-harm-prog').count()) === 1)

if (ZRZUTY) {
  await page.locator('.plan-tresc').evaluate((e) => (e.scrollTop = 0))
  await page.screenshot({ path: `${ZRZUTY}/plan-1.png` })
  await page.locator('.plan-karta:has(h3:text("Postęp"))').scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${ZRZUTY}/plan-2.png` })
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
  await page.screenshot({ path: `${ZRZUTY}/plan-3-ciemny.png` })
  await page.evaluate(() => (document.documentElement.dataset.theme = 'light'))
}

// Ctrl+Z przywraca usunięty wpis
await page.locator('.plan-wpisy li button').first().click()
await page.waitForTimeout(200)
check('wpis usunięty', (await page.locator('.plan-wpisy li').count()) === 1)
await page.locator('.plan h3').first().click()
await page.keyboard.press('Control+z')
await page.waitForTimeout(400)
check('Ctrl+Z przywraca wpis', (await page.locator('.plan-wpisy li').count()) === 2)

// plan zaczęty w przeszłości, bez wpisów: praca przesuwa się od dziś, a nie
// spada cała na jeden dzień (zgłoszenie z 14.12)
{
  const dzien = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10) }
  await page.locator('.plan-czas-pola label:has-text("Od") input').fill(dzien(-70))
  await page.locator('.plan-czas-pola label:has-text("Do") input').fill(dzien(70))
  await page.waitForTimeout(300)
  const potrzeby = await page.locator('.plan-karta:has(h3:text("Postęp")) tbody tr td:last-child').allInnerTexts()
  const liczby = potrzeby.map((t) => parseFloat(t.replace(',', '.')))
  check('plan zaczęty wcześniej: nic nie spada na jeden dzień', liczby.every((x) => x > 0) && Math.max(...liczby) < 1.3 * Math.min(...liczby), potrzeby.join(' | '))
}

// po odświeżeniu wszystko zostaje
await page.reload()
await page.waitForSelector('text=Kompendium')
await otworz()
await page.waitForSelector('.plan-pole-nazwa')
const poOdswiezeniu = await page.locator('.plan-pole-nazwa').evaluateAll((e) => e.map((x) => x.value))
check('przedmioty po odświeżeniu', poOdswiezeniu.join(',') === 'Analiza,Algebra,Logika', poOdswiezeniu.join(','))
check('metoda po odświeżeniu', (await page.locator('.plan-przelacznik .wybrany').innerText()) === 'Po kolei')

check('bez błędów w konsoli', errors.length === 0, errors.slice(0, 3).join(' | '))
await browser.close()
if (problems.length) {
  console.log(`\n${problems.length} problem(y)`)
  process.exit(1)
}
console.log('\nWszystko w porządku.')
