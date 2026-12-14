// ---------------------------------------------------------------------------
// Plan nauki: czas działania (od–do), przedmioty z trudnością w godzinach,
// dziennik (godziny i procent zrobiony) i progi pośrednie. Wszystko wpisuje
// użytkownik; tu są tylko rachunki:
//
//   budżet          = limit h/dzień × dni nauki
//   stałe h/dzień   D = Σ H_i / dni nauki
//   okno (po kolei) = H_i / D dni nauki
//   tempo           v = zrobiony % / godziny
//   realna trudność H = 100% / v,  zostało = H · (1 − P)
//   potrzeba h/dzień  = zostało / dni nauki do końca
//   próg „Δp% w n dni” wymaga Δp / (v · n) h/dzień
//
// Dni liczone kalendarzowo (czas lokalny), z obu końców włącznie.
// ---------------------------------------------------------------------------

export type Poziom = 'latwy' | 'sredni' | 'trudny' | 'wlasny'
export type Metoda = 'rownolegle' | 'po-kolei'

export interface Przedmiot {
  id: string
  nazwa: string
  poziom: Poziom
  /** Godziny pracy na cały okres — tylko przy poziomie „wlasny”. */
  godziny?: number
  /** Miejsce na palecie kolorów (stałe dla przedmiotu, nie zależy od kolejności). */
  kolor: number
}

export interface WpisPlanu {
  id: string
  /** Dzień nauki, RRRR-MM-DD. */
  data: string
  przedmiotId: string
  godziny: number
  /** Ile procent materiału jest zrobione PO tym dniu (łącznie, nie przyrost). */
  procent: number
}

export interface ProgPlanu {
  id: string
  przedmiotId: string
  /** Docelowy procent zrobiony… */
  procent: number
  /** …do tego dnia (RRRR-MM-DD). */
  data: string
}

export interface PlanNauki {
  id: string
  nazwa: string
  od: string
  do: string
  /** Dni tygodnia, w które się uczysz: 0 = niedziela … 6 = sobota. */
  dni: number[]
  /** Limit godzin nauki dziennie. */
  limit: number
  /** Rezerwa w procentach budżetu. */
  rezerwa: number
  /** Godziny na okres dla poziomów trudności. */
  poziomy: { latwy: number; sredni: number; trudny: number }
  metoda: Metoda
  przedmioty: Przedmiot[]
  wpisy: WpisPlanu[]
  progi: ProgPlanu[]
  utworzono: string
  zmieniono: string
}

export const POZIOMY: { value: Exclude<Poziom, 'wlasny'>; label: string }[] = [
  { value: 'latwy', label: 'Łatwy' },
  { value: 'sredni', label: 'Średni' },
  { value: 'trudny', label: 'Trudny' },
]

export const KOLOROW = 8

// --- daty ------------------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, '0')
export const naTekst = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const zTekstu = (s: string) => {
  const [r, m, d] = s.split('-').map(Number)
  return new Date(r, (m || 1) - 1, d || 1)
}
export const dzisiaj = () => naTekst(new Date())
export const dodajDni = (s: string, n: number) => {
  const d = zTekstu(s)
  d.setDate(d.getDate() + n)
  return naTekst(d)
}
/** Różnica w dniach kalendarzowych b − a. */
export const roznicaDni = (a: string, b: string) =>
  Math.round((zTekstu(b).getTime() - zTekstu(a).getTime()) / 86_400_000)

/** Ile dni nauki (wybranych dni tygodnia) jest w [a, b], z obu końców włącznie. */
export function dniNauki(plan: Pick<PlanNauki, 'dni'>, a: string, b: string): number {
  if (b < a || !plan.dni.length) return 0
  const wszystkie = roznicaDni(a, b) + 1
  const pelneTygodnie = Math.floor(wszystkie / 7)
  let ile = pelneTygodnie * plan.dni.length
  const start = zTekstu(a).getDay()
  for (let i = 0; i < wszystkie % 7; i++) if (plan.dni.includes((start + i) % 7)) ile++
  return ile
}

