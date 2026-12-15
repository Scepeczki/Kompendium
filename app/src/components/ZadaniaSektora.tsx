import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db'
import { BlockShell } from './BlockShell'
import { useDialogs } from './Dialogs'
import { Icon } from './Icon'
import {
  naprawTypZadan,
  odepnijZadanie,
  przesunZadanie,
  usunZadanie,
  utworzZadania,
  wstawZadaniaNaListe,
  zapiszRozwiazanie,
  zapiszZadanie,
} from '../nauka'
import { useBlockTypes } from '../blockTypes'
import { POKAZ_ZADANIE } from './Outline'
import type { BlockVersion, Concept, JednostkaNauki } from '../types'

/** Ostatnio odczytane kafelki zadań, sektory i wersje — na czas działania
 *  programu. Po każdej zmianie (nowa kolejność, zadanie wstawione) zapytanie
 *  do bazy zaczyna się od nowa, a do czasu odpowiedzi lista nie miała czego
 *  pokazać: znikała cała i po chwili rysowała się od nowa, a Linia skakała.
 *  Teraz do odpowiedzi stoi to, co już wiadomo — w nowej kolejności. */
const pamiecKafelkow = new Map<string, Concept>()
const pamiecSektorow = new Map<string, JednostkaNauki>()
const pamiecWersji = new Map<string, BlockVersion[]>()
const zPamieci = (ids: string[]): Concept[] | undefined => {
  const out: Concept[] = []
  for (const id of ids) {
    const c = pamiecKafelkow.get(id)
    if (c) out.push(c)
  }
  // brak któregoś (np. nowo dołożony) — pokazujemy resztę, dociągnie się
  return out.length ? out : undefined
}

/** Pole do pisania z Linii: (id pola, klucz, treść, zapis) → edytor. */
export type PoleZadania = (segId: string, klucz: string, wartosc: string, zapisz: (md: string) => void) => React.ReactNode

/** Zadania rozwinięte do pełnego kafelka (reszta to zwarte wiersze). */
const rozwinieteZadania = new Set<string>()

/** Zadania sektora, które wciąż istnieją — kafelek mógł zostać usunięty
 *  w bibliotece, a sektor pamięta tylko jego id. */
export function useZadania(j: JednostkaNauki | undefined): Concept[] | undefined {
  const ids = j?.zadania ?? []
  // zadania z rodzajem, którego nie ma (szare), dostają rodzaj „Zadanie"
  useEffect(() => {
    void naprawTypZadan(ids)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids.join()])
  return useLiveQuery(
    async () => {
      const cs = (await db.concepts.bulkGet(ids)).filter((c): c is Concept => !!c)
      for (const c of cs) pamiecKafelkow.set(c.id, c)
      return cs
    },
    [ids.join()],
    zPamieci(ids),
  )
}

/** Usunięcie zadania na dobre — zawsze po pytaniu. */
function useUsunZadanie() {
  const dlg = useDialogs()
  return async (sektorId: string, c: Concept) => {
    const ok = await dlg.confirm({
      title: `Usunąć zadanie „${c.name}" na dobre?`,
      message: 'Kafelek zniknie razem z treścią i rozwiązaniem. Jeśli chcesz go tylko zdjąć z sektora, wybierz „Odepnij".',
      confirmLabel: 'Usuń zadanie',
      danger: true,
    })
    if (ok) await usunZadanie(sektorId, c.id)
  }
}

