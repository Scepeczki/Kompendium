import { useEffect, useState } from 'react'
import {
  ODSTEPY,
  ODSTEP_MAX,
  ODSTEP_MIN,
  PRZESUNIECIE_MAX,
  PRZESUNIECIE_MIN,
  STYLE_ROZDZIALU,
  getNumeracjaRozdzialow,
  getOdstep,
  getPrzesuniecieRozdzialu,
  getStylRozdzialu,
  setNumeracjaRozdzialow,
  setOdstep,
  setPrzesuniecieRozdzialu,
  setStylRozdzialu,
  type RodzajOdstepu,
  type StylRozdzialu,
} from '../uiSettings'
import { PoleLiczby } from './PoleLiczby'

const stan = () => ({
  odstepy: Object.fromEntries(ODSTEPY.map((o) => [o.klucz, getOdstep(o.klucz)])) as Record<RodzajOdstepu, number>,
  styl1: getStylRozdzialu(1),
  styl2: getStylRozdzialu(2),
  numeracja: getNumeracjaRozdzialow(),
  przesuniecie: getPrzesuniecieRozdzialu(),
})

/** Ustawienia → Linia: odstępy między elementami i wygląd rozdziałów.
 *  Podgląd pod spodem używa tych samych klas co Linia, więc widać od razu,
 *  jak to wyjdzie. Pojedynczemu elementowi odstęp zmienia się w Linii pod
 *  prawym przyciskiem. */
export function UstawieniaLinii() {
  const [s, setS] = useState(stan)
  useEffect(() => {
    const h = () => setS(stan())
    window.addEventListener('komp:ui', h)
    return () => window.removeEventListener('komp:ui', h)
  }, [])

  const wyborStylu = (poziom: 1 | 2, obecny: StylRozdzialu) => (
    <div className="settings-choice" data-styl-poziom={poziom}>
      {STYLE_ROZDZIALU.map((o) => (
        <button
          key={o.value}
          className={`btn settings-choice-btn ${obecny === o.value ? 'btn-active' : ''}`}
          onClick={() => setStylRozdzialu(poziom, o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )

  return (
    <>
      <div className="settings-row">
        <span className="settings-label">Odstępy</span>
        <div className="ustawienia-odstepy">
          {ODSTEPY.map((o) => (
            <label key={o.klucz} className="menu-wielkosc" title={o.opis} data-odstep={o.klucz}>
              <span className="ustawienia-odstep-nazwa">{o.nazwa}</span>
              <PoleLiczby
                wartosc={s.odstepy[o.klucz]}
                min={ODSTEP_MIN}
                max={ODSTEP_MAX}
                tytul={`${o.nazwa}, od ${ODSTEP_MIN} do ${ODSTEP_MAX} px`}
                onZmien={(v) => setOdstep(o.klucz, v)}
              />
              <span>px</span>
              {s.odstepy[o.klucz] !== o.domyslny && (
                <button className="btn btn-link" onClick={() => setOdstep(o.klucz, o.domyslny)}>
                  domyślny ({o.domyslny})
                </button>
              )}
            </label>
          ))}
        </div>
        <p className="settings-hint">
          Jednemu elementowi zmienisz odstęp w Linii: prawy przycisk na nim → „Odstępy tego elementu”.
        </p>
      </div>

      <div className="settings-row">
        <span className="settings-label">Rozdziały</span>
        {wyborStylu(1, s.styl1)}
      </div>
      <div className="settings-row">
        <span className="settings-label">Podrozdziały i sekcje</span>
        {wyborStylu(2, s.styl2)}
      </div>
      <div className="settings-row">
        <span className="settings-label">
          Wysunięcie rozdziałów
          <span className="settings-value">
            {s.przesuniecie === 0 ? 'brak' : s.przesuniecie < 0 ? `${-s.przesuniecie}px w lewo` : `${s.przesuniecie}px w prawo`}
          </span>
        </span>
        <input
          className="settings-slider"
          type="range"
          min={PRZESUNIECIE_MIN}
          max={PRZESUNIECIE_MAX}
          step={2}
          value={s.przesuniecie}
          onChange={(e) => setPrzesuniecieRozdzialu(Number(e.target.value))}
        />
        <p className="settings-hint">W lewo — nazwa wychodzi na margines, jak w wielu podręcznikach.</p>
      </div>
      <div className="settings-row">
        <label className="settings-check">
          <input
            type="checkbox"
            checked={s.numeracja}
            onChange={(e) => setNumeracjaRozdzialow(e.target.checked)}
          />{' '}
          Numeruj rozdziały (1, 1.1, 1.1.1)
        </label>
      </div>

      <div className="settings-row">
        <span className="settings-label">Podgląd</span>
        <div className="podglad-linii" aria-hidden>
          <div className="linear-seg" data-rodzaj="heading" data-poziom="1">
            <div className="linear-content">
              <h2 className="script-heading-node level-1">
                <span className="rozdzial-numer" />
                Zbiory
              </h2>
            </div>
          </div>
          <div className="linear-seg" data-rodzaj="text">
            <div className="linear-content">
              <div className="podglad-notatka">Notatka: zaczynamy od intuicji zbioru.</div>
            </div>
          </div>
          <div className="linear-seg" data-rodzaj="block">
            <div className="linear-content">
              <div className="podglad-kafelek">Definicja zbioru</div>
            </div>
          </div>
          <div className="linear-seg" data-rodzaj="block">
            <div className="linear-content">
              <div className="podglad-kafelek">Przykład</div>
            </div>
          </div>
          <div className="linear-seg" data-rodzaj="heading" data-poziom="2">
            <div className="linear-content">
              <h3 className="script-heading-node level-2">
                <span className="rozdzial-numer" />
                Działania na zbiorach
              </h3>
            </div>
          </div>
          <div className="linear-seg" data-rodzaj="block">
            <div className="linear-content">
              <div className="podglad-kafelek">Suma zbiorów</div>
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