/** Dzień, w którym kończy się `n` dni nauki liczonych od `a` (n może być ułamkiem). */
export function poDniachNauki(plan: Pick<PlanNauki, 'dni'>, a: string, n: number): string {
  if (!plan.dni.length || n <= 0) return a
  let d = a
  let zostalo = Math.ceil(n - 1e-9)
  for (let i = 0; i < 4000; i++) {
    if (plan.dni.includes(zTekstu(d).getDay())) {
      zostalo--
      if (zostalo <= 0) return d
    }
    d = dodajDni(d, 1)
  }
  return d
}

// --- przedmioty ------------------------------------------------------------

/** Zakładana trudność przedmiotu w godzinach. */
export const godzinyPrzedmiotu = (plan: PlanNauki, p: Przedmiot) =>
  p.poziom === 'wlasny' ? (p.godziny ?? 0) : plan.poziomy[p.poziom]

export interface Czas {
  dniKalendarz: number
  dniNauki: number
  tygodnie: number
  budzet: number
  budzetZRezerwa: number
  sumaH: number
  /** Stałe godziny dziennie, gdy rozłożyć wszystko równo. */
  D: number
}

export function czas(plan: PlanNauki): Czas {
  const dniKalendarz = Math.max(0, roznicaDni(plan.od, plan.do) + 1)
  const dn = dniNauki(plan, plan.od, plan.do)
  const sumaH = plan.przedmioty.reduce((s, p) => s + godzinyPrzedmiotu(plan, p), 0)
  return {
    dniKalendarz,
    dniNauki: dn,
    tygodnie: dniKalendarz / 7,
    budzet: plan.limit * dn,
    budzetZRezerwa: plan.limit * dn * (1 - plan.rezerwa / 100),
    sumaH,
    D: dn ? sumaH / dn : 0,
  }
}

export interface Okno {
  od: string
  do: string
  /** Dni nauki w oknie (ułamkowe przy metodzie „po kolei”). */
  dni: number
  /** Godziny dziennie w oknie według planu. */
  hDzien: number
  /** Planowany przyrost procentu na dzień nauki. */
  przyrost: number
}

/** Rozkłada godziny przedmiotów na dni nauki od `start` do końca planu:
 *  równolegle każdy przez cały ten czas, po kolei — okno = godziny / D dni,
 *  gdzie D = suma godzin / dni nauki. Przedmiot bez godzin nie dostaje okna. */
function ulozOkna(plan: PlanNauki, start: string, godziny: Map<string, number>, trudnosc: Map<string, number>) {
  const dn = dniNauki(plan, start, plan.do)
  const suma = [...godziny.values()].reduce((s, x) => s + x, 0)
  const D = dn ? suma / dn : 0
  const wynik = new Map<string, Okno>()
  const przyrost = (id: string, hDzien: number) => {
    const H = trudnosc.get(id) ?? 0
    return H ? (hDzien / H) * 100 : 0
  }
  if (plan.metoda === 'rownolegle' || !D) {
    for (const p of plan.przedmioty) {
      const hDzien = dn ? (godziny.get(p.id) ?? 0) / dn : 0
      wynik.set(p.id, { od: start, do: plan.do, dni: dn, hDzien, przyrost: przyrost(p.id, hDzien) })
    }
    return wynik
  }
  let zuzyte = 0
  for (const p of plan.przedmioty) {
    const h = godziny.get(p.id) ?? 0
    if (h <= 0) {
      wynik.set(p.id, { od: start, do: start, dni: 0, hDzien: 0, przyrost: 0 })
      continue
    }
    const dni = h / D
    // początek: pierwszy dzień nauki po zużytych (całe dni; ułamek dzieli dzień)
    const od = poDniachNauki(plan, start, Math.floor(zuzyte + 1e-9) + 1)
    const doDnia = poDniachNauki(plan, start, zuzyte + dni)
    wynik.set(p.id, { od, do: doDnia, dni, hDzien: D, przyrost: przyrost(p.id, D) })
    zuzyte += dni
  }
  return wynik
}