/** Zadania sektora w panelu Nauki: lista i nowe zadanie. */
export function ListaZadan({
  j,
  onOtworz,
  nowe,
}: {
  j: JednostkaNauki
  onOtworz?: (conceptId: string) => void
  /** Zadania dołożone po nauce — jeszcze nieuczone. */
  nowe?: Set<string>
}) {
  const zadania = useZadania(j) ?? []
  const poprawki = new Set(j.doPoprawy ?? [])
  const usun = useUsunZadanie()

  const noweZadanie = async () => {
    const [id] = await utworzZadania(j.id, [{}])
    if (id) onOtworz?.(id)
  }

  return (
    <div className="zadania-sektora">
      <h4 className="zadania-sektora-glowa">
        Zadania{zadania.length ? ` (${zadania.length})` : ''}
      </h4>
      {zadania.length > 0 && (
        <ol className="zadania-lista">
          {zadania.map((c, i) => (
            <li key={c.id} className={`${poprawki.has(c.id) ? 'do-poprawy' : ''} ${nowe?.has(c.id) ? 'nowy' : ''}`}>
              <button className="zadania-nazwa" title="Otwórz w edytorze" onClick={() => onOtworz?.(c.id)}>
                {c.name}
              </button>
              {nowe?.has(c.id) && <span className="znaczek znaczek-nowe">nowe</span>}
              <span className="zadania-akcje">
                <button className="folder-action" title="Wyżej" disabled={i === 0} onClick={() => przesunZadanie(j.id, c.id, -1)}>
                  ↑
                </button>
                <button
                  className="folder-action"
                  title="Niżej"
                  disabled={i === zadania.length - 1}
                  onClick={() => przesunZadanie(j.id, c.id, 1)}
                >
                  ↓
                </button>
                <button
                  className="folder-action"
                  title="Odepnij od sektora — kafelek zostaje w folderze ścieżki"
                  onClick={() => odepnijZadanie(j.id, c.id)}
                >
                  ✕
                </button>
                <button className="folder-action" title="Usuń zadanie na dobre (zapyta)" onClick={() => usun(j.id, c)}>
                  <Icon name="usun" size={0.9} />
                </button>
              </span>
            </li>
          ))}
        </ol>
      )}
      <div className="zadania-przyciski">
        <button className="btn btn-maly" onClick={noweZadanie} title="Nowy kafelek-zadanie; otworzy się w edytorze">
          + Nowe zadanie
        </button>
      </div>
    </div>
  )
}

/** Przeciągane zadanie z listy na końcu sektora: { sektorId, conceptId }. */
export const ZADANIE_MIME = 'text/x-komp-zadanie'
/** Przeciągany segment Linii (ten sam napis co w PathCanvas). */
const SEG_MIME_LINII = 'text/x-komp-seg'
/** Znacznik przy przeciąganiu z Linii: ciągnie się samo zadanie (albo same zadania). */
export const ZNACZNIK_ZADANIA = 'text/x-komp-jest-zadanie'

/** Czy właśnie przeciąga się ZADANIE (z listy albo z Linii) — wtedy pusta
 *  lista też się pokazuje, żeby było na co upuścić. Przy zwykłych kafelkach
 *  nie: wyskakujące listy przesuwały treść pod kursorem. */
function useCiagnie() {
  const [ciagnie, setCiagnie] = useState(false)
  useEffect(() => {
    const start = (e: DragEvent) => {
      const t = Array.from(e.dataTransfer?.types ?? [])
      if (t.includes(ZNACZNIK_ZADANIA) || t.includes(ZADANIE_MIME)) setCiagnie(true)
    }
    const stop = () => setCiagnie(false)
    document.addEventListener('dragstart', start)
    document.addEventListener('dragend', stop)
    document.addEventListener('drop', stop)
    return () => {
      document.removeEventListener('dragstart', start)
      document.removeEventListener('dragend', stop)
      document.removeEventListener('drop', stop)
    }
  }, [])
  return ciagnie
}

/** Sektory, których lista zadań jest rozwinięta (na czas działania programu). */
const otwarteListy = new Set<string>()

