import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { BlockTypes } from '../blockTypes'
import { Icon } from './Icon'
import { przewijaUzytkownik } from '../przewijanie'
import { POZIOM_MAX, type Concept, type PathNode, type PoziomRozdzialu } from '../types'

export interface OutlineItem {
  /** id elementu nagłówka w dokumencie (do przewijania). */
  domId: string
  /** id węzła ścieżki — po nim przestawiamy kolejność przeciąganiem. */
  nodeId: string
  text: string
  /** 1–6 = rozdział i podrozdziały; 'kafelek' = pozycja pod rozdziałem. */
  level: PoziomRozdzialu | 'kafelek'
  /** Kolor rodzaju — żeby definicje odróżniały się od twierdzeń wzrokiem. */
  barwa?: string
  /** Kuleczka bez wypełnienia: komentarz, który nie wchodzi do skryptu. */
  pusta?: boolean
  /** Ostatni kafelek sektora: zadania z listy na jego końcu. */
  zadania?: { sektorId: string; lista: { id: string; text: string }[] }
}

/** Wydarzenie: pokaż to zadanie na liście na końcu sektora (rozwiń listę i je). */
export const POKAZ_ZADANIE = 'komp-pokaz-zadanie'
/** Spis pokazuje zadania sektorów (kuleczka / zmniejszona lista). */
const ZADANIA_W_SPISIE = 'spis.zadania'

/** Spis ścieżki: rozdziały, a pod nimi wszystko, co w nich stoi — definicje,
 *  twierdzenia, przykłady i notatki. Wspólny dla Linii i Skryptu. */
export function pozycjeSpisu(
  nodes: PathNode[],
  klocek: (id: string) => Concept | undefined,
  typy: BlockTypes,
): OutlineItem[] {
  return nodes.map((n) => {
    if (n.kind === 'heading') {
      return { domId: outlineId(n.id), nodeId: n.id, text: n.text, level: n.level }
    }
    if (n.kind === 'text' || n.kind === 'comment') {
      // notatka nie ma nazwy — bierzemy jej pierwszą linijkę, żeby dało się
      // ją poznać, a gdy jest pusta, zostaje samo słowo
      const pierwsza = (n.text ?? '')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, 'Zdjęcie')
        .split('\n')
        .find((w) => w.trim() !== '')
        ?.trim()
      return {
        domId: n.id,
        nodeId: n.id,
        text: pierwsza ? pierwsza.slice(0, 60) : n.kind === 'comment' ? 'Komentarz' : 'Notatka',
        level: 'kafelek' as const,
        pusta: n.kind === 'comment',
      }
    }
    if (n.kind === 'fusion') {
      return {
        domId: n.id,
        nodeId: n.id,
        text: n.name,
        level: 'kafelek' as const,
        barwa: n.type ? typy.def(n.type).color : undefined,
      }
    }
    const c = klocek(n.conceptId)
    return {
      domId: n.id,
      nodeId: n.id,
      text: n.nazwa ?? c?.name ?? '(usunięty kafelek)',
      level: 'kafelek' as const,
      barwa: c ? typy.def(c.type).color : undefined,
    }
  })
}

/** Przeciąganie pozycji spisu — własny typ, żeby nie mieszać się z kafelkami
 *  ciągniętymi z listy po lewej. */
const MIME = 'text/x-komp-spis'

/** Własna wielkość rozdziału — CSS przelicza ją tak samo jak domyślną. */
export const stylRozdzialu = (rozmiar?: number) =>
  rozmiar ? ({ '--rozmiar': `${rozmiar}px` } as React.CSSProperties) : undefined

/** Własna wielkość tekstu jednego kafelka: nadpisuje wartość z Ustawień tylko w nim. */
export const stylTekstu = (rozmiar?: number) =>
  rozmiar ? ({ '--tekst-kafelka': `${rozmiar}px` } as React.CSSProperties) : undefined

/** Rozdział obejmuje wszystko aż do następnego rozdziału tego samego lub
 *  wyższego poziomu — tak jak w Wordzie. `poziomy` to lista pozycji ścieżki:
 *  liczba przy rozdziale, null przy kafelku. Wynik: indeks tuż za sekcją. */
export function koniecSekcji(poziomy: (number | null)[], i: number): number {
  let j = i + 1
  while (j < poziomy.length && (poziomy[j] === null || (poziomy[j] as number) > (poziomy[i] as number))) j++
  return j
}

/** Najgłębszy poziom w sekcji — zmiana poziomu przesuwa ją całą, więc to on
 *  mówi, jak nisko da się ją jeszcze zepchnąć. */
export const najglebszyPoziom = (poziomy: (number | null)[], i: number) =>
  Math.max(...poziomy.slice(i, koniecSekcji(poziomy, i)).map((p) => p ?? 0))

/** Gdzie naprawdę wyląduje przeniesiona sekcja, gdy upuszczono ją w szczelinie
 *  `g`. Nie staje między kafelkami, bo te za nią zaczęłyby należeć do niej:
 *  jadąc w dół, mija je do następnego rozdziału, a jadąc w górę, cofa się przed
 *  rozdział, do którego należą. Gdyby w górę też szła naprzód, z kafelków
 *  sąsiedniego rozdziału wracałaby na swoje miejsce i nic by się nie działo.
 *  Null: to miejsce leży w niej samej. */