/** Okna z pierwotnego planu, liczone od początku okresu. To linia odniesienia:
 *  „ile powinno być zrobione”, linia planu na wykresie. */
export function oknaPlanu(plan: PlanNauki): Map<string, Okno> {
  const H = new Map(plan.przedmioty.map((p) => [p.id, godzinyPrzedmiotu(plan, p)]))
  return ulozOkna(plan, plan.od, H, H)
}

/** Okna od dziś: to, co ZOSTAŁO, rozłożone na dni nauki od dziś do końca.
 *  Pominięty dzień nie każe nadrabiać wszystkiego naraz — praca się przesuwa,
 *  a godziny dziennie rosną po trochu. Przed początkiem planu = plan pierwotny. */
export function okna(plan: PlanNauki, dzis = dzisiaj()): Map<string, Okno> {
  if (dzis <= plan.od) return oknaPlanu(plan)
  const zostalo = new Map<string, number>()
  const trudnosc = new Map<string, number>()
  for (const p of plan.przedmioty) {
    const m = pomiar(plan, p)
    zostalo.set(p.id, m.zostalo)
    trudnosc.set(p.id, m.H)
  }
  return ulozOkna(plan, dzis, zostalo, trudnosc)
}

// --- postęp ----------------------------------------------------------------

const wpisyPrzedmiotu = (plan: PlanNauki, id: string) =>
  plan.wpisy
    .map((w, i) => ({ w, i }))
    .filter(({ w }) => w.przedmiotId === id)
    .sort((a, b) => (a.w.data === b.w.data ? a.i - b.i : a.w.data < b.w.data ? -1 : 1))
    .map(({ w }) => w)

/** Co wynika z samego dziennika: procent, godziny, tempo, trudność, ile zostało. */
function pomiar(plan: PlanNauki, p: Przedmiot) {
  const Hplan = godzinyPrzedmiotu(plan, p)
  let godziny = 0
  let P = 0
  const punkty: Postep['punkty'] = []
  for (const w of wpisyPrzedmiotu(plan, p.id)) {
    godziny += w.godziny
    P = w.procent
    punkty.push({ data: w.data, P, godziny, H: godziny > 0 && P > 0 ? (100 * godziny) / P : null })
  }
  const v = godziny > 0 && P > 0 ? P / godziny : null
  const H = v ? 100 / v : Hplan
  const zostalo = Math.max(0, H * (1 - Math.min(P, 100) / 100))
  return { P, godziny, v, Hplan, H, zostalo, punkty }
}

export interface Postep {
  /** Procent zrobiony (z ostatniego wpisu). */
  P: number
  godziny: number
  /** Tempo: procent na godzinę; null, gdy jeszcze brak danych. */
  v: number | null
  /** Zakładana trudność (godziny). */
  Hplan: number
  /** Realna trudność z tempa (godziny); bez danych = zakładana. */
  H: number
  zostalo: number
  /** Do kiedy (koniec okna od dziś). */
  koniec: string
  /** Dni nauki od dziś (albo od początku okna) do końca. */
  dniDoKonca: number
  /** Potrzebne godziny dziennie; null, gdy nie ma już dni. */
  potrzeba: number | null
  /** Ile procent powinno być zrobione dziś według planu pierwotnego. */
  planDzis: number
  /** Kolejne punkty (data, P, realna trudność po tym dniu) — do wykresów. */
  punkty: { data: string; P: number; godziny: number; H: number | null }[]
}