// Klik w zadanie w spisie treści — zapamiętane także wtedy, gdy listy jeszcze
// nie ma na ekranie (Linia rysuje tylko okolicę widoku): narysowana lista
// zacznie od razu rozwinięta, z tym zadaniem otwartym.
if (typeof window !== 'undefined')
  window.addEventListener(POKAZ_ZADANIE, (e) => {
    const d = (e as CustomEvent<{ sektorId: string; conceptId?: string }>).detail
    if (!d?.sektorId) return
    otwarteListy.add(d.sektorId)
    if (d.conceptId) rozwinieteZadania.add(d.conceptId)
  })

/** Zwinięty pasek „Zadania (N)" na samym końcu sektora w Linii. Zadania z
 *  listy nie są węzłami ścieżki, więc Skrypt i PDF ich nie widzą. Przeciąga
 *  się zwyczajnie: z listy do Linii (staje tam, gdzie upuścisz), z Linii na
 *  listę i w obrębie listy (kolejność). */
export function PasekZadan({
  sektorId,
  onOtworz,
  onDoLinii,
  onZLinii,
  pole,
}: {
  sektorId: string
  /** Pisanie w rozwiniętym zadaniu jak w Linii. Brak = tylko do czytania. */
  pole?: PoleZadania
  onOtworz?: (conceptId: string) => void
  /** Zadanie wychodzi z paska i staje w Linii jako zwykły kafelek sektora. */
  onDoLinii?: (sektorId: string, conceptId: string) => void
  /** Kafelek z Linii upuszczony na listę (w miejscu index). Brak = lista
   *  tylko do czytania (np. widok Nauka). */
  onZLinii?: (sektorId: string, nodeIds: string[], index: number) => void
}) {
  const j = useLiveQuery(
    async () => {
      const x = await db.nauka.get(sektorId)
      if (x) pamiecSektorow.set(sektorId, x)
      return x
    },
    [sektorId],
    pamiecSektorow.get(sektorId),
  )
  const zadania = useZadania(j) ?? []
  // Lista stoi pod OSTATNIM kafelkiem sektora — gdy on się zmienia (zadanie
  // wstawione na koniec, wyjęte), lista przeskakuje i rysuje się od nowa.
  // Rozwinięcie pamiętamy więc dla sektora, a nie dla tego jednego miejsca.
  const [otwarty, ustawOtwarty] = useState(() => otwarteListy.has(sektorId))
  const setOtwarty = (f: (o: boolean) => boolean) =>
    ustawOtwarty((o) => {
      const n = f(o)
      if (n) otwarteListy.add(sektorId)
      else otwarteListy.delete(sektorId)
      return n
    })
  const [menu, setMenu] = useState<{ x: number; y: number; c: Concept; grupa?: Concept[] } | null>(null)
  /** Gdzie wpadnie upuszczany kafelek (indeks na liście). */
  const [szczelina, setSzczelina] = useState<number | null>(null)
  const ciagnie = useCiagnie()
  /** Zaznaczone zadania (Ctrl+klik, Shift+klik) — przeciąga się je razem. */
  const [zazn, setZazn] = useState<Set<string>>(new Set())
  const ostatniKlik = useRef<string | null>(null)
  useEffect(() => {
    if (!zazn.size) return
    const h = (e: KeyboardEvent) => e.key === 'Escape' && setZazn(new Set())
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [zazn.size])
  useEffect(() => {
    if (ciagnie) return
    setSzczelina(null)
    // po każdym przeciągnięciu — także gdy element, z którego ciągnięto, zniknął
    setZazn(new Set())
  }, [ciagnie])
  const ids = zadania.map((c) => c.id)
  const dlg = useDialogs()
  /** Usuwa zaznaczone zadania na dobre — po jednym pytaniu o wszystkie. */
  const usunZaznaczone = async () => {
    const wybrane = zadania.filter((c) => zazn.has(c.id))
    if (!wybrane.length) return
    const ok = await dlg.confirm({
      title: wybrane.length === 1 ? `Usunąć zadanie „${wybrane[0].name}" na dobre?` : `Usunąć zaznaczone zadania (${wybrane.length}) na dobre?`,
      message: `${wybrane.map((c) => `„${c.name}"`).join(', ')} — kafelki znikną razem z treścią i rozwiązaniami.`,
      confirmLabel: wybrane.length === 1 ? 'Usuń zadanie' : `Usuń ${wybrane.length} zadania`,
      danger: true,
    })
    if (!ok) return
    for (const c of wybrane) await usunZadanie(sektorId, c.id)
    setZazn(new Set())
  }
  /** Prawy przycisk na zaznaczonym zadaniu: menu dotyczy całego zaznaczenia (jak w Linii). */
  const grupaDla = (c: Concept) => (zazn.has(c.id) && zazn.size > 1 ? zadania.filter((x) => zazn.has(x.id)) : undefined)
  const odepnijZaznaczone = async () => {
    for (const c of zadania.filter((x) => zazn.has(x.id))) await odepnijZadanie(sektorId, c.id)
    setZazn(new Set())
  }
  const usunRef = useRef(usunZaznaczone)
  usunRef.current = usunZaznaczone
  useEffect(() => {
    if (!zazn.size) return
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (e.key !== 'Delete' || t?.closest('input, textarea, [contenteditable="true"]')) return
      e.preventDefault()
      e.stopPropagation()
      void usunRef.current()
    }
    // przed Linią (ona też usuwa zaznaczone klawiszem Delete)
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  }, [zazn.size])
  const wersje =
    useLiveQuery(
      async () => {
        const v = await db.versions.where('conceptId').anyOf(ids).toArray()
        for (const id of ids) pamiecWersji.set(id, v.filter((x) => x.conceptId === id))
        return v
      },
      [ids.join()],
      ids.flatMap((id) => pamiecWersji.get(id) ?? []),
    ) ?? []
  /** Rozwinięte do pełnego kafelka; reszta to zwarte wiersze — łatwo je
   *  poukładać, a lista nie zajmuje pół Linii. */
  const [rozwiniete, ustawRozwiniete] = useState(() => new Set(rozwinieteZadania))
  const rozwin = (id: string, tak: boolean) =>
    ustawRozwiniete((r) => {
      const n = new Set(r)
      if (tak) {
        n.add(id)
        rozwinieteZadania.add(id)
      } else {
        n.delete(id)
        rozwinieteZadania.delete(id)
      }
      return n
    })
  // klik w zadanie w spisie treści: lista się rozwija, a to zadanie razem z nią
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent<{ sektorId: string; conceptId?: string }>).detail
      if (d?.sektorId !== sektorId) return
      setOtwarty(() => true)
      if (d.conceptId) rozwin(d.conceptId, true)
    }
    window.addEventListener(POKAZ_ZADANIE, h)
    return () => window.removeEventListener(POKAZ_ZADANIE, h)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sektorId])
  const wszystkieRozwiniete = zadania.length > 0 && zadania.every((c) => rozwiniete.has(c.id))
  const rozwinWszystkie = (tak: boolean) => {
    for (const c of zadania) rozwin(c.id, tak)
  }
  const edycja = !!onZLinii
  if (!zadania.length && !(edycja && ciagnie)) return null

  /** Indeks na liście sektora (lista może mieć id kafelków, których już nie ma). */
  const naLiscie = (k: number) => {
    const lista = j?.zadania ?? []
    const c = zadania[k]
    return c ? Math.max(0, lista.indexOf(c.id)) : lista.length
  }
  const nasze = (e: React.DragEvent) =>
    edycja && (e.dataTransfer.types.includes(ZADANIE_MIME) || e.dataTransfer.types.includes(SEG_MIME_LINII))
  const upusc = (e: React.DragEvent, k: number) => {
    e.preventDefault()
    e.stopPropagation()
    setSzczelina(null)
    // po upuszczeniu lista się rozwija — widać, gdzie zadanie trafiło
    // (w trakcie przeciągania sama się nie rozwija: przesuwałaby Linię)
    setOtwarty(() => true)
    const gdzie = naLiscie(k)
    const zad = e.dataTransfer.getData(ZADANIE_MIME)
    if (zad) {
      try {
        const p = JSON.parse(zad) as { sektorId: string; conceptId: string; conceptIds?: string[] }
        void wstawZadaniaNaListe(sektorId, p.conceptIds ?? [p.conceptId], gdzie)
        setZazn(new Set())
      } catch {
        /* obce dane */
      }
      return
    }
    const seg = e.dataTransfer.getData(SEG_MIME_LINII)
    if (!seg) return
    // kilka zaznaczonych w Linii przychodzi jako lista
    let nodeIds: string[] = [seg]
    if (seg.startsWith('[')) {
      try {
        nodeIds = JSON.parse(seg) as string[]
      } catch {
        return
      }
    }
    onZLinii?.(sektorId, nodeIds, gdzie)
  }

  return (
    <div
      className={`zadania-pasek ${otwarty ? 'otwarty' : ''} ${szczelina !== null ? 'cel-upuszczenia' : ''}`}
      data-pasek-zadan={sektorId}
      // pasek siedzi w segmencie Linii — klik nie może zaznaczać kafelka
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.stopPropagation()
        e.preventDefault()
      }}
      // Fokus na przycisku robi z segmentu „bieżący", a ten dostaje pasek
      // narzędzi — układ przesuwa się między wciśnięciem a puszczeniem
      // myszy i kliknięcie trafiało obok. Przyciski paska fokusu nie biorą.
      onMouseDown={(e) => {
        // …oprócz uchwytu: wstrzymane wciśnięcie nie pozwala zacząć przeciągania
        const t = e.target as Element
        if (t.closest('button') && !t.closest('.zadania-grip')) e.preventDefault()
      }}
      // nad paskiem (poza pozycjami) — na koniec listy. Sam się nie rozwija:
      // rozwinięcie pod kursorem przesuwało całą Linię w trakcie przeciągania.
      // Bez zatrzymywania zdarzenia — Linia ma się dowiedzieć, że jesteśmy
      // nad listą, i zgasić swoją kreskę.
      onDragOver={(e) => {
        if (!nasze(e)) return
        e.preventDefault()
        // z wciśniętym Ctrl (po zaznaczaniu) przeglądarka chce „kopiować"
        e.dataTransfer.dropEffect = 'move'
        if (!(e.target as Element).closest('.zadania-pasek-zadanie')) setSzczelina(zadania.length)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSzczelina(null)
      }}
      onDrop={(e) => {
        if (!nasze(e)) return
        upusc(e, szczelina ?? zadania.length)
      }}
    >
      <button className="zadania-pasek-glowa" onClick={() => setOtwarty((o) => !o)} aria-expanded={otwarty}>
        <span className="zadania-pasek-strzalka">
          <Icon name="rozwin" size={0.9} />
        </span>
        Zadania ({zadania.length})
        <span className="zadania-pasek-sektor">{j?.nazwa}</span>
        {edycja && ciagnie && <span className="zadania-pasek-upusc">upuść tutaj — na listę zadań sektora</span>}
      </button>
      {otwarty && (
        <div className="zadania-pasek-tresc">
          {zadania.length > 1 && (
            <div className="zadania-pasek-opcje">
              <button
                className="btn btn-maly"
                onClick={() => rozwinWszystkie(!wszystkieRozwiniete)}
                title={wszystkieRozwiniete ? 'Pokaż zadania jako krótkie wiersze' : 'Pokaż treść wszystkich zadań'}
              >
                {wszystkieRozwiniete ? 'Zwiń wszystkie' : 'Rozwiń wszystkie'}
              </button>
              {edycja && <span>Kolejność: przeciągnij za uchwyt albo ↑ ↓</span>}
            </div>
          )}
          {zadania.map((c, k) => (
            <div
              key={c.id}
              className={`zadania-pasek-zadanie ${zazn.has(c.id) ? 'zaznaczone' : ''} ${szczelina === k ? 'kreska-przed' : ''} ${szczelina === k + 1 && k === zadania.length - 1 ? 'kreska-po' : ''}`}
              data-zadanie={c.id}
              onContextMenu={(e) => setMenu({ x: e.clientX, y: e.clientY, c, grupa: grupaDla(c) })}
              // Ctrl+klik dokłada do zaznaczenia, Shift+klik — zakres (jak w Linii)
              onClickCapture={(e) => {
                if (!edycja || !(e.ctrlKey || e.metaKey || e.shiftKey)) return
                e.preventDefault()
                e.stopPropagation()
                setZazn((z) => {
                  const n = new Set(z)
                  const od = ostatniKlik.current ? ids.indexOf(ostatniKlik.current) : -1
                  if (e.shiftKey && od >= 0) {
                    const [a, b] = [Math.min(od, k), Math.max(od, k)]
                    for (const x of ids.slice(a, b + 1)) n.add(x)
                  } else if (n.has(c.id)) n.delete(c.id)
                  else n.add(c.id)
                  return n
                })
                ostatniKlik.current = c.id
              }}
              onDragOver={(e) => {
                if (!nasze(e)) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                const r = e.currentTarget.getBoundingClientRect()
                setSzczelina(e.clientY - r.top < r.height / 2 ? k : k + 1)
              }}
              onDrop={(e) => {
                if (!nasze(e)) return
                upusc(e, szczelina ?? k)
              }}
            >
              {edycja && (
                <button
                  draggable
                  className="linear-grip zadania-grip"
                  title="Przeciągnij — do Linii albo w inne miejsce listy. Ctrl+klik w zadania zaznacza kilka naraz"
                  aria-label={`Przeciągnij zadanie ${c.name}`}
                  onDragStart={(e) => {
                    e.stopPropagation()
                    // zaznaczone przeciąga się razem (w kolejności listy)
                    const grupa = zazn.has(c.id) && zazn.size > 1 ? ids.filter((x) => zazn.has(x)) : [c.id]
                    e.dataTransfer.setData(ZADANIE_MIME, JSON.stringify({ sektorId, conceptId: grupa[0], conceptIds: grupa }))
                    e.dataTransfer.effectAllowed = 'copyMove'
                    const karta = e.currentTarget.closest('.zadania-pasek-zadanie')
                    if (karta) e.dataTransfer.setDragImage(karta, 20, 20)
                  }}
                  // po przeciągnięciu zaznaczenie już nic nie znaczy — inaczej następne
                  // pojedyncze przeciągnięcie zabrałoby całą dawną grupę
                  onDragEnd={() => setZazn(new Set())}
                >
                  <Icon name="przesun" size={1.05} />
                </button>
              )}
              <div className="zadania-pasek-kafelek">
                {rozwiniete.has(c.id) ? (
                  <ZadanieWLinii
                    c={c}
                    wersje={wersje.filter((v) => v.conceptId === c.id)}
                    onZwin={() => rozwin(c.id, false)}
                    pole={pole}
                    onMenu={(e) => {
                      const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
                      setMenu({ x: r.left, y: r.bottom + 4, c, grupa: grupaDla(c) })
                    }}
                  />
                ) : (
                  <WierszZadania
                    c={c}
                    numer={k + 1}
                    onRozwin={() => rozwin(c.id, true)}
                    wyzej={edycja && k > 0 ? () => void przesunZadanie(sektorId, c.id, -1) : undefined}
                    nizej={edycja && k < zadania.length - 1 ? () => void przesunZadanie(sektorId, c.id, 1) : undefined}
                    onMenu={(e) => {
                      const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
                      setMenu({ x: r.left, y: r.bottom + 4, c, grupa: grupaDla(c) })
                    }}
                  />
                )}
              </div>
            </div>
          ))}
          {!zadania.length && <p className="zadania-pasek-pusto">Upuść zadanie tutaj.</p>}
        </div>
      )}
      {menu && (
        <MenuZadania
          x={menu.x}
          y={menu.y}
          c={menu.c}
          sektorId={sektorId}
          onOtworz={onOtworz}
          onDoLinii={onDoLinii}
          grupa={menu.grupa}
          onUsunGrupe={() => void usunZaznaczone()}
          onOdepnijGrupe={() => void odepnijZaznaczone()}
          onZamknij={() => setMenu(null)}
        />
      )}
    </div>
  )
}