export function ladowanieSekcji(poziomy: (number | null)[], start: number, g: number) {
  if (g >= start && g <= koniecSekcji(poziomy, start)) return null
  const krok = g < start ? -1 : 1
  let cel = g
  while (cel > 0 && cel < poziomy.length && poziomy[cel] === null) cel += krok
  return cel
}

/** Identyfikator elementu nagłówka — wspólny dla spisu i samego dokumentu. */
export const outlineId = (nodeId: string) => `outline-${nodeId}`

/** Element, do którego prowadzi pozycja spisu. Rozdziały mają własne `id`,
 *  a kafelki znajdujemy po znaczniku segmentu — nie mają nagłówka w treści. */
const znajdz = (domId: string): HTMLElement | null =>
  // zadania sektora: lista na końcu sektora, a póki nie narysowana — jego ostatni kafelek
  (domId.startsWith('zadania:')
    ? ((document.querySelector(`[data-pasek-zadan="${domId.split(':')[1]}"]`) as HTMLElement | null) ??
      (document.querySelector(`[data-seg="${domId.split(':')[2]}"]`) as HTMLElement | null))
    : null) ??
  document.getElementById(domId) ??
  (document.querySelector(`[data-seg="${domId}"]`) as HTMLElement | null)

/** Najbliższy rodzic, który przewija się w pionie — także gdy treść jeszcze
 *  się w nim mieści (doczytuje się). */
function przewijanyRodzic(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY
    if (oy === 'auto' || oy === 'scroll') return p
  }
  return null
}

/** Najbliższy przewijany rodzic elementu (widok Skryptu albo Linii). */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY
    if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p
  }
  return null
}

interface Props {
  items: OutlineItem[]
  /** Przestawienie kolejności przeciąganiem w spisie. Bez tego spis jest
   *  tylko do czytania (tak działa Skrypt). */
  onMove?: (nodeId: string, afterId: string | null, beforeId: string | null) => void
  /** Przeniesienie rozdziału z całą zawartością. */
  onMoveSekcja?: (ids: string[], afterId: string | null, beforeId: string | null) => void
  /** Kafelek, przy którym właśnie się pracuje — w spisie jest wyróżniony. */
  biezacy?: string | null
  /** Zmiana ważności rozdziału. Bez tego strzałek nie ma (tak działa Skrypt). */
  onPoziom?: (nodeId: string, level: PoziomRozdzialu) => void
  /** Prawy przycisk na rozdziale: dokładny poziom i własna wielkość. */
  onMenu?: (e: React.MouseEvent, nodeId: string) => void
  /** Ścieżka spisu: pod tym kluczem spis pamięta, które rozdziały są
   *  rozwinięte i dokąd był przewinięty — po powrocie do ścieżki jest tak samo. */
  pamiec?: string
}

interface PamiecSpisu {
  otwarte?: string[]
  zwiniete?: string[]
  /** Bieżący rozdział (podświetlony) — po powrocie ten sam, bez liczenia od nowa. */
  aktywny?: string | null
  /** Rozdziały otwarte przez samo czytanie (zwiną się, gdy czytanie pójdzie dalej). */
  samOtwarte?: string[]
  przewiniecie?: number
}
const kluczSpisu = (p: string) => `ui.spis.${p}`
function wczytajSpis(p?: string): PamiecSpisu {
  if (!p) return {}
  try {
    return (JSON.parse(localStorage.getItem(kluczSpisu(p)) ?? '{}') as PamiecSpisu) ?? {}
  } catch {
    return {}
  }
}
function zapiszSpis(p: string | undefined, zmiana: PamiecSpisu) {
  if (!p) return
  try {
    localStorage.setItem(kluczSpisu(p), JSON.stringify({ ...wczytajSpis(p), ...zmiana }))
  } catch {
    /* pełna pamięć przeglądarki — spis po prostu nie zapamięta */
  }
}

/** Kafelki przed pierwszym rozdziałem zwijają się jak rozdział o tym id. */
const POCZATEK = '__poczatek'

const SZEROKOSC = 'ui.outlineWidth'
const RODZAJ = 'ui.outlineRodzaj'
const MIN_SZER = 160
const MAX_SZER = 560

/** Spis treści ścieżki (jak konspekt w Google Docs): lista rozdziałów po
 *  lewej, klik przewija do miejsca, bieżący rozdział jest podświetlony.
 *  Panel można schować — wybór jest zapamiętywany. */
