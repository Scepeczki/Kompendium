import { useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Icon } from "./Icon";
import { useDialogs } from "./Dialogs";
import { db } from "../db";
import {
  POZIOMY,
  czas,
  dniNauki,
  dzisiaj,
  godzinyPrzedmiotu,
  nowyPlan,
  okna,
  postep,
  progi,
  roznicaDni,
  wolnyKolor,
  zTekstu,
  type Metoda,
  type PlanNauki,
  type Poziom,
  type Postep,
  type Przedmiot,
} from "../planNauki";

// ---------------------------------------------------------------------------
// Plan nauki: od kiedy do kiedy, przedmioty i ich trudność, dziennik
// (godziny i procent zrobiony), statystyki, wykresy i progi pośrednie.
// Liczby wpisuje się samemu, rachunki są w src/planNauki.ts.
// ---------------------------------------------------------------------------

const DNI = [
  { d: 1, s: "Pn" },
  { d: 2, s: "Wt" },
  { d: 3, s: "Śr" },
  { d: 4, s: "Cz" },
  { d: 5, s: "Pt" },
  { d: 6, s: "So" },
  { d: 0, s: "Nd" },
];

const kolor = (i: number) => `var(--plan-s${i % 8})`;
const l = (x: number, cyfr = 1) =>
  Number.isFinite(x)
    ? x.toLocaleString("pl-PL", { maximumFractionDigits: cyfr })
    : "—";
const h = (x: number, cyfr = 1) => `${l(x, cyfr)} h`;
const data = (s: string) =>
  zTekstu(s).toLocaleDateString("pl-PL", { day: "numeric", month: "short" });
const dataPelna = (s: string) =>
  zTekstu(s).toLocaleDateString("pl-PL", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });

/** Pole, które zapisuje dopiero po wyjściu z niego (albo Enter) — jedno
 *  działanie do cofania zamiast jednego na każdą wpisaną cyfrę. */
function Pole({
  value,
  onZapisz,
  typ = "text",
  min,
  max,
  krok,
  className,
  title,
  placeholder,
}: {
  value: string | number;
  onZapisz: (v: string) => void;
  typ?: "text" | "number" | "date";
  min?: number;
  max?: number;
  krok?: number;
  className?: string;
  title?: string;
  placeholder?: string;
}) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  const zapisz = () => {
    if (v !== String(value)) onZapisz(v);
  };
  return (
    <input
      className={`plan-pole ${className ?? ""}`}
      type={typ}
      value={v}
      min={min}
      max={max}
      step={krok}
      title={title}
      placeholder={placeholder}
      onChange={(e) => {
        setV(e.target.value);
        // kalendarz zapisuje od razu: wybór dnia to jedno działanie
        if (typ === "date" && e.target.value) onZapisz(e.target.value);
      }}
      onBlur={zapisz}
      onKeyDown={(e) =>
        e.key === "Enter" && (e.target as HTMLInputElement).blur()
      }
    />
  );
}

/** Górna granica osi: okrągła, dzieląca się na 4 równe kreski. */
const okragla = (v: number) => {
  const k = 10 ** Math.floor(Math.log10(v / 4));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * k * 4 >= v) return m * k * 4;
  return v;
};

const liczba = (s: string, dom = 0) => {
  const x = Number(s.replace(",", "."));
  return Number.isFinite(x) ? x : dom;
};

// --- wykres liniowy (data → wartość) ----------------------------------------

interface Seria {
  id: string;
  nazwa: string;
  kolor: number;
  punkty: { x: string; y: number }[];
  /** Linia planu (przerywana, cieńsza). */
  plan?: { x: string; y: number }[];
}