/** Zadanie zwinięte do jednego wiersza: numer, rodzaj, nazwa, strzałki. */
function WierszZadania({
  c,
  numer,
  onRozwin,
  wyzej,
  nizej,
  onMenu,
}: {
  c: Concept
  numer: number
  onRozwin: () => void
  wyzej?: () => void
  nizej?: () => void
  onMenu: (e: React.MouseEvent) => void
}) {
  const typy = useBlockTypes()
  return (
    <div className="zadania-wiersz" style={typy.style(c.type)} data-typ={c.type}>
      <button className="zadania-wiersz-rozwin" title="Pokaż treść zadania" onClick={onRozwin}>
        <span className="zadania-wiersz-strzalka">
          <Icon name="rozwin" size={0.85} />
        </span>
        <span className="zadania-wiersz-numer">{numer}.</span>
        <span className="script-block-type type-mini" title={typy.label(c.type)}>
          {typy.short(c.type)}
        </span>
        <span className="zadania-wiersz-nazwa">{c.name}</span>
      </button>
      {(wyzej || nizej) && (
        <>
          <button className="folder-action" title="Wyżej" disabled={!wyzej} onClick={wyzej}>
            ↑
          </button>
          <button className="folder-action" title="Niżej" disabled={!nizej} onClick={nizej}>
            ↓
          </button>
        </>
      )}
      <button className="folder-action zadania-menu-btn" title="Co zrobić z tym zadaniem" onClick={onMenu}>
        ⋯
      </button>
    </div>
  )
}

