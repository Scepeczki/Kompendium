import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Icon } from './Icon'
import {
  minutyPrzemapowania,
  przemapowanieOtwarte,
  opisDouczania,
  dniDo,
  minutyPrzerwy,
  planNauki,
  przemapowany,
  testOtwarty,
  type Pozycja,
} from '../nauka'
import { wez } from '../naukaUstawienia'
import type { CelSesji } from './SesjaNauki'
import type { JednostkaNauki } from '../types'

interface Props {
  onStart: (cel: CelSesji) => void
  onOpenPath: (pathId: string) => void
  onClose: () => void
}

const min = (m: number) => (m <= 0 ? '0 min' : m < 1 ? '<1 min' : m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`)

const RODZAJ: Record<Pozycja['rodzaj'], string> = { sektor: 'Sektor', fiszka: 'Fiszka', kafelek: 'Kafelek' }

/** Kiedy powtórka sektora: dziś, jutro, za N dni. */
const kiedy = (dni: number) =>
  dni < 0 ? `zaległe ${-dni} ${-dni === 1 ? 'dzień' : 'dni'}` : dni === 0 ? 'dziś' : dni === 1 ? 'jutro' : `za ${dni} dni`

/** Jeden wiersz listy „Na dziś" i „Jutro". */
function Wiersz({ p, onStart }: { p: Pozycja; onStart?: (p: Pozycja) => void }) {
  return (
    <li className="powtorki-pozycja" data-rodzaj={p.rodzaj}>
      <span className={`powtorki-rodzaj rodzaj-${p.rodzaj}`}>{p.klucze ? `Słabe kafelki (${p.klucze.length})` : RODZAJ[p.rodzaj]}</span>
      <span className="powtorki-nazwa">
        {p.nazwa}
        {p.gdzie && <span className="powtorki-gdzie"> · {p.gdzie}</span>}
      </span>
      <span className="powtorki-info">
        {p.nowy && <span className="znaczek">nowy</span>}
        {p.rozszerzona && <span className="znaczek znaczek-rozsz">rozszerzona</span>}
        {p.dni < 0 && <span className="znaczek znaczek-zalegle">{kiedy(p.dni)}</span>}
        {p.kafelkow !== undefined && <span>{p.kafelkow} kaf.</span>}
        <span>≈ {min(p.minuty)}</span>
      </span>
      {onStart && (
        <button className="btn btn-primary" onClick={() => onStart(p)}>
          Zacznij
        </button>
      )}
    </li>
  )
}

/** Powtórki: co dziś i ile jutro łącznie. Bez dziennego limitu — czego dziś
 *  nie zrobisz, przechodzi na jutro, a lista ustawia najpierw to, co
 *  najbardziej grozi zapomnieniem. */
export function Powtorki({ onStart, onOpenPath, onClose }: Props) {
  // przerwy odliczają minuty, więc lista odświeża się co pół minuty
  const [tik, setTik] = useState(0)
  useEffect(() => {
    const t = window.setInterval(() => setTik((x) => x + 1), 30000)
    return () => window.clearInterval(t)
  }, [])
  const plan = useLiveQuery(() => planNauki(), [tik])

  if (!plan) return <section className="powtorki" />

  const gotoweWToku = plan.wToku.filter(gotowe).length
  const zalegle = plan.dzis.filter((p) => p.dni < 0).length
  const prog = wez('prog')
  const duzo = zalegle >= 5 || (prog > 0 && plan.minutyDzis > prog * 2)
  const start = (p: Pozycja) =>
    onStart(
      p.rodzaj === 'kafelek'
        ? p.klucze
          ? { klucze: p.klucze, sektorId: p.jednostka?.id }
          : { klucz: p.klucz, sektorId: p.jednostka?.id }
        : { jednostkaId: p.jednostka!.id },
    )

  return (
    <section className="powtorki">
      <header className="settings-page-head">
        <h2>
          <Icon name="nauka" size={1.1} /> Powtórki
        </h2>
        <button className="btn" onClick={onClose}>
          ← Wróć
        </button>
      </header>

      <div className="powtorki-tresc">
        <div className="powtorki-podsumowanie">
          <div className="powtorki-karta">
            <span className="powtorki-karta-tytul">Dziś</span>
            <strong>{plan.dzis.length}</strong>
            <span>≈ {min(plan.minutyDzis)}</span>
          </div>
          {plan.wToku.length > 0 && (
            <div className="powtorki-karta">
              <span className="powtorki-karta-tytul">W toku</span>
              <strong>{plan.wToku.length}</strong>
              <span>{gotoweWToku > 0 ? `gotowe do zrobienia: ${gotoweWToku}` : 'czeka na przerwę lub mapowanie'}</span>
            </div>
          )}
          <div className="powtorki-karta">
            <span className="powtorki-karta-tytul">Jutro</span>
            <strong>{plan.jutro.length}</strong>
            <span>≈ {min(plan.minutyJutro)}</span>
            {plan.dzis.length > 0 && (
              <span className="powtorki-karta-dopisek">
                jeśli dziś nic nie zrobisz: ≈ {min(plan.minutyJutro + plan.minutyDzis)}
              </span>
            )}
          </div>
        </div>

        {duzo && (
          <p className="powtorki-rada">
            Sporo się nazbierało. Zacznij od góry — tam jest to, co najbardziej grozi zapomnieniem —
            a resztę rozłóż na kilka dni. Spóźniona, a zdana powtórka niczego nie psuje. Nowe sektory
            lepiej odłożyć, aż nadrobisz.
          </p>
        )}

        {plan.wToku.length > 0 && (
          <>
            <h3 className="powtorki-naglowek">W toku — do dokończenia</h3>
            <ul className="powtorki-lista">
              {[...plan.wToku].sort((x, y) => Number(gotowe(y)) - Number(gotowe(x))).map((j) => (
                <WToku key={j.id} j={j} onStart={onStart} onOpenPath={onOpenPath} />
              ))}
            </ul>
          </>
        )}

        <h3 className="powtorki-naglowek">Na dziś</h3>
        {plan.dzis.length === 0 ? (
          <p className="hint">
            {gotoweWToku > 0
              ? 'Żadnej powtórki z terminem na dziś — do zrobienia zostało tylko to, co w toku (wyżej).'
              : plan.jutro.length > 0
                ? 'Na dziś nic — odpoczywasz. Najbliższe powtórki są jutro (niżej).'
                : plan.wToku.length > 0
                  ? 'Na dziś nic. To, co w toku (wyżej), czeka na przerwę albo na Twoje mapowanie.'
                  : 'Na dziś nic. Sektory tworzysz w ścieżce, w widoku Nauka; tam też zaczynasz ich naukę.'}
          </p>
        ) : (
          <ul className="powtorki-lista">
            {plan.dzis.map((p) => (
              <Wiersz key={p.id} p={p} onStart={start} />
            ))}
          </ul>
        )}

        {plan.jutro.length > 0 && (
          <details className="powtorki-jutro" open={plan.dzis.length === 0}>
            <summary>
              Jutro: {plan.jutro.length} · ≈ {min(plan.minutyJutro)}
            </summary>
            <ul className="powtorki-lista">
              {plan.jutro.map((p) => (
                <Wiersz key={p.id} p={p} />
              ))}
            </ul>
          </details>
        )}

        {plan.uparte.length > 0 && (
          <>
            <h3 className="powtorki-naglowek">
              <Icon name="uwaga" size={1} /> Uparte kafelki
            </h3>
            <p className="hint">
              Ciągle wypadają — to zwykle znak złego sformułowania, nie trudności. Przemapuj je:
              rozbij, dodaj przykład, dopisz do mapy. Potem oznacz jako przemapowane.
            </p>
            <ul className="powtorki-lista">
              {plan.uparte.map(({ pamiec, nazwa }) => (
                <li key={pamiec.klucz} className="powtorki-pozycja">
                  <span className="powtorki-nazwa">{nazwa}</span>
                  <span className="powtorki-info">{pamiec.wpadki} wpadek</span>
                  {pamiec.pathId && (
                    <button className="btn" onClick={() => onOpenPath(pamiec.pathId!)}>
                      Otwórz ścieżkę
                    </button>
                  )}
                  <button className="btn" onClick={() => przemapowany(pamiec.klucz)}>
                    Przemapowałem
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  )
}

/** Czy ta rozpoczęta rzecz czeka teraz na Twój ruch (test gotowy albo zadania). */
function gotowe(j: JednostkaNauki): boolean {
  if (j.etap === 'powtorki') return !!j.douczanie && opisDouczania(j)?.etap === 'gotowe'
  if (j.etap === 'zadania' || (j.etap === 'czat' && !j.przemapowanie)) return true
  if (j.etap === 'czat') return przemapowanieOtwarte(j)
  if (j.etap === 'przerwa') return testOtwarty(j)
  return false
}

function WToku({
  j,
  onStart,
  onOpenPath,
}: {
  j: JednostkaNauki
  onStart: (cel: CelSesji) => void
  onOpenPath: (pathId: string) => void
}) {
  const zostalo = Math.max(0, Math.ceil(wez('przerwa') - minutyPrzerwy(j)))
  const d = opisDouczania(j)
  let rodzaj = 'Powtórka zero'
  let stan = ''
  let przycisk: { tekst: string; cel: CelSesji } | null = null
  let poczekaj = ''

  if (j.etap === 'powtorki' && d) {
    rodzaj = 'Douczanie'
    stan = `${d.skladniki} — ${d.etap === 'mapowanie' ? 'krok 1 z 3: mapowanie' : d.etap === 'przerwa' ? 'krok 2 z 3: przerwa' : 'krok 3 z 3: test gotowy'}`
    if (d.etap === 'gotowe') przycisk = { tekst: 'Test nowych', cel: { jednostkaId: j.id, douczanie: true } }
    else if (d.etap === 'przerwa') poczekaj = `Test za ${d.zostalo} min`
  } else if (j.etap === 'zadania') {
    stan = j.doPoprawy?.length
      ? `test końcowy — do poprawy (${j.doPoprawy.length})`
      : j.zadania?.length
        ? `zadania (${j.zadania.length}) — potem test końcowy`
        : 'zadania (opcjonalne) — potem test końcowy'
    przycisk = { tekst: 'Zadania', cel: { jednostkaId: j.id, zadania: true } }
  } else if (j.etap === 'czat' && j.przemapowanie) {
    rodzaj = 'Przemapowanie'
    const r = j.przemapowanie
    if (r.etap === 'mapowanie') stan = `limit dogrywek — przemapuj kafelki z NIE (${r.wezly.length + r.zadania.length})`
    else if (przemapowanieOtwarte(j)) {
      stan = 'krótki test gotowy'
      przycisk = { tekst: 'Krótki test', cel: { jednostkaId: j.id, przemapowanie: true } }
    } else {
      stan = 'przerwa przed krótkim testem'
      poczekaj = `Test za ${Math.max(0, Math.ceil(wez('przerwa') - minutyPrzemapowania(j)))} min`
    }
  } else if (j.etap === 'czat') {
    stan = j.luki ? 'luki z czatu — poprawki i dogrywka' : 'czeka na test czatem'
    przycisk = { tekst: j.luki ? 'Dogrywka' : 'Test czatem', cel: { jednostkaId: j.id, czat: true } }
  } else if (j.etap === 'mapowanie') {
    stan = j.doPoprawy?.length ? `poprawki mapowania (${j.doPoprawy.length})` : 'mapowanie'
  } else if (testOtwarty(j)) {
    stan = 'po przerwie — test gotowy'
    przycisk = { tekst: 'Zacznij test', cel: { jednostkaId: j.id } }
  } else {
    stan = 'przerwa przed testem'
    poczekaj = `Test za ${zostalo} min`
  }

  return (
    <li className="powtorki-pozycja powtorki-wtoku" data-etap={j.etap} data-gotowe={przycisk ? '1' : '0'}>
      <span className="powtorki-rodzaj rodzaj-sektor">{rodzaj}</span>
      <span className="powtorki-nazwa">
        {j.nazwa}
        {d && j.termin && <span className="powtorki-gdzie"> · powtórka sektora: {kiedy(dniDo(j.termin))}</span>}
      </span>
      <span className="powtorki-info">{stan}</span>
      {przycisk ? (
        <button className="btn btn-primary" onClick={() => onStart(przycisk!.cel)}>
          {przycisk.tekst}
        </button>
      ) : poczekaj ? (
        <button className="btn" disabled>
          {poczekaj}
        </button>
      ) : (
        j.pathId && (
          <button className="btn" onClick={() => onOpenPath(j.pathId!)}>
            Otwórz ścieżkę
          </button>
        )
      )}
    </li>
  )
}