function WykresLinii({
  od,
  doDnia,
  serie,
  yMax,
  jednostka,
  opis,
}: {
  od: string;
  doDnia: string;
  serie: Seria[];
  yMax: number;
  jednostka: string;
  opis: string;
}) {
  const W = 720;
  const H = 240;
  const M = { l: 44, r: 96, t: 12, b: 26 };
  const iw = W - M.l - M.r;
  const ih = H - M.t - M.b;
  const dni = Math.max(1, roznicaDni(od, doDnia));
  const X = (s: string) =>
    M.l + (Math.min(dni, Math.max(0, roznicaDni(od, s))) / dni) * iw;
  const Y = (v: number) => M.t + ih - (Math.min(v, yMax) / yMax) * ih;
  const dzis = dzisiaj();
  const [kursor, setKursor] = useState<string | null>(null);
  const svg = useRef<SVGSVGElement>(null);

  // podziałka: 5 kresek osi Y, miesiące na osi X
  const ticksY = [0, 0.25, 0.5, 0.75, 1].map((f) => f * yMax);
  const miesiace: string[] = [];
  {
    const d = zTekstu(od);
    d.setDate(1);
    d.setMonth(d.getMonth() + 1);
    for (let i = 0; i < 24 && d <= zTekstu(doDnia); i++) {
      miesiace.push(
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`,
      );
      d.setMonth(d.getMonth() + 1);
    }
  }
  const daty = [
    ...new Set(serie.flatMap((s) => s.punkty.map((p) => p.x))),
  ].sort();
  const naDzien = (s: Seria, x: string) => {
    let y: number | undefined;
    for (const p of s.punkty) if (p.x <= x) y = p.y;
    return y;
  };
  const ruch = (e: React.MouseEvent) => {
    if (!svg.current || !daty.length) return;
    const r = svg.current.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    let best = daty[0];
    for (const d of daty)
      if (Math.abs(X(d) - px) < Math.abs(X(best) - px)) best = d;
    setKursor(best);
  };
  const linia = (pkt: { x: string; y: number }[]) =>
    pkt
      .map(
        (p, i) => `${i ? "L" : "M"}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`,
      )
      .join(" ");
  // podpisy na końcach linii, rozsunięte, żeby nie wchodziły na siebie
  const konce = serie
    .filter((s) => s.punkty.length)
    .map((s) => ({ s, y: Y(s.punkty[s.punkty.length - 1].y) }))
    .sort((a, b) => a.y - b.y);
  for (let i = 1; i < konce.length; i++)
    konce[i].y = Math.max(konce[i].y, konce[i - 1].y + 13);

  const kx = kursor ? X(kursor) : 0;
  return (
    <figure className="plan-wykres">
      <svg
        ref={svg}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={opis}
        onMouseMove={ruch}
        onMouseLeave={() => setKursor(null)}
      >
        {ticksY.map((t) => (
          <g key={t}>
            <line
              className="plan-siatka"
              x1={M.l}
              x2={M.l + iw}
              y1={Y(t)}
              y2={Y(t)}
            />
            <text className="plan-os" x={M.l - 6} y={Y(t) + 4} textAnchor="end">
              {l(t, 0)}
              {jednostka}
            </text>
          </g>
        ))}
        {miesiace.map((m) => (
          <text
            key={m}
            className="plan-os"
            x={X(m)}
            y={H - 8}
            textAnchor="middle"
          >
            {zTekstu(m).toLocaleDateString("pl-PL", { month: "short" })}
          </text>
        ))}
        {dzis >= od && dzis <= doDnia && (
          <g>
            <line
              className="plan-dzis"
              x1={X(dzis)}
              x2={X(dzis)}
              y1={M.t}
              y2={M.t + ih}
            />
            <text className="plan-os" x={X(dzis) + 4} y={M.t + 10}>
              dziś
            </text>
          </g>
        )}
        {serie.map(
          (s) =>
            s.plan && (
              <path
                key={s.id + "p"}
                d={linia(s.plan)}
                className="plan-linia-plan"
                style={{ stroke: kolor(s.kolor) }}
              />
            ),
        )}
        {serie.map((s) => (
          <g key={s.id}>
            <path
              d={linia(s.punkty)}
              className="plan-linia"
              style={{ stroke: kolor(s.kolor) }}
            />
            {s.punkty.map((p, i) => (
              <circle
                key={i}
                cx={X(p.x)}
                cy={Y(p.y)}
                r={kursor === p.x ? 5 : 3.5}
                className="plan-punkt"
                style={{ fill: kolor(s.kolor) }}
              />
            ))}
          </g>
        ))}
        {konce.map(({ s, y }) => (
          <text
            key={s.id + "k"}
            className="plan-podpis"
            x={M.l + iw + 8}
            y={y + 4}
          >
            {s.nazwa.length > 14 ? s.nazwa.slice(0, 13) + "…" : s.nazwa}
          </text>
        ))}
        {kursor && (
          <line
            className="plan-kursor"
            x1={kx}
            x2={kx}
            y1={M.t}
            y2={M.t + ih}
          />
        )}
        <rect x={M.l} y={M.t} width={iw} height={ih} fill="transparent" />
      </svg>
      {kursor && (
        <div
          className="plan-dymek"
          style={{
            left: `${(kx / W) * 100}%`,
            // przy prawym brzegu dymek idzie na lewo od kursora
            transform:
              kx > W * 0.6 ? "translateX(calc(-100% - 12px))" : undefined,
          }}
        >
          <strong>{dataPelna(kursor)}</strong>
          {serie.map((s) => {
            const y = naDzien(s, kursor);
            return y === undefined ? null : (
              <span key={s.id}>
                <i style={{ background: kolor(s.kolor) }} /> {s.nazwa}: {l(y)}
                {jednostka}
              </span>
            );
          })}
        </div>
      )}
      {serie.length > 1 && (
        <figcaption className="plan-legenda">
          {serie.map((s) => (
            <span key={s.id}>
              <i style={{ background: kolor(s.kolor) }} /> {s.nazwa}
            </span>
          ))}
          <span className="plan-legenda-plan">- - - plan</span>
        </figcaption>
      )}
    </figure>
  );
}

// --- harmonogram (okna przedmiotów na osi czasu) ----------------------------

function Harmonogram({
  plan,
  staty,
}: {
  plan: PlanNauki;
  staty: Map<string, Postep>;
}) {
  const ok = okna(plan);
  const dni = Math.max(1, roznicaDni(plan.od, plan.do) + 1);
  const pct = (s: string) =>
    (Math.min(dni, Math.max(0, roznicaDni(plan.od, s))) / dni) * 100;
  const dzis = dzisiaj();
  return (
    <div className="plan-harmonogram">
      {plan.przedmioty.map((p) => {
        const o = ok.get(p.id)!;
        const st = staty.get(p.id)!;
        const a = pct(o.od);
        const b = pct(o.do) + 100 / dni;
        return (
          <div key={p.id} className="plan-harm-wiersz">
            <span className="plan-harm-nazwa" title={p.nazwa}>
              {p.nazwa}
            </span>
            <div className="plan-harm-tor">
              <div
                className="plan-harm-okno"
                style={{
                  left: `${a}%`,
                  width: `${Math.max(0.5, b - a)}%`,
                  ["--k" as string]: kolor(p.kolor),
                }}
                title={`${p.nazwa}: ${data(o.od)} – ${data(o.do)}, ${h(o.hDzien)} dziennie, zrobione ${l(st.P)}%`}
              >
                <div
                  className="plan-harm-zrobione"
                  style={{ width: `${Math.min(100, st.P)}%` }}
                />
                <span className="plan-harm-opis">
                  {l(st.P, 0)}% · {h(o.hDzien)}/dzień
                </span>
              </div>
              {plan.progi
                .filter((g) => g.przedmiotId === p.id)
                .map((g) => (
                  <span
                    key={g.id}
                    className="plan-harm-prog"
                    style={{ left: `${pct(g.data) + 50 / dni}%` }}
                    title={`Próg: ${l(g.procent)}% do ${dataPelna(g.data)}`}
                  />
                ))}
              {dzis >= plan.od && dzis <= plan.do && (
                <span
                  className="plan-harm-dzis"
                  style={{ left: `${pct(dzis) + 50 / dni}%` }}
                />
              )}
            </div>
          </div>
        );
      })}
      <div className="plan-harm-os">
        <span>{data(plan.od)}</span>
        <span>{data(plan.do)}</span>
      </div>
    </div>
  );
}

// --- widok -------------------------------------------------------------------

export function PlanNaukiWidok({ onClose }: { onClose: () => void }) {
  const dlg = useDialogs();
  const plany = useLiveQuery(() => db.plany.orderBy("utworzono").toArray(), []);
  const [wybranyId, setWybranyId] = useState<string | null>(() =>
    localStorage.getItem("plan.wybrany"),
  );
  const plan =
    plany?.find((p) => p.id === wybranyId) ?? plany?.[plany.length - 1];

  useEffect(() => {
    if (plan) localStorage.setItem("plan.wybrany", plan.id);
  }, [plan]);

  const zmien = (f: (p: PlanNauki) => void) => {
    if (!plan) return;
    const nowy: PlanNauki = structuredClone(plan);
    f(nowy);
    nowy.zmieniono = new Date().toISOString();
    void db.plany.put(nowy);
  };

  const utworz = async () => {
    const p = nowyPlan();
    await db.plany.add(p);
    setWybranyId(p.id);
  };

  // formularze dziennika i progów
  const [wpis, setWpis] = useState({
    data: dzisiaj(),
    przedmiotId: "",
    godziny: "",
    procent: "",
  });
  const [prog, setProg] = useState({ przedmiotId: "", procent: "", data: "" });

  const staty = useMemo(() => {
    const m = new Map<string, Postep>();
    if (plan) for (const p of plan.przedmioty) m.set(p.id, postep(plan, p));
    return m;
  }, [plan]);

  if (!plany) return <section className="plan" />;

  const glowa = (
    <header className="settings-page-head">
      <h2>
        <Icon name="plan" size={1.1} /> Plan nauki
      </h2>
      {plany.length > 1 && plan && (
        <select
          className="plan-pole"
          value={plan.id}
          onChange={(e) => setWybranyId(e.target.value)}
        >
          {plany.map((p) => (
            <option key={p.id} value={p.id}>
              {p.nazwa}
            </option>
          ))}
        </select>
      )}
      {plan && (
        <button className="btn" onClick={() => void utworz()}>
          + Nowy plan
        </button>
      )}
      <button className="btn" onClick={onClose}>
        ← Wróć
      </button>
    </header>
  );

  if (!plan) {
    return (
      <section className="plan">
        {glowa}
        <div className="plan-tresc">
          <div className="plan-pusty">
            <p>
              Plan ustala czas działania (od kiedy do kiedy), przedmioty i ich
              trudność. Potem wpisujesz godziny i procent zrobiony, a program
              liczy tempo, potrzebne godziny dziennie i progi pośrednie.
            </p>
            <button className="btn btn-primary" onClick={() => void utworz()}>
              Utwórz plan
            </button>
          </div>
        </div>
      </section>
    );
  }

  const c = czas(plan);
  const ok = okna(plan);
  const wynikiProgow = progi(plan);
  const dzis = dzisiaj();
  const dniDoKonca = dniNauki(plan, dzis > plan.od ? dzis : plan.od, plan.do);
  const zostaloRazem = [...staty.values()].reduce((s, x) => s + x.zostalo, 0);
  const potrzebaRazem = dniDoKonca ? zostaloRazem / dniDoKonca : null;
  const ponadLimit = c.D > plan.limit;
  const poRezerwie = c.sumaH > c.budzetZRezerwa;
  const przedmiot = (id: string) => plan.przedmioty.find((p) => p.id === id);

  const dodajPrzedmiot = () =>
    zmien((p) => {
      p.przedmioty.push({
        id: crypto.randomUUID(),
        nazwa: `Przedmiot ${p.przedmioty.length + 1}`,
        poziom: "sredni",
        kolor: wolnyKolor(p),
      });
    });

  const usunPrzedmiot = async (pr: Przedmiot) => {
    const wpisow = plan.wpisy.filter((w) => w.przedmiotId === pr.id).length;
    const ok = await dlg.confirm({
      title: `Usunąć przedmiot „${pr.nazwa}”?`,
      message: wpisow
        ? `Razem z nim znikną jego wpisy w dzienniku (${wpisow}) i progi. Ctrl+Z przywróci.`
        : "Znikną też jego progi. Ctrl+Z przywróci.",
      confirmLabel: "Usuń przedmiot",
      danger: true,
    });
    if (!ok) return;
    zmien((p) => {
      p.przedmioty = p.przedmioty.filter((x) => x.id !== pr.id);
      p.wpisy = p.wpisy.filter((x) => x.przedmiotId !== pr.id);
      p.progi = p.progi.filter((x) => x.przedmiotId !== pr.id);
    });
  };

  const usunPlan = async () => {
    const ok = await dlg.confirm({
      title: `Usunąć plan „${plan.nazwa}”?`,
      message: "Zniknie razem z dziennikiem i progami. Ctrl+Z przywróci.",
      confirmLabel: "Usuń plan",
      danger: true,
    });
    if (!ok) return;
    await db.plany.delete(plan.id);
    setWybranyId(null);
  };

  const przesun = (i: number, o: number) =>
    zmien((p) => {
      const j = i + o;
      if (j < 0 || j >= p.przedmioty.length) return;
      [p.przedmioty[i], p.przedmioty[j]] = [p.przedmioty[j], p.przedmioty[i]];
    });

  const wpisPrzedmiot = wpis.przedmiotId || plan.przedmioty[0]?.id || "";
  const dodajWpis = () => {
    const g = liczba(wpis.godziny, NaN);
    const pr = liczba(wpis.procent, NaN);
    if (
      !wpisPrzedmiot ||
      !Number.isFinite(g) ||
      !Number.isFinite(pr) ||
      !wpis.data
    )
      return;
    zmien((p) =>
      p.wpisy.push({
        id: crypto.randomUUID(),
        data: wpis.data,
        przedmiotId: wpisPrzedmiot,
        godziny: Math.max(0, g),
        procent: Math.min(100, Math.max(0, pr)),
      }),
    );
    setWpis({ ...wpis, godziny: "", procent: "" });
  };

  const progPrzedmiot = prog.przedmiotId || plan.przedmioty[0]?.id || "";
  const dodajProg = () => {
    const pr = liczba(prog.procent, NaN);
    if (!progPrzedmiot || !Number.isFinite(pr) || !prog.data) return;
    zmien((p) =>
      p.progi.push({
        id: crypto.randomUUID(),
        przedmiotId: progPrzedmiot,
        procent: Math.min(100, Math.max(0, pr)),
        data: prog.data,
      }),
    );
    setProg({ ...prog, procent: "", data: "" });
  };

  // serie do wykresów
  const serieP = plan.przedmioty.map((p) => {
    const o = ok.get(p.id)!;
    return {
      id: p.id,
      nazwa: p.nazwa,
      kolor: p.kolor,
      punkty: staty.get(p.id)!.punkty.map((x) => ({ x: x.data, y: x.P })),
      plan: [
        { x: o.od, y: 0 },
        { x: o.do, y: 100 },
      ],
    };
  });
  // trudność tylko dla przedmiotów, które mają już pomiar — reszta to sama linia planu
  const serieH = plan.przedmioty
    .filter((p) => staty.get(p.id)!.punkty.some((x) => x.H !== null))
    .map((p) => {
      const st = staty.get(p.id)!;
      return {
        id: p.id,
        nazwa: p.nazwa,
        kolor: p.kolor,
        punkty: st.punkty
          .filter((x) => x.H !== null)
          .map((x) => ({ x: x.data, y: x.H as number })),
        plan: [
          { x: plan.od, y: st.Hplan },
          { x: plan.do, y: st.Hplan },
        ],
      };
    });
  const maxH = okragla(
    Math.max(
      10,
      ...serieH.flatMap((s) => [...s.punkty.map((p) => p.y), s.plan[0].y]),
    ) * 1.1,
  );
  const saWpisy = plan.wpisy.length > 0;

  return (
    <section className="plan">
      {glowa}
      <div className="plan-tresc">
        {/* --- 1. Czas --- */}
        <section className="plan-karta">
          <h3>Czas</h3>
          <div className="plan-czas-pola">
            <label>
              Nazwa
              <Pole
                value={plan.nazwa}
                onZapisz={(v) =>
                  zmien((p) => void (p.nazwa = v.trim() || "Plan"))
                }
              />
            </label>
            <label>
              Od
              <Pole
                typ="date"
                value={plan.od}
                onZapisz={(v) => zmien((p) => void (p.od = v))}
              />
            </label>
            <label>
              Do
              <Pole
                typ="date"
                value={plan.do}
                onZapisz={(v) => zmien((p) => void (p.do = v))}
              />
            </label>
            <label>
              Limit dziennie (h)
              <Pole
                typ="number"
                min={0}
                max={24}
                krok={0.5}
                value={plan.limit}
                onZapisz={(v) =>
                  zmien(
                    (p) =>
                      void (p.limit = Math.min(
                        24,
                        Math.max(0, liczba(v, p.limit)),
                      )),
                  )
                }
              />
            </label>
            <label>
              Rezerwa (%)
              <Pole
                typ="number"
                min={0}
                max={50}
                value={plan.rezerwa}
                onZapisz={(v) =>
                  zmien(
                    (p) =>
                      void (p.rezerwa = Math.min(
                        50,
                        Math.max(0, liczba(v, p.rezerwa)),
                      )),
                  )
                }
              />
            </label>
            <div className="plan-dni-tyg">
              Dni nauki
              <div>
                {DNI.map(({ d, s }) => (
                  <button
                    key={d}
                    className={plan.dni.includes(d) ? "wybrany" : ""}
                    onClick={() =>
                      zmien((p) => {
                        p.dni = p.dni.includes(d)
                          ? p.dni.filter((x) => x !== d)
                          : [...p.dni, d].sort();
                      })
                    }
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="plan-kafle">
            <div className="plan-kafel">
              <span className="plan-kafel-tytul">Okres</span>
              <strong>{l(c.tygodnie)} tyg.</strong>
              <span>
                {c.dniKalendarz} dni, w tym {c.dniNauki} dni nauki
              </span>
            </div>
            <div className="plan-kafel">
              <span className="plan-kafel-tytul">Budżet</span>
              <strong>{h(c.budzet, 0)}</strong>
              <span>
                z rezerwą {plan.rezerwa}%: {h(c.budzetZRezerwa, 0)}
              </span>
            </div>
            <div
              className={`plan-kafel ${poRezerwie ? "plan-kafel-uwaga" : ""}`}
            >
              <span className="plan-kafel-tytul">Trudność łącznie</span>
              <strong>{h(c.sumaH, 0)}</strong>
              <span>
                {c.budzetZRezerwa
                  ? `${l((c.sumaH / c.budzetZRezerwa) * 100, 0)}% budżetu z rezerwą`
                  : "—"}
              </span>
            </div>
            <div
              className={`plan-kafel ${ponadLimit ? "plan-kafel-uwaga" : ""}`}
            >
              <span className="plan-kafel-tytul">Stałe godziny dziennie</span>
              <strong>{h(c.D)}</strong>
              <span>
                {ponadLimit ? (
                  <>
                    <Icon name="uwaga" size={0.85} /> ponad limit{" "}
                    {h(plan.limit)}
                  </>
                ) : (
                  `limit ${h(plan.limit)}`
                )}
              </span>
            </div>
          </div>
        </section>

        {/* --- 2. Przedmioty --- */}
        <section className="plan-karta">
          <div className="plan-karta-glowa">
            <h3>Przedmioty</h3>
            <div className="plan-przelacznik" role="group" aria-label="Metoda">
              {(
                [
                  ["rownolegle", "Równolegle"],
                  ["po-kolei", "Po kolei"],
                ] as [Metoda, string][]
              ).map(([m, t]) => (
                <button
                  key={m}
                  className={plan.metoda === m ? "wybrany" : ""}
                  onClick={() => zmien((p) => void (p.metoda = m))}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
          <p className="plan-opis">
            {plan.metoda === "rownolegle"
              ? "Wszystkie przedmioty przez cały okres, każdy po trochu codziennie."
              : "Jeden przedmiot naraz, w kolejności z listy. Okno przedmiotu to jego godziny podzielone przez stałe godziny dziennie."}{" "}
            Trudność to godziny pracy własnej na cały okres. Dni to ile dni
            nauki zajmuje przy limicie.
          </p>
          {plan.przedmioty.length > 0 && (
            <div className="plan-przewijanie">
              <table className="plan-tabela">
                <thead>
                  <tr>
                    <th>Przedmiot</th>
                    <th>Trudność</th>
                    <th className="num">Godziny</th>
                    <th className="num">Dni przy limicie</th>
                    <th>Okno</th>
                    <th className="num">h/dzień</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {plan.przedmioty.map((pr, i) => {
                    const H = godzinyPrzedmiotu(plan, pr);
                    const o = ok.get(pr.id)!;
                    return (
                      <tr key={pr.id}>
                        <td>
                          <span
                            className="plan-kropka"
                            style={{ background: kolor(pr.kolor) }}
                          />
                          <Pole
                            className="plan-pole-nazwa"
                            value={pr.nazwa}
                            onZapisz={(v) =>
                              zmien((p) => {
                                const x = p.przedmioty.find(
                                  (y) => y.id === pr.id,
                                );
                                if (x) x.nazwa = v.trim() || x.nazwa;
                              })
                            }
                          />
                        </td>
                        <td>
                          <select
                            className="plan-pole"
                            value={pr.poziom}
                            onChange={(e) =>
                              zmien((p) => {
                                const x = p.przedmioty.find(
                                  (y) => y.id === pr.id,
                                )!;
                                const poz = e.target.value as Poziom;
                                if (poz === "wlasny") x.godziny = H;
                                x.poziom = poz;
                              })
                            }
                          >
                            {POZIOMY.map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.label} ({plan.poziomy[o.value]} h)
                              </option>
                            ))}
                            <option value="wlasny">Własna</option>
                          </select>
                        </td>
                        <td className="num">
                          <Pole
                            typ="number"
                            min={0}
                            className="plan-pole-liczba"
                            value={Math.round(H * 10) / 10}
                            onZapisz={(v) =>
                              zmien((p) => {
                                const x = p.przedmioty.find(
                                  (y) => y.id === pr.id,
                                )!;
                                x.poziom = "wlasny";
                                x.godziny = Math.max(0, liczba(v, H));
                              })
                            }
                          />
                        </td>
                        <td className="num">
                          <Pole
                            typ="number"
                            min={0}
                            className="plan-pole-liczba"
                            title="Ile dni nauki przy dziennym limicie. Zmiana ustawia godziny = dni × limit."
                            value={
                              plan.limit
                                ? Math.round((H / plan.limit) * 10) / 10
                                : 0
                            }
                            onZapisz={(v) =>
                              zmien((p) => {
                                const x = p.przedmioty.find(
                                  (y) => y.id === pr.id,
                                )!;
                                x.poziom = "wlasny";
                                x.godziny = Math.max(0, liczba(v, 0)) * p.limit;
                              })
                            }
                          />
                        </td>
                        <td className="plan-okno">
                          {data(o.od)} – {data(o.do)}
                          <span className="plan-szary"> · {l(o.dni)} dni</span>
                        </td>
                        <td className="num">{l(o.hDzien)}</td>
                        <td className="plan-akcje">
                          {plan.metoda === "po-kolei" && (
                            <>
                              <button
                                className="btn-ikona"
                                title="Wyżej"
                                disabled={!i}
                                onClick={() => przesun(i, -1)}
                              >
                                ↑
                              </button>
                              <button
                                className="btn-ikona"
                                title="Niżej"
                                disabled={i === plan.przedmioty.length - 1}
                                onClick={() => przesun(i, 1)}
                              >
                                ↓
                              </button>
                            </>
                          )}
                          <button
                            className="btn-ikona"
                            title="Usuń przedmiot"
                            onClick={() => void usunPrzedmiot(pr)}
                          >
                            <Icon name="usun" size={0.9} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="plan-wiersz">
            <button className="btn" onClick={dodajPrzedmiot}>
              + Przedmiot
            </button>
            <span className="plan-poziomy">
              Godziny poziomów:
              {POZIOMY.map((o) => (
                <label key={o.value}>
                  {o.label}
                  <Pole
                    typ="number"
                    min={0}
                    className="plan-pole-liczba"
                    value={plan.poziomy[o.value]}
                    onZapisz={(v) =>
                      zmien(
                        (p) =>
                          void (p.poziomy[o.value] = Math.max(
                            0,
                            liczba(v, p.poziomy[o.value]),
                          )),
                      )
                    }
                  />
                </label>
              ))}
            </span>
          </div>
          {plan.przedmioty.length > 0 && (
            <Harmonogram plan={plan} staty={staty} />
          )}
        </section>

        {plan.przedmioty.length > 0 && (
          <>
            {/* --- 3. Dziennik --- */}
            <section className="plan-karta">
              <h3>Dziennik</h3>
              <p className="plan-opis">
                Po nauce wpisz godziny i ile procent materiału przedmiotu masz
                już zrobione łącznie. Powtórki i zadania wliczaj do procentu.
                Trzymaj jedną definicję „zrobione” przez cały okres.
              </p>
              <div className="plan-formularz">
                <input
                  className="plan-pole"
                  type="date"
                  value={wpis.data}
                  onChange={(e) => setWpis({ ...wpis, data: e.target.value })}
                />
                <select
                  className="plan-pole"
                  value={wpisPrzedmiot}
                  onChange={(e) =>
                    setWpis({ ...wpis, przedmiotId: e.target.value })
                  }
                >
                  {plan.przedmioty.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nazwa}
                    </option>
                  ))}
                </select>
                <input
                  className="plan-pole plan-pole-liczba"
                  type="number"
                  min={0}
                  step={0.25}
                  placeholder="godziny"
                  value={wpis.godziny}
                  onChange={(e) =>
                    setWpis({ ...wpis, godziny: e.target.value })
                  }
                />
                <input
                  className="plan-pole plan-pole-liczba"
                  type="number"
                  min={0}
                  max={100}
                  placeholder={`% (było ${l(staty.get(wpisPrzedmiot)?.P ?? 0)})`}
                  value={wpis.procent}
                  onChange={(e) =>
                    setWpis({ ...wpis, procent: e.target.value })
                  }
                  onKeyDown={(e) => e.key === "Enter" && dodajWpis()}
                />
                <button className="btn btn-primary" onClick={dodajWpis}>
                  Dodaj wpis
                </button>
              </div>
              {saWpisy && (
                <ul className="plan-wpisy">
                  {[...plan.wpisy]
                    .sort((a, b) =>
                      a.data < b.data ? 1 : a.data > b.data ? -1 : 0,
                    )
                    .slice(0, 30)
                    .map((w) => {
                      const p = przedmiot(w.przedmiotId);
                      return (
                        <li key={w.id}>
                          <span className="plan-szary">{data(w.data)}</span>
                          <span>
                            <span
                              className="plan-kropka"
                              style={{ background: kolor(p?.kolor ?? 0) }}
                            />
                            {p?.nazwa ?? "—"}
                          </span>
                          <span className="num">{h(w.godziny, 2)}</span>
                          <span className="num">{l(w.procent)}%</span>
                          <button
                            className="btn-ikona"
                            title="Usuń wpis (Ctrl+Z przywróci)"
                            onClick={() =>
                              zmien(
                                (pl) =>
                                  void (pl.wpisy = pl.wpisy.filter(
                                    (x) => x.id !== w.id,
                                  )),
                              )
                            }
                          >
                            ×
                          </button>
                        </li>
                      );
                    })}
                </ul>
              )}
            </section>

            {/* --- 4. Postęp --- */}
            <section className="plan-karta">
              <h3>Postęp</h3>
              <div className="plan-kafle">
                <div className="plan-kafel">
                  <span className="plan-kafel-tytul">Zostało</span>
                  <strong>{h(zostaloRazem, 0)}</strong>
                  <span>{dniDoKonca} dni nauki do końca</span>
                </div>
                <div
                  className={`plan-kafel ${potrzebaRazem !== null && potrzebaRazem > plan.limit ? "plan-kafel-uwaga" : ""}`}
                >
                  <span className="plan-kafel-tytul">Potrzeba dziennie</span>
                  <strong>
                    {potrzebaRazem === null ? "—" : h(potrzebaRazem)}
                  </strong>
                  <span>
                    {potrzebaRazem !== null && potrzebaRazem > plan.limit ? (
                      <>
                        <Icon name="uwaga" size={0.85} /> ponad limit{" "}
                        {h(plan.limit)}
                      </>
                    ) : (
                      `limit ${h(plan.limit)}`
                    )}
                  </span>
                </div>
              </div>
              <div className="plan-przewijanie">
                <table className="plan-tabela">
                  <thead>
                    <tr>
                      <th>Przedmiot</th>
                      <th>Zrobione</th>
                      <th className="num">Godziny</th>
                      <th className="num" title="Procent na godzinę">
                        Tempo
                      </th>
                      <th
                        className="num"
                        title="Zakładana → z tempa (100% / tempo)"
                      >
                        Trudność
                      </th>
                      <th className="num">Zostało</th>
                      <th className="num" title="Dni nauki do końca okna">
                        Dni
                      </th>
                      <th className="num">Potrzeba h/dzień</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan.przedmioty.map((pr) => {
                      const st = staty.get(pr.id)!;
                      const o = ok.get(pr.id)!;
                      const zaDuzo =
                        st.potrzeba === null
                          ? st.zostalo > 0
                          : st.potrzeba > plan.limit;
                      const ponadPlan =
                        st.potrzeba !== null && st.potrzeba > o.hDzien * 1.05;
                      return (
                        <tr key={pr.id}>
                          <td>
                            <span
                              className="plan-kropka"
                              style={{ background: kolor(pr.kolor) }}
                            />
                            {pr.nazwa}
                          </td>
                          <td>
                            <div
                              className="plan-pasek"
                              title={`Zrobione ${l(st.P)}%, według planu dziś ${l(st.planDzis)}%`}
                            >
                              <div
                                style={{
                                  width: `${Math.min(100, st.P)}%`,
                                  background: kolor(pr.kolor),
                                }}
                              />
                              <span
                                className="plan-pasek-plan"
                                style={{ left: `${st.planDzis}%` }}
                              />
                            </div>
                            <span className="plan-szary">
                              {l(st.P)}% · plan {l(st.planDzis, 0)}%
                            </span>
                          </td>
                          <td className="num">{l(st.godziny)}</td>
                          <td className="num">
                            {st.v ? `${l(st.v, 2)}%/h` : "—"}
                          </td>
                          <td className="num">
                            {st.v ? (
                              <>
                                <span className="plan-szary">
                                  {l(st.Hplan, 0)} →
                                </span>{" "}
                                {h(st.H, 0)}
                              </>
                            ) : (
                              h(st.Hplan, 0)
                            )}
                          </td>
                          <td className="num">{h(st.zostalo, 0)}</td>
                          <td className="num">{st.dniDoKonca}</td>
                          <td
                            className={`num ${zaDuzo ? "plan-zle" : ponadPlan ? "plan-uwaga" : ""}`}
                          >
                            {st.potrzeba === null
                              ? st.zostalo > 0
                                ? "po terminie"
                                : "—"
                              : l(st.potrzeba, 2)}
                            {zaDuzo && st.potrzeba !== null && (
                              <span className="plan-szary">
                                {" "}
                                (limit {l(plan.limit)})
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {saWpisy ? (
                <>
                  <h4>Zrobione w czasie</h4>
                  <WykresLinii
                    od={plan.od}
                    doDnia={plan.do}
                    serie={serieP}
                    yMax={100}
                    jednostka="%"
                    opis="Procent zrobiony każdego przedmiotu w czasie, z linią planu"
                  />
                  <h4>Realna trudność w czasie</h4>
                  <p className="plan-opis">
                    100% podzielone przez tempo, po każdym wpisie. Linia
                    przerywana to trudność zakładana. Gdy linia się wypłaszcza,
                    pomiar jest już pewny i można nim zastąpić zakładane
                    godziny.
                  </p>
                  <WykresLinii
                    od={plan.od}
                    doDnia={plan.do}
                    serie={serieH}
                    yMax={maxH}
                    jednostka=" h"
                    opis="Realna trudność przedmiotów w godzinach, liczona z tempa po każdym wpisie"
                  />
                </>
              ) : (
                <p className="plan-opis">
                  Wykresy pojawią się po pierwszym wpisie w dzienniku.
                </p>
              )}
            </section>

            {/* --- 5. Progi pośrednie --- */}
            <section className="plan-karta">
              <h3>Progi pośrednie</h3>
              <p className="plan-opis">
                Cel w rodzaju „60% do kolokwium”. Potrzebne godziny dziennie
                liczy z tempa (a bez wpisów: z zakładanej trudności). Próg się
                mieści, gdy suma potrzeb wszystkich progów do jego dnia nie
                przekracza limitu × dni nauki.
              </p>
              <div className="plan-formularz">
                <select
                  className="plan-pole"
                  value={progPrzedmiot}
                  onChange={(e) =>
                    setProg({ ...prog, przedmiotId: e.target.value })
                  }
                >
                  {plan.przedmioty.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nazwa}
                    </option>
                  ))}
                </select>
                <input
                  className="plan-pole plan-pole-liczba"
                  type="number"
                  min={0}
                  max={100}
                  placeholder="cel %"
                  value={prog.procent}
                  onChange={(e) =>
                    setProg({ ...prog, procent: e.target.value })
                  }
                />
                <input
                  className="plan-pole"
                  type="date"
                  value={prog.data}
                  onChange={(e) => setProg({ ...prog, data: e.target.value })}
                />
                <button className="btn btn-primary" onClick={dodajProg}>
                  Dodaj próg
                </button>
              </div>
              {wynikiProgow.length > 0 && (
                <div className="plan-przewijanie">
                  <table className="plan-tabela">
                    <thead>
                      <tr>
                        <th>Przedmiot</th>
                        <th className="num">Cel</th>
                        <th>Do dnia</th>
                        <th className="num">Brakuje</th>
                        <th className="num">Dni</th>
                        <th className="num">Tempo</th>
                        <th className="num">h/dzień</th>
                        <th>Mieści się?</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {wynikiProgow.map((w) => {
                        const p = przedmiot(w.prog.przedmiotId);
                        const minal = w.prog.data < dzis;
                        return (
                          <tr key={w.prog.id}>
                            <td>
                              <span
                                className="plan-kropka"
                                style={{ background: kolor(p?.kolor ?? 0) }}
                              />
                              {p?.nazwa ?? "—"}
                            </td>
                            <td className="num">{l(w.prog.procent)}%</td>
                            <td>{dataPelna(w.prog.data)}</td>
                            <td className="num">{l(w.dp)}%</td>
                            <td className="num">{w.n}</td>
                            <td
                              className="num"
                              title={
                                w.zmierzone
                                  ? "zmierzone"
                                  : "z zakładanej trudności"
                              }
                            >
                              {w.v ? `${l(w.v, 2)}%/h` : "—"}
                              {!w.zmierzone && (
                                <span className="plan-szary">*</span>
                              )}
                            </td>
                            <td className="num">
                              {w.hDzien === null ? "—" : l(w.hDzien, 2)}
                            </td>
                            <td
                              className={
                                w.dp <= 0
                                  ? ""
                                  : w.miesciSie
                                    ? "plan-dobrze"
                                    : "plan-zle"
                              }
                            >
                              {w.dp <= 0
                                ? "osiągnięty"
                                : minal
                                  ? "minął"
                                  : w.miesciSie
                                    ? `tak (${h(w.suma, 0)} z ${h(w.dostepne, 0)})`
                                    : `nie (${h(w.suma, 0)} z ${h(w.dostepne, 0)})`}
                            </td>
                            <td>
                              <button
                                className="btn-ikona"
                                title="Usuń próg (Ctrl+Z przywróci)"
                                onClick={() =>
                                  zmien(
                                    (pl) =>
                                      void (pl.progi = pl.progi.filter(
                                        (x) => x.id !== w.prog.id,
                                      )),
                                  )
                                }
                              >
                                ×
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {wynikiProgow.some((w) => !w.zmierzone) && (
                <p className="plan-opis">
                  * tempo z zakładanej trudności, bo przedmiot nie ma jeszcze
                  wpisów.
                </p>
              )}
            </section>
          </>
        )}

        <div className="plan-stopka">
          <button className="btn btn-danger" onClick={() => void usunPlan()}>
            Usuń plan
          </button>
        </div>
      </div>
    </section>
  );
}