function ZadanieWLinii({
  c,
  wersje,
  onMenu,
  onZwin,
  pole,
}: {
  c: Concept
  wersje: BlockVersion[]
  onMenu: (e: React.MouseEvent) => void
  onZwin: () => void
  pole?: PoleZadania
}) {
  const [strona, setStrona] = useState<string | null>(null)
  // Zadanie z listy nie jest węzłem ścieżki — pisze się więc wprost w nim
  // (to kafelek z folderu ścieżki, nie z biblioteki).
  const wersja = wersje.find((v) => v.id === c.currentVersionId)
  const strony = useLiveQuery(
    () => db.subpages.where('[conceptId+versionId]').equals([c.id, c.currentVersionId]).sortBy('order'),
    [c.id, c.currentVersionId],
  )
  const s = strona ? strony?.find((x) => x.id === strona) : undefined
  const edytor =
    pole && wersja && (!strona || s)
      ? pole(
          `zadanie:${c.id}`,
          `zadanie:${c.id}:${s?.id ?? 'glowna'}`,
          s ? s.content : wersja.content,
          (md) => void (s ? zapiszRozwiazanie(s.id, md) : zapiszZadanie(c.id, { tresc: md })),
        )
      : undefined
  return (
    <BlockShell
      concept={c}
      versions={wersje}
      versionId={null}
      subpageId={strona}
      onSubpageChange={setStrona}
      showOpen={false}
      bezPaskaWersji
      pochodzenie
      subsZewn={strony}
      edytor={edytor}
      onRename={pole ? (nazwa) => void zapiszZadanie(c.id, { nazwa }) : undefined}
      dzialanie={
        <>
          <button className="folder-action zadania-zwin" title="Zwiń do jednego wiersza" onClick={onZwin}>
            <Icon name="rozwin" size={0.9} />
          </button>
          <button className="folder-action zadania-menu-btn" title="Co zrobić z tym zadaniem" onClick={onMenu}>
            ⋯
          </button>
        </>
      }
    />
  )
}