export function Outline({ items, onMove, onMoveSekcja, biezacy, onPoziom, onMenu, pamiec }: Props) {
  const [zapamietany] = useState(() => wczytajSpis(pamiec))
  /** Dwa spisy w jednym miejscu. Ogólny to same rozdziały i podrozdziały,
   *  szczegółowy dokłada skrótowo każdy kafelek z jego rodzajem. */
  const [rodzaj, setRodzaj] = useState<'ogolny' | 'szczegolowy'>(() =>
    localStorage.getItem(RODZAJ) === 'szczegolowy' ? 'szczegolowy' : 'ogolny',
  )
  useEffect(() => {
    localStorage.setItem(RODZAJ, rodzaj)
  }, [rodzaj])
  const szczegolowy = rodzaj === 'szczegolowy'
  const [pokazZadania, setPokazZadania] = useState(() => localStorage.getItem(ZADANIA_W_SPISIE) !== '0')
  useEffect(() => {
    localStorage.setItem(ZADANIA_W_SPISIE, pokazZadania ? '1' : '0')
  }, [pokazZadania])
  const maZadania = items.some((it) => it.zadania?.lista.length)

  const [open, setOpen] = useState(() => {
    const zapamietane = localStorage.getItem('ui.outline')
    if (zapamietane === '0') return false
    if (zapamietane === '1') return true
    // Pierwszy raz na tym urządzeniu. Na dużym ekranie spis stoi obok treści
    // i pomaga; na telefonie jest szufladą, która zasłania to, co się czyta —
    // więc tam startuje schowany i wyjeżdża dopiero na życzenie.
    return !window.matchMedia('(max-width: 760px)').matches
  })
  useEffect(() => {
    localStorage.setItem('ui.outline', open ? '1' : '0')
  }, [open])

  /** Szerokość spisu — długie nazwy twierdzeń nie mieszczą się w 210 px,
   *  a przy krótkich szkoda miejsca na tekst. Wybór zostaje zapamiętany. */
  const [szer, setSzer] = useState(() => {
    const z = Number(localStorage.getItem(SZEROKOSC))
    // 210 to dawna szerokość domyślna, zapamiętana także bez przeciągania
    return z >= MIN_SZER && z <= MAX_SZER && z !== 210 ? z : 222
  })
  // Liczymy PRZESUNIĘCIE myszy, a nie jej pozycję na ekranie: spis nie zaczyna
  // się przy krawędzi okna (po lewej stoi lista kafelków), więc sama pozycja
  // dawałaby szerokość powiększoną o wszystko, co jest przed spisem.
  const ciagnieRef = useRef<{ x: number; szer: number } | null>(null)
  useEffect(() => {
    const rusz = (e: MouseEvent) => {
      const start = ciagnieRef.current
      if (!start) return
      e.preventDefault()
      const chce = start.szer + (e.clientX - start.x)
      setSzer(Math.min(MAX_SZER, Math.max(MIN_SZER, chce)))
    }
    const puszcz = () => {
      if (!ciagnieRef.current) return
      ciagnieRef.current = null
      document.body.classList.remove('ciagne-szerokosc')
    }
    window.addEventListener('mousemove', rusz)
    window.addEventListener('mouseup', puszcz)
    return () => {
      window.removeEventListener('mousemove', rusz)
      window.removeEventListener('mouseup', puszcz)
    }
  }, [])
  useEffect(() => {
    localStorage.setItem(SZEROKOSC, String(szer))
  }, [szer])

  /** Przeciąganie w spisie: co jedzie i gdzie wyląduje.
   *  `pos` liczymy jak w Linii — górna połowa wiersza znaczy „przed", dolna
   *  „po" — żeby jedna szczelina miała jeden opis. */
  const ciagniety = useRef<string | null>(null)
  /** Czy to rozdział: jedzie wtedy z całą zawartością. */
  const ciagnietaSekcja = useRef(false)
  const [wskaz, setWskaz] = useState<{ nodeId: string; pos: 'before' | 'after' } | null>(
    null,
  )

  const [active, setActive] = useState<string | null>(() => zapamietany.aktywny ?? null)
  const activeRef = useRef(active)
  activeRef.current = active
  useEffect(() => {
    zapiszSpis(pamiec, { aktywny: active })
  }, [pamiec, active])

  /** Rozwinięte rozdziały spisu szczegółowego. Reszta to rząd kuleczek. */
  const [otwarte, setOtwarte] = useState<Set<string>>(() => new Set(zapamietany.otwarte ?? []))
  /** W spisie ogólnym odwrotnie: wszystko widać, dopóki się czegoś nie zwinie. */
  const [zwinieteOgolne, setZwinieteOgolne] = useState<Set<string>>(() => new Set(zapamietany.zwiniete ?? []))
  const lista = useRef<HTMLUListElement>(null)
  useEffect(() => {
    zapiszSpis(pamiec, { otwarte: [...otwarte], zwiniete: [...zwinieteOgolne], samOtwarte: samOtwarte.current })
  }, [pamiec, otwarte, zwinieteOgolne])
  /** Przewinięcie spisu: ustawiane raz, gdy spis ma już wiersze, a potem
   *  trzymane, gdy wiersze jeszcze się układają (rzędy kuleczek) — przez
   *  obserwatora wysokości, bez odpytywania. Kończy się, gdy użytkownik sam
   *  dotknie spisu (kółko, dotyk, klik). */
  const przewinietyRef = useRef(false)
  const trzymajRef = useRef<(() => void) | null>(null)
  useLayoutEffect(() => {
    const el = lista.current
    if (!el || przewinietyRef.current || !items.length) return
    przewinietyRef.current = true
    const cel = zapamietany.przewiniecie
    if (!cel) return
    el.scrollTop = cel
    const ro = new ResizeObserver(() => {
      if (Math.abs(el.scrollTop - cel) > 1) el.scrollTop = cel
    })
    for (const li of el.children) ro.observe(li)
    const pusc = () => {
      ro.disconnect()
      el.removeEventListener('wheel', pusc)
      el.removeEventListener('touchstart', pusc)
      el.removeEventListener('pointerdown', pusc)
      trzymajRef.current = null
    }
    trzymajRef.current = pusc
    el.addEventListener('wheel', pusc, { passive: true })
    el.addEventListener('touchstart', pusc, { passive: true })
    el.addEventListener('pointerdown', pusc, { passive: true })
  })
  useEffect(() => () => trzymajRef.current?.(), [])
  useEffect(() => {
    const el = lista.current
    if (!el) return
    let t = 0
    const h = () => {
      // przewinięcie spisu zapisujemy tylko, gdy przewija je użytkownik
      if (trzymajRef.current) return
      window.clearTimeout(t)
      t = window.setTimeout(() => zapiszSpis(pamiec, { przewiniecie: el.scrollTop }), 200)
    }
    el.addEventListener('scroll', h, { passive: true })
    return () => {
      el.removeEventListener('scroll', h)
      window.clearTimeout(t)
    }
  })
  /** Gdzie stały kuleczki i wiersze przed rozwinięciem: stąd ruszają. */
  const miejsca = useRef<Map<string, DOMRect> | null>(null)
  const zapamietajMiejsca = () => {
    const el = lista.current
    if (!el) return
    miejsca.current = new Map(
      [...el.querySelectorAll<HTMLElement>('[data-ruch]')].map((x) => [
        x.dataset.ruch as string,
        x.getBoundingClientRect(),
      ]),
    )
  }
  // Kuleczka z rzędu i ta z listy to dwa różne miejsca w dokumencie, a ma
  // wyglądać jak jedna rozjeżdżająca się: rysujemy ją najpierw tam, gdzie
  // była, i puszczamy na nowe miejsce.
  useLayoutEffect(() => {
    const stare = miejsca.current
    miejsca.current = null
    if (!stare || !lista.current) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    for (const el of lista.current.querySelectorAll<HTMLElement>('[data-ruch]')) {
      const a = stare.get(el.dataset.ruch as string)
      if (!a) {
        el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' })
        continue
      }
      const b = el.getBoundingClientRect()
      if (a.left === b.left && a.top === b.top) continue
      el.animate(
        [
          { transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)` },
          { transform: 'none' },
        ],
        { duration: 240, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' },
      )
    }
  }, [otwarte, zwinieteOgolne])

  const biezaceItems = useRef(items)
  biezaceItems.current = items

  /** Spis sam rozwija rozdział, w którym się czyta (i te nad nim). Gdy czytanie
   *  pójdzie dalej, zwija TYLKO te, które sam otworzył — rozdziały otwarte
   *  ręcznie zostają (kontrola jest po stronie użytkownika). Bez tego po
   *  przeczytaniu dwudziestu rozdziałów wszystkie stałyby otworem. Migania nie
   *  ma: bieżący rozdział zmienia się tylko przy przewijaniu ręką i z zapasem. */
  const samOtwarte = useRef<string[]>(zapamietany.samOtwarte ?? [])
  useEffect(() => {
    if (!active?.startsWith(outlineId(''))) return
    const id = active.slice(outlineId('').length)
    const lista = biezaceItems.current
    const i = lista.findIndex((x) => x.nodeId === id)
    if (i < 0) return
    const lancuch = [id]
    let poziomTu = lista[i].level as number
    for (let j = i - 1; j >= 0 && poziomTu > 1; j--) {
      const p = lista[j].level
      if (p !== 'kafelek' && p < poziomTu) {
        lancuch.push(lista[j].nodeId)
        poziomTu = p
      }
    }
    const stare = samOtwarte.current.filter((x) => !lancuch.includes(x))
    // nowo otwarte przez czytanie: te z łańcucha, których jeszcze nie było
    const nowe = lancuch.filter((x) => !otwarteRef.current.has(x) || samOtwarte.current.includes(x))
    samOtwarte.current = nowe
    if (!stare.length && lancuch.every((x) => otwarteRef.current.has(x))) {
      zapiszSpis(pamiec, { samOtwarte: nowe })
      return
    }
    zapamietajMiejsca()
    setOtwarte((s) => {
      const n = new Set(s)
      for (const x of stare) n.delete(x)
      for (const x of lancuch) n.add(x)
      return n
    })
  }, [active])
  const otwarteRef = useRef(otwarte)
  otwarteRef.current = otwarte

  const przelacz = (id: string) => {
    // ruszony ręcznie — od teraz to wybór użytkownika, czytanie go nie zwinie
    samOtwarte.current = samOtwarte.current.filter((x) => x !== id)
    zapamietajMiejsca()
    ;(szczegolowy ? setOtwarte : setZwinieteOgolne)((s) => {
      const n = new Set(s)
      if (!n.delete(id)) n.add(id)
      return n
    })
  }

  /** Bieżący rozdział — ten, W KTÓRYM się czyta: ostatni nagłówek nad linią
   *  czytania. Trzy stany:
   *  - ODTWARZANIE (wejście): spis pokazuje zapamiętany rozdział i nic sam nie
   *    rusza — Linia ustawia się wtedy na swoim miejscu;
   *  - USTAWIONE: przesunięcia programu (kafelek urósł, poprawka położenia)
   *    niczego w spisie nie zmieniają;
   *  - PRZEWIJA UŻYTKOWNIK: dopiero wtedy liczymy rozdział od nowa.
   *  Z zapasem (histereza): nowy rozdział wygrywa dopiero, gdy linia czytania
   *  wejdzie w niego na 40 px — na granicy dwóch rozdziałów nic nie skacze. */
  // Nasłuchiwanie zakładamy raz (na widok), a rozdziały czytamy na bieżąco z
  // referencji. Dawniej efekt zależał od listy pozycji, która przy długiej
  // ścieżce zmienia się przy każdym przerysowaniu Linii — efekt zakładał się
  // od nowa, anulował zaplanowane przeliczenie i bieżący rozdział stał w
  // miejscu (świecił się np. pierwszy).
  const saPozycje = items.length > 0
  useEffect(() => {
    if (!open || !saPozycje) return
    const rozdzialyTeraz = () => biezaceItems.current.filter((it) => it.level !== 'kafelek')
    const pierwszy = rozdzialyTeraz().map((it) => znajdz(it.domId)).find(Boolean)
    const scroller = pierwszy ? przewijanyRodzic(pierwszy) : null
    const cel: HTMLElement | Window = scroller ?? window
    const ZAPAS_HISTEREZY = 40
    let raf = 0
    const licz = () => {
      raf = 0
      const rozdzialy = rozdzialyTeraz()
      if (!rozdzialy.length) return
      const r = scroller?.getBoundingClientRect()
      const gora = r ? r.top : 0
      const wys = r ? r.height : window.innerHeight
      // ta sama linia czytania co punkt stały Linii — inaczej na granicy dwóch
      // rozdziałów spis i Linia mówiłyby o dwóch różnych miejscach
      const linia = gora + Math.min(120, wys / 3)
      /** Ostatni rozdział, którego nagłówek jest nad y. */
      const ostatniNad = (y: number) => {
        let k = -1
        for (let i = 0; i < rozdzialy.length; i++) {
          const el = document.getElementById(rozdzialy[i].domId)
          if (!el) continue
          if (el.getBoundingClientRect().top > y) break
          k = i
        }
        return k
      }
      const naprzod = ostatniNad(linia - ZAPAS_HISTEREZY)
      const wstecz = ostatniNad(linia + ZAPAS_HISTEREZY)
      const teraz = rozdzialy.findIndex((it) => it.domId === activeRef.current)
      let nowy = teraz
      if (teraz < 0) nowy = Math.max(0, ostatniNad(linia))
      else if (teraz < naprzod) nowy = naprzod
      else if (teraz > wstecz) nowy = Math.max(0, wstecz)
      const id = rozdzialy[nowy]?.domId ?? null
      if (id !== activeRef.current) setActive(id)
    }
    const naPrzewiniecie = () => {
      // przesunięcia programu (poprawki położenia, kafelek urósł) nie ruszają spisu
      if (!przewijaUzytkownik(scroller)) return
      if (!raf) raf = requestAnimationFrame(licz)
    }
    // ODTWARZANIE: zapamiętany rozdział zostaje; liczymy tylko, gdy żadnego nie ma
    if (!rozdzialyTeraz().some((it) => it.domId === activeRef.current)) licz()
    cel.addEventListener('scroll', naPrzewiniecie, { passive: true })
    return () => {
      cancelAnimationFrame(raf)
      cel.removeEventListener('scroll', naPrzewiniecie)
    }
  }, [open, saPozycje])

  /** Zatrzymanie trwającego skoku — w danej chwili może być tylko jeden. */
  const przerwijSkok = useRef<(() => void) | null>(null)
  useEffect(() => () => przerwijSkok.current?.(), [])

  /** Przewija do nagłówka i przez chwilę trzyma go na miejscu: treść nad nim
   *  (wzory, podglądy stron) dorasta już po przewinięciu i zepchnęłaby cel
   *  w dół. Przypinanie kończy się, gdy użytkownik sam przewinie. */
  /** Na telefonie spis jest szufladą na wierzchu treści: po wybraniu miejsca
   *  ma zejść z drogi, tak samo jak lista kafelków. Na dużym ekranie stoi
   *  obok i nikomu nie przeszkadza, więc zostaje otwarty. */
  const waskoRef = useRef(false)
  waskoRef.current =
    typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches

  const goTo = (domId: string) => {
    if (waskoRef.current) setOpen(false)
    // Poprzedni skok kończymy natychmiast. Bez tego przeskakiwanie po spisie
    // zostawiało za sobą kilka dociągań naraz — każde do innego kafelka —
    // a widok latał między nimi jak oszalały, dopóki wszystkie nie wygasły.
    przerwijSkok.current?.()
    const first = znajdz(domId)
    if (!first) return
    const scroller = scrollParent(first)
    if (!scroller) {
      first.scrollIntoView({ block: 'start' })
      return
    }
    // Znacznik „ktoś tu przewija celowo". Widok ścieżki sam dociąga zapamiętane
    // miejsce czytania i te dwa przewijania szarpały ekranem w górę i w dół,
    // dopóki jedno się nie skończyło. Ten skok jest ważniejszy — właśnie
    // kliknąłeś, gdzie chcesz być.
    scroller.dataset.skok = '1'
    let stop = false
    const koniec = () => {
      stop = true
      delete scroller.dataset.skok
      scroller.removeEventListener('wheel', koniec)
      scroller.removeEventListener('touchstart', koniec)
      if (przerwijSkok.current === koniec) przerwijSkok.current = null
    }
    przerwijSkok.current = koniec
    scroller.addEventListener('wheel', koniec, { passive: true })
    scroller.addEventListener('touchstart', koniec, { passive: true })

    /** Zwraca, o ile jeszcze cel jest nie na miejscu. */
    const align = () => {
      const el = znajdz(domId)
      if (!el) return 0
      const delta =
        el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 12
      if (Math.abs(delta) > 2) scroller.scrollTop += delta
      return Math.abs(delta)
    }
    align()

    // Kończymy, gdy treść nad celem przestanie dorastać — trzy spokojne
    // sprawdzenia z rzędu. Bez tego poprawialiśmy przez pełne półtorej sekundy,
    // choć wszystko stało już od dawna w miejscu.
    let spokoj = 0
    const until = performance.now() + 1500
    const tick = () => {
      if (stop || performance.now() > until) return koniec()
      const d = align()
      if (d <= 2) {
        if (++spokoj >= 3) return koniec()
      } else spokoj = 0
      window.setTimeout(tick, 100)
    }
    window.setTimeout(tick, 60)
  }

  /** Sąsiedzi wybranej szczeliny — liczone na pełnej liście pozycji. */
  const upusc = (i: number, pos: 'before' | 'after') => {
    const id = ciagniety.current
    ciagniety.current = null
    setWskaz(null)
    if (!id || !onMove) return
    if (ciagnietaSekcja.current && onMoveSekcja) {
      const poziomy = items.map((x) => (x.level === 'kafelek' ? null : x.level))
      const start = items.findIndex((x) => x.nodeId === id)
      // zwinięty rozdział to jeden wiersz: „pod nim" znaczy za całą jego zawartością
      const szczelina =
        pos === 'before' ? i : poziomy[i] !== null && zwiniety(items[i].nodeId) ? koniecSekcji(poziomy, i) : i + 1
      const g = ladowanieSekcji(poziomy, start, szczelina)
      if (g === null) return
      onMoveSekcja(
        items.slice(start, koniecSekcji(poziomy, start)).map((x) => x.nodeId),
        items[g - 1]?.nodeId ?? null,
        items[g]?.nodeId ?? null,
      )
      return
    }
    const afterId = pos === 'before' ? (items[i - 1]?.nodeId ?? null) : items[i].nodeId
    const beforeId = pos === 'before' ? items[i].nodeId : (items[i + 1]?.nodeId ?? null)
    if (id === afterId || id === beforeId) return
    onMove(id, afterId, beforeId)
  }

  /** Wspólne zachowanie wiersza jako celu upuszczenia. */
  const cel = (it: OutlineItem, i: number) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!ciagniety.current) return
      e.preventDefault()
      e.stopPropagation()
      const r = e.currentTarget.getBoundingClientRect()
      setWskaz({
        nodeId: it.nodeId,
        pos: e.clientY - r.top < r.height / 2 ? 'before' : 'after',
      })
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault()
      e.stopPropagation()
      const r = e.currentTarget.getBoundingClientRect()
      upusc(i, e.clientY - r.top < r.height / 2 ? 'before' : 'after')
    },
  })

  /** Klasa rysująca kreskę „tu wyląduje" — ta sama, co w Linii. */
  const kreska = (nodeId: string) =>
    wskaz?.nodeId !== nodeId ? '' : wskaz.pos === 'before' ? 'drop-before' : 'drop-after'

  if (items.length === 0) return null

  /** Kafelek stoi w spisie o stopień głębiej niż rozdział, do którego należy. */
  const wciecia: number[] = []
  /** Rozdziały, w których pozycja stoi: od najbardziej zewnętrznego. */
  const przodkowie: string[][] = []
  const kafelkiRozdzialu = new Map<string, OutlineItem[]>()
  const stos: { id: string; poziom: number }[] = []
  for (const it of items) {
    if (it.level !== 'kafelek') {
      while (stos.length && stos[stos.length - 1].poziom >= it.level) stos.pop()
      przodkowie.push(stos.map((x) => x.id))
      stos.push({ id: it.nodeId, poziom: it.level })
      wciecia.push(it.level)
      continue
    }
    const nad = stos.length ? stos.map((x) => x.id) : [POCZATEK]
    przodkowie.push(nad)
    wciecia.push(stos[stos.length - 1]?.poziom ?? 0)
    // kuleczki zwiniętego rozdziału to wszystko, co w nim jest, także w podrozdziałach
    for (const id of nad) kafelkiRozdzialu.set(id, [...(kafelkiRozdzialu.get(id) ?? []), it])
  }
  const saRozdzialy = items.some((it) => it.level !== 'kafelek')
  const poziomy = items.map((it) => (it.level === 'kafelek' ? null : it.level))
  // bez rozdziałów nie ma czego zwijać: kafelki stoją wprost na liście
  const zwiniety = (id: string) =>
    szczegolowy ? saRozdzialy && !otwarte.has(id) : zwinieteOgolne.has(id)

  const kropka = (it: OutlineItem) => (
    <span
      className={`outline-kropka ${it.pusta ? 'pusta' : ''}`}
      data-ruch={`k-${it.nodeId}`}
      style={it.barwa ? ({ '--barwa': it.barwa } as React.CSSProperties) : undefined}
    />
  )

  /** Znacznik rozwijania — tylko tam, gdzie jest co rozwijać. */
  const strzalka = (id: string) => (
    <button
      className={`outline-chev ${zwiniety(id) ? '' : 'open'}`}
      title={zwiniety(id) ? 'Rozwiń kafelki' : 'Zwiń kafelki'}
      aria-expanded={!zwiniety(id)}
      onClick={() => przelacz(id)}
    >
      ▸
    </button>
  )

  /** Zwinięty rozdział: kuleczki pod nazwą. Miejsce na każdą kurczy się samo,
   *  więc przy wielu kafelkach zachodzą na siebie i nigdy nie łamią wiersza. */
  const rzadKropek = (id: string, wciecie: number) =>
    zwiniety(id) &&
    kafelkiRozdzialu.has(id) && (
      <button
        className="outline-kropki"
        style={{ paddingLeft: wciecie * 12 }}
        title="Rozwiń kafelki"
        onClick={() => przelacz(id)}
      >
        {kafelkiRozdzialu.get(id)?.map((it) => (
          <Fragment key={it.nodeId}>
            <span className="outline-miejsce" title={it.text}>
              {kropka(it)}
            </span>
            {pokazZadania && !!it.zadania?.lista.length && (
              <span className="outline-miejsce outline-miejsce-zadania" title={`Zadania (${it.zadania.lista.length})`}>
                <span className="outline-kropka outline-kropka-zadania" />
              </span>
            )}
          </Fragment>
        ))}
      </button>
    )

  /** Zadania sektora pod jego ostatnim kafelkiem — mniejsze i ciszej. */
  const zadaniaSektora = (it: OutlineItem, wciecie: number) => {
    const z = it.zadania!
    const cel = `zadania:${z.sektorId}:${it.nodeId}`
    const pokaz = (conceptId?: string) => {
      window.dispatchEvent(new CustomEvent(POKAZ_ZADANIE, { detail: { sektorId: z.sektorId, conceptId } }))
      goTo(cel)
    }
    return (
      <div className="outline-zadania" style={{ paddingLeft: wciecie * 12 + 14 }}>
        <button className="outline-zadania-glowa" title="Pokaż listę zadań sektora" onClick={() => pokaz()}>
          <span className="outline-kropka outline-kropka-zadania" />
          Zadania ({z.lista.length})
        </button>
        {z.lista.map((x) => (
          <button key={x.id} className="outline-zadanie" title={x.text} onClick={() => pokaz(x.id)}>
            {x.text || '(bez nazwy)'}
          </button>
        ))}
      </div>
    )
  }

  if (!open) {
    return (
      <button
        className="outline-reopen"
        title="Pokaż spis treści"
        onClick={() => setOpen(true)}
      >
        ☰
      </button>
    )
  }

  return (
    <nav
      className={`outline ${szczegolowy ? 'outline-szczegolowy' : 'outline-ogolny'}`}
      style={{ width: szer }}
      onDragEnd={() => {
        ciagniety.current = null
        setWskaz(null)
      }}
      onDragLeave={(e) => {
        // wyjście poza cały spis, nie tylko z wiersza na wiersz
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setWskaz(null)
      }}
    >
      <div
        className="outline-uchwyt"
        title="Przeciągnij, aby zmienić szerokość spisu"
        onMouseDown={(e) => {
          e.preventDefault()
          ciagnieRef.current = { x: e.clientX, szer }
          document.body.classList.add('ciagne-szerokosc')
        }}
        onDoubleClick={() => setSzer(222)}
      />
      <div className="outline-head">
        <span className="outline-title">Spis treści</span>
        <div className="outline-rodzaj" role="group" aria-label="Rodzaj spisu">
          <button
            className={szczegolowy ? '' : 'wybrany'}
            title="Ogólny: same rozdziały i podrozdziały"
            aria-label="Spis ogólny"
            aria-pressed={!szczegolowy}
            onClick={() => setRodzaj('ogolny')}
          >
            <Icon name="spisOgolny" size={1.1} />
          </button>
          <button
            className={szczegolowy ? 'wybrany' : ''}
            title="Szczegółowy: rozdziały i skrótowo wszystkie kafelki"
            aria-label="Spis szczegółowy"
            aria-pressed={szczegolowy}
            onClick={() => setRodzaj('szczegolowy')}
          >
            <Icon name="spisSzczegolowy" size={1.1} />
          </button>
          {szczegolowy && maZadania && (
            <button
              className={`outline-przelacz-zadania ${pokazZadania ? 'wybrany' : ''}`}
              title={pokazZadania ? 'Schowaj zadania sektorów w spisie' : 'Pokaż zadania sektorów w spisie (kuleczka i krótka lista)'}
              aria-pressed={pokazZadania}
              onClick={() => setPokazZadania((p) => !p)}
            >
              Z
            </button>
          )}
        </div>
        <button
          className="folder-action"
          title="Schowaj spis treści"
          onClick={() => setOpen(false)}
        >
          «
        </button>
      </div>
      {!szczegolowy && !saRozdzialy && (
        <p className="outline-pusto">
          Tu nie ma jeszcze rozdziałów. Spis szczegółowy pokaże kafelki.
        </p>
      )}
      <ul className="outline-list" ref={lista}>
        {/* Kafelki stojące przed pierwszym rozdziałem też muszą być osiągalne —
            dlatego w szczegółowym spisie mają własny podpis. */}
        {szczegolowy && items[0]?.level === 'kafelek' && (
          <li>
            <div className="outline-wiersz">
              {saRozdzialy ? strzalka(POCZATEK) : <span className="outline-chev pusty" />}
              <span className="outline-item level-1 outline-poczatek">Początek</span>
            </div>
            {rzadKropek(POCZATEK, 1)}
          </li>
        )}
        {items.map((it, i) => {
          if (it.level === 'kafelek' && !szczegolowy) return null
          if (przodkowie[i].some(zwiniety)) return null
          if (it.level === 'kafelek') {
            return (
              <li key={it.domId}>
                <button
                  className={`outline-item outline-kafelek ${kreska(it.nodeId)} ${
                    active === it.domId ? 'active' : ''
                  } ${biezacy === it.nodeId ? 'outline-tu' : ''}`}
                  style={{ paddingLeft: wciecia[i] * 12 }}
                  title={onMove ? `${it.text} — przeciągnij, aby przestawić` : it.text}
                  draggable={!!onMove}
                  onDragStart={(e) => {
                    ciagniety.current = it.nodeId
                    ciagnietaSekcja.current = false
                    e.dataTransfer.effectAllowed = 'move'
                    e.dataTransfer.setData(MIME, it.nodeId)
                  }}
                  {...cel(it, i)}
                  onClick={() => goTo(it.domId)}
                >
                  {kropka(it)}
                  <span className="outline-tekst" data-ruch={`t-${it.nodeId}`}>
                    {it.text || '(bez nazwy)'}
                  </span>
                </button>
                {pokazZadania && !!it.zadania?.lista.length && zadaniaSektora(it, wciecia[i])}
              </li>
            )
          }
          const level = it.level
          const koniec = koniecSekcji(poziomy, i)
          const maCoZwinac = szczegolowy
            ? koniec > i + 1
            : poziomy.slice(i + 1, koniec).some((p) => p !== null)
          return (
            <li key={it.domId}>
              <div className="outline-wiersz" data-ruch={`w-${it.nodeId}`}>
                {maCoZwinac ? (
                  strzalka(it.nodeId)
                ) : (
                  <span
                    className={`outline-chev ${
                      !szczegolowy && active === it.domId ? 'open' : 'pusty'
                    }`}
                  >
                    {!szczegolowy && active === it.domId ? '▸' : ''}
                  </span>
                )}
                {/* Rozdział jedzie z całą zawartością. Jest też celem:
                    upuszczenie tuż pod nim przenosi kafelek do tego rozdziału,
                    i tak przechodzi się między rozdziałami. */}
                <button
                  className={`outline-item level-${it.level} ${kreska(it.nodeId)} ${
                    active === it.domId ? 'active' : ''
                  }`}
                  title={
                    onMoveSekcja
                      ? `${it.text} — przeciągnij, aby przenieść z całą zawartością`
                      : it.text
                  }
                  draggable={!!onMoveSekcja}
                  onDragStart={(e) => {
                    ciagniety.current = it.nodeId
                    ciagnietaSekcja.current = true
                    e.dataTransfer.effectAllowed = 'move'
                    e.dataTransfer.setData(MIME, it.nodeId)
                  }}
                  {...cel(it, i)}
                  onClick={() => {
                    if (szczegolowy && maCoZwinac && zwiniety(it.nodeId)) przelacz(it.nodeId)
                    goTo(it.domId)
                  }}
                  onContextMenu={onMenu && ((e) => onMenu(e, it.nodeId))}
                >
                  {it.text || '(bez nazwy)'}
                </button>
                {onPoziom && (
                  <span className="outline-poziom">
                    <button
                      title="Ważniejszy: poziom wyżej, razem z podrozdziałami"
                      disabled={level === 1}
                      onClick={() => onPoziom(it.nodeId, (level - 1) as PoziomRozdzialu)}
                    >
                      <Icon name="poziomWyzej" size={0.95} />
                    </button>
                    <button
                      title="Mniej ważny: poziom niżej, razem z podrozdziałami"
                      disabled={najglebszyPoziom(poziomy, i) >= POZIOM_MAX}
                      onClick={() => onPoziom(it.nodeId, (level + 1) as PoziomRozdzialu)}
                    >
                      <Icon name="poziomNizej" size={0.95} />
                    </button>
                  </span>
                )}
              </div>
              {szczegolowy && rzadKropek(it.nodeId, wciecia[i])}
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