export function postep(plan: PlanNauki, p: Przedmiot, dzis = dzisiaj()): Postep {
  const m = pomiar(plan, p)
  const okno = okna(plan, dzis).get(p.id)!
  const pierwotne = oknaPlanu(plan).get(p.id)!
  const start = dzis > okno.od ? dzis : okno.od
  const dniDoKonca = dniNauki(plan, start, okno.do)
  const wOknie = dniNauki(plan, pierwotne.od, dzis < pierwotne.do ? dzis : pierwotne.do)
  const planDzis = dzis < pierwotne.od ? 0 : Math.min(100, pierwotne.dni ? (wOknie / pierwotne.dni) * 100 : 100)
  return {
    ...m,
    koniec: okno.do,
    dniDoKonca,
    potrzeba: m.zostalo <= 0 ? 0 : dniDoKonca ? m.zostalo / dniDoKonca : null,
    planDzis,
  }
}

// --- progi pośrednie -------------------------------------------------------

export interface WynikProgu {
  prog: ProgPlanu
  /** Ile procent brakuje. */
  dp: number
  /** Dni nauki od dziś do progu. */
  n: number
  /** Tempo użyte w rachunku (zmierzone albo z zakładanej trudności). */
  v: number
  zmierzone: boolean
  /** Godziny potrzebne łącznie i dziennie. */
  godziny: number
  hDzien: number | null
  /** Czy do tego dnia suma potrzeb wszystkich progów mieści się w limicie × dni. */
  miesciSie: boolean
  /** Suma potrzeb (h) i dostępne godziny do tego dnia. */
  suma: number
  dostepne: number
}

export function progi(plan: PlanNauki, dzis = dzisiaj()): WynikProgu[] {
  const posortowane = [...plan.progi].sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0))
  const wyniki = posortowane.map((prog) => {
    const przedmiot = plan.przedmioty.find((x) => x.id === prog.przedmiotId)
    const st = przedmiot ? postep(plan, przedmiot, dzis) : null
    const v = st?.v ?? (st && st.Hplan ? 100 / st.Hplan : 0)
    const dp = Math.max(0, prog.procent - (st?.P ?? 0))
    const n = dniNauki(plan, dzis, prog.data)
    const godziny = v ? dp / v : 0
    return {
      prog,
      dp,
      n,
      v,
      zmierzone: !!st?.v,
      godziny,
      hDzien: dp <= 0 ? 0 : n && v ? dp / (v * n) : null,
      miesciSie: true,
      suma: 0,
      dostepne: 0,
    }
  })
  // Do każdego terminu: suma potrzeb ≤ limit × dni. Dwa progi jednego
  // przedmiotu się nie sumują — późniejszy zawiera wcześniejszy, liczy się większy.
  for (const w of wyniki) {
    const naPrzedmiot = new Map<string, number>()
    for (const x of wyniki) {
      if (x.prog.data > w.prog.data) continue
      const id = x.prog.przedmiotId
      naPrzedmiot.set(id, Math.max(naPrzedmiot.get(id) ?? 0, x.godziny))
    }
    w.suma = [...naPrzedmiot.values()].reduce((s, h) => s + h, 0)
    w.dostepne = plan.limit * w.n
    w.miesciSie = w.suma <= w.dostepne + 1e-9
  }
  return wyniki
}

// --- nowy plan -------------------------------------------------------------

export function nowyPlan(): PlanNauki {
  const teraz = new Date().toISOString()
  const od = dzisiaj()
  return {
    id: crypto.randomUUID(),
    nazwa: 'Semestr',
    od,
    do: dodajDni(od, 15 * 7 - 1),
    dni: [1, 2, 3, 4, 5],
    limit: 5,
    rezerwa: 15,
    poziomy: { latwy: 50, sredni: 80, trudny: 130 },
    metoda: 'rownolegle',
    przedmioty: [],
    wpisy: [],
    progi: [],
    utworzono: teraz,
    zmieniono: teraz,
  }
}

/** Pierwszy wolny kolor — przedmiot zachowuje go na zawsze. */
export function wolnyKolor(plan: PlanNauki): number {
  const zajete = new Set(plan.przedmioty.map((p) => p.kolor))
  for (let i = 0; i < KOLOROW; i++) if (!zajete.has(i)) return i
  return plan.przedmioty.length % KOLOROW
}