/** Menu zadania z paska: otwórz, do Linii, odepnij, usuń (po pytaniu).
 *  Przez portal — segment Linii obcina wszystko, co z niego wystaje. */
export function MenuZadania({
  x,
  y,
  c,
  sektorId,
  onOtworz,
  onDoLinii,
  grupa,
  onUsunGrupe,
  onOdepnijGrupe,
  onZamknij,
}: {
  x: number
  y: number
  c: Concept
  sektorId: string
  onOtworz?: (conceptId: string) => void
  onDoLinii?: (sektorId: string, conceptId: string) => void
  /** Kilka zaznaczonych zadań — menu działa na całej grupie. */
  grupa?: Concept[]
  onUsunGrupe?: () => void
  onOdepnijGrupe?: () => void
  onZamknij: () => void
}) {
  const usun = useUsunZadanie()
  useEffect(() => {
    const zamknij = () => onZamknij()
    const klawisz = (e: KeyboardEvent) => e.key === 'Escape' && onZamknij()
    window.addEventListener('mousedown', zamknij)
    window.addEventListener('scroll', zamknij, true)
    window.addEventListener('keydown', klawisz)
    return () => {
      window.removeEventListener('mousedown', zamknij)
      window.removeEventListener('scroll', zamknij, true)
      window.removeEventListener('keydown', klawisz)
    }
  }, [onZamknij])
  const dzialaj = (fn: () => void) => () => {
    onZamknij()
    fn()
  }
  return createPortal(
    <div
      className="tree-menu linear-menu menu-zadania"
      style={{ position: 'fixed', left: x, top: y }}
      onMouseDown={(e) => e.stopPropagation()}
      ref={(el) => {
        if (!el) return
        const r = el.getBoundingClientRect()
        const dx = Math.min(0, window.innerWidth - 6 - r.right)
        const dy = Math.min(0, window.innerHeight - 6 - r.bottom)
        if (dx || dy) el.style.transform = `translate(${dx}px, ${dy}px)`
      }}
    >
      {grupa && grupa.length > 1 ? (
        <>
          <div className="tree-menu-where">Zaznaczone zadania ({grupa.length})</div>
          {onOdepnijGrupe && (
            <button className="tree-menu-item" onClick={dzialaj(onOdepnijGrupe)}>
              ✕ Odepnij zaznaczone od sektora ({grupa.length})
            </button>
          )}
          <div className="tree-menu-sep" />
          {onUsunGrupe && (
            <button className="tree-menu-item danger" data-usun-zaznaczone onClick={dzialaj(onUsunGrupe)}>
              <Icon name="usun" size={1} /> Usuń zaznaczone ({grupa.length})…
            </button>
          )}
        </>
      ) : (
        <>
      <div className="tree-menu-where">Zadanie „{c.name}"</div>
      {onOtworz && (
        <button className="tree-menu-item" onClick={dzialaj(() => onOtworz(c.id))}>
          <Icon name="edycja" size={1} /> Otwórz w edytorze
        </button>
      )}
      {onDoLinii && (
        <button className="tree-menu-item" onClick={dzialaj(() => onDoLinii(sektorId, c.id))}>
          <Icon name="przesun" size={1} /> Wstaw do Linii (na koniec sektora)
        </button>
      )}
      <button className="tree-menu-item" onClick={dzialaj(() => void odepnijZadanie(sektorId, c.id))}>
        ✕ Odepnij od sektora (zostaje w folderze ścieżki)
      </button>
      <div className="tree-menu-sep" />
      <button className="tree-menu-item danger" onClick={dzialaj(() => void usun(sektorId, c))}>
        <Icon name="usun" size={1} /> Usuń zadanie…
      </button>
        </>
      )}
    </div>,
    document.body,
  )
}
