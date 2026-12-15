import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  Position,
  MarkerType,
  applyNodeChanges,
  applyEdgeChanges,
  addEdge,
  getBezierPath,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type EdgeProps,
  type Node,
  type NodeChange,
  type NodeProps,
} from '@xyflow/react'
import { createPortal, flushSync } from 'react-dom'
import { przewijaUzytkownik, zauwazPrzewiniecie } from '../przewijanie'
import '@xyflow/react/dist/style.css'
import CodeMirror from '@uiw/react-codemirror'
import { markdown } from '@codemirror/lang-markdown'
import { mdShortcuts, surroundSelection, wrapLines } from '../cmShortcuts'
import { wikiCompletion } from '../cmWiki'
import { RichEditor, RichToolbar } from './RichEditor'
import { PoleLiczby } from './PoleLiczby'
import {
  ROZDZIAL_MAX,
  ROZDZIAL_MIN,
  ROZDZIAL_ROZMIARY,
  TEKST_WLASNY_MAX,
  TEKST_WLASNY_MIN,
  ODSTEP_MIN,
  ODSTEP_MAX,
  STYLE_ROZDZIALU,
  domyslnyOdstep,
  getTekstKafelka,
} from '../uiSettings'
import type { Editor } from '@tiptap/react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  createConcept,
  db,
  deleteConcept,
  keepConceptInPath,
  pathsWithConcept,
  przypnijTekstDoWersji,
  releaseConceptToLibrary,
  updateConcept,
  updatePath,
  updateSubpage,
  updateVersion,
  wyslijDoBiblioteki,
} from '../db'
import { renderMarkdown } from '../markdown'
import { topoOrder } from '../topo'
import { odmien } from '../odmiana'
import { WKLEJ_DO_SCIEZKI, kopiujKafelki, piszeTekst, wPolu, wklejKopie } from '../schowekKafelkow'
import { ZAPOMNIJ_WLASNE, wlozDoFolderuSciezki } from '../folderSciezki'
import { ScriptBody } from './ScriptView'
import { SubpageTabs } from './SubpageTabs'
import { BlockShell } from './BlockShell'
import { GroupShell } from './GroupShell'
import {
  Outline,
  koniecSekcji,
  ladowanieSekcji,
  najglebszyPoziom,
  outlineId,
  pozycjeSpisu,
  stylRozdzialu,
  stylTekstu,
} from './Outline'
import { PanelNauki } from './PanelNauki'
import { SpisNauki } from './SpisNauki'
import { PasekZadan, ZADANIE_MIME, ZNACZNIK_ZADANIA, type PoleZadania } from './ZadaniaSektora'
import { MenuNauki } from './MenuNauki'
import { WidokSektorow } from './WidokSektorow'
import {
  dolozDoSektora,
  odepnijZadanie,
  przelaczWSektorze,
  przypnijZadanie,
  sektorDlaMiejsca,
  ustawSektorWezla,
  wstawZadaniaNaListe,
  wyjmijZSektora,
  znajdzTypZadania,
} from '../nauka'
import type { CelSesji } from './SesjaNauki'
import type { JednostkaNauki } from '../types'
import { ConceptPicker } from './ConceptPicker'
import { Icon } from './Icon'
import { Komponowanie } from './Komponowanie'
import {
  RELATION_LABELS,
  isSymmetricRelation,
  kluczWlasnej,
  type BlockType,
  type BlockVersion,
  type Concept,
  type FusionPart,
  type PathEdge,
  type PasekStron,
  type PathNode,
  type SourceRef,
  type StronaBloku,
  type Subpage,
  type WlasneTresci,
  POZIOMY,
  POZIOM_MAX,
  nazwaPoziomu,
  type PoziomRozdzialu,
} from '../types'
import { useBlockTypes } from '../blockTypes'
import { useDialogs } from './Dialogs'
import { dopiszPlotno, zglosPlotno, type StanPlotna } from '../cofanie'

const MIME = 'text/x-kompendium'
/** Przeciąganie segmentów w trybie liniowym. */
const SEG_MIME = 'text/x-komp-seg'

interface CanvasApi {
  updateData: (id: string, patch: Record<string, unknown>) => void
  unfuse: (id: string) => void | Promise<void>
  renameFusion: (id: string) => void
  addFusionPart: (id: string) => void
  removeFusionPart: (id: string, index: number) => void
  setPartVersion: (id: string, index: number, versionId: string | null) => void
  openConcept: (id: string) => void
  /** Numer i liczba strzałek wychodzących z tego samego źródła. */
  edgeOrderInfo: (edgeId: string, source: string) => { index: number; count: number }
  /** Przestawia strzałkę o jedną pozycję wcześniej (z zawinięciem na koniec). */
  cycleEdgePriority: (edgeId: string) => void
}

const CanvasCtx = createContext<CanvasApi>(null!)

/** Strzałki z tego samego źródła w efektywnej kolejności: jawny priorytet,
 *  a bez niego pozycja celu na mapie (y, potem x). Poza komponentem, żeby
 *  akcje kafelków mogły mieć stałą tożsamość. */
const siblingsSorted = (source: string, edges: Edge[], nodes: Node[]) => {
  const pos = (id: string) => nodes.find((n) => n.id === id)?.position ?? { x: 0, y: 0 }
  return edges
    .filter((e) => e.source === source)
    .sort((a, b) => {
      const pa = (a.data?.priority as number | undefined) ?? Infinity
      const pb = (b.data?.priority as number | undefined) ?? Infinity
      if (pa !== pb) return pa - pb
      const ta = pos(a.target)
      const tb = pos(b.target)
      return ta.y - tb.y || ta.x - tb.x
    })
}

// ---------------------------------------------------------------------------
// Konwersje: nasz format <-> React Flow
// ---------------------------------------------------------------------------

/** Własne odstępy elementu — jadą w danych węzła, żeby przetrwały przekład. */
const odstepyWezla = (n: PathNode) =>
  n.kind === 'comment' ? {} : { odstepNad: n.odstepNad, odstepPod: n.odstepPod }

const toRfNode = (n: PathNode): Node => ({
  id: n.id,
  type: n.kind,
  position: { x: n.x, y: n.y },
  data: { ...daneWezla(n), ...odstepyWezla(n) },
})

const daneWezla = (n: PathNode): Record<string, unknown> =>
    n.kind === 'block'
      ? {
          conceptId: n.conceptId,
          versionId: n.versionId,
          subpageId: n.subpageId ?? null,
          // to, co ścieżka ma własnego: nazwa kafelka i napisany tutaj tekst
          nazwa: n.nazwa,
          wlasneTresci: n.wlasneTresci,
          rozmiarTekstu: n.rozmiarTekstu,
        }
      : n.kind === 'text'
        ? { text: n.text, rozmiarTekstu: n.rozmiarTekstu }
        : n.kind === 'comment'
          ? { text: n.text, side: n.side, rozmiarTekstu: n.rozmiarTekstu }
          : n.kind === 'heading'
            ? { text: n.text, level: n.level, rozmiar: n.rozmiar, styl: n.styl }
            : {
                name: n.name,
                // materiały: z czego złożono — zostają, żeby dało się wrócić
                parts: n.parts,
                type: n.type,
                content: n.content,
                strony: n.strony,
                zrodla: n.zrodla,
                // pole ze starego modelu: nie używamy go, ale i nie kasujemy
                paskiStron: n.paskiStron,
                rozmiarTekstu: n.rozmiarTekstu,
              }

const fromRfNode = (n: Node): PathNode => {
  const base = {
    id: n.id,
    x: n.position.x,
    y: n.position.y,
    ...(n.data.rozmiarTekstu ? { rozmiarTekstu: n.data.rozmiarTekstu as number } : {}),
  }
  // zero to też odstęp — sprawdzamy, czy to liczba, a nie czy prawdziwe
  const odstepy = {
    ...(typeof n.data.odstepNad === 'number' ? { odstepNad: n.data.odstepNad } : {}),
    ...(typeof n.data.odstepPod === 'number' ? { odstepPod: n.data.odstepPod } : {}),
  }
  if (n.type === 'block') {
    return {
      ...base,
      ...odstepy,
      kind: 'block',
      conceptId: n.data.conceptId as string,
      versionId: (n.data.versionId as string | null) ?? null,
      subpageId: (n.data.subpageId as string | null) ?? null,
      nazwa: n.data.nazwa as string | undefined,
      wlasneTresci: n.data.wlasneTresci as WlasneTresci | undefined,
    }
  }
  if (n.type === 'text') {
    return { ...base, ...odstepy, kind: 'text', text: (n.data.text as string) ?? '' }
  }
  if (n.type === 'comment') {
    return {
      ...base,
      kind: 'comment',
      text: (n.data.text as string) ?? '',
      side: (n.data.side as 'left' | 'right' | undefined) ?? undefined,
    }
  }
  if (n.type === 'heading') {
    return {
      ...base,
      ...odstepy,
      kind: 'heading',
      text: (n.data.text as string) ?? '',
      level: (n.data.level as PoziomRozdzialu) ?? 1,
      ...(n.data.rozmiar ? { rozmiar: n.data.rozmiar as number } : {}),
      ...(typeof n.data.styl === 'string' ? { styl: n.data.styl } : {}),
    }
  }
  return {
    ...base,
    ...odstepy,
    kind: 'fusion',
    name: (n.data.name as string) ?? '',
    type: (n.data.type as BlockType | undefined) ?? undefined,
    parts: (n.data.parts as FusionPart[]) ?? [],
    content: (n.data.content as string | undefined) ?? undefined,
    strony: n.data.strony as StronaBloku[] | undefined,
    zrodla: n.data.zrodla as SourceRef[] | undefined,
    paskiStron: n.data.paskiStron as PasekStron[] | undefined,
  }
}

/** Czy dwa stany Linii zapisują się tak samo (różnią się tylko zaznaczeniem, pomiarem…). */
const tozsamaSciezka = (a: { nodes: Node[]; edges: Edge[] }, b: { nodes: Node[]; edges: Edge[] }) =>
  a.nodes.length === b.nodes.length &&
  a.edges.length === b.edges.length &&
  JSON.stringify(a.nodes.map(fromRfNode)) === JSON.stringify(b.nodes.map(fromRfNode)) &&
  JSON.stringify(a.edges.map(fromRfEdge)) === JSON.stringify(b.edges.map(fromRfEdge))

/** Cofanie stanu Linii, której nie ma już na ekranie — prosto do bazy. */
const plotnoDoBazy = (pathId: string) => async (s: StanPlotna) => {
  await updatePath(pathId, {
    nodes: (s.nodes as Node[]).map(fromRfNode),
    edges: (s.edges as Edge[]).map(fromRfEdge),
  })
}

const toRfEdge = (e: PathEdge): Edge => ({
  id: e.id,
  source: e.from,
  target: e.to,
  type: 'ordered',
  data: { priority: e.priority },
  markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18 },
})

const fromRfEdge = (e: Edge): PathEdge => ({
  id: e.id,
  from: e.source,
  to: e.target,
  priority: (e.data?.priority as number | undefined) ?? undefined,
})

// ---------------------------------------------------------------------------
// Węzły niestandardowe
// ---------------------------------------------------------------------------

/** Wyrenderowana treść kafelka w osobnym, zmemoizowanym komponencie:
 *  przeciąganie zmienia tylko pozycję, więc React w ogóle nie wchodzi
 *  w to poddrzewo (a jest w nim najdroższa część — wzory KaTeX). */
const NodeBody = memo(function NodeBody({
  html,
  className = 'path-node-body markdown-body',
}: {
  html: string
  className?: string
}) {
  return <div className={className} dangerouslySetInnerHTML={{ __html: html }} />
})

function BlockNode({ id, data, selected }: NodeProps) {
  const ctx = useContext(CanvasCtx)
  const typy = useBlockTypes()
  const conceptId = data.conceptId as string
  const versionId = (data.versionId as string | null) ?? null
  const subpageId = (data.subpageId as string | null) ?? null
  const concept = useLiveQuery(() => db.concepts.get(conceptId), [conceptId])
  const versions =
    useLiveQuery(
      () => db.versions.where('conceptId').equals(conceptId).toArray(),
      [conceptId],
    ) ?? []
  const version = versionId
    ? versions.find((v) => v.id === versionId)
    : versions.find((v) => v.id === concept?.currentVersionId)
  const subs =
    useLiveQuery(
      () =>
        version
          ? db.subpages
              .where('[conceptId+versionId]')
              .equals([conceptId, version.id])
              .toArray()
          : Promise.resolve([] as Subpage[]),
      [conceptId, version?.id],
    ) ?? []
  const activeSub = subs.find((s) => s.id === subpageId) ?? null

  if (!concept) {
    return (
      <div className={`path-node path-node-missing ${selected ? 'selected' : ''}`}>
        <Handle type="target" position={Position.Top} />
        (usunięte pojęcie)
        <Handle type="source" position={Position.Bottom} />
      </div>
    )
  }

  return (
    <div className={`path-node ${selected ? 'selected' : ''}`}>
      <Handle type="target" position={Position.Top} />
      <header className="path-node-head">
        <span
          className="type-mini"
          data-typ={concept.type}
          style={typy.style(concept.type)}
          title={typy.label(concept.type)}
        >
          {typy.short(concept.type)}
        </span>
        <span className="path-node-name">{concept.name}</span>
        <button
          className="path-node-open nodrag"
          title="Otwórz kafelek w edytorze"
          onClick={() => ctx.openConcept(concept.id)}
        >
          ↗
        </button>
      </header>
      <select
        className="path-node-version nodrag"
        value={versionId ?? ''}
        title="Wersja użyta w tej ścieżce"
        onChange={(e) => ctx.updateData(id, { versionId: e.target.value || null })}
      >
        <option value="">zawsze bieżąca</option>
        {[...versions]
          .sort((a, b) => a.version - b.version)
          .map((v) => (
            <option key={v.id} value={v.id}>
              {v.label ?? `v${v.version}`}
            </option>
          ))}
      </select>
      <SubpageTabs
        conceptId={conceptId}
        versionId={version?.id ?? ''}
        active={subpageId}
        onSelect={(sid) => ctx.updateData(id, { subpageId: sid })}
        hint="Strona pokazywana bazowo przy oglądaniu tej ścieżki"
      />
      <NodeBody
        html={renderMarkdown(activeSub ? activeSub.content : (version?.content ?? ''))}
      />
      <Handle type="source" position={Position.Bottom} />
    </div>
  )
}

/** Wspólny wygląd notatki (tkanka/intuicja) i komentarza — treść renderowana
 *  jak w kafelku (Markdown+LaTeX); edycja przez podwójny klik / menu. */
function NoteBody({
  data,
  selected,
  variant,
}: {
  data: Record<string, unknown>
  selected: boolean | undefined
  variant: 'text' | 'comment'
}) {
  const text = (data.text as string) ?? ''
  const html = text
    ? renderMarkdown(text)
    : '<p class="note-empty">kliknij dwukrotnie, aby edytować…</p>'
  return (
    <div
      className={`path-node path-node-text ${
        variant === 'comment' ? 'path-node-comment' : ''
      } ${selected ? 'selected' : ''}`}
    >
      <Handle type="target" position={Position.Top} />
      <div className="path-node-grip" title="Przeciągnij, aby przesunąć">
        {variant === 'comment' ? '💬 komentarz (poza skryptem)' : '✥ notatka'}
      </div>
      <NodeBody html={html} className="path-node-notebody markdown-body" />
      <Handle type="source" position={Position.Bottom} />
    </div>
  )
}

const TextNode = ({ data, selected }: NodeProps) => (
  <NoteBody data={data} selected={selected} variant="text" />
)
const CommentNode = ({ data, selected }: NodeProps) => (
  <NoteBody data={data} selected={selected} variant="comment" />
)

/** Krawędź z numerkiem kolejności (widocznym, gdy z kafelka wychodzi >1 strzałka).
 *  Klik w numerek przestawia gałąź o jedną pozycję wcześniej. */
function OrderedEdge({
  id,
  source,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
}: EdgeProps) {
  const ctx = useContext(CanvasCtx)
  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  })
  const { index, count } = ctx.edgeOrderInfo(id, source)
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd as string} />
      {count > 1 && (
        <EdgeLabelRenderer>
          <button
            className="edge-order nodrag nopan"
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
            title="Kolejność gałęzi w skrypcie — kliknij, aby przestawić wcześniej"
            onClick={() => ctx.cycleEdgePriority(id)}
          >
            {index}
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  )
}

const edgeTypes = { ordered: OrderedEdge }

/** Przytrzymuje menu kontekstowe w oknie — przy dolnej albo prawej krawędzi
 *  rozwinęłoby się poza ekran i część pozycji byłaby nieklikalna. */
const clampMenu = (el: HTMLDivElement | null) => {
  if (!el) return
  const pad = 8
  const r = el.getBoundingClientRect()
  if (r.bottom > window.innerHeight - pad) {
    el.style.top = `${Math.max(pad, window.innerHeight - pad - r.height)}px`
  }
  if (r.right > window.innerWidth - pad) {
    el.style.left = `${Math.max(pad, window.innerWidth - pad - r.width)}px`
  }
}

/** Przedrostek id strzałek powiązań — te są tylko pokazywane, nie zapisywane. */
const REL_PREFIX = 'rel-'

const isRelationChange = (c: EdgeChange): boolean => {
  const id =
    'id' in c
      ? c.id
      : 'item' in c
        ? (c.item as { id?: string }).id
        : undefined
  return typeof id === 'string' && id.startsWith(REL_PREFIX)
}

// ---------------------------------------------------------------------------
// Tryb liniowy: pionowe doklejanie segmentów skryptu
// ---------------------------------------------------------------------------

/** „Kafelek" z rodzajami po najechaniu. Klik w sam przycisk robi kafelek
 *  ogólny, klik w rodzaj — kafelek tego rodzaju. `klasa`: wygląd pozycji
 *  menu, w którym stoi; bez niej to guzik z dolnego paska Linii. */
function DodajKafelek({ onWybierz, klasa }: { onWybierz: (typeId: string) => void; klasa?: string }) {
  const typy = useBlockTypes()
  const ogolny = typy.all.some((t) => t.id === 'ogolny')
    ? 'ogolny'
    : (typy.choices[0]?.id ?? 'definicja')
  return (
    <div className={`tree-menu-podmenu dodaj-kafelek ${klasa ? '' : 'dodaj-kafelek-pasek'}`}>
      <button
        className={klasa ? `${klasa} tree-menu-rozwija` : 'btn btn-dolacz'}
        title="Nowy kafelek w tej ścieżce. Najedź, żeby wybrać rodzaj; sam klik daje kafelek ogólny"
        onClick={() => onWybierz(ogolny)}
      >
        <span>
          <Icon name="kafelek" size={1} /> Kafelek
        </span>
        <span className="tree-menu-strzalka">›</span>
      </button>
      {/* bez klasy tree-menu: to nie jest osobne menu, tylko część przycisku */}
      <div className="tree-menu-boczne dodaj-kafelek-rodzaje">
        {typy.choices
          .filter((t) => t.id !== 'ogolny')
          .map((t) => (
            <button key={t.id} className="tree-menu-item" onClick={() => onWybierz(t.id)}>
              <span className="type-mini menu-mini" data-typ={t.id} style={typy.style(t.id)}>
                {t.short}
              </span>{' '}
              {t.label}
            </button>
          ))}
      </div>
    </div>
  )
}

/** Nazwa poziomu w dopełniaczu — do pytania „Nazwa rozdziału". */
const NAZWA_CZEGO = ['rozdziału', 'podrozdziału', 'sekcji', 'podsekcji', 'poziomu 5', 'poziomu 6']

/** „Rozdział" z poziomami po najechaniu, tak samo jak „Kafelek". Sam klik daje
 *  rozdział, a z listy wybiera się H1–H6. */
function DodajRozdzial({
  onWybierz,
  klasa,
}: {
  onWybierz: (level: PoziomRozdzialu) => void
  klasa?: string
}) {
  return (
    <div className={`tree-menu-podmenu dodaj-kafelek ${klasa ? '' : 'dodaj-kafelek-pasek'}`}>
      <button
        className={klasa ? `${klasa} tree-menu-rozwija` : 'btn btn-dolacz'}
        title="Nowy rozdział. Najedź, żeby wybrać poziom"
        onClick={() => onWybierz(1)}
      >
        <span>
          <Icon name="rozdzial" size={1} /> Rozdział
        </span>
        <span className="tree-menu-strzalka">›</span>
      </button>
      <div className="tree-menu-boczne dodaj-kafelek-rodzaje">
        {POZIOMY.map((p) => (
          <button key={p} className="tree-menu-item" onClick={() => onWybierz(p)}>
            <span className="poziom-h">H{p}</span> {nazwaPoziomu(p)}
          </button>
        ))}
      </div>
    </div>
  )
}

interface LinearViewProps {
  ordered: PathNode[]
  onDropConcept: (conceptId: string, afterId: string | null, beforeId: string | null) => void
  onMoveSegment: (segId: string, afterId: string | null, beforeId: string | null) => void
  /** Przenosi kilka zaznaczonych segmentów naraz, zachowując ich kolejność. */
  onMoveSegments: (ids: string[], afterId: string | null, beforeId: string | null) => void
  onAddNote: (kind: 'text' | 'comment', afterId: string | null, beforeId: string | null) => void
  /** Nowy kafelek rodzaju „mieszka w ścieżce" — poza biblioteką. */
  onAddExample: (typeId: string, afterId: string | null, beforeId: string | null) => void
  /** Paski stron postawione w scalonym bloku — miejsca w tekście. */
  onPaskiStron?: (segId: string, paski: PasekStron[]) => void
  /** Własny podpis zakładki składnika (tylko w tej ścieżce). */
  onEtykietaCzesci?: (segId: string, index: number, etykieta: string | undefined) => void
  /** Ręczne „ten kafelek mieszka tutaj" / „wróć do biblioteki". */
  onKeepHere: (conceptId: string, tutaj: boolean) => void
  onRemove: (id: string) => void
  /** Usuwa kilka segmentów naraz (jedno pytanie o kafelki bez domu). */
  onRemoveMany: (ids: string[]) => void
  onEdit: (n: PathNode) => void
  onUnfuse: (id: string) => void
  onToggleSide: (id: string) => void
  onSetSubpage: (segId: string, subpageId: string | null) => void
  onSetVersion: (segId: string, versionId: string | null) => void
  /** Wersja pojedynczego kafelka w grupie. */
  onSetPartVersion: (segId: string, index: number, versionId: string | null) => void
  /** Strona pojedynczego kafelka w grupie. */
  onSetPartSubpage: (segId: string, index: number, subpageId: string | null) => void
  onAddHeading: (level: PoziomRozdzialu, afterId: string | null, beforeId: string | null) => void
  /** Scala segment z następnym (albo dokłada następny do grupy). */
  onGroupWithNext: (segId: string) => void
  /** Scala zaznaczone kafelki — także takie, które nie sąsiadują ze sobą. */
  onFuseSelected: (ids: string[]) => void
  /** Gdzie wkleić kafelki: za tym segmentem (null = na koniec). Linia
   *  wpisuje tu swoją odpowiedź, bo tylko ona zna zaznaczenie. */
  miejsceWklejenia?: { current: (() => string | null) | null }
  /** Kafelek, do którego trzeba podskoczyć po otwarciu ścieżki. */
  celKlocek?: string | null
  /** Do zapamiętania miejsca czytania — osobno dla każdej ścieżki. */
  pathId: string
  /** Tryb przypominania: treści zakryte, odsłaniane kliknięciem. */
  zakryte?: boolean
  /** Sektory nauki tej ścieżki — pasma na lewym marginesie. */
  sektory?: JednostkaNauki[]
  /** Widok Nauka: pasma szersze, z nazwą sektora nad pierwszym kafelkiem. */
  trybNauki?: boolean
  /** Zaznaczenie w Linii — panel nauki robi z niego sektor. */
  onZaznaczenie?: (ids: string[]) => void
  /** Klik w znaczek mapy na paśmie sektora. */
  onMapaSektora?: (sektorId: string) => void
  /** Sektor, do którego wybiera się kafelki klikaniem (widok Nauka). */
  wybieranySektor?: string | null
  onWybieraj?: (sektorId: string | null) => void
  /** Wstawia kafelek do Linii i zwraca id nowego węzła (zadanie z paska). */
  onWstawKafelek?: (conceptId: string, afterId: string | null, beforeId: string | null) => string
  /** Wyjmuje węzeł z Linii bez ruszania kafelka (zadanie do paska). */
  onWyjmijZLinii?: (nodeId: string) => void
  onJumpToSource?: (ref: SourceRef) => void
  onOpenConcept?: (id: string) => void

  // ---- pisanie wprost w ścieżce (Linia jest warsztatem, Skrypt czytelnią) ----
  //
  // Wszystko poniżej zapisuje się W ŚCIEŻCE. Kafelek w bibliotece zostaje
  // nietknięty — ścieżka jest miejscem pracy nad tekstem, a nie zdalnym
  // pilotem do biblioteki.
  /** Nazwa kafelka w tej ścieżce (kafelek zachowuje swoją). */
  onRenameSegment?: (nodeId: string, nazwa: string) => void
  /** Treść kafelka w tej ścieżce, dla danej wersji i strony. */
  onEditBlock?: (
    nodeId: string,
    versionId: string,
    subpageId: string | null,
    md: string,
  ) => void
  /** To samo dla składnika scalonego bloku. */
  /** Tekst kilku składników naraz — z jednego wspólnego pola. */
  onZapisRunu?: (
    nodeId: string,
    zapisy: { i: number; versionId: string; subpageId: string | null; md: string }[],
    paski?: PasekStron[],
  ) => void
  onEditPart?: (
    nodeId: string,
    index: number,
    versionId: string,
    subpageId: string | null,
    md: string,
    /** Przesunięte paski stron — zapisywane razem z tekstem. */
    paski?: PasekStron[],
  ) => void
  /** Porzucenie własnego tekstu — kafelek wraca do pokazywania kafelka. */
  onWrocDoKlocka?: (nodeId: string, versionId: string, subpageId: string | null) => void
  /** Tekst napisany w ścieżce staje się nową wersją kafelka. */
  onWyslijDoBiblioteki?: (
    nodeId: string,
    conceptId: string,
    versionId: string,
    subpageId: string | null,
    tekst: string,
  ) => void
  onWrocDoCzesci?: (
    nodeId: string,
    index: number,
    versionId: string,
    subpageId: string | null,
  ) => void
  onEditNote?: (nodeId: string, md: string) => void
  onEditHeading?: (nodeId: string, text: string) => void
  onPoziomRozdzialu?: (nodeId: string, level: PoziomRozdzialu) => void
  onRozmiarRozdzialu?: (nodeId: string, rozmiar: number | undefined) => void
  onRozmiarTekstu?: (nodeId: string, rozmiar: number | undefined) => void
  /** Własny odstęp nad / pod elementem (undefined = jak w Ustawieniach). */
  onOdstep?: (nodeId: string, pole: 'odstepNad' | 'odstepPod', px: number | undefined) => void
  /** Własny styl rozdziału (undefined = jak w Ustawieniach). */
  onStylRozdzialu?: (nodeId: string, styl: string | undefined) => void
  onRenameFusion?: (nodeId: string, name: string) => void
  /** Zapis treści złożonego kafelka; brak numeru strony = strona główna. */
  onEditFusion?: (nodeId: string, md: string, stronaId: string | null) => void
}

/** Treść jednego segmentu, przerysowywana tylko wtedy, gdy naprawdę się zmieni.
 *
 *  Zapis treści kafelka budzi żywe zapytania i cała Linia renderuje się od nowa.
 *  Przy sześćdziesięciu kafelkach to było ~300 ms na jeden zapis — widoczne
 *  jako zacięcie, także w środku przewijania. `sygnatura` zbiera wszystko, od
 *  czego zależy wygląd segmentu; jeśli się nie zmieniła, React pomija poddrzewo. */
const TrescSegmentu = memo(
  ({ rysuj }: { sygnatura: string; rysuj: () => React.ReactNode }) => <>{rysuj()}</>,
  (a, b) => a.sygnatura === b.sygnatura,
)

/** Kolejka stawiania pól tekstowych: po jednym na klatkę.
 *
 *  Postawienie pola to sparsowanie Markdownu i narysowanie wzorów — przy
 *  wzorach potrafi to zająć ponad sto milisekund. Kilkanaście pól zbudowanych
 *  w jednej klatce daje zacięcie, które widać; te same pola rozłożone po
 *  klatkach są niezauważalne. Kolejka jest wspólna dla całej Linii. */
/** Zgłoszenie zwraca false, jeśli jeszcze nie pora — wraca wtedy na koniec. */
type ZgloszeniePola = () => boolean
const kolejkaPol: ZgloszeniePola[] = []
let kolejkaBiegnie = false
/** Kiedy widok ostatnio drgnął. Dopóki się rusza, nic nie stawiamy. */
let ostatniRuch = 0
const SPOKOJ = 180
function ruchWidoku() {
  ostatniRuch = performance.now()
  ruszKolejke()
}
function ruszKolejke() {
  if (kolejkaBiegnie || kolejkaPol.length === 0) return
  kolejkaBiegnie = true
  let pominiete = 0
  const krok = () => {
    if (kolejkaPol.length === 0) {
      kolejkaBiegnie = false
      return
    }
    // przewijanie ma pierwszeństwo: czekamy, aż widok przystanie
    if (performance.now() - ostatniRuch < SPOKOJ) {
      requestAnimationFrame(krok)
      return
    }
    // cała kolejka to kafelki daleko od ekranu — nie ma po co kręcić się
    // w kółko, obudzi nas najbliższy ruch widoku
    if (pominiete >= kolejkaPol.length) {
      kolejkaBiegnie = false
      return
    }
    const fn = kolejkaPol.shift()!
    if (fn() === false) {
      kolejkaPol.push(fn)
      pominiete++
    } else {
      pominiete = 0
    }
    requestAnimationFrame(krok)
  }
  requestAnimationFrame(krok)
}
function doKolejki(fn: ZgloszeniePola) {
  kolejkaPol.push(fn)
  ruszKolejke()
}
function zKolejki(fn: ZgloszeniePola) {
  const i = kolejkaPol.indexOf(fn)
  if (i >= 0) kolejkaPol.splice(i, 1)
}
/** Jak daleko od ekranu kafelek dostaje pole. Rysujemy szerzej (żeby przy
 *  przewijaniu nie było pustych miejsc), ale pola — najdroższą rzecz w tym
 *  widoku — stawiamy tylko przy samym ekranie. */
const ZASIEG_POLA = 300

/** Wszystko, co ramka segmentu robi z listą — w jednym, niezmiennym pudełku.
 *  Dzięki temu ramka dostaje te same propsy przy każdym przerysowaniu Linii
 *  i React może ją pominąć. */
interface ApiSegmentu {
  klik: (e: React.MouseEvent, id: string) => void
  nadCiagniete: (e: React.DragEvent, i: number) => void
  upuszczone: (e: React.DragEvent, i: number) => void
  menu: (e: React.MouseEvent, i: number) => void
  chwyt: (e: React.DragEvent, id: string) => void
  scal: (id: string) => void
  rozdziel: (id: string) => void
  usun: (id: string) => void
}

/** Pasmo sektora przy segmencie Linii. `klucz` zbiera wszystko, od czego
 *  zależy wygląd — po nim zapamiętana ramka wie, że ma się przerysować. */
interface Pasmo {
  id: string
  kolor: string
  nazwa: string
  pierwszy: boolean
  ostatni: boolean
  doPoprawy: boolean
  nauka: boolean
  /** Ile zadań ma sektor — pasek „Zadania" stoi w ostatnim segmencie. */
  zadan: number
  /** Ostatni kafelek całego sektora (nie tylko kawałka) — tu stoi pasek zadań. */
  koniec: boolean
  /** Notatka albo rozdział spoza sektora, ale w jego środku — pasmo idzie
   *  przez nie, żeby sektor nie wyglądał na pocięty. */
  wypelnienie: boolean
  klucz: string
}

interface RamkaProps {
  n: PathNode
  i: number
  pasmo?: Pasmo
  onMapaSektora?: (id: string) => void
  onOtworzKafelek?: (id: string) => void
  onZadanieDoLinii?: (sektorId: string, conceptId: string) => void
  /** Kafelek z Linii przeciągnięty na listę zadań na końcu sektora. */
  onZadanieNaListe?: (sektorId: string, nodeIds: string[], index: number) => void
  /** Pole do pisania dla zadań z listy — to samo co w Linii. */
  poleZadania?: PoleZadania
  pelny: boolean
  zaznaczony: boolean
  kreska: 'before' | 'after' | null
  wysokosc: number
  /** Czy da się scalić z następnym. To zależy od SĄSIADA, więc musi wejść
   *  propsem — inaczej zapamiętana ramka nie dowiedziałaby się, że ktoś
   *  dołożył kafelek pod nią, i przycisk scalania by się nie pojawił. */
  mozeScalic: boolean
  sygnatura: string
  rysuj: () => React.ReactNode
  api: ApiSegmentu
  pilnuj: (el: HTMLDivElement | null) => (() => void) | void
}

/** Ramka jednego segmentu w Linii.
 *
 *  Wydzielona i zapamiętana, bo inaczej KAŻDA zmiana w widoku — postawienie
 *  pola, przesunięcie okna, mrugnięcie kreski — kazała Reactowi zbudować od
 *  nowa tyle ramek, ile ścieżka ma kafelków. Przy dwóch tysiącach to było
 *  kilkadziesiąt milisekund na każde naciśnięcie klawisza. */
const RamkaSegmentu = memo(
  function RamkaSegmentu({
    n,
    i,
    pelny,
    zaznaczony,
    kreska,
    wysokosc,
    mozeScalic,
    rysuj,
    api,
    pilnuj,
    pasmo,
    onMapaSektora,
    onOtworzKafelek,
    onZadanieDoLinii,
    onZadanieNaListe,
    poleZadania,
  }: RamkaProps) {
    return (
      <div
        ref={pilnuj}
        data-seg={n.id}
        data-idx={i}
        data-pelny={pelny ? '1' : '0'}
        data-sektor={pasmo?.id}
        data-rodzaj={n.kind}
        data-poziom={n.kind === 'heading' ? Math.min(n.level, 3) : undefined}
        data-styl={n.kind === 'heading' ? n.styl : undefined}
        style={{
          ...(pelny
            ? stylTekstu(n.kind === 'heading' ? undefined : n.rozmiarTekstu)
            : { height: wysokosc, boxSizing: 'border-box' }),
          ...(n.kind !== 'comment' && n.odstepNad !== undefined ? ({ '--odstep-nad-wl': `${n.odstepNad}px` } as React.CSSProperties) : {}),
          ...(n.kind !== 'comment' && n.odstepPod !== undefined ? ({ '--odstep-pod-wl': `${n.odstepPod}px` } as React.CSSProperties) : {}),
          ...(pasmo?.nauka ? ({ '--sektor': pasmo.kolor } as React.CSSProperties) : {}),
        }}
        className={`linear-seg ${n.kind === 'comment' ? 'linear-seg-sidenote' : ''} ${
          zaznaczony ? 'zaznaczony' : ''
        } ${kreska === 'before' ? 'drop-before' : kreska === 'after' ? 'drop-after' : ''} ${
          pasmo?.nauka ? 'w-sektorze' : ''
        } ${pasmo?.nauka && pasmo.pierwszy ? 'sektor-poczatek' : ''} ${pasmo?.doPoprawy ? 'do-poprawy' : ''} ${
          pasmo?.wypelnienie ? 'sektor-wypelnienie' : ''
        }`}
        onClick={(e) => api.klik(e, n.id)}
        onDragOver={(e) => api.nadCiagniete(e, i)}
        onDrop={(e) => api.upuszczone(e, i)}
        onContextMenu={(e) => api.menu(e, i)}
      >
        {/* zwykła Linia nie pokazuje sektorów — barwne paski z boku tylko
            mylą; sektory widać w widoku Nauka */}
        {pasmo?.nauka && n.kind !== 'comment' && (
          <span
            className={`sektor-pasmo ${pasmo.pierwszy ? 'pierwszy' : ''} ${pasmo.ostatni ? 'ostatni' : ''} ${
              pasmo.nauka ? 'szerokie' : ''
            }`}
            aria-hidden={!pasmo.pierwszy}
          >
            {pasmo.pierwszy && (
              <button
                className="sektor-etykieta"
                title={`Sektor „${pasmo.nazwa}" — pokaż mapę`}
                onClick={(e) => {
                  e.stopPropagation()
                  onMapaSektora?.(pasmo.id)
                }}
              >
                <Icon name="map" size={0.85} />
                {pasmo.nauka && <span className="sektor-etykieta-nazwa">{pasmo.nazwa}</span>}
              </button>
            )}
          </span>
        )}
        {pelny && n.kind !== 'comment' && (
          <div className="linear-side">
            <button
              draggable
              className="linear-grip"
              title="Przeciągnij, aby zmienić kolejność"
              onDragStart={(e) => api.chwyt(e, n.id)}
            >
              <Icon name="przesun" size={1.15} />
            </button>
            {/* pióra nie ma: tytuły i treść zmienia się wprost w kafelku,
                a reszta (czym jest grupa, kolor) siedzi pod prawym przyciskiem */}
            {(n.kind === 'block' || n.kind === 'fusion') && mozeScalic && (
              <button
                className="folder-action"
                title={
                  n.kind === 'fusion'
                    ? 'Dołącz następny kafelek do tej grupy'
                    : 'Scal z następnym kafelkiem w jedną grupę'
                }
                onClick={() => api.scal(n.id)}
              >
                ⧉
              </button>
            )}
            {n.kind === 'fusion' && (
              <button
                className="folder-action"
                title="Rozdziel fuzję"
                onClick={() => api.rozdziel(n.id)}
              >
                ⇱
              </button>
            )}
            {/* usuwanie siedzi pod prawym przyciskiem — krzyżyk tuż obok
                uchwytu za łatwo trafiało się przy przeciąganiu */}
          </div>
        )}
        {pelny && (
          <div className="linear-content">
            {rysuj()}
            {/* zadania sektora: zwinięty pasek na jego końcu, w środku
                segmentu — Linia mierzy segmenty, więc nic nie może stać
                między nimi */}
            {/* pasek stoi na końcu każdego sektora; pusty pokazuje się tylko
                przy przeciąganiu — wtedy można na niego coś upuścić */}
            {pasmo?.koniec && (
              <PasekZadan
                sektorId={pasmo.id}
                onOtworz={onOtworzKafelek}
                onDoLinii={onZadanieDoLinii}
                onZLinii={onZadanieNaListe}
                pole={poleZadania}
              />
            )}
          </div>
        )}
      </div>
    )
  },
  /* `rysuj` i `api` z porównania wypadają: pierwsze jest nowe przy każdym
     przerysowaniu, a o zmianie treści mówi `sygnatura`; drugie jest stałe.
     Samego węzła też nie porównujemy przez tożsamość — od kiedy tekst
     mieszka w ścieżce, każde naciśnięcie klawisza tworzy nowe obiekty
     wszystkich węzłów, a to znaczyłoby przerysowanie całej listy. Za to
     `sygnatura` zawiera cały węzeł, więc żadna zmiana się nie prześlizgnie. */
  (a, b) =>
    a.n.id === b.n.id &&
    a.n.kind === b.n.kind &&
    a.i === b.i &&
    a.pelny === b.pelny &&
    a.zaznaczony === b.zaznaczony &&
    a.kreska === b.kreska &&
    a.wysokosc === b.wysokosc &&
    a.mozeScalic === b.mozeScalic &&
    a.sygnatura === b.sygnatura &&
    a.pasmo?.klucz === b.pasmo?.klucz,
)

/** Kafelek w trybie przypominania: widać, że tu coś stoi i czego dotyczy,
 *  ale nie widać treści. Klikasz dopiero wtedy, gdy sam sobie odpowiesz. */
function ZakrytyKafelek({
  opis,
  onOdslon,
}: {
  opis: { znak: string; nazwa: string; barwa?: string }
  onOdslon: () => void
}) {
  return (
    <button className="kafelek-zakryty" onClick={onOdslon} title="Kliknij, aby sprawdzić">
      <span className="kafelek-zakryty-glowa">
        {opis.znak && (
          <span className="kafelek-zakryty-znak" style={{ color: opis.barwa }}>
            {opis.znak}
          </span>
        )}
        <span className="kafelek-zakryty-nazwa">{opis.nazwa}</span>
      </span>
      <span className="kafelek-zakryty-hint">
        <Icon name="odkryj" size={0.95} />
        przypomnij sobie · kliknij, aby sprawdzić
      </span>
    </button>
  )
}

interface PoleProps {
  wartosc: string
  zapisz: (md: string) => void
  /** Oddaje edytor do wspólnego paska narzędzi (null przy znikaniu). */
  zarejestruj: (ed: Editor | null) => void
  naKursor: () => void
}

/** Pole tekstowe kafelka. Sam decyduje, kiedy stać się polem — dzięki temu
 *  lista segmentów nie przerysowuje się przy każdym dostawianym polu (przy
 *  ścieżce na dwa tysiące kafelków to była większość kosztu).
 *
 *  Kolejność jest taka: kafelek wjeżdża na ekran i pokazuje gotowy tekst,
 *  a ułamek sekundy później zamienia się w pole. Kliknięcie nie czeka na nic —
 *  robi z niego pole natychmiast, z kursorem dokładnie pod myszą. */
const PoleTresci = memo(function PoleTresci({
  wartosc,
  zapisz,
  zarejestruj,
  naKursor,
}: PoleProps) {
  const [gotowe, setGotowe] = useState(false)
  const punktRef = useRef<{ x: number; y: number } | null>(null)
  const tekstRef = useRef<HTMLDivElement | null>(null)
  const edytorRef = useRef<Editor | null>(null)
  /** Czy ktoś w ogóle postawił tu kursor. Dopóki nie — nic nie zapisujemy. */
  const dotknieteRef = useRef(false)
  /** Podbijane, gdy tekst zmienił się Z ZEWNĄTRZ.
   *
   *  Pole trzyma własną kopię treści i nie podgląda propsów — po komponowaniu
   *  albo po poprawce w kafelku pokazywałoby więc starą wersję, a najbliższy
   *  zapis by ją utrwalił. Pomijamy tylko echo własnego zapisu i zmianę, która
   *  przychodzi w trakcie pisania (skakałby kursor). Wcześniej wystarczyło raz
   *  kliknąć w pole, żeby przestało przyjmować poprawki z biblioteki — np. nowy
   *  układ zdjęcia. */
  const [odswiezenie, setOdswiezenie] = useState(0)
  const ostatniaRef = useRef(wartosc)
  const zapisanaRef = useRef<string | null>(null)
  useEffect(() => {
    if (wartosc === ostatniaRef.current) return
    ostatniaRef.current = wartosc
    if (wartosc === zapisanaRef.current) return
    if (edytorRef.current?.isFocused) return
    // świeżo wczytany tekst nie jest jeszcze pisaniem — inaczej samo
    // wczytanie zrobiłoby ścieżce własną kopię
    dotknieteRef.current = false
    setOdswiezenie((n) => n + 1)
  }, [wartosc])

  useEffect(() => {
    const zapal = () => {
      const el = tekstRef.current
      if (el) {
        const r = el.getBoundingClientRect()
        // za daleko od ekranu — niech poczeka, aż tam dojedziemy
        if (r.bottom < -ZASIEG_POLA || r.top > window.innerHeight + ZASIEG_POLA) {
          return false
        }
      }
      setGotowe(true)
      return true
    }
    doKolejki(zapal)
    return () => zKolejki(zapal)
  }, [])

  if (!gotowe) {
    return (
      <div
        ref={tekstRef}
        className="markdown-body do-pisania"
        onPointerDown={(e) => {
          if ((e.target as Element).closest('a, button, select')) return
          if (e.ctrlKey || e.metaKey || e.shiftKey) return
          punktRef.current = { x: e.clientX, y: e.clientY }
          setGotowe(true)
        }}
        dangerouslySetInnerHTML={{
          __html: wartosc ? renderMarkdown(wartosc) : '<p class="note-empty">pusto</p>',
        }}
      />
    )
  }
  return (
    <div className="linear-pole">
      <RichEditor
        key={odswiezenie}
        value={wartosc}
        editable
        bezPaska
        ruler={false}
        /* Zapisujemy TYLKO wtedy, gdy pisze człowiek.
         *
         *  Samo postawienie pola wywołuje zmianę treści — Markdown wczytany
         *  do edytora i zapisany z powrotem nie zawsze wraca znak w znak
         *  (np. zagnieżdżone listy). Bez tej bramki każdy kafelek, na który
         *  ktoś tylko spojrzał, robił sobie własną kopię tekstu i po cichu
         *  odcinał się od kafelka w bibliotece. */
        onChange={(md) => {
          if (!dotknieteRef.current) return
          zapisanaRef.current = md
          zapisz(md)
        }}
        onFocus={() => {
          dotknieteRef.current = true
          naKursor()
        }}
        onReady={(ed) => {
          edytorRef.current = ed
          zarejestruj(ed)
          const p = punktRef.current
          punktRef.current = null
          if (!ed || !p) return
          // kursor tam, gdzie padło kliknięcie — inaczej skakałby na początek
          requestAnimationFrame(() => {
            const trafiony = ed.view.posAtCoords({ left: p.x, top: p.y })
            const pod = trafiony && trafiony.inside >= 0 ? ed.state.doc.nodeAt(trafiony.inside) : null
            // kliknięte zdjęcie od razu dostaje swój pasek
            if (pod?.type.name === 'image') ed.chain().focus().setNodeSelection(trafiony!.inside).run()
            else ed.chain().focus().setTextSelection(trafiony?.pos ?? 0).run()
            naKursor()
          })
        }}
      />
    </div>
  )
})

function LinearView({
  ordered,
  onDropConcept,
  onMoveSegment,
  onMoveSegments,
  onAddNote,
  onAddExample,
  onKeepHere,
  onRemove,
  onRemoveMany,
  onEdit,
  onUnfuse,
  onToggleSide,
  onSetSubpage,
  onSetVersion,
  onAddHeading,
  onGroupWithNext,
  onFuseSelected,
  miejsceWklejenia,
  celKlocek,
  pathId,
  zakryte,
  sektory,
  trybNauki,
  onZaznaczenie,
  onMapaSektora,
  wybieranySektor,
  onWybieraj,
  onWstawKafelek,
  onWyjmijZLinii,
  onJumpToSource,
  onOpenConcept,
  onRenameSegment,
  onEditBlock,
  onWrocDoKlocka,
  onWyslijDoBiblioteki,
  onEditNote,
  onEditHeading,
  onPoziomRozdzialu,
  onRozmiarRozdzialu,
  onRozmiarTekstu,
  onOdstep,
  onStylRozdzialu,
  onRenameFusion,
  onEditFusion,
}: LinearViewProps) {
  /** Pole, w którym stoi kursor — na nim działa wspólny pasek narzędzi. */
  const [aktywny, setAktywny] = useState<Editor | null>(null)
  /** Rodzaje kafelków — do plakietek w spisie treści. */
  const typy = useBlockTypes()
  /** Kafelek, przy którym się pracuje — ostatnio kliknięty. Pokazuje go prawy
   *  panel i spis treści. */
  const [biezacy, setBiezacy] = useState<string | null>(null)
  /** Kafelki odsłonięte ręcznie w trybie zakrytym. */
  const [odsloniete, setOdsloniete] = useState<Set<string>>(new Set())
  useEffect(() => {
    // wyjście z trybu i ponowne wejście zaczyna przypominanie od nowa
    if (!zakryte) setOdsloniete(new Set())
  }, [zakryte])
  /** Okno: rysujemy tylko kafelki blisko ekranu, reszta to same puste miejsca.
   *
   *  Bez tego każde przerysowanie Linii tworzyło tyle elementów, ile ścieżka ma
   *  kafelków — przy pięciuset to ćwierć sekundy na jedno naciśnięcie klawisza,
   *  przy dwóch tysiącach byłoby cztery razy tyle. Z oknem koszt przerysowania
   *  przestaje zależeć od długości ścieżki: liczy się tylko to, co widać.
   *
   *  Puste miejsce zachowuje ostatnią zmierzoną wysokość kafelka, więc pasek
   *  przewijania i spis treści zostają tam, gdzie były. */
  const ZAPAS = 3
  const [okno, setOkno] = useState({ od: 0, do: 24 })
  const oknoRef = useRef(okno)
  const naEkranie = useRef(new Set<number>())
  const wysokosci = useRef(new Map<string, number>())
  /** Ile średnio ma kafelek w TEJ ścieżce — lepsza zgadywanka wysokości
   *  pustego miejsca niż jedna liczba na sztywno. Zła zgadywanka to właśnie
   *  te przeskoki przy skakaniu po spisie treści: pasek przewijania pokazuje
   *  co innego, niż wyjdzie po narysowaniu. */
  const sredniaRef = useRef(150)
  const zmierz = (id: string) => wysokosci.current.get(id) ?? sredniaRef.current
  const planRef = useRef(0)
  const przeliczRef = useRef<() => void>(() => {})

  const przelicz = useCallback(() => {
    if (naEkranie.current.size === 0) return
    let min = Infinity
    let max = -Infinity
    for (const i of naEkranie.current) {
      if (i < min) min = i
      if (i > max) max = i
    }
    const od = Math.max(0, min - ZAPAS)
    const doo = max + ZAPAS
    if (od === oknoRef.current.od && doo === oknoRef.current.do) return
    oknoRef.current = { od, do: doo }
    setOkno(oknoRef.current)
  }, [])
  przeliczRef.current = przelicz

  const [obserwator] = useState(() =>
    typeof IntersectionObserver === 'undefined'
      ? null
      : new IntersectionObserver(
          (wpisy) => {
            // Dawniej każde wejście kafelka w pole widzenia ogłaszało „ruch
            // widoku" i wstrzymywało stawianie pól. Ale kafelek wjeżdża też
            // wtedy, gdy wyżej coś urosło (wyższa strona) — i pod nim robiła się
            // pustka. Ruch widoku ogłasza teraz tylko przewijanie ręką.
            for (const w of wpisy) {
              const el = w.target as HTMLElement
              const i = Number(el.dataset.idx)
              if (Number.isNaN(i)) continue
              if (w.isIntersecting) naEkranie.current.add(i)
              else naEkranie.current.delete(i)
              // wysokość mierzymy tylko na narysowanym kafelku — pustego
              // miejsca nie ma po co mierzyć, bo to nasza własna liczba
              const h = w.boundingClientRect.height
              if (h > 4 && el.dataset.pelny === '1' && el.dataset.seg) {
                wysokosci.current.set(el.dataset.seg, h)
                // średnia biegnie po zmierzonych — im więcej kafelków
                // widzieliśmy, tym trafniej zgadujemy resztę
                let suma = 0
                for (const v of wysokosci.current.values()) suma += v
                sredniaRef.current = suma / wysokosci.current.size
              }
            }
            cancelAnimationFrame(planRef.current)
            planRef.current = requestAnimationFrame(() => przeliczRef.current())
          },
          /* Zapas w pikselach: kafelki wchodzą do okna, zanim je widać.
             Za mały zapas znaczy puste miejsca w trakcie szybkiego
             przewijania; za duży — więcej pól tekstowych do postawienia. */
          { rootMargin: '600px 0px' },
        ),
  )
  useEffect(
    () => () => {
      obserwator?.disconnect()
      cancelAnimationFrame(planRef.current)
    },
    [obserwator],
  )
  /** PUNKT STAŁY LINII.
   *
   *  Zawsze jest jakiś kafelek, który stoi w miejscu (kotwica): ostatnio
   *  dotknięty (klik, kursor), jeśli jest na ekranie, a poza tym ten pod linią
   *  czytania. Gdy coś nad nim urośnie albo się skurczy (wyższa strona, wzór,
   *  obrazek, pole tekstowe), przewinięcie zmienia się o tyle samo w TEJ SAMEJ
   *  klatce — ResizeObserver odzywa się po ułożeniu strony, a przed jej
   *  narysowaniem — więc na ekranie nic nie drgnie.
   *
   *  Przewijanie ręką (kółko, dotyk, klawisze, pasek, skok ze spisu) wybiera
   *  nowy punkt stały. W jego trakcie nie poprawiamy: przeglądarka sama trzyma
   *  treść (jej wbudowane kotwiczenie), a nasze wpisywanie przewinięcia
   *  przerywałoby płynne i bezwładne przewijanie.
   *
   *  Ten sam punkt jest zapamiętanym miejscem w ścieżce: po powrocie Linia
   *  rysuje go i ustawia przed pierwszym narysowaniem ekranu. Bez gonienia. */
  const kluczMiejsca = `ui.miejsceWSciezce.${pathId}`
  const widokRef = useRef<HTMLDivElement | null>(null)
  /** Czy obok kolumny jest naprawdę miejsce na komentarze boczne — po lewej
   *  i po prawej osobno. Liczy się to, co zostaje po spisie treści i przy
   *  ustawionej szerokości strony; stały próg szerokości okna wypychał
   *  komentarz poza widok, gdzie nie dało się go ani kliknąć, ani usunąć. */
  const [marginesy, setMarginesy] = useState({ l: false, p: false })
  useEffect(() => {
    const widok = widokRef.current
    if (!widok || typeof ResizeObserver === 'undefined') return
    const ZAPAS = 214
    const licz = () => {
      const main = widok.querySelector<HTMLElement>('.linear-main')
      const kol = widok.querySelector<HTMLElement>('.linear-column')
      if (!main || !kol) return
      const m = main.getBoundingClientRect()
      const k = kol.getBoundingClientRect()
      const l = k.left - m.left >= ZAPAS
      const p = m.right - k.right >= ZAPAS
      setMarginesy((x) => (x.l === l && x.p === p ? x : { l, p }))
    }
    const ro = new ResizeObserver(licz)
    ro.observe(widok)
    const main = widok.querySelector('.linear-main')
    if (main) ro.observe(main)
    const kol = widok.querySelector('.linear-column')
    if (kol) ro.observe(kol)
    licz()
    return () => ro.disconnect()
  }, [])
  const punktStalyRef = useRef<{ seg: string; dy: number } | null>(null)
  const dotknietyRef = useRef<string | null>(null)
  const przywroconoRef = useRef(false)
  /** scrollTop wpisany przez nas — zdarzenie scroll z tą wartością to nie ręka. */
  const naszeRef = useRef<number | null>(null)
  const orderedRef = useRef(ordered)
  orderedRef.current = ordered
  // podgląd dla testów płynności
  ;(window as unknown as { __punktStaly?: () => unknown }).__punktStaly = () => ({ ...punktStalyRef.current, dotkniety: dotknietyRef.current, przywrocono: przywroconoRef.current })

  /** Linia czytania: stała odległość od górnej krawędzi widoku (zmiana
   *  wysokości okna nie przesuwa wtedy treści). */
  const linia = (el: HTMLElement) => {
    const r = el.getBoundingClientRect()
    return r.top + Math.min(120, r.height / 3)
  }
  /** Segmenty w kolejności (bez komentarzy bocznych — stoją obok, nie w kolumnie). */
  const segiRef = useRef<HTMLElement[] | null>(null)
  const segi = () => {
    if (!segiRef.current) {
      segiRef.current = widokRef.current
        ? [...widokRef.current.querySelectorAll<HTMLElement>('.linear-seg[data-idx]:not(.linear-seg-sidenote)')]
        : []
    }
    return segiRef.current
  }
  useLayoutEffect(() => {
    segiRef.current = null
  }, [ordered])
  /** Pierwszy segment, który sięga poniżej y (wyszukiwanie połówkowe). */
  const pierwszyPonizej = (lista: HTMLElement[], y: number) => {
    let lo = 0
    let hi = lista.length - 1
    let wynik = lista.length - 1
    while (lo <= hi) {
      const m = (lo + hi) >> 1
      if (lista[m].getBoundingClientRect().bottom > y) {
        wynik = m
        hi = m - 1
      } else lo = m + 1
    }
    return wynik
  }
  const segPoId = (el: HTMLElement, id: string) =>
    el.querySelector<HTMLElement>(`.linear-seg[data-seg="${CSS.escape(id)}"]`)

  const wyznaczKotwice = () => {
    const el = widokRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const l = linia(el)
    const d = dotknietyRef.current ? segPoId(el, dotknietyRef.current) : null
    if (d) {
      const dr = d.getBoundingClientRect()
      if (dr.bottom > r.top && dr.top < r.bottom) {
        punktStalyRef.current = { seg: d.dataset.seg as string, dy: l - dr.top }
        return
      }
    }
    const lista = segi()
    if (!lista.length) return
    const s = lista[pierwszyPonizej(lista, l)]
    punktStalyRef.current = { seg: s.dataset.seg as string, dy: l - s.getBoundingClientRect().top }
  }

  /** Okno rysowania liczone od razu z położenia segmentów — bez czekania na
   *  obserwatora (on odzywa się dopiero w następnej klatce, a przez nią
   *  kafelek, który wjechał, byłby pustym miejscem). */
  const policzOkno = (natychmiast: boolean) => {
    const el = widokRef.current
    const lista = segi()
    if (!el || !lista.length) return false
    const r = el.getBoundingClientRect()
    const a = Number(lista[pierwszyPonizej(lista, r.top - 600)].dataset.idx)
    const z = Number(lista[pierwszyPonizej(lista, r.bottom + 600)].dataset.idx)
    const od = Math.max(0, a - ZAPAS)
    const doo = z + ZAPAS
    const o = oknoRef.current
    // to, co potrzebne, już jest narysowane, a okno nie jest dużo za szerokie
    if (od >= o.od && doo <= o.do && o.do - o.od <= doo - od + 4 * ZAPAS) return false
    oknoRef.current = { od, do: doo }
    if (natychmiast) flushSync(() => setOkno(oknoRef.current))
    else setOkno(oknoRef.current)
    return true
  }

  /** Kotwiczenie przeglądarki tylko na czas przewijania ręką — poza nim
   *  punkt stały pilnuje Linia, a dwa kotwiczenia naraz działały wbrew sobie. */
  const kotwiczenieTimerRef = useRef(0)
  const ustawKotwiczenie = () => {
    const el = widokRef.current
    if (!el) return
    const reka = przewijaUzytkownik(el)
    el.style.overflowAnchor = reka ? 'auto' : 'none'
    window.clearTimeout(kotwiczenieTimerRef.current)
    // koniec przewijania ręką — sprawdzamy co chwilę, aż się skończy
    if (reka) kotwiczenieTimerRef.current = window.setTimeout(ustawKotwiczenie, 250)
  }

  /** Pilnowanie punktu stałego — wołane po każdej zmianie wysokości. */
  const korekta = () => {
    const el = widokRef.current
    const k = punktStalyRef.current
    if (!el || !k || !przywroconoRef.current || przewijaUzytkownik(el)) return
    el.style.overflowAnchor = 'none'
    const s = segPoId(el, k.seg)
    if (!s) {
      // punktu stałego już nie ma (usunięty) — nowy z tego, co teraz widać
      wyznaczKotwice()
      return
    }
    const delta = s.getBoundingClientRect().top - (linia(el) - k.dy)
    if (Math.abs(delta) < 0.5) return
    el.scrollTop += delta
    naszeRef.current = el.scrollTop
  }

  // Zapis miejsca: kotwica + sąsiedzi (gdyby kafelek kotwicy zniknął).
  // Treść zapisu powstaje od razu, przy każdej zmianie punktu stałego, z
  // kluczem TEJ ścieżki — a do pamięci trafia chwilę później albo przy
  // wyjściu. Dawniej zapis przy wyjściu liczył się już z danych następnej
  // ścieżki i ostatnie ćwierć sekundy przewijania przepadało.
  const zapisTimerRef = useRef(0)
  const doZapisuRef = useRef<{ klucz: string; tresc: string } | null>(null)
  const zapiszMiejsce = () => {
    window.clearTimeout(zapisTimerRef.current)
    const z = doZapisuRef.current
    if (!z) return
    try {
      localStorage.setItem(z.klucz, z.tresc)
    } catch {
      /* pełna pamięć przeglądarki */
    }
  }
  const zapiszPozniej = () => {
    const k = punktStalyRef.current
    if (!k || !przywroconoRef.current) return
    const lista = orderedRef.current
    const i = lista.findIndex((n) => n.id === k.seg)
    if (i < 0) return
    doZapisuRef.current = {
      klucz: kluczMiejsca,
      tresc: JSON.stringify({
        w: 2,
        seg: k.seg,
        dy: Math.round(k.dy * 10) / 10,
        przed: lista.slice(Math.max(0, i - 4), i).map((n) => n.id).reverse(),
        po: lista.slice(i + 1, i + 5).map((n) => n.id),
      }),
    }
    window.clearTimeout(zapisTimerRef.current)
    zapisTimerRef.current = window.setTimeout(zapiszMiejsce, 250)
  }
  // wyjście ze ścieżki (albo zamknięcie Linii): zapis od razu, bez czekania —
  // w sprzątaniu efektu układu, zanim cokolwiek zacznie się od nowa
  useLayoutEffect(
    () => () => {
      zapiszMiejsce()
      doZapisuRef.current = null
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [kluczMiejsca],
  )

  // nowa ścieżka — wszystko od początku
  useLayoutEffect(() => {
    przywroconoRef.current = false
    punktStalyRef.current = null
    dotknietyRef.current = null
  }, [kluczMiejsca])

  /** Odtworzenie miejsca — przed pierwszym narysowaniem ekranu. Zmiana stanu
   *  w efekcie układu przerysowuje Linię od razu, zanim cokolwiek zobaczysz:
   *  najpierw dorysowujemy okolicę zapamiętanego kafelka, potem stawiamy go
   *  na miejscu, a resztę trzyma już punkt stały. */
  useLayoutEffect(() => {
    const el = widokRef.current
    if (!el || przywroconoRef.current || !ordered.length) return
    if (celKlocek) {
      // skok do wskazanego kafelka wygrywa z zapamiętanym miejscem
      przywroconoRef.current = true
      return
    }
    let zap: { w?: number; seg?: string; dy?: number; px?: number; przed?: string[]; po?: string[] } = {}
    try {
      const surowe = localStorage.getItem(kluczMiejsca)
      if (surowe) zap = surowe.startsWith('{') ? JSON.parse(surowe) : { px: Number(surowe) }
    } catch {
      zap = {}
    }
    const idx = (id?: string) => (id ? ordered.findIndex((n) => n.id === id) : -1)
    let i = idx(zap.seg)
    // dawny zapis liczył od górnej krawędzi, nowy od linii czytania
    let dy = zap.w === 2 ? (zap.dy ?? 0) : (zap.dy ?? 0) + Math.min(120, el.clientHeight / 3)
    if (i < 0) {
      // kafelka już nie ma — najbliższy z jego sąsiadów (najpierw ten tuż przed)
      for (const id of [...(zap.przed ?? []), ...(zap.po ?? [])]) {
        i = idx(id)
        if (i >= 0) {
          dy = 0
          break
        }
      }
    }
    if (i < 0) {
      if (zap.px) {
        el.scrollTop = zap.px
        naszeRef.current = el.scrollTop
      }
      przywroconoRef.current = true
      wyznaczKotwice()
      return
    }
    if (i < okno.od || i > okno.do) {
      oknoRef.current = { od: Math.max(0, i - ZAPAS), do: i + ZAPAS }
      setOkno(oknoRef.current)
      return // wrócimy tu po przerysowaniu — wciąż przed pierwszym narysowaniem
    }
    const s = segPoId(el, ordered[i].id)
    if (!s) return
    el.scrollTop += s.getBoundingClientRect().top - (linia(el) - dy)
    naszeRef.current = el.scrollTop
    punktStalyRef.current = { seg: ordered[i].id, dy }
    przywroconoRef.current = true
    policzOkno(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kluczMiejsca, ordered.length > 0, okno, celKlocek])

  // przewijanie: ręka wybiera nowy punkt stały, a okno rysowania liczy się od razu
  useEffect(() => {
    const el = widokRef.current
    if (!el) return
    const naPrzewiniecie = () => {
      zauwazPrzewiniecie()
      const nasze = naszeRef.current !== null && Math.abs(el.scrollTop - naszeRef.current) < 1
      naszeRef.current = null
      ustawKotwiczenie()
      if (!nasze && przewijaUzytkownik(el) && przywroconoRef.current) {
        ruchWidoku()
        wyznaczKotwice()
        zapiszPozniej()
      }
      // dorysowane kafelki zmieniają wysokości od razu — poprawka w tej samej
      // klatce (obserwator wysokości zobaczyłby je dopiero w następnej)
      if (policzOkno(true)) korekta()
    }
    // dotknięcie kafelka (klik w zakładkę strony, kursor) — on stoi w miejscu
    const dotkniecie = (e: Event) => {
      const seg = (e.target as Element | null)?.closest?.('.linear-seg[data-seg]') as HTMLElement | null
      if (!seg || !el.contains(seg)) return
      dotknietyRef.current = seg.dataset.seg ?? null
      // klik w treść kończy przewijanie ręką — od razu nasz punkt stały
      ustawKotwiczenie()
      if (przywroconoRef.current) {
        wyznaczKotwice()
        zapiszPozniej()
      }
    }
    el.addEventListener('scroll', naPrzewiniecie, { passive: true })
    el.addEventListener('pointerdown', dotkniecie, { capture: true, passive: true })
    el.addEventListener('focusin', dotkniecie)
    return () => {
      el.removeEventListener('scroll', naPrzewiniecie)
      el.removeEventListener('pointerdown', dotkniecie, { capture: true })
      el.removeEventListener('focusin', dotkniecie)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kluczMiejsca])

  /** Obserwator wysokości: każda zmiana (kafelek narysowany, wyższa strona,
   *  wzór, obrazek, pole tekstowe) — poprawka punktu stałego i dorysowanie
   *  tego, co wjechało na ekran. */
  const korektaRef = useRef(korekta)
  korektaRef.current = korekta
  const policzOknoRef = useRef(policzOkno)
  policzOknoRef.current = policzOkno
  const [wysokosciObs] = useState(() =>
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver((wpisy) => {
          // Prawdziwa wysokość każdego narysowanego kafelka — od razu. Puste
          // miejsce po nim ma wtedy dokładnie tę wysokość; zgadywana (średnia)
          // zmieniała się przy każdym przesunięciu okna i widok oscylował.
          for (const w of wpisy) {
            const el = w.target as HTMLElement
            if (el.dataset.pelny !== '1' || !el.dataset.seg) continue
            const h = w.borderBoxSize?.[0]?.blockSize ?? el.getBoundingClientRect().height
            if (h > 4) wysokosci.current.set(el.dataset.seg, h)
          }
          korektaRef.current()
          // jak wyżej: to, co właśnie dorysowane, poprawiamy jeszcze w tej klatce
          if (policzOknoRef.current(true)) korektaRef.current()
        }),
  )
  useEffect(() => () => wysokosciObs?.disconnect(), [wysokosciObs])

  /** Skok do wskazanego kafelka: rysujemy go (choćby był daleko poza oknem),
   *  przewijamy na środek i na moment podświetlamy, żeby dało się go znaleźć
   *  wzrokiem w długim skrypcie. */
  const [podswietlony, setPodswietlony] = useState<string | null>(null)
  useEffect(() => {
    if (!celKlocek) return
    const i = ordered.findIndex(
      (n) =>
        (n.kind === 'block' && n.conceptId === celKlocek) ||
        (n.kind === 'fusion' && n.parts.some((p) => p.conceptId === celKlocek)),
    )
    if (i < 0) return
    const seg = ordered[i]
    oknoRef.current = { od: Math.max(0, i - ZAPAS), do: i + ZAPAS }
    setOkno(oknoRef.current)
    setPodswietlony(seg.id)
    const widok = widokRef.current
    // skok wybrany przez użytkownika — w jego trakcie punkt stały idzie za nim
    if (widok) widok.dataset.skok = '1'
    const t = window.setTimeout(() => {
      document
        .querySelector(`[data-seg="${seg.id}"]`)
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }, 120)
    const koniecSkoku = window.setTimeout(() => {
      if (widok?.dataset.skok === '1') delete widok.dataset.skok
      wyznaczKotwice()
      zapiszPozniej()
    }, 1300)
    const gasnie = window.setTimeout(() => setPodswietlony(null), 2600)
    return () => {
      window.clearTimeout(t)
      window.clearTimeout(koniecSkoku)
      window.clearTimeout(gasnie)
      if (widok?.dataset.skok === '1') delete widok.dataset.skok
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [celKlocek, ordered.length])

  /** React 19 sprząta po ref-callbacku sam, jeśli oddamy mu funkcję. */
  const pilnuj = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) return
      obserwator?.observe(el)
      wysokosciObs?.observe(el)
      return () => {
        obserwator?.unobserve(el)
        wysokosciObs?.unobserve(el)
      }
    },
    [obserwator, wysokosciObs],
  )

  /** Który segment ma kursor + wszystkie żywe pola, żeby pasek mógł się
   *  na właściwy przełączyć.
   *
   *  Pasek jest czynny od razu, bez klikania w tekst: dopóki nigdzie nie
   *  postawiono kursora, działa na pierwszym polu w widoku. Wyjście z pola
   *  niczego nie gasi — inaczej przyciski migałyby przy każdym kliknięciu obok.
   *
   *  Zgłoszenie się pola NIE przerysowuje listy. To ważne przy długiej ścieżce:
   *  pola dostawiają się jedno po drugim, a gdyby każde z nich odświeżało całą
   *  listę, przy dwóch tysiącach kafelków koszt wróciłby drzwiami. */
  const [aktywnyId, setAktywnyId] = useState<string | null>(null)
  const edytoryRef = useRef(new Map<string, Editor>())
  const zarejestrujPole = useCallback((segId: string, ed: Editor | null) => {
    if (ed) {
      edytoryRef.current.set(segId, ed)
      // pierwsze pole w widoku przejmuje pasek, dopóki nikt nie postawi kursora
      setAktywnyId((prev) => prev ?? segId)
    } else {
      edytoryRef.current.delete(segId)
      setAktywnyId((prev) => (prev === segId ? null : prev))
    }
  }, [])
  useEffect(() => {
    setAktywny(
      (aktywnyId ? edytoryRef.current.get(aktywnyId) : null) ??
        edytoryRef.current.values().next().value ??
        null,
    )
  }, [aktywnyId])
  /** Gdzie wyląduje przeciągany kafelek — numer SZCZELINY między kafelkami,
   *  od 0 (przed pierwszym) do `ordered.length` (za ostatnim).
   *
   *  Wcześniej trzymaliśmy to jako „pod kafelkiem X" albo „nad kafelkiem Y".
   *  Jedna i ta sama szczelina miała więc dwa opisy, a każdy z nich rysował
   *  kreskę o kilka pikseli gdzie indziej — przy najlżejszym ruchu myszy
   *  kreska drgała i wyglądało to na dwa miejsca zamiast jednego. */
  const [szczelina, setSzczelina] = useState<number | null>(null)
  const [endHint, setEndHint] = useState(false)
  /** Zaznaczone segmenty (Ctrl dokłada, Shift bierze zakres). Przeciągnięcie
   *  uchwytu któregokolwiek z nich przenosi całą grupę. */
  const [zazSeg, setZazSeg] = useState<Set<string>>(new Set())
  const kotwicaRef = useRef<string | null>(null)
  // panel nauki robi sektor z tego, co zaznaczone w Linii
  const zaznaczenieRef = useRef(onZaznaczenie)
  zaznaczenieRef.current = onZaznaczenie
  useEffect(() => {
    zaznaczenieRef.current?.([...zazSeg])
  }, [zazSeg])
  // stała tożsamość dla zapamiętanych ramek — inaczej klik trafiałby w starą funkcję
  const mapaSektoraRef = useRef(onMapaSektora)
  mapaSektoraRef.current = onMapaSektora
  const pokazMapeSektora = useCallback((id: string) => mapaSektoraRef.current?.(id), [])
  const otworzKafelekRef = useRef(onOpenConcept)
  otworzKafelekRef.current = onOpenConcept
  const otworzKafelek = useCallback((id: string) => otworzKafelekRef.current?.(id), [])
  /** Zadanie z paska staje w Linii na końcu swojego sektora. */
  const doLiniiRef = useRef<(sektorId: string, conceptId: string) => void>(() => {})
  doLiniiRef.current = (sektorId, conceptId) => {
    if (!onWstawKafelek) return
    const s = sektory?.find((x) => x.id === sektorId)
    const wSektorze = ordered.filter((n) => s?.wezly.includes(n.id))
    const ostatni = wSektorze[wSektorze.length - 1] ?? ordered[ordered.length - 1]
    const i = ostatni ? ordered.indexOf(ostatni) : -1
    const id = onWstawKafelek(conceptId, ostatni?.id ?? null, ordered[i + 1]?.id ?? null)
    void (async () => {
      await dolozDoSektora(sektorId, [id])
      await odepnijZadanie(sektorId, conceptId)
    })()
  }
  const zadanieDoLinii = useCallback((sektorId: string, conceptId: string) => doLiniiRef.current(sektorId, conceptId), [])

  // ---- zadania a sektory: rodzaj „Zadanie" należy do sektora, w którym stoi ----
  const typZadaniaLinii = znajdzTypZadania(typy.all)
  /** Zadanie wyjęte z listy sektora: przy granicy zostaje w tamtym sektorze. */
  const preferowanyRef = useRef(new Map<string, string>())
  /** Zadania z listy (jedno albo kilka zaznaczonych) stają w Linii po kolei. */
  const zListyRef = useRef<(sektorId: string, conceptIds: string[], afterId: string | null, beforeId: string | null) => void>(() => {})
  zListyRef.current = (sektorId, conceptIds, afterId, beforeId) => {
    if (!onWstawKafelek) return
    let po = afterId
    for (const cid of conceptIds) {
      const id = onWstawKafelek(cid, po, beforeId)
      preferowanyRef.current.set(id, sektorId)
      po = id
    }
    void (async () => {
      for (const cid of conceptIds) await odepnijZadanie(sektorId, cid)
    })()
  }
  /** Kafelki z Linii (jeden albo kilka zaznaczonych) na listę zadań sektora.
   *  Wchodzą tylko zadania; reszta zostaje w Linii, z wyjaśnieniem. */
  const naListeRef = useRef<(sektorId: string, nodeIds: string[], index: number) => void>(() => {})
  naListeRef.current = (sektorId, nodeIds, index) => {
    const komunikat = (t: string) => window.dispatchEvent(new CustomEvent('komp:komunikat', { detail: t }))
    if (!onWyjmijZLinii) return
    const brane: { nodeId: string; conceptId: string }[] = []
    let inne = 0
    let zTekstem = 0
    for (const nodeId of nodeIds) {
      const n = ordered.find((x) => x.id === nodeId)
      const c = n?.kind === 'block' ? conceptById(n.conceptId) : undefined
      if (!n || n.kind !== 'block' || !c || c.type !== typZadaniaLinii) {
        inne++
        continue
      }
      // tekst napisany w ścieżce (kafelek spoza jej folderu) na liście by przepadł
      if (c.pathId !== pathId && (n.nazwa !== undefined || Object.keys(n.wlasneTresci ?? {}).length > 0)) {
        zTekstem++
        continue
      }
      brane.push({ nodeId, conceptId: c.id })
    }
    if (inne) komunikat(brane.length ? `Na listę weszły tylko zadania (${brane.length}) — pozostałe kafelki zostały w Linii.` : 'Na listę zadań wchodzą tylko kafelki-zadania (rodzaj „Zadanie").')
    else if (zTekstem) komunikat('Zadanie z tekstem napisanym tylko w tej ścieżce zostało w Linii — na liście by przepadł. Wyślij go najpierw do biblioteki.')
    if (!brane.length) return
    for (const x of brane) onWyjmijZLinii(x.nodeId)
    void (async () => {
      const ids = brane.map((x) => x.nodeId)
      for (const s of sektory ?? []) if (s.wezly.some((w) => ids.includes(w))) await wyjmijZSektora(s.id, ids)
      await wstawZadaniaNaListe(sektorId, brane.map((x) => x.conceptId), index)
    })()
  }
  /** Pole tekstowe dla zadań z listy na końcu sektora: to samo, co dostają
   *  kafelki Linii (wspólny pasek narzędzi, zapis po swojemu). Przez ref,
   *  żeby segmenty nie przerysowywały się przy każdej zmianie. */
  const poleTresciRef = useRef<PoleZadania | null>(null)
  const poleZadania = useCallback<PoleZadania>(
    (segId, klucz, wartosc, zapisz) => poleTresciRef.current?.(segId, klucz, wartosc, zapisz) ?? null,
    [],
  )
  const zadanieNaListe = useCallback((sektorId: string, nodeIds: string[], index: number) => naListeRef.current(sektorId, nodeIds, index), [])
  /** Sąsiedzi zadań w Linii z poprzedniego układu — po nich poznajemy, że
   *  zadanie przyszło albo się przesunęło (a nie tylko sąsiad obok niego). */
  const sasiedziRef = useRef<{ zadania: Map<string, string>; wszystkie: Set<string> } | null>(null)
  const nieznaneRef = useRef(new Set<string>())
  const kolejkaSektorowRef = useRef<Promise<void>>(Promise.resolve())
  useEffect(() => {
    if (!sektory || trybNauki) return
    const lista = ordered.filter((n) => n.kind !== 'comment')
    const zadania = new Map<string, string>()
    lista.forEach((n, i) => {
      if (n.kind === 'block' && conceptById(n.conceptId)?.type === typZadaniaLinii) {
        zadania.set(n.id, `${lista[i - 1]?.id ?? ''}|${lista[i + 1]?.id ?? ''}`)
      }
    })
    const bylo = sasiedziRef.current
    sasiedziRef.current = { zadania, wszystkie: new Set(ordered.map((n) => n.id)) }
    if (!bylo) return
    // nowy węzeł, którego kafelek jeszcze nie doszedł z bazy — rozstrzygniemy,
    // gdy dojdzie (świeżo dołożony kafelek pojawia się w Linii chwilę wcześniej)
    for (const n of ordered) {
      if (n.kind === 'block' && !bylo.wszystkie.has(n.id) && !conceptById(n.conceptId)) nieznaneRef.current.add(n.id)
    }
    for (const [id, teraz] of zadania) {
      const pref = preferowanyRef.current.get(id)
      const swiezy = nieznaneRef.current.delete(id)
      if (pref === undefined && !swiezy) {
        // kafelek był już wcześniej (np. dopiero doszedł jego rodzaj z bazy) — nie ruszamy
        if (bylo.wszystkie.has(id) && !bylo.zadania.has(id)) continue
        const stare = bylo.zadania.get(id)
        if (stare !== undefined) {
          const [a, b] = stare.split('|')
          const [c, d] = teraz.split('|')
          // zmienił się tylko jeden sąsiad — to on się ruszył, nie zadanie
          if (a === c || b === d) continue
        }
      }
      preferowanyRef.current.delete(id)
      const obecny = sektory.find((s) => s.rodzaj === 'sektor' && s.wezly.includes(id))?.id ?? null
      const cel = sektorDlaMiejsca(ordered, sektory, id, pref ?? obecny)
      // zapisy po kolei — dwa naraz czytałyby ten sam sektor i drugi nadpisałby pierwszy
      if (cel !== obecny) kolejkaSektorowRef.current = kolejkaSektorowRef.current.then(() => ustawSektorWezla(id, cel, sektory))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ordered, sektory, typZadaniaLinii, trybNauki])
  /** Pasma sektorów: który węzeł do którego sektora należy i gdzie pasmo
   *  się zaczyna i kończy (sektor może być rozcięty innymi kafelkami). */
  /** Nazwy zadań z list na końcach sektorów — do spisu treści. Te kafelki
   *  nie stoją w Linii, więc nie ma ich wśród jej kafelków. */
  const idsZadan = (sektory ?? []).flatMap((s) => s.zadania ?? [])
  const kafelkiZadan = useLiveQuery(
    async () => new Map((await db.concepts.bulkGet(idsZadan)).flatMap((c) => (c ? [[c.id, c] as const] : []))),
    [idsZadan.join()],
  )
  const pasma = useMemo(() => {
    const out = new Map<string, Pasmo>()
    if (!sektory?.length) return out
    const naprawde = new Map<string, JednostkaNauki>()
    for (const s of sektory) if (s.rodzaj === 'sektor') for (const w of s.wezly) naprawde.set(w, s)
    // komentarze stoją z boku — nie przerywają pasma
    const wLinii = ordered.filter((n) => n.kind !== 'comment')
    // notatki i rozdziały spoza sektora, które stoją w jego środku, dostają
    // jego pasmo: sektor ma wyglądać na jedną całość, a nie na pocięty
    const doSektora = new Map(naprawde)
    for (let i = 0; i < wLinii.length; i++) {
      if (naprawde.has(wLinii[i].id)) continue
      let k = i
      while (k < wLinii.length && !naprawde.has(wLinii[k].id) && (wLinii[k].kind === 'text' || wLinii[k].kind === 'heading')) k++
      const przed = naprawde.get(wLinii[i - 1]?.id ?? '')
      const po = naprawde.get(wLinii[k]?.id ?? '')
      if (przed && przed === po) for (let m = i; m < k; m++) doSektora.set(wLinii[m].id, przed)
      i = Math.max(i, k - 1)
    }
    const ostatniSektora = new Map<string, string>()
    for (const n of wLinii) {
      const s = naprawde.get(n.id)
      if (s) ostatniSektora.set(s.id, n.id)
    }
    wLinii.forEach((n, i) => {
      const s = doSektora.get(n.id)
      if (!s) return
      const pierwszy = doSektora.get(wLinii[i - 1]?.id ?? '') !== s
      const ostatni = doSektora.get(wLinii[i + 1]?.id ?? '') !== s
      const koniec = ostatniSektora.get(s.id) === n.id
      const wypelnienie = !naprawde.has(n.id)
      const doPoprawy = s.etap === 'mapowanie' && !!s.doPoprawy?.includes(n.id)
      const kolor = s.kolor ?? '#7a869a'
      out.set(n.id, {
        id: s.id,
        kolor,
        nazwa: s.nazwa,
        pierwszy,
        ostatni,
        doPoprawy,
        nauka: !!trybNauki,
        zadan: s.zadania?.length ?? 0,
        koniec,
        wypelnienie,
        klucz: `${s.id}|${kolor}|${s.nazwa}|${pierwszy}|${ostatni}|${doPoprawy}|${!!trybNauki}|${s.zadania?.length ?? 0}|${koniec}|${wypelnienie}`,
      })
    })
    return out
  }, [sektory, ordered, trybNauki])

  // wklejone kafelki stają za zaznaczonymi, a bez zaznaczenia za bieżącym
  useEffect(() => {
    if (!miejsceWklejenia) return
    if (trybNauki) {
      miejsceWklejenia.current = null
      return
    }
    miejsceWklejenia.current = () => {
      const zaz = ordered.filter((n) => zazSeg.has(n.id))
      if (zaz.length) return zaz[zaz.length - 1].id
      return biezacy && ordered.some((n) => n.id === biezacy) ? biezacy : null
    }
    return () => {
      miejsceWklejenia.current = null
    }
  })

  // Ctrl+C na zaznaczonych segmentach kopiuje ich kafelki, Delete je usuwa
  useEffect(() => {
    const klawisz = (e: KeyboardEvent) => {
      // bez sprawdzania defaultPrevented: mapa ścieżki zajmuje Delete dla
      // siebie, nawet gdy na ekranie jest Linia
      if (e.key === 'Delete' && zazSeg.size > 0 && !wPolu(e.target) && !trybNauki) {
        e.preventDefault()
        onRemoveMany(ordered.filter((n) => zazSeg.has(n.id)).map((n) => n.id))
        setZazSeg(new Set())
        return
      }
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'c' || e.defaultPrevented) return
      if (zazSeg.size === 0 || piszeTekst(e.target)) return
      const ids = ordered
        .filter((n) => zazSeg.has(n.id))
        .flatMap((n) =>
          n.kind === 'block' ? [n.conceptId] : n.kind === 'fusion' ? n.parts.map((p) => p.conceptId) : [],
        )
      if (!ids.length) return
      e.preventDefault()
      kopiujKafelki(ids, typy.label)
        .then((n) => window.dispatchEvent(new CustomEvent('komp:komunikat', { detail: `Skopiowano ${odmien(n, 'kafelek', 'kafelki', 'kafelków')}` })))
        .catch(() => {})
    }
    window.addEventListener('keydown', klawisz)
    return () => window.removeEventListener('keydown', klawisz)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zazSeg, ordered, typy, trybNauki])

  /** Zwraca true, jeśli klik był zaznaczaniem — wtedy nic innego się nie dzieje. */
  const klikSegmentu = (e: React.MouseEvent, id: string): boolean => {
    if (e.ctrlKey || e.metaKey) {
      setZazSeg((prev) => {
        const next = new Set(prev)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      })
      kotwicaRef.current = id
      return true
    }
    if (e.shiftKey && kotwicaRef.current) {
      const lista = ordered.map((n) => n.id)
      const a = lista.indexOf(kotwicaRef.current)
      const b = lista.indexOf(id)
      if (a >= 0 && b >= 0) {
        const [od, doo] = a <= b ? [a, b] : [b, a]
        setZazSeg(new Set(lista.slice(od, doo + 1)))
        return true
      }
    }
    if (zazSeg.size > 0) setZazSeg(new Set())
    kotwicaRef.current = id
    return false
  }

  /** Menu wstawiania spod prawego przycisku — wraz z miejscem w łańcuchu. */
  /** Która pozycja menu segmentu jest rozwinięta klikiem. */
  const [rozwinieteWersje, setRozwinieteWersje] = useState<string | null>(null)
  const [segMenu, setSegMenu] = useState<{
    x: number
    y: number
    index: number
    pos: 'before' | 'after'
    /** Kliknięto w przerwę między kafelkami: menu ma tylko „wstaw". */
    przerwa?: boolean
  } | null>(null)

  useEffect(() => {
    if (!segMenu) setRozwinieteWersje(null)
    if (!segMenu) return
    // przechwytywanie, nie bąbelkowanie — patrz Sidebar: pole tekstowe
    // zatrzymywało kliknięcie i menu zostawało otwarte
    const zamknij = (e: Event) => {
      const cel = e.target
      if (cel instanceof Element && cel.closest('.tree-menu')) return
      // suwak wielkości zmienia wysokość treści, a to bywa przewinięciem
      if (e.type === 'scroll' && document.activeElement?.closest('.tree-menu')) return
      setSegMenu(null)
    }
    const klawisz = (e: KeyboardEvent) => e.key === 'Escape' && setSegMenu(null)
    document.addEventListener('mousedown', zamknij, true)
    document.addEventListener('scroll', zamknij, true)
    window.addEventListener('keydown', klawisz)
    return () => {
      document.removeEventListener('mousedown', zamknij, true)
      document.removeEventListener('scroll', zamknij, true)
      window.removeEventListener('keydown', klawisz)
    }
  }, [segMenu])
  // Tylko kafelki użyte w tej ścieżce. Czytanie całych tabel oznaczało, że
  // przy dużej bazie każdy zapis kopiował treść wszystkich kafelków świata,
  // żeby narysować kilkadziesiąt z nich.
  const uzyte = useMemo(() => {
    const s = new Set<string>()
    for (const n of ordered) {
      if (n.kind === 'block') s.add(n.conceptId)
      else if (n.kind === 'fusion') for (const p of n.parts) s.add(p.conceptId)
    }
    return [...s].sort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ordered.map((n) => n.id).join(',')])
  const klucz = uzyte.join(',')
  /** Jedno zapytanie, które NIESIE ZE SOBĄ swój klucz.
   *
   *  Bez tego nie da się odróżnić „dane jeszcze nie doszły" od „kafelka
   *  naprawdę nie ma": po dołożeniu kafelka żywe zapytanie oddaje przez
   *  chwilę poprzedni wynik, a on wygląda zupełnie normalnie — tyle że nie
   *  ma w nim nowego kafelka. Kafelek mrugał wtedy napisem „(usunięte
   *  pojęcie)". Skoro wynik mówi, dla jakiego zestawu powstał, wiadomo. */
  const wynik = useLiveQuery(async () => {
    const [concepts, versions, subpages] = await Promise.all([
      db.concepts.where('id').anyOf(uzyte).toArray(),
      db.versions.where('conceptId').anyOf(uzyte).toArray(),
      db.subpages.where('conceptId').anyOf(uzyte).toArray(),
    ])
    return { klucz, concepts, versions, subpages }
  }, [klucz])

  const mrozoneRef = useRef({
    concepts: [] as Concept[],
    versions: [] as BlockVersion[],
    subpages: [] as Subpage[],
    /** Dla jakiego zestawu kafelków te dane są — patrz `daneAktualne`. */
    klucz: '',
  })
  /** Nowe dane bierzemy tylko wtedy, gdy naprawdę są i są dla tego zestawu. */
  if (wynik && wynik.klucz === klucz) mrozoneRef.current = wynik
  const { concepts, versions, subpages } = mrozoneRef.current
  /** Czy trzymane dane opisują dokładnie ten zestaw kafelków, który mamy
   *  narysować. Po dołożeniu kafelka przez chwilę nie — i wtedy brak kafelka
   *  w mapie znaczy „jeszcze nie doszedł", a nie „skasowany". */
  const daneAktualne = mrozoneRef.current.klucz === klucz


  // Podręczne mapy zamiast przeszukiwania tablic przy każdym kafelku.
  // Przy 500 segmentach `find` w pętli to ćwierć miliona przebiegów na jedno
  // przerysowanie — i stąd braly się zacięcia po ~900 ms przy pisaniu.
  const mapy = useMemo(() => {
    const klocki = new Map(concepts.map((c) => [c.id, c]))
    const wersjeKlocka = new Map<string, typeof versions>()
    for (const v of versions) {
      const lista = wersjeKlocka.get(v.conceptId)
      if (lista) lista.push(v)
      else wersjeKlocka.set(v.conceptId, [v])
    }
    // strony grupujemy po WERSJI — każda wersja ma własne
    const stronyKlocka = new Map<string, typeof subpages>()
    const strony = new Map(subpages.map((s) => [s.id, s]))
    for (const s of [...subpages].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))) {
      const lista = stronyKlocka.get(s.versionId)
      if (lista) lista.push(s)
      else stronyKlocka.set(s.versionId, [s])
    }
    return { klocki, wersjeKlocka, stronyKlocka, strony }
  }, [concepts, versions, subpages])

  const conceptById = (id: string) => mapy.klocki.get(id)

  const poziomyLinii = (lista: PathNode[]) =>
    lista.map((n) => (n.kind === 'heading' ? n.level : null))

  /** Zmiana poziomu rozdziału przesuwa o tyle samo jego podrozdziały. Bez tego
   *  zepchnięcie rozdziału wyrzucałoby je spod niego. */
  const poziomSekcji = (id: string, level: PoziomRozdzialu) => {
    if (!onPoziomRozdzialu) return
    const i = ordered.findIndex((n) => n.id === id)
    const n = ordered[i]
    if (n?.kind !== 'heading') return
    const roznica = level - n.level
    for (const x of ordered.slice(i, koniecSekcji(poziomyLinii(ordered), i))) {
      if (x.kind === 'heading') onPoziomRozdzialu(x.id, (x.level + roznica) as PoziomRozdzialu)
    }
  }

  const isOurs = (e: React.DragEvent) =>
    // w widoku Nauka Linia jest tylko do czytania
    !naukaRef.current.tryb &&
    (e.dataTransfer.types.includes(MIME) ||
      e.dataTransfer.types.includes(SEG_MIME) ||
      e.dataTransfer.types.includes(ZADANIE_MIME))

  /** Sąsiedzi dla wstawienia względem segmentu o indeksie i. */
  const neighbors = (i: number, pos: 'before' | 'after') => ({
    afterId: pos === 'before' ? (ordered[i - 1]?.id ?? null) : ordered[i].id,
    beforeId: pos === 'before' ? ordered[i].id : (ordered[i + 1]?.id ?? null),
  })

  const handleDrop = (e: React.DragEvent, afterId: string | null, beforeId: string | null) => {
    e.preventDefault()
    e.stopPropagation()
    setSzczelina(null)
    setEndHint(false)
    // zadanie z listy na końcu sektora staje w tym miejscu Linii
    const zad = e.dataTransfer.getData(ZADANIE_MIME)
    if (zad) {
      try {
        const p = JSON.parse(zad) as { sektorId: string; conceptId: string; conceptIds?: string[] }
        zListyRef.current(p.sektorId, p.conceptIds ?? [p.conceptId], afterId, beforeId)
      } catch {
        /* obce dane */
      }
      return
    }
    const seg = e.dataTransfer.getData(SEG_MIME)
    if (seg) {
      // lista = przeciągnięto zaznaczenie wielu segmentów
      if (seg.startsWith('[')) {
        const ids = JSON.parse(seg) as string[]
        const poziomy = poziomyLinii(ordered)
        const start = ordered.findIndex((n) => n.id === ids[0])
        const toSekcja =
          ordered[start]?.kind === 'heading' && koniecSekcji(poziomy, start) - start === ids.length
        if (toSekcja) {
          const szczelina = beforeId
            ? ordered.findIndex((n) => n.id === beforeId)
            : ordered.findIndex((n) => n.id === afterId) + 1
          const g = ladowanieSekcji(poziomy, start, szczelina)
          if (g !== null) onMoveSegments(ids, ordered[g - 1]?.id ?? null, ordered[g]?.id ?? null)
        } else onMoveSegments(ids, afterId, beforeId)
      } else onMoveSegment(seg, afterId, beforeId)
      setZazSeg(new Set())
      return
    }
    try {
      const raw = e.dataTransfer.getData(MIME)
      const p = raw ? (JSON.parse(raw) as { kind: string; id: string }) : null
      if (p?.kind === 'concept') onDropConcept(p.id, afterId, beforeId)
    } catch {
      /* zignoruj obcy drop */
    }
  }

  /** Bieżący stan podany ramkom segmentów bez zmiany tożsamości funkcji.
   *  Gdyby wywołania były zwykłymi domknięciami, każda ramka dostawałaby nowe
   *  propsy przy każdym przerysowaniu i cała oszczędność by przepadła. */
  const biezaceRef = useRef({
    czyZadanie: (_id: string) => false as boolean,
    ordered,
    zazSeg,
    szczelina,
    onGroupWithNext,
    onUnfuse,
    onRemove,
    klikSegmentu,
    handleDrop,
  })
  biezaceRef.current = {
    czyZadanie: (id: string) => {
      const n = ordered.find((x) => x.id === id)
      return n?.kind === 'block' && conceptById(n.conceptId)?.type === typZadaniaLinii
    },
    ordered,
    zazSeg,
    szczelina,
    onGroupWithNext,
    onUnfuse,
    onRemove,
    klikSegmentu,
    handleDrop,
  }
  /** Widok Nauka: Linia tylko do czytania, a w trybie wybierania klik
   *  dokłada kafelek do sektora albo go z niego wyjmuje. */
  const naukaRef = useRef({ tryb: !!trybNauki, wybierany: wybieranySektor ?? null })
  naukaRef.current = { tryb: !!trybNauki, wybierany: wybieranySektor ?? null }

  const apiSegmentu = useMemo<ApiSegmentu>(
    () => ({
      klik: (e, id) => {
        const nauka = naukaRef.current
        if (nauka.tryb && nauka.wybierany && !(e.ctrlKey || e.metaKey || e.shiftKey)) {
          const n = biezaceRef.current.ordered.find((x) => x.id === id)
          if (n && n.kind !== 'comment') {
            e.preventDefault()
            void przelaczWSektorze(nauka.wybierany, id)
          }
          return
        }
        // zaznaczamy tylko z klawiszem — zwykły klik ma nadal trafiać
        // w treść (odnośniki, przełączanie stron)
        if (e.ctrlKey || e.metaKey || e.shiftKey) {
          e.preventDefault()
          biezaceRef.current.klikSegmentu(e, id)
        }
      },
      nadCiagniete: (e, i) => {
        if (!isOurs(e)) return
        // nad listą zadań na końcu sektora rządzi lista — w Linii żadnej kreski
        if ((e.target as Element).closest('.zadania-pasek')) {
          setSzczelina(null)
          return
        }
        e.preventDefault()
        e.stopPropagation()
        // z wciśniętym Ctrl (po zaznaczaniu) przeglądarka chce „kopiować" —
        // to zawsze jest przenoszenie, inaczej upuszczenie po cichu przepada
        e.dataTransfer.dropEffect = 'move'
        // Połowa liczona z samego kafelka, bez doklejonej pod nim listy zadań:
        // przy rozwiniętej liście dolna połowa kafelka wypadała w „górnej
        // połowie" całości i zadanie lądowało przed kafelkiem zamiast za nim.
        const lista = e.currentTarget.querySelector('.zadania-pasek')
        const kafelek = lista ? (e.currentTarget.querySelector('.linear-content')?.firstElementChild ?? null) : null
        const r = (kafelek && kafelek !== lista ? kafelek : e.currentTarget).getBoundingClientRect()
        setSzczelina(e.clientY - r.top < r.height / 2 ? i : i + 1)
        setEndHint(false)
      },
      upuszczone: (e, i) => {
        const { szczelina: s, ordered: lista, handleDrop: upusc } = biezaceRef.current
        const gdzie = s ?? i + 1
        upusc(e, lista[gdzie - 1]?.id ?? null, lista[gdzie]?.id ?? null)
      },
      menu: (e, i) => {
        // wstawianie tam, gdzie stoi kursor: górna połowa segmentu znaczy
        // „przed nim", dolna „za nim". Bez tego rozdział na początku skryptu
        // trzeba było dodać na końcu i przeciągać.
        if ((e.target as Element).closest('.linear-menu')) return
        e.preventDefault()
        const r = e.currentTarget.getBoundingClientRect()
        const pos = e.clientY - r.top < r.height / 2 ? 'before' : 'after'
        // sam segment, a nie jego karta, to odstęp nad albo pod kafelkiem
        const przerwa = e.target === e.currentTarget
        setSegMenu({ x: e.clientX, y: e.clientY, index: i, pos, przerwa })
      },
      chwyt: (e, id) => {
        const { zazSeg: zaz, ordered: lista } = biezaceRef.current
        const i = lista.findIndex((x) => x.id === id)
        const grupa =
          zaz.has(id) && zaz.size > 1
            ? lista.filter((x) => zaz.has(x.id)).map((x) => x.id)
            : lista[i]?.kind === 'heading'
              ? lista
                  .slice(i, koniecSekcji(lista.map((x) => (x.kind === 'heading' ? x.level : null)), i))
                  .map((x) => x.id)
              : null
        e.dataTransfer.setData(SEG_MIME, grupa ? JSON.stringify(grupa) : id)
        // same zadania — wtedy puste listy zadań sektorów pokazują się jako cel
        if ((grupa ?? [id]).every((x) => biezaceRef.current.czyZadanie(x))) e.dataTransfer.setData(ZNACZNIK_ZADANIA, '1')
        e.dataTransfer.effectAllowed = 'copyMove'
      },
      scal: (id) => biezaceRef.current.onGroupWithNext(id),
      rozdziel: (id) => biezaceRef.current.onUnfuse(id),
      usun: (id) => biezaceRef.current.onRemove(id),
    }),
    [],
  )

  /** Pole tekstowe segmentu — jest od razu, bez klikania i bez żadnego
   *  „trybu edycji". Cała ścieżka JEST edytorem.
   *
   *  Stać nas na to dlatego, że rysujemy tylko kilkanaście kafelków wokół
   *  ekranu (patrz `okno`). Postawienie pola kosztuje — parsowanie Markdownu
   *  i rysowanie wzorów — więc gdyby dotyczyło całej ścieżki, przy pięciuset
   *  kafelkach nie dałoby się otworzyć Linii. Kilkanaście pól to nic. */
  const poleTresci = (
    segId: string,
    kluczTresci: string,
    value: string,
    zapisz: (md: string) => void,
  ) => (
    <PoleTresci
      key={kluczTresci}
      wartosc={value}
      zapisz={zapisz}
      naKursor={() => setAktywnyId(segId)}
      zarejestruj={(ed) => zarejestrujPole(segId, ed)}
    />
  )

  poleTresciRef.current = poleTresci

  /** Wszystko, od czego zależy wygląd segmentu, w jednym napisie. */
  const sygnatura = (n: PathNode): string => {
    if (n.kind === 'fusion') {
      // treść składników siedzi w kafelkach, nie w węźle ścieżki — bez niej
      // scalony blok nie odświeżałby się po zmianie któregoś z kafelków
      const czesci = n.parts
        .map((p) => {
          const c = mapy.klocki.get(p.conceptId)
          const wers = mapy.wersjeKlocka.get(p.conceptId) ?? []
          const w =
            wers.find((v) => v.id === p.versionId) ??
            wers.find((v) => v.id === c?.currentVersionId)
          const s = p.subpageId ? mapy.strony.get(p.subpageId) : undefined
          return [c?.name, c?.currentVersionId, w?.id, w?.content, s?.id, s?.content].join('|')
        })
        .join('#')
      return `fusion|${JSON.stringify(n)}|${czesci}`
    }
    if (n.kind !== 'block') {
      return `${n.kind}|${JSON.stringify(n)}`
    }
    const c = mapy.klocki.get(n.conceptId)
    const wersje = mapy.wersjeKlocka.get(n.conceptId) ?? []
    const w =
      wersje.find((v) => v.id === n.versionId) ??
      wersje.find((v) => v.id === c?.currentVersionId)
    const s = n.subpageId ? mapy.strony.get(n.subpageId) : undefined
    const strony = (w ? (mapy.stronyKlocka.get(w.id) ?? []) : [])
      .map((x) => `${x.id}:${x.name}:${x.wTescie ? 1 : 0}`)
      .join(',')
    return [
      // cały węzeł: siedzi w nim własny tekst i własna nazwa kafelka
      JSON.stringify(n),
      c?.name,
      c?.type,
      c?.pathId,
      c?.mainPageName,
      c?.currentVersionId,
      w?.id,
      w?.content,
      w?.label,
      w?.glownaWTescie,
      w?.sourceRefs?.length ?? 0,
      w?.updatedAt,
      wersje.length,
      s?.id,
      s?.content,
      strony,
    ].join('|')
  }

  const segmentContent = (n: PathNode) => {
    if (n.kind === 'block') {
      const c = conceptById(n.conceptId)
      // pusta ramka, dopóki kafelek nie doszedł z bazy — napis o usunięciu
      // należy się tylko temu, którego naprawdę nie ma
      if (!c) {
        return daneAktualne ? (
          <div className="script-block">(usunięte pojęcie)</div>
        ) : (
          <div className="script-block script-block-czeka" />
        )
      }
      const wersje = mapy.wersjeKlocka.get(c.id) ?? []
      const wersja =
        wersje.find((v) => v.id === n.versionId) ??
        wersje.find((v) => v.id === c.currentVersionId)
      const strona = (n.subpageId ? mapy.strony.get(n.subpageId) : null) ?? null
      // Wszystko w ścieżce jest do pisania — także starsza wersja kafelka.
      // Wersje to u nas różne ujęcia tej samej rzeczy („wg Rudina"), a nie
      // zamknięta historia, więc nie ma czego bronić przed poprawianiem.
      const wolno = !!onEditBlock && !!wersja
      // Tekst napisany w ścieżce ma pierwszeństwo. Brak takiego = pokazujemy
      // kafelek żywcem, razem z każdą późniejszą poprawką z biblioteki.
      const klucz = wersja ? kluczWlasnej(wersja.id, strona?.id) : ''
      const wlasna = wersja ? n.wlasneTresci?.[klucz] : undefined
      const tresc = wlasna ?? (strona ? strona.content : (wersja?.content ?? ''))
      return (
        <BlockShell
          concept={c}
          versions={wersje}
          versionId={n.versionId}
          onVersionChange={(id: string | null) => onSetVersion(n.id, id)}
          subpageId={n.subpageId ?? null}
          onSubpageChange={(id: string | null) => onSetSubpage(n.id, id)}
          onOpenConcept={onOpenConcept}
          onJumpToSource={onJumpToSource}
          showOpen={false}
          subsZewn={wersja ? (mapy.stronyKlocka.get(wersja.id) ?? []) : []}
          pickHint="Ustawienie tej ścieżki — tak będzie pokazywane przy czytaniu"
          nazwaWlasna={n.nazwa}
          trescWlasna={wlasna}
          bezPaskaWersji
          pochodzenie
          dzialanie={
            wersja && wlasna !== undefined && !c.pathId && onWyslijDoBiblioteki ? (
              <button
                className="btn btn-wyslij"
                title="Ten tekst stanie się nową wersją kafelka. Dotychczasowa wersja zostaje."
                onClick={(e) => {
                  e.stopPropagation()
                  onWyslijDoBiblioteki(n.id, c.id, wersja.id, strona?.id ?? null, wlasna)
                }}
              >
                Wyślij do biblioteki
              </button>
            ) : undefined
          }
          onRename={onRenameSegment ? (name) => onRenameSegment(n.id, name) : undefined}
          // jedyny przypadek, w którym nie ma gdzie pisać: kafelek bez żadnej
          // wersji. Niech to widać, zamiast cicho pokazywać sam tekst.
          blokada={
            wersja ? undefined : 'Ten kafelek nie ma jeszcze żadnej wersji — otwórz go i dodaj treść'
          }
          edytor={
            wolno && wersja
              ? poleTresci(
                  n.id,
                  `${n.id}:${klucz}`,
                  tresc,
                  (md) => onEditBlock!(n.id, wersja.id, strona?.id ?? null, md),
                )
              : undefined
          }
        />
      )
    }
    if (n.kind === 'heading') {
      const H = (`h${Math.min(n.level + 1, 6)}` as unknown) as 'h2'
      return (
        <H
          id={outlineId(n.id)}
          className={`script-heading-node level-${n.level}`}
          style={stylRozdzialu(n.rozmiar)}
        >
          <span className="rozdzial-numer" aria-hidden />
          {onEditHeading ? (
            <input
              className="inline-title"
              value={n.text}
              placeholder="Nazwa rozdziału…"
              onChange={(e) => onEditHeading(n.id, e.target.value)}
              onClick={(e) => e.stopPropagation()}
            />
          ) : (
            n.text || '(rozdział bez nazwy)'
          )}
        </H>
      )
    }
    if (n.kind === 'text') {
      if (!onEditNote) {
        return (
          <div
            className="script-text markdown-body linear-note"
            dangerouslySetInnerHTML={{ __html: renderMarkdown(n.text) }}
          />
        )
      }
      return (
        <div className="script-text linear-note">
          {poleTresci(n.id, n.id, n.text, (md) => onEditNote(n.id, md))}
        </div>
      )
    }
    if (n.kind === 'comment') {
      // notatka boczna: domyślnie po prawej, ⇄ przekłada na drugą stronę
      return (
        <aside
          className={`linear-sidenote side-${n.side ?? 'right'}`}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData(SEG_MIME, n.id)
            e.dataTransfer.effectAllowed = 'move'
          }}
        >
          <div className="sidenote-head">
            <span className="linear-comment-badge">💬 komentarz</span>
            <span className="sidenote-actions">
              <button
                className="folder-action"
                title="Przełóż na drugą stronę"
                onClick={() => onToggleSide(n.id)}
              >
                ⇄
              </button>
              <button
                className="folder-action"
                title="Usuń ze ścieżki"
                onClick={() => onRemove(n.id)}
              >
                ×
              </button>
            </span>
          </div>
          {onEditNote ? (
            poleTresci(n.id, n.id, n.text, (md) => onEditNote(n.id, md))
          ) : (
            <div
              className="markdown-body"
              dangerouslySetInnerHTML={{ __html: renderMarkdown(n.text) }}
            />
          )}
        </aside>
      )
    }
    // złożony kafelek: jeden własny tekst, materiały zostały w bibliotece
    return (
      <GroupShell
        name={n.name}
        type={n.type}
        parts={n.parts}
        content={n.content}
        strony={n.strony}
        zrodla={n.zrodla}
        onJumpToSource={onJumpToSource}
        onRename={onRenameFusion ? (name) => onRenameFusion(n.id, name) : undefined}
        zewn={{ concepts, versions, subpages }}
        pochodzenie
        edytor={
          onEditFusion
            ? (klucz, tresc, zapisz) =>
                poleTresci(`${n.id}:${klucz}`, `${n.id}:${klucz}`, tresc, zapisz)
            : undefined
        }
        onEditContent={
          onEditFusion ? (md, stronaId) => onEditFusion(n.id, md, stronaId) : undefined
        }
      />
    )
  }

  const last = ordered[ordered.length - 1] ?? null
  /** Czy ten segment w ogóle podlega zakrywaniu.
   *
   *  Rozdziały i komentarze zostają widoczne — bez nich nie wiadomo, przy
   *  czym się jest i czego właściwie sobie przypominać. */
  const doZakrycia = (n: PathNode) =>
    !!zakryte && (n.kind === 'block' || n.kind === 'fusion' || n.kind === 'text')
  const zakrywac = (n: PathNode) => doZakrycia(n) && !odsloniete.has(n.id)
  /** Odsłonięty kafelek chowa się z powrotem tym samym kliknięciem — można
   *  sprawdzić, schować i spróbować jeszcze raz. */
  const przelaczOdsloniecie = (id: string) =>
    setOdsloniete((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  /** Co widać na zakrytym kafelku: rodzaj i nazwa, czyli tyle, ile trzeba,
   *  żeby móc sobie przypomnieć resztę. */
  const opisZakrytego = (n: PathNode) => {
    if (n.kind === 'fusion') {
      return {
        znak: n.type ? typy.short(n.type) : '⧉',
        nazwa: n.name,
        barwa: n.type ? typy.def(n.type).color : undefined,
      }
    }
    if (n.kind === 'text') return { znak: '✎', nazwa: 'Notatka', barwa: undefined }
    if (n.kind !== 'block') return { znak: '', nazwa: '', barwa: undefined }
    const c = mapy.klocki.get(n.conceptId)
    return {
      znak: c ? typy.short(c.type) : '',
      nazwa: n.nazwa ?? c?.name ?? '(usunięty kafelek)',
      barwa: c ? typy.def(c.type).color : undefined,
    }
  }

  const zapamietajBiezacy = (e: React.SyntheticEvent) => {
    const id = (e.target as Element).closest<HTMLElement>('[data-seg]')?.dataset.seg
    const n = ordered.find((x) => x.id === id)
    if (n?.kind === 'block' || n?.kind === 'fusion') setBiezacy(n.id)
  }

  const outline = pozycjeSpisu(ordered, (id) => mapy.klocki.get(id), typy).map((it) => {
    const p = pasma.get(it.nodeId)
    const j = p?.koniec ? sektory?.find((x) => x.id === p.id) : undefined
    if (!j?.zadania?.length) return it
    const lista = j.zadania.flatMap((id) => {
      const c = kafelkiZadan?.get(id) ?? mapy.klocki.get(id)
      return c ? [{ id, text: c.name }] : []
    })
    return lista.length ? { ...it, zadania: { sektorId: j.id, lista } } : it
  })

  return (
    <div
      className={`linear-view ${wybieranySektor ? 'wybieranie-sektora' : ''} ${marginesy.l ? 'margines-lewy' : ''} ${marginesy.p ? 'margines-prawy' : ''}`}
      ref={widokRef}
      /* Kliknięcie obok kolumny gasi zaznaczenie — tak samo jak wszędzie
         indziej. Bez tego zaznaczenie zostawało do następnego Ctrl+kliku
         i nie było wiadomo, czego dotyczy „Scal zaznaczone". */
      onClick={(e) => {
        if ((e.target as Element).closest('.linear-seg, .linear-menu')) return
        if (zazSeg.size > 0) setZazSeg(new Set())
      }}
      /* prawy przycisk między kafelkami: menu „wstaw tutaj", bez kafelka */
      onContextMenu={(e) => {
        const el = e.target as Element
        if (!el.closest('.linear-column') || el.closest('.linear-seg, .linear-menu, .linear-append')) return
        const segi = [...e.currentTarget.querySelectorAll<HTMLElement>('.linear-seg[data-idx]')]
        if (!segi.length) return
        e.preventDefault()
        const ponizej = segi.findIndex((s) => s.getBoundingClientRect().top > e.clientY)
        const cel = segi[ponizej < 0 ? segi.length - 1 : ponizej]
        setSegMenu({
          x: e.clientX,
          y: e.clientY,
          index: Number(cel.dataset.idx),
          pos: ponizej < 0 ? 'after' : 'before',
          przerwa: true,
        })
      }}
    >
      <Outline
        key={pathId}
        pamiec={pathId}
        items={outline}
        onMove={trybNauki ? () => {} : onMoveSegment}
        onMoveSekcja={trybNauki ? () => {} : onMoveSegments}
        biezacy={biezacy}
        onPoziom={onPoziomRozdzialu && poziomSekcji}
        onMenu={(e, nodeId) => {
          e.preventDefault()
          const index = ordered.findIndex((n) => n.id === nodeId)
          if (index >= 0) setSegMenu({ x: e.clientX, y: e.clientY, index, pos: 'after' })
        }}
      />
      {/* Pasek i kolumna razem w jednej kolumnie układu — inaczej pasek
          wchodziłby jako trzecia kolumna obok spisu treści i spychał tekst. */}
      <div className="linear-main">
        {/* Jeden pasek na całą ścieżkę — działa na tym polu, w którym stoi
            kursor. Ścieżka jest edytorem, a nie zbiorem okienek. */}
        {onEditNote &&
          (() => {
            const seg = aktywnyId?.split(':')[0]
            const pasek = (
              <div className="linear-toolbar">
                <RichToolbar editor={aktywny} zwarty={!!seg} />
              </div>
            )
            // pasek stoi w stopce kafelka, przy którym się pisze; notatki i
            // komentarze stopki nie mają, więc tam unosi się u dołu okna
            const cel = seg
              ? document.querySelector(`[data-seg="${seg}"] .block-narzedzia`)
              : null
            return cel ? createPortal(pasek, cel) : pasek
          })()}
      {/* Kreskę gasimy dopiero przy wyjściu z całej kolumny. Gdyby gasił ją
          każdy kafelek z osobna, migałaby przy przejeździe między nimi. */}
      <div
        className="linear-column"
        onClickCapture={zapamietajBiezacy}
        onFocusCapture={zapamietajBiezacy}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as HTMLElement | null)) return
          setSzczelina(null)
        }}
      >
        {ordered.map((n, i) => {
          /* Kreskę rysuje zawsze GÓRNA krawędź kafelka pod szczeliną — jedna
             szczelina, jedno miejsce. Ostatnia szczelina nie ma pod sobą
             kafelka, więc siada na dolnej krawędzi ostatniego. */
          const h =
            szczelina === i
              ? 'before'
              : szczelina === ordered.length && i === ordered.length - 1
                ? 'after'
                : null
          /** Rysujemy w całości to, co blisko ekranu — a poza tym zawsze
           *  rozdziały (spis treści musi mieć do czego skakać), komentarze
           *  boczne (są malutkie) i kafelek, w którym stoi kursor (inaczej
           *  zniknąłby spod piszącego, gdyby zjechał z ekranu). */
          const pelny =
            (i >= okno.od && i <= okno.do) ||
            n.kind === 'heading' ||
            n.kind === 'comment' ||
            // kursor może stać w składniku fuzji — stąd dwukropek
            aktywnyId === n.id ||
            aktywnyId?.startsWith(`${n.id}:`) === true ||
            podswietlony === n.id
          return (
            <RamkaSegmentu
              key={n.id}
              n={n}
              i={i}
              pelny={pelny}
              zaznaczony={zazSeg.has(n.id) || podswietlony === n.id}
              pasmo={pasma.get(n.id)}
              onMapaSektora={pokazMapeSektora}
              onOtworzKafelek={otworzKafelek}
              onZadanieDoLinii={onWstawKafelek ? zadanieDoLinii : undefined}
              onZadanieNaListe={onWyjmijZLinii && !trybNauki ? zadanieNaListe : undefined}
              poleZadania={onEditBlock && !trybNauki ? poleZadania : undefined}
              kreska={h}
              wysokosc={zmierz(n.id)}
              mozeScalic={
                ordered[i + 1]?.kind === 'block' || ordered[i + 1]?.kind === 'fusion'
              }
              sygnatura={
                pelny ? `${sygnatura(n)}|${zakrywac(n)}|${doZakrycia(n)}` : ''
              }
              rysuj={() =>
                zakrywac(n) ? (
                  <ZakrytyKafelek
                    opis={opisZakrytego(n)}
                    onOdslon={() => przelaczOdsloniecie(n.id)}
                  />
                ) : doZakrycia(n) ? (
                  // odsłonięty w trybie przypominania: treść tylko do
                  // czytania, a kliknięcie gdziekolwiek chowa ją z powrotem
                  <div
                    className="kafelek-odslony"
                    title="Kliknij, aby zakryć z powrotem"
                    onClick={() => przelaczOdsloniecie(n.id)}
                  >
                    <TrescSegmentu sygnatura={sygnatura(n)} rysuj={() => segmentContent(n)} />
                  </div>
                ) : (
                  <TrescSegmentu sygnatura={sygnatura(n)} rysuj={() => segmentContent(n)} />
                )
              }
              api={apiSegmentu}
              pilnuj={pilnuj}
            />
          )
        })}
        <div
          className={`linear-append ${endHint ? 'drop-into' : ''}`}
          onDragOver={(e) => {
            if (!isOurs(e)) return
            e.preventDefault()
            e.dataTransfer.dropEffect = 'move'
            setEndHint(true)
            setSzczelina(null)
          }}
          onDragLeave={() => setEndHint(false)}
          onDrop={(e) => handleDrop(e, last?.id ?? null, null)}
        >
          <p>Przeciągnij kafelek z listy po lewej, aby dokleić go do skryptu…</p>
          {/* Jeden rząd, jedna zasada: znaczek (albo plakietka rodzaju)
              i podpis. Plusy przy części guzików mówiły to samo, co cały ten
              pasek — „tu się dokłada" — a rozpychały rząd tak, że przestawał
              się mieścić. */}
          <div className="linear-append-actions">
            <span className="linear-append-label">Dołóż:</span>
            <DodajKafelek onWybierz={(id) => onAddExample(id, last?.id ?? null, null)} />
            <DodajRozdzial onWybierz={(p) => onAddHeading(p, last?.id ?? null, null)} />
            <button
              className="btn btn-dolacz"
              title="Notatka — twój komentarz w ciągu skryptu"
              onClick={() => onAddNote('text', last?.id ?? null, null)}
            >
              <Icon name="notatka" size={1} />
              Notatka
            </button>
            <button
              className="btn btn-dolacz"
              title="Komentarz — obok skryptu, nie w nim"
              onClick={() => onAddNote('comment', last?.id ?? null, null)}
            >
              <Icon name="komentarz" size={1} />
              Komentarz
            </button>
          </div>
        </div>
      </div>
      </div>
      {/* panel „Zaznaczony kafelek" zdjęty — zabierał miejsce, a nikt go nie używał */}

      {segMenu && trybNauki && (() => {
        const sasiad = ordered[segMenu.index]
        const zaz = ordered.filter((n) => zazSeg.has(n.id)).map((n) => n.id)
        const cele = segMenu.przerwa || !sasiad ? [] : zazSeg.has(sasiad.id) && zaz.length > 1 ? zaz : [sasiad.id]
        const nazwa = (n: PathNode) =>
          n.kind === 'heading'
            ? n.text || 'rozdział'
            : n.kind === 'block'
              ? (n.nazwa ?? conceptById(n.conceptId)?.name ?? 'kafelek')
              : n.kind === 'fusion'
                ? n.name || 'grupa'
                : n.kind === 'comment'
                  ? 'komentarz'
                  : 'notatka'
        return (
          <MenuNauki
            x={segMenu.x}
            y={segMenu.y}
            pathId={pathId}
            wezel={segMenu.przerwa ? undefined : sasiad}
            cele={cele}
            ordered={ordered}
            sektory={sektory ?? []}
            nazwaWezla={nazwa}
            onZamknij={() => setSegMenu(null)}
            onOtworz={onOpenConcept}
            onWybieraj={onWybieraj}
            doPaska={
              onWyjmijZLinii && sasiad?.kind === 'block' && !segMenu.przerwa &&
              conceptById(sasiad.conceptId)?.type === znajdzTypZadania(typy.all)
                ? async (sektorId: string) => {
                    await przypnijZadanie(sektorId, sasiad.conceptId)
                    await wyjmijZSektora(sektorId, [sasiad.id])
                    onWyjmijZLinii(sasiad.id)
                  }
                : undefined
            }
          />
        )
      })()}
      {segMenu && !trybNauki &&
        (() => {
          const { afterId, beforeId } = neighbors(segMenu.index, segMenu.pos)
          const sasiad = ordered[segMenu.index]
          const opis = (n: PathNode | undefined) =>
            !n
              ? ''
              : n.kind === 'heading'
                ? n.text || 'rozdział'
                : n.kind === 'block'
                  ? (conceptById(n.conceptId)?.name ?? 'kafelek')
                  : n.kind === 'fusion'
                    ? n.name
                    : n.kind === 'comment'
                      ? 'komentarzem'
                      : 'notatką'
          const wstaw = (fn: () => void) => () => {
            setSegMenu(null)
            fn()
          }
          /** Prawy przycisk na jednym z zaznaczonych dotyczy całej grupy. */
          const zaznaczoneKolejno = ordered.filter((n) => zazSeg.has(n.id)).map((n) => n.id)
          const wieleZaznaczonych = !!sasiad && zazSeg.has(sasiad.id) && zaznaczoneKolejno.length > 1
          /** Zaznaczone kafelki, które da się scalić — w kolejności z Linii. */
          const doScalenia = ordered
            .filter((n) => zazSeg.has(n.id) && (n.kind === 'block' || n.kind === 'fusion'))
            .map((n) => n.id)

          /** Wersje i przywracanie kafelka — wszystko, co dawniej stało
           *  napisami nad treścią. Kafelek ma pokazywać tekst, a nie
           *  metryczkę; to są rzeczy robione raz na jakiś czas. */
          const wybory: React.ReactNode[] = []
          const dodajWybor = (
            tytul: string,
            conceptId: string,
            wybranaId: string | null,
            ustaw: (id: string | null) => void,
            wlasny: (() => void) | null,
          ) => {
            const c = mapy.klocki.get(conceptId)
            const wersje = [...(mapy.wersjeKlocka.get(conceptId) ?? [])].sort(
              (a, b) => a.version - b.version,
            )
            const teraz =
              wersje.find((v) => v.id === wybranaId) ??
              wersje.find((v) => v.id === c?.currentVersionId)
            if (wersje.length < 2 && !wlasny) return
            const dopisek = wieluCzesci ? ` — ${tytul}` : ''
            if (wersje.length > 1) {
              // Wersje pod rozwijaną pozycją, nie płaską listą: menu ma
              // pokazywać czynności, a nie wysypywać wszystko naraz.
              wybory.push(
                <div
                  className={`tree-menu-podmenu ${
                    rozwinieteWersje === tytul ? 'otwarte' : ''
                  }`}
                  key={`${tytul}-w`}
                >
                  <button
                    className="tree-menu-item tree-menu-rozwija"
                    type="button"
                    aria-expanded={rozwinieteWersje === tytul}
                    onClick={() =>
                      setRozwinieteWersje((r) => (r === tytul ? null : tytul))
                    }
                  >
                    <span>
                      Wersja{dopisek}
                      <span className="tree-menu-teraz">
                        {teraz ? (teraz.label ?? `wersja ${teraz.version}`) : ''}
                      </span>
                    </span>
                    <span className="tree-menu-strzalka">›</span>
                  </button>
                  <div className="tree-menu tree-menu-boczne">
                    {wersje.map((v) => (
                      <button
                        key={v.id}
                        className={`tree-menu-item ${teraz?.id === v.id ? 'wybrany' : ''}`}
                        onClick={wstaw(() =>
                          ustaw(v.id === c?.currentVersionId ? null : v.id),
                        )}
                      >
                    {teraz?.id === v.id ? '• ' : '   '}
                        {v.label ?? `wersja ${v.version}`}
                      </button>
                    ))}
                  </div>
                </div>,
              )
            }
            if (wlasny) {
              wybory.push(
                <button
                  key={`${tytul}-wroc`}
                  className="tree-menu-item"
                  title="Porzuć tekst napisany tutaj i pokazuj z powrotem treść z biblioteki"
                  onClick={wstaw(wlasny)}
                >
                  <Icon name="przywroc" size={1} /> Przywróć treść z biblioteki{dopisek}
                </button>,
              )
            }
          }
          /** Scalony blok ma po składniku na każdy kafelek — wtedy przy każdej
           *  pozycji trzeba dopisać, o który z nich chodzi. */
          const wieluCzesci = sasiad?.kind === 'fusion' && sasiad.parts.length > 1
          if (sasiad?.kind === 'block') {
            const c = mapy.klocki.get(sasiad.conceptId)
            const wersje = mapy.wersjeKlocka.get(sasiad.conceptId) ?? []
            const w =
              wersje.find((v) => v.id === sasiad.versionId) ??
              wersje.find((v) => v.id === c?.currentVersionId)
            const strona = sasiad.subpageId ? mapy.strony.get(sasiad.subpageId) : undefined
            const maWlasny =
              !!w && sasiad.wlasneTresci?.[kluczWlasnej(w.id, strona?.id)] !== undefined
            dodajWybor(
              c?.name ?? 'Kafelek',
              sasiad.conceptId,
              sasiad.versionId,
              (id) => onSetVersion(sasiad.id, id),
              maWlasny && onWrocDoKlocka && w
                ? () => onWrocDoKlocka(sasiad.id, w.id, strona?.id ?? null)
                : null,
            )
          }
          return (
            <div
              className="tree-menu linear-menu"
              style={{ left: segMenu.x, top: segMenu.y }}
              onMouseDown={(e) => e.stopPropagation()}
              ref={(el) => {
                if (!el) return
                const r = el.getBoundingClientRect()
                const dx = Math.min(0, window.innerWidth - 6 - r.right)
                const dy = Math.min(0, window.innerHeight - 6 - r.bottom)
                if (dx || dy) el.style.transform = `translate(${dx}px, ${dy}px)`
              }}
            >
              {/* przerwa między kafelkami: tylko wstawianie, bez rzeczy o kafelku */}
              {!segMenu.przerwa && (
                <>
              {sasiad?.kind === 'heading' && onPoziomRozdzialu && onRozmiarRozdzialu && (
                <>
                  <div className="tree-menu-where">Poziom: {nazwaPoziomu(sasiad.level)}</div>
                  <div className="menu-poziomy">
                    {POZIOMY.map((p) => (
                      <button
                        key={p}
                        className={sasiad.level === p ? 'wybrany' : ''}
                        title={nazwaPoziomu(p)}
                        disabled={
                          p + najglebszyPoziom(poziomyLinii(ordered), segMenu.index) - sasiad.level >
                          POZIOM_MAX
                        }
                        onClick={() => poziomSekcji(sasiad.id, p)}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                  <div className="tree-menu-where">Wielkość tego rozdziału</div>
                  <label className="menu-wielkosc">
                    <PoleLiczby
                      wartosc={sasiad.rozmiar ?? ROZDZIAL_ROZMIARY[sasiad.level]}
                      min={ROZDZIAL_MIN}
                      max={ROZDZIAL_MAX}
                      tytul={`Wielkość rozdziału, od ${ROZDZIAL_MIN} do ${ROZDZIAL_MAX} px`}
                      onZmien={(v) => onRozmiarRozdzialu(sasiad.id, v)}
                    />
                    <span>px</span>
                  </label>
                  {sasiad.rozmiar !== undefined && (
                    <button
                      className="tree-menu-item"
                      onClick={() => onRozmiarRozdzialu(sasiad.id, undefined)}
                    >
                      Wróć do wielkości domyślnej
                    </button>
                  )}
                  {onStylRozdzialu && (
                    <>
                      <div className="tree-menu-where">Styl tego rozdziału</div>
                      <div className="menu-style-rozdzialu">
                        <button
                          className={sasiad.styl === undefined ? 'wybrany' : ''}
                          title="Styl z Ustawień → Linia (wspólny dla wszystkich rozdziałów tego poziomu)"
                          onClick={() => onStylRozdzialu(sasiad.id, undefined)}
                        >
                          Jak w Ustawieniach
                        </button>
                        {STYLE_ROZDZIALU.map((o) => (
                          <button
                            key={o.value}
                            className={sasiad.styl === o.value ? 'wybrany' : ''}
                            onClick={() => onStylRozdzialu(sasiad.id, o.value)}
                          >
                            {o.label}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                  <div className="tree-menu-sep" />
                </>
              )}
              {/* Scalanie z zaznaczenia. Kafelki nie muszą ze sobą sąsiadować:
                  definicja notacji zaznaczona razem z definicją, która jej
                  używa, wejdzie do jednego bloku, choćby leżały daleko od
                  siebie. Kolejność bierzemy z Linii, bo tak to widać. */}
              {doScalenia.length >= 2 && (
                <>
                  <button
                    className="tree-menu-item"
                    onClick={wstaw(() => {
                      onFuseSelected(doScalenia)
                      setZazSeg(new Set())
                    })}
                  >
                    <Icon name="scal" size={1} /> Scal zaznaczone ({doScalenia.length})
                  </button>
                  <div className="tree-menu-sep" />
                </>
              )}
              {/* Komponowanie: materiały zostają przy bloku na zawsze, więc
                  zawsze można tu wrócić i dobrać coś, o czym się zapomniało. */}
              {sasiad?.kind === 'fusion' && (
                <>
                  <div className="tree-menu-where">
                    Złożony kafelek „{sasiad.name || 'bez nazwy'}"
                  </div>
                  <button className="tree-menu-item" onClick={wstaw(() => onEdit(sasiad))}>
                    <Icon name="scal" size={1} /> Komponuj — nazwa, rodzaj, materiały
                  </button>
                  <button className="tree-menu-item" onClick={wstaw(() => onUnfuse(sasiad.id))}>
                    Rozdziel z powrotem
                  </button>
                  <div className="tree-menu-sep" />
                </>
              )}
              {sasiad?.kind === 'block' && (
                <>
                  {onOpenConcept && (
                    <button
                      className="tree-menu-item"
                      onClick={wstaw(() => onOpenConcept(sasiad.conceptId))}
                    >
                      <Icon name="otworz" size={1} /> Otwórz kafelek w edytorze
                    </button>
                  )}
                  {/* Rodzaje załatwiają zwykły przypadek (przykład, zadanie),
                      ale o pojedynczym kafelku musi dać się zdecydować ręcznie
                      — bez chodzenia do ustawień. */}
                  {(() => {
                    const tutejszy = mapy.klocki.get(sasiad.conceptId)?.pathId === pathId
                    return (
                      <button
                        className="tree-menu-item"
                        title={
                          tutejszy
                            ? 'Wróci do listy po lewej, zostając w tej ścieżce'
                            : 'Zniknie z listy po lewej i będzie mieszkać w tej ścieżce'
                        }
                        onClick={wstaw(() => onKeepHere(sasiad.conceptId, !tutejszy))}
                      >
                        <Icon name={tutejszy ? 'library' : 'tutaj'} size={1} />{' '}
                        {tutejszy ? 'Odeślij do biblioteki' : 'Trzymaj tylko tutaj'}
                      </button>
                    )
                  })()}
                  <div className="tree-menu-sep" />
                </>
              )}
              {wybory.length > 0 && (
                <>
                  {wybory}
                  <div className="tree-menu-sep" />
                </>
              )}
              {sasiad && sasiad.kind !== 'heading' && onRozmiarTekstu && (
                <>
                  <div className="tree-menu-where">Wielkość tekstu tego kafelka</div>
                  <label className="menu-wielkosc">
                    <PoleLiczby
                      wartosc={sasiad.rozmiarTekstu ?? getTekstKafelka()}
                      min={TEKST_WLASNY_MIN}
                      max={TEKST_WLASNY_MAX}
                      tytul={`Wielkość tekstu, od ${TEKST_WLASNY_MIN} do ${TEKST_WLASNY_MAX} px`}
                      onZmien={(v) => onRozmiarTekstu(sasiad.id, v)}
                    />
                    <span>px</span>
                  </label>
                  {sasiad.rozmiarTekstu !== undefined && (
                    <button
                      className="tree-menu-item"
                      onClick={() => onRozmiarTekstu(sasiad.id, undefined)}
                    >
                      Wróć do wielkości z Ustawień
                    </button>
                  )}
                  <div className="tree-menu-sep" />
                </>
              )}
              {sasiad && sasiad.kind !== 'comment' && onOdstep && (
                <>
                  <div className="tree-menu-where">Odstępy tego elementu</div>
                  {(['odstepNad', 'odstepPod'] as const).map((pole) => (
                    <label key={pole} className="menu-wielkosc">
                      <span>{pole === 'odstepNad' ? 'nad' : 'pod'}</span>
                      <PoleLiczby
                        wartosc={sasiad[pole] ?? domyslnyOdstep(sasiad, pole)}
                        min={ODSTEP_MIN}
                        max={ODSTEP_MAX}
                        tytul={`Odstęp ${pole === 'odstepNad' ? 'nad' : 'pod'} tym elementem, od ${ODSTEP_MIN} do ${ODSTEP_MAX} px`}
                        onZmien={(v) => onOdstep(sasiad.id, pole, v)}
                      />
                      <span>px</span>
                    </label>
                  ))}
                  {(sasiad.odstepNad !== undefined || sasiad.odstepPod !== undefined) && (
                    <button
                      className="tree-menu-item"
                      onClick={() => {
                        onOdstep(sasiad.id, 'odstepNad', undefined)
                        onOdstep(sasiad.id, 'odstepPod', undefined)
                      }}
                    >
                      Wróć do odstępów z Ustawień
                    </button>
                  )}
                  <div className="tree-menu-sep" />
                </>
              )}
              {sasiad && (
                <>
                  <button
                    className="tree-menu-item tree-menu-groznie"
                    onClick={wstaw(() =>
                      wieleZaznaczonych ? onRemoveMany(zaznaczoneKolejno) : onRemove(sasiad.id),
                    )}
                  >
                    <Icon name="usun" size={1} />{' '}
                    {wieleZaznaczonych
                      ? `Usuń zaznaczone ze ścieżki (${zaznaczoneKolejno.length})`
                      : 'Usuń ze ścieżki'}
                  </button>
                  {sasiad.kind !== 'heading' && <div className="tree-menu-sep" />}
                </>
              )}
                </>
              )}
              {/* Menu rozdziału dotyczy samego rozdziału, a wstawianie tu tylko
                  myliło się z wyborem poziomu. */}
              {(segMenu.przerwa || sasiad?.kind !== 'heading') && (
                <>
              <div className="tree-menu-where">
                Wstaw {segMenu.pos === 'before' ? 'przed' : 'po'} „{opis(sasiad)}"
              </div>
              <DodajKafelek
                klasa="tree-menu-item"
                onWybierz={(id) => wstaw(() => onAddExample(id, afterId, beforeId))()}
              />
              <DodajRozdzial
                klasa="tree-menu-item"
                onWybierz={(p) => wstaw(() => onAddHeading(p, afterId, beforeId))()}
              />
              <div className="tree-menu-sep" />
              <button
                className="tree-menu-item"
                onClick={wstaw(() => onAddNote('text', afterId, beforeId))}
              >
                <Icon name="notatka" size={1} /> Notatka
              </button>
              <button
                className="tree-menu-item"
                onClick={wstaw(() => onAddNote('comment', afterId, beforeId))}
              >
                <Icon name="komentarz" size={1} /> Komentarz
              </button>
                </>
              )}
            </div>
          )
        })()}
    </div>
  )
}

/** Pojedynczy kafelek w grupie — z własnym wyborem wersji i treścią. */
function GroupMember({
  groupId,
  index,
  conceptId,
  versionId,
}: {
  groupId: string
  index: number
  conceptId: string
  versionId: string | null
}) {
  const ctx = useContext(CanvasCtx)
  const typy = useBlockTypes()
  const concept = useLiveQuery(() => db.concepts.get(conceptId), [conceptId])
  const versions =
    useLiveQuery(
      () => db.versions.where('conceptId').equals(conceptId).toArray(),
      [conceptId],
    ) ?? []
  if (!concept) return <div className="group-member">(usunięty kafelek)</div>
  const sorted = [...versions].sort((a, b) => a.version - b.version)
  const version =
    sorted.find((v) => v.id === versionId) ??
    sorted.find((v) => v.id === concept.currentVersionId)
  return (
    <div className="group-member">
      <div className="group-member-head">
        <span className="type-mini" data-typ={concept.type} style={typy.style(concept.type)}>
          {typy.short(concept.type)}
        </span>
        <span className="group-member-name">{concept.name}</span>
        <select
          className="path-node-version nodrag group-member-version"
          value={versionId ?? ''}
          title="Wersja użyta w tej ścieżce"
          onChange={(e) => ctx.setPartVersion(groupId, index, e.target.value || null)}
        >
          <option value="">zawsze bieżąca</option>
          {sorted.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label ?? `v${v.version}`}
            </option>
          ))}
        </select>
        <button
          className="folder-action nodrag"
          title="Wyjmij ten kafelek z grupy"
          onClick={() => ctx.removeFusionPart(groupId, index)}
        >
          ×
        </button>
      </div>
      <NodeBody html={renderMarkdown(version?.content ?? '')} />
    </div>
  )
}

/** Grupa: kilka kafelków pokazanych razem pod wspólną nazwą nadaną w tej
 *  ścieżce. W bazie to nadal osobne kafelki — grupa jest tylko formą pokazania. */
function FusionNode({ id, data, selected }: NodeProps) {
  const ctx = useContext(CanvasCtx)
  const typy = useBlockTypes()
  const parts = (data.parts as { conceptId: string; versionId: string | null }[]) ?? []
  const type = (data.type as BlockType | undefined) ?? ''
  return (
    <div className={`path-node path-node-group ${selected ? 'selected' : ''}`}>
      <Handle type="target" position={Position.Top} />
      <header className="path-node-head group-head">
        <select
          className="fusion-type nodrag"
          data-typ={type || undefined}
          style={type ? typy.style(type) : undefined}
          value={type}
          title="Czym jest grupa jako całość — wygląda wtedy jak zwykły blok tego typu"
          onChange={(e) => ctx.updateData(id, { type: e.target.value || undefined })}
        >
          <option value="">GRUPA</option>
          {typy.choices.map((t) => (
            <option key={t.id} value={t.id}>
              {t.short}
            </option>
          ))}
        </select>
        <span
          className="group-name nodrag"
          title="Kliknij dwukrotnie, aby zmienić nazwę grupy"
          onDoubleClick={() => ctx.renameFusion(id)}
        >
          {(data.name as string) || 'Grupa bez nazwy'}
        </span>
        <button
          className="path-node-open nodrag"
          title="Dodaj kafelek do grupy"
          onClick={() => ctx.addFusionPart(id)}
        >
          +
        </button>
        <button
          className="path-node-open nodrag"
          title="Rozgrupuj z powrotem na osobne kafelki"
          onClick={() => ctx.unfuse(id)}
        >
          ⇱
        </button>
      </header>
      <div className="group-members">
        {parts.map((p, i) => (
          <GroupMember
            key={`${p.conceptId}-${i}`}
            groupId={id}
            index={i}
            conceptId={p.conceptId}
            versionId={p.versionId}
          />
        ))}
      </div>
      <Handle type="source" position={Position.Bottom} />
    </div>
  )
}

/** Rozdział / podrozdział — nagłówek porządkujący ścieżkę. */
function HeadingNode({ id, data, selected }: NodeProps) {
  const ctx = useContext(CanvasCtx)
  const level = (data.level as PoziomRozdzialu) ?? 1
  const text = (data.text as string) ?? ''
  return (
    <div
      className={`path-node path-node-heading level-${level} ${selected ? 'selected' : ''}`}
    >
      <Handle type="target" position={Position.Top} />
      <span className="heading-level nodrag" title="Poziom: kolejne kliknięcia schodzą głębiej, po ostatnim wraca rozdział">
        <button onClick={() => ctx.updateData(id, { level: level === POZIOM_MAX ? 1 : level + 1 })}>
          {'§'.repeat(level)}
        </button>
      </span>
      <span className="heading-text">{text || 'Nowy rozdział…'}</span>
      <Handle type="source" position={Position.Bottom} />
    </div>
  )
}

/** Kafelki opakowane w memo: przeciąganie jednego nie przerysowuje reszty
 *  (React Flow zmienia wtedy tylko jego wpis, więc props pozostałych są te same). */
const nodeTypes = {
  block: memo(BlockNode),
  text: memo(TextNode),
  comment: memo(CommentNode),
  fusion: memo(FusionNode),
  heading: memo(HeadingNode),
}

// ---------------------------------------------------------------------------
// Canvas
// ---------------------------------------------------------------------------

interface Props {
  pathId: string
  onClose: () => void
  onOpenConcept: (id: string) => void
  /** Skok do miejsca w PDF (klik w źródło pod treścią bloku). */
  onJumpToSource?: (ref: SourceRef) => void
  /** Kafelek, do którego ścieżka ma podskoczyć zaraz po otwarciu — z paska
   *  „w ścieżkach" w edytorze kafelka. */
  celKlocek?: string | null
  /** Czy to ta ścieżka jest zakotwiczona (przycisk powrotu w rogu). */
  zakotwiczona?: boolean
  onZakotwicz?: () => void
  /** Górny pasek okna — tam ląduje pasek ścieżki. */
  pasekCel?: HTMLElement | null
  pdfWidoczny?: boolean
  onPrzelaczPdf?: () => void
  /** Otwiera ekran powtórki (test, powtórka sektora). */
  onStartNauka?: (cel: CelSesji) => void
}

function CanvasInner({
  pathId,
  onClose,
  onOpenConcept,
  onJumpToSource,
  celKlocek,
  zakotwiczona,
  onZakotwicz,
  pasekCel,
  pdfWidoczny,
  onPrzelaczPdf,
  onStartNauka,
}: Props) {
  const dlg = useDialogs()
  // przez pudełko, żeby `api` mapy zachowało stałą tożsamość (od niej zależy
  // płynność przeciągania kafelków — patrz komentarz przy useMemo niżej)
  const dlgRef = useRef(dlg)
  dlgRef.current = dlg
  const typy = useBlockTypes()
  const [name, setName] = useState('')
  const [rfNodes, setRfNodes] = useState<Node[]>([])
  const [rfEdges, setRfEdges] = useState<Edge[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const loadedRef = useRef(false)
  const saveTimer = useRef<number | undefined>(undefined)
  const { screenToFlowPosition, fitView } = useReactFlow()
  const wrapRef = useRef<HTMLDivElement>(null)

  // siatka: widoczność (zapamiętywana) + przyciąganie przy wciśniętym Shift
  const [showGrid, setShowGrid] = useState(
    () => localStorage.getItem('ui.pathGrid') === '1',
  )
  useEffect(() => {
    localStorage.setItem('ui.pathGrid', showGrid ? '1' : '0')
  }, [showGrid])
  const [shiftDown, setShiftDown] = useState(false)
  useEffect(() => {
    const dn = (e: KeyboardEvent) => e.key === 'Shift' && setShiftDown(true)
    const up = (e: KeyboardEvent) => e.key === 'Shift' && setShiftDown(false)
    window.addEventListener('keydown', dn)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', dn)
      window.removeEventListener('keyup', up)
    }
  }, [])

  // pokazywanie powiązań między kafelkami (relacje z warstwy wiedzy)
  const [showRelations, setShowRelations] = useState(
    () => localStorage.getItem('ui.pathRelations') !== '0',
  )
  useEffect(() => {
    localStorage.setItem('ui.pathRelations', showRelations ? '1' : '0')
  }, [showRelations])
  const allRelations = useLiveQuery(() => db.relations.toArray(), []) ?? []

  // menu kontekstowe (prawy przycisk na pustym obszarze)
  const [ctxMenu, setCtxMenu] = useState<{
    sx: number
    sy: number
    fx: number
    fy: number
  } | null>(null)

  // menu kontekstowe kafelka (prawy przycisk na węźle)
  const [nodeMenu, setNodeMenu] = useState<{
    sx: number
    sy: number
    nodeId: string
    nodeType: string
  } | null>(null)

  // edytowana notatka/komentarz (okno edycji)
  const [editingNote, setEditingNote] = useState<string | null>(null)
  /** Fuzja, do której dokładamy kafelek (otwiera okno wyboru). */
  const [fusionTarget, setFusionTarget] = useState<string | null>(null)
  /** Edytowana grupa (nazwa + czym ma być). */
  /** Który złożony kafelek jest właśnie komponowany. */
  const [komponowany, setKomponowany] = useState<string | null>(null)

  // tryb pisania w oknie notatki — jak w edytorze kafelka
  const [noteView, setNoteView] = useState<'wizualny' | 'kod' | 'podzial'>(() => {
    const v = localStorage.getItem('ui.noteView')
    return v === 'kod' || v === 'podzial' ? v : 'wizualny'
  })
  useEffect(() => {
    localStorage.setItem('ui.noteView', noteView)
  }, [noteView])

  // nazwy pojęć do podpowiedzi wiki-linków w notatkach
  const pojeciaZBazy = useLiveQuery(() => db.concepts.toArray(), [])
  const allConcepts = pojeciaZBazy ?? []
  // Wersje i strony wczytujemy tylko wtedy, gdy naprawdę są potrzebne (okno
  // edycji grupy). Stałe `useLiveQuery` na całych tabelach kazało kanwie
  // przerysować się przy każdym uderzeniu w klawisz w dowolnym kafelku —
  // stąd lagi przy pisaniu i przeciąganiu.
  const conceptNamesRef = useRef<string[]>([])
  conceptNamesRef.current = allConcepts.map((c) => c.name)
  const noteExtensions = useMemo(
    () => [
      markdown(),
      mdShortcuts,
      surroundSelection,
      wrapLines,
      wikiCompletion(() => conceptNamesRef.current),
    ],
    [],
  )

  // tryb widoku ścieżki: mapa (canvas) / linia (doklejanie) / skrypt (odczyt)
  /** Tryb zakryty: kafelki są, ale treści nie widać — odsłania się ją
   *  kliknięciem, sprawdzając po kolei, ile się pamięta. */
  const [zakryte, setZakryte] = useState(false)

  const [mode, setMode] = useState<'map' | 'linear' | 'script' | 'nauka'>(() => {
    const m = localStorage.getItem('ui.pathMode')
    return m === 'linear' || m === 'script' || m === 'nauka' ? m : 'map'
  })
  // Skok „do tego kafelka w tej ścieżce" ma sens w Linii — tam widać, co jest
  // przed nim i za nim. Na Mapie kafelek bywa gdzieś w rogu tablicy.
  useEffect(() => {
    if (celKlocek) setMode((m) => (m === 'nauka' ? m : 'linear'))
  }, [celKlocek])

  // ---- nauka: sektory tej ścieżki i panel obok Linii ----
  const sektoryNauki = useLiveQuery(
    () => db.nauka.where('pathId').equals(pathId).toArray(),
    [pathId],
  )
  const [zaznaczoneWLinii, setZaznaczoneWLinii] = useState<string[]>([])
  /** Sektor otwarty w trybie mapowania (okno na cały ekran). */
  const [mapowanySektor, setMapowanySektor] = useState<string | null>(null)
  const [sektorNauki, setSektorNauki] = useState<string | null>(null)
  /** Sektor, do którego wybiera się kafelki klikaniem w Linii. */
  const [wybieranySektor, setWybieranySektor] = useState<string | null>(null)
  useEffect(() => {
    if (mode !== 'nauka') setWybieranySektor(null)
  }, [mode])
  // Nauka stoi tam, gdzie zwykle PDF — wchodząc w nią, chowamy panel PDF
  const pdfRef = useRef({ pdfWidoczny, onPrzelaczPdf })
  pdfRef.current = { pdfWidoczny, onPrzelaczPdf }
  useEffect(() => {
    if (mode === 'nauka' && pdfRef.current.pdfWidoczny) pdfRef.current.onPrzelaczPdf?.()
  }, [mode])
  const pokazMapeSektora = (id: string) => {
    setSektorNauki(id)
    setMode('nauka')
    setMapowanySektor(id)
  }
  useEffect(() => {
    localStorage.setItem('ui.pathMode', mode)
  }, [mode])
  // znacznik dla reguł drukowania (drukujemy tylko treść skryptu)
  useEffect(() => {
    document.body.classList.toggle('script-mode', mode === 'script')
    return () => document.body.classList.remove('script-mode')
  }, [mode])

  // tytuł karty = nazwa ścieżki w widoku skryptu (ładna nazwa pliku PDF)
  useEffect(() => {
    if (mode !== 'script') return
    document.title = `${name || 'Skrypt'} — Kompendium`
    return () => {
      document.title = 'Kompendium'
    }
  }, [mode, name])

  /** Cofanie (Ctrl+Z / Ctrl+Shift+Z, Ctrl+Y) — wspólne dla całego programu
   *  (cofanie.ts). Linia trzyma kafelki i strzałki u siebie w pamięci, więc
   *  sama robi zdjęcia swoich stanów i dokłada je do wspólnej historii; zmiany
   *  w bazie z tego samego działania (sektor, lista zadań, usunięty kafelek)
   *  są tym samym krokiem.
   *
   *  Zdjęcia robimy z opóźnieniem, żeby całe zdanie było jednym krokiem, a
   *  nie trzydziestoma. */
  const stanRef = useRef<{ nodes: Node[]; edges: Edge[] } | null>(null)
  /** Ustawione, gdy zmiana pochodzi z cofania — wtedy nie zapisujemy jej. */
  const cofamyRef = useRef(false)
  const zdjecieRef = useRef<number | undefined>(undefined)
  /** Kiedy zaczęła się bieżąca seria zmian (do niej należy zdjęcie). */
  const odRef = useRef<number | null>(null)
  useEffect(() => {
    if (!loadedRef.current) return
    if (cofamyRef.current) {
      cofamyRef.current = false
      stanRef.current = { nodes: rfNodes, edges: rfEdges }
      return
    }
    if (!stanRef.current) {
      stanRef.current = { nodes: rfNodes, edges: rfEdges }
      return
    }
    if (odRef.current === null) odRef.current = Date.now()
    const koniec = Date.now()
    window.clearTimeout(zdjecieRef.current)
    zdjecieRef.current = window.setTimeout(() => {
      const przed = stanRef.current
      const od = odRef.current ?? Date.now()
      odRef.current = null
      if (!przed || (przed.nodes === rfNodes && przed.edges === rfEdges)) return
      const po = { nodes: rfNodes, edges: rfEdges }
      stanRef.current = po
      // samo zaznaczenie czy pomiar kafelka to nie zmiana ścieżki — taki
      // „krok" Ctrl+Z cofałby niewidocznie i wyglądało, że cofanie nie działa
      if (tozsamaSciezka(przed, po)) return
      dopiszPlotno({ pathId, przed, po, doBazy: plotnoDoBazy(pathId) }, od, koniec)
    }, 400)
    return () => window.clearTimeout(zdjecieRef.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rfNodes, rfEdges])

  useEffect(
    () =>
      zglosPlotno(pathId, (s) => {
        window.clearTimeout(zdjecieRef.current)
        odRef.current = null
        cofamyRef.current = true
        stanRef.current = s as { nodes: Node[]; edges: Edge[] }
        setRfNodes(s.nodes as Node[])
        setRfEdges(s.edges as Edge[])
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pathId],
  )

  // Escape zamyka okno notatki i menu kontekstowe
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setEditingNote(null)
      setCtxMenu(null)
      setNodeMenu(null)
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])

  // wczytaj ścieżkę
  useEffect(() => {
    loadedRef.current = false
    stanRef.current = null
    ;(async () => {
      const p = await db.paths.get(pathId)
      if (!p) return
      setName(p.name)
      setRfNodes(p.nodes.map(toRfNode))
      setRfEdges(p.edges.map(toRfEdge))
      loadedRef.current = true
    })()
  }, [pathId])

  /** Wszystko, co to płótno kiedykolwiek miało u siebie. Dzięki temu kafelek
   *  usunięty przed autozapisem nie wraca zza grobu, a naprawdę nowy — wraca
   *  do gry (patrz niżej). */
  const kiedysZnaneRef = useRef<Set<string>>(new Set())
  for (const n of rfNodes) kiedysZnaneRef.current.add(n.id)

  // Kafelek może dojść z zewnątrz: upuszczeniem na ścieżkę w liście po lewej.
  // Płótno trzyma swój stan w pamięci, więc bez tego taki kafelek przepadałby
  // przy najbliższym autozapisie — nadpisywalibyśmy bazę tym, co mamy u siebie.
  const zBazy = useLiveQuery(() => db.paths.get(pathId), [pathId])
  useEffect(() => {
    if (!loadedRef.current || !zBazy) return
    const nowe = zBazy.nodes.filter((n) => !kiedysZnaneRef.current.has(n.id))
    if (!nowe.length) return
    const noweId = new Set(nowe.map((n) => n.id))
    setRfNodes((ns) => [...ns, ...nowe.map(toRfNode)])
    setRfEdges((es) => {
      const znane = new Set(es.map((e) => e.id))
      const doda = zBazy.edges.filter(
        (e) => !znane.has(e.id) && (noweId.has(e.from) || noweId.has(e.to)),
      )
      if (!doda.length) return es
      // Kafelek wstawiony POMIĘDZY rozcina dawną strzałkę a→b. Płótno wciąż ją
      // ma u siebie, więc bez tego kafelek stałby w dwóch miejscach naraz.
      const mostki = new Set<string>()
      for (const id of noweId) {
        const przed = zBazy.edges.find((e) => e.to === id)?.from
        const po = zBazy.edges.find((e) => e.from === id)?.to
        if (przed && po) mostki.add(`${przed}→${po}`)
      }
      return [...es.filter((e) => !mostki.has(`${e.source}→${e.target}`)), ...doda.map(toRfEdge)]
    })
  }, [zBazy])

  // Kafelek usunięty gdzie indziej znika też z otwartej ścieżki — inaczej
  // zostawała po nim pusta łuska, a autozapis wpisywał ją z powrotem do bazy.
  // Brak sprawdzamy jeszcze raz w samej bazie: lista, która dopiero się
  // wczytuje, nie może opróżnić ścieżki.
  useEffect(() => {
    if (!loadedRef.current || !pojeciaZBazy) return
    const sa = new Set(pojeciaZBazy.map((c) => c.id))
    const bezKafelka = (n: Node) => {
      const k = klockiSegmentu(n)
      return k.length > 0 && k.every((c) => !sa.has(c))
    }
    const podejrzane = rfNodes.filter(bezKafelka)
    if (!podejrzane.length) return
    void (async () => {
      const ids = [...new Set(podejrzane.flatMap((n) => klockiSegmentu(n)))]
      const naPewno = new Set((await db.concepts.bulkGet(ids)).filter(Boolean).map((c) => c!.id))
      for (const n of podejrzane) {
        if (klockiSegmentu(n).every((c) => !naPewno.has(c))) zszyjBez(n.id)
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pojeciaZBazy])

  // autozapis
  useEffect(() => {
    if (!loadedRef.current) return
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      updatePath(pathId, {
        nodes: rfNodes.map(fromRfNode),
        edges: rfEdges.map(fromRfEdge),
      })
    }, 500)
  }, [rfNodes, rfEdges, pathId])

  /** Zestaw akcji dla kafelków. MUSI mieć stałą tożsamość — inaczej każdy
   *  render mapy (a przy przeciąganiu jest ich kilkadziesiąt na sekundę)
   *  przerysowuje wszystkie kafelki, bo to wartość kontekstu. Stan czytamy
   *  przez referencje, żeby nie trzeba go było wpisywać w zależności. */
  const edgesRef = useRef(rfEdges)
  edgesRef.current = rfEdges

  const api: CanvasApi = useMemo(() => ({
    updateData: (id, patch) =>
      setRfNodes((ns) =>
        ns.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...patch } } : n)),
      ),
    edgeOrderInfo: (edgeId, source) => {
      const sibs = siblingsSorted(source, edgesRef.current, nodesRef.current)
      return { index: sibs.findIndex((e) => e.id === edgeId) + 1, count: sibs.length }
    },
    cycleEdgePriority: (edgeId) =>
      setRfEdges((es) => {
        const edge = es.find((e) => e.id === edgeId)
        if (!edge) return es
        const sibs = siblingsSorted(edge.source, es, nodesRef.current)
        const idx = sibs.findIndex((e) => e.id === edgeId)
        const reordered = [...sibs]
        reordered.splice(idx, 1)
        if (idx < sibs.length - 1) {
          reordered.splice(idx + 1, 0, edge) // n → n+1 (o pozycję później)
        } else {
          reordered.unshift(edge) // z ostatniej pozycji wraca na początek
        }
        const prio = new Map(reordered.map((e, i) => [e.id, i + 1]))
        return es.map((e) =>
          prio.has(e.id)
            ? { ...e, data: { ...e.data, priority: prio.get(e.id) } }
            : e,
        )
      }),
    unfuse: async (id) => {
      const f = nodesRef.current.find((n) => n.id === id)
      if (!f) return
      // Złożony tekst to praca użytkownika — przy rozdzieleniu NIE ginie:
      // zostaje w ścieżce jako notatka. Kasować go wolno tylko ręcznie.
      const zlozony = typeof f.data.content === 'string' ? f.data.content.trim() : ''
      if (zlozony) {
        const ok = await dlgRef.current.confirm({
          title: `Rozdzielić „${(f.data.name as string) || 'złożony kafelek'}"?`,
          message:
            'Wrócą osobne kafelki z biblioteki, a złożony tekst zostanie w ścieżce ' +
            'jako notatka — nic nie przepada. Same kafelki są nietknięte.',
          confirmLabel: 'Rozdziel',
        })
        if (!ok) return
      }
      const parts = (f.data.parts as FusionPart[]) ?? []
      const blocks: Node[] = parts.map((p, i) => ({
        id: crypto.randomUUID(),
        type: 'block',
        position: { x: f.position.x + i * 30, y: f.position.y + i * 220 },
        // uwolniony kafelek zabiera ze sobą tekst, który napisano mu w grupie
        data: {
          conceptId: p.conceptId,
          versionId: p.versionId,
          subpageId: p.subpageId ?? null,
          wlasneTresci: p.wlasneTresci,
        },
      }))
      const notatka: Node[] = zlozony
        ? [
            {
              id: crypto.randomUUID(),
              type: 'text',
              position: { x: f.position.x - 40, y: f.position.y - 40 },
              data: { text: zlozony },
            },
          ]
        : []
      setRfNodes((ns) => [...ns.filter((n) => n.id !== id), ...notatka, ...blocks])
      // Łańcuch trzeba zszyć: poprzednik → notatka → uwolnione po kolei →
      // następnik. Notatka ze złożonym tekstem wchodzi w ciąg, a nie zostaje
      // luzem obok — inaczej wyglądałaby na zgubioną.
      setRfEdges((es) => {
        const przed = es.filter((e) => e.target === id).map((e) => e.source)
        const po = es.filter((e) => e.source === id).map((e) => e.target)
        const rest = es.filter((e) => e.source !== id && e.target !== id)
        const ciag = [...notatka, ...blocks]
        const dodane: Edge[] = []
        for (const p of przed) dodane.push(mkEdge(p, ciag[0].id))
        for (let i = 0; i < ciag.length - 1; i++) {
          dodane.push(mkEdge(ciag[i].id, ciag[i + 1].id))
        }
        for (const n of po) dodane.push(mkEdge(ciag[ciag.length - 1].id, n))
        return [...rest, ...dodane]
      })
    },
    renameFusion: (id) => setKomponowany(id),
    addFusionPart: (id) => setFusionTarget(id),
    setPartVersion: (id, index, versionId) =>
      setRfNodes((ns) =>
        ns.map((n) => {
          if (n.id !== id) return n
          const parts = [
            ...((n.data.parts as { conceptId: string; versionId: string | null }[]) ?? []),
          ]
          parts[index] = { ...parts[index], versionId }
          return { ...n, data: { ...n.data, parts } }
        }),
      ),
    removeFusionPart: (id, index) =>
      setRfNodes((ns) =>
        ns.map((n) => {
          if (n.id !== id) return n
          const parts = [
            ...((n.data.parts as { conceptId: string; versionId: string | null }[]) ?? []),
          ]
          parts.splice(index, 1)
          return { ...n, data: { ...n.data, parts } }
        }),
      ),
    openConcept: onOpenConcept,
  }), [onOpenConcept])

  /** Części kafelka albo grupy — do składania grup z jednego i drugiego. */
  /** Składniki kafelka przed scaleniem. Kafelek wnosi ze sobą WSZYSTKO, co
   *  ma własnego — wybraną stronę i tekst napisany w ścieżce. Bez tego
   *  scalenie po cichu zjadałoby to, co użytkownik zdążył napisać. */
  const partsOf = (n: Node): FusionPart[] =>
    n.type === 'fusion'
      ? ((n.data.parts as FusionPart[]) ?? [])
      : n.type === 'block'
        ? [
            {
              conceptId: n.data.conceptId as string,
              versionId: (n.data.versionId as string | null) ?? null,
              subpageId: (n.data.subpageId as string | null) ?? null,
              wlasneTresci: n.data.wlasneTresci as WlasneTresci | undefined,
            },
          ]
        : []

  /** Scala wskazane kafelki (kafelki i istniejące grupy) w jedną grupę,
   *  zachowując podaną kolejność. Kafelki w bazie zostają nietknięte. */
  const groupNodes = async (orderedIds: string[]) => {
    const chosen = orderedIds
      .map((id) => rfNodes.find((n) => n.id === id))
      .filter((n): n is Node => !!n && (n.type === 'block' || n.type === 'fusion'))
    if (chosen.length < 2) return

    // Nazwy nie pytamy osobnym okienkiem — nadaje się ją na ekranie
    // komponowania, tam gdzie i tak trzeba zdecydować, co w kafelku wyląduje.
    const existing = chosen.find((n) => n.type === 'fusion')
    const name = existing ? (existing.data.name as string) : ''

    const parts: FusionPart[] = []
    for (const n of chosen) {
      for (const p of partsOf(n)) {
        if (!parts.some((x) => x.conceptId === p.conceptId)) parts.push(p)
      }
    }

    // typ całości: z grupy, a przy nowej — gdy wszystkie kafelki są jednakowe
    const partTypes = parts.map(
      (p) => allConcepts.find((c) => c.id === p.conceptId)?.type,
    )
    const commonType =
      partTypes.length > 0 && partTypes.every((t) => t && t === partTypes[0])
        ? partTypes[0]
        : undefined
    const type = existing ? (existing.data.type as BlockType | undefined) : commonType

    const gid = existing?.id ?? crypto.randomUUID()
    const position = existing?.position ?? {
      x: chosen.reduce((s, n) => s + n.position.x, 0) / chosen.length,
      y: chosen.reduce((s, n) => s + n.position.y, 0) / chosen.length,
    }
    const gone = new Set(chosen.map((n) => n.id))
    const group: Node = {
      id: gid,
      type: 'fusion',
      position,
      data: {
        name,
        type,
        parts,
        // NOWE scalenie zaczyna się od PUSTEGO kafelka: to na ekranie
        // komponowania wybiera się, co w nim wyląduje. (Brak pola znaczy
        // co innego — „blok sprzed przebudowy", który pokazuje sklejkę
        // materiałów; dlatego pusty tekst zapisujemy wprost.)
        //
        // Dołączanie do istniejącego bloku niczego nie nadpisuje.
        ...(existing
          ? {
              content: existing.data.content,
              strony: existing.data.strony,
              zrodla: existing.data.zrodla,
            }
          : { content: '' }),
      },
    }

    // Miejsce grupy w łańcuchu: tam, gdzie stał najwcześniejszy z jej członków.
    // Potrzebne, bo scalać wolno kafelki NIE po kolei — a wtedy zwykłe
    // przepięcie strzałek na grupę robi z sąsiada pętlę (G → Gamma → G)
    // i cały dalszy ciąg ścieżki wypada z porządku.
    const kolejnosc = topoOrder(rfNodes.map(fromRfNode), rfEdges.map(fromRfEdge))
    const miejsce = new Map(kolejnosc.map((n, i) => [n.id, i]))
    const gPos = Math.min(...chosen.map((n) => miejsce.get(n.id) ?? 0))

    setRfNodes((ns) => [...ns.filter((n) => !gone.has(n.id)), group])
    // scalenie to początek komponowania, a nie jego koniec
    setKomponowany(gid)
    setRfEdges((es) => {
      const rewired = es
        .map((e) => ({
          ...e,
          source: gone.has(e.source) ? gid : e.source,
          target: gone.has(e.target) ? gid : e.target,
        }))
        .filter((e) => e.source !== e.target)
        // strzałki wstecz — to one robiły pętlę; kafelek, który był pomiędzy
        // scalanymi, po prostu ląduje za grupą
        .filter((e) => {
          if (e.target === gid) return (miejsce.get(e.source) ?? 0) < gPos
          if (e.source === gid) return (miejsce.get(e.target) ?? 0) > gPos
          return true
        })
      const seen = new Set<string>()
      const bezPowtorek = rewired.filter((e) => {
        const k = `${e.source}->${e.target}`
        if (seen.has(k)) return false
        seen.add(k)
        return true
      })

      // Kafelek, który stracił wszystko, co go poprzedzało, doczepiamy z
      // powrotem — inaczej wyglądałby na zgubiony.
      const zostali = kolejnosc.filter((n) => !gone.has(n.id))
      const maWejscie = new Set(bezPowtorek.map((e) => e.target))
      const mialWejscie = new Set(es.map((e) => e.target))
      const dodatkowe: Edge[] = []
      let poprzedni: string = gPos === 0 ? gid : (zostali[0]?.id ?? gid)
      for (const n of [...zostali.slice(gPos === 0 ? 0 : 1)]) {
        if (mialWejscie.has(n.id) && !maWejscie.has(n.id) && n.id !== poprzedni) {
          dodatkowe.push(mkEdge(poprzedni, n.id))
          maWejscie.add(n.id)
        }
        poprzedni = n.id
      }
      return [...bezPowtorek, ...dodatkowe]
    })
  }

  /** Mapa: scal zaznaczone kafelki (kolejność wg położenia). */
  const handleFuse = () => {
    const sel = rfNodes
      .filter((n) => selected.includes(n.id) && (n.type === 'block' || n.type === 'fusion'))
      .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)
    groupNodes(sel.map((n) => n.id))
  }

  const addTextAt = (fx: number, fy: number) => {
    setRfNodes((ns) => [
      ...ns,
      { id: crypto.randomUUID(), type: 'text', position: { x: fx, y: fy }, data: { text: '' } },
    ])
  }

  /** Kafelek należący do ścieżki (przykład, zadanie…). Rodzi się tutaj, tutaj
   *  mieszka i nie pokazuje się w bibliotece — ścieżka jest jego folderem. */
  const nowyTutejszy = async (typeId: string) => {
    const conceptId = await createConcept(typeId, pathId)
    await updateConcept(conceptId, { name: typy.label(typeId) })
    return conceptId
  }

  const addExampleAt = async (fx: number, fy: number, typeId: string) => {
    const conceptId = await nowyTutejszy(typeId)
    setRfNodes((ns) => [
      ...ns,
      {
        id: crypto.randomUUID(),
        type: 'block',
        position: { x: fx, y: fy },
        data: { conceptId, versionId: null },
      },
    ])
  }

  const handleAddText = () => {
    const rect = wrapRef.current?.getBoundingClientRect()
    const pos = screenToFlowPosition({
      x: (rect?.left ?? 0) + (rect?.width ?? 600) / 2,
      y: (rect?.top ?? 0) + (rect?.height ?? 400) / 2,
    })
    addTextAt(pos.x, pos.y)
  }

  /** Rozdział na mapie — nazwa od razu w oknie pytania (jak przy folderach). */
  const addHeadingAt = async (fx: number, fy: number, level: PoziomRozdzialu = 1) => {
    const text = await dlg.prompt({ title: `Nazwa ${NAZWA_CZEGO[level - 1]}`, confirmLabel: 'Dodaj' })
    if (!text) return
    setRfNodes((ns) => [
      ...ns,
      {
        id: crypto.randomUUID(),
        type: 'heading',
        position: { x: fx, y: fy },
        data: { text: text.trim(), level },
      },
    ])
  }

  const handleAddHeading = (level: PoziomRozdzialu = 1) => {
    const rect = wrapRef.current?.getBoundingClientRect()
    const pos = screenToFlowPosition({
      x: (rect?.left ?? 0) + (rect?.width ?? 600) / 2,
      y: (rect?.top ?? 0) + (rect?.height ?? 400) / 2,
    })
    addHeadingAt(pos.x, pos.y, level)
  }

  const addCommentAt = (fx: number, fy: number) => {
    setRfNodes((ns) => [
      ...ns,
      {
        id: crypto.randomUUID(),
        type: 'comment',
        position: { x: fx, y: fy },
        data: { text: '' },
      },
    ])
  }

  /** Kafelki należące do tej ścieżki — przykłady zrobione w jej środku.
   *  Nie ma ich w bibliotece po lewej, więc ścieżka jest ich jedynym domem. */
  const wlasneKlockiRef = useRef<Set<string>>(new Set())
  wlasneKlockiRef.current = new Set(
    allConcepts.filter((c) => c.pathId === pathId).map((c) => c.id),
  )

  /** Kafelki, których dotyka segment (fuzja ma po jednym na składnik). */
  const klockiSegmentu = (n: Node | undefined): string[] => {
    if (!n) return []
    const lista: string[] = []
    if (typeof n.data.conceptId === 'string') lista.push(n.data.conceptId)
    for (const p of (n.data.parts as FusionPart[] | undefined) ?? []) lista.push(p.conceptId)
    return lista
  }

  /** Kafelek mieszkający w tej ścieżce, który z niej wychodzi. Stoi jeszcze
   *  w innej ścieżce — przeprowadza się tam. Nie stoi nigdzie — pytamy, czy
   *  usunąć go na dobre; kto nie chce, ten dostaje go z powrotem w liście. */
  const wypuscZeSciezki = useCallback((usuwane: string[]) => {
    const zostaja = new Set(
      nodesRef.current
        .filter((n) => !usuwane.includes(n.id))
        .flatMap((n) => klockiSegmentu(n)),
    )
    const doBiblioteki = new Set(
      usuwane
        .flatMap((id) => klockiSegmentu(nodesRef.current.find((n) => n.id === id)))
        .filter((c) => wlasneKlockiRef.current.has(c) && !zostaja.has(c)),
    )
    if (!doBiblioteki.size) return
    void (async () => {
      const bezDomu: string[] = []
      for (const c of doBiblioteki) {
        const inne = (await pathsWithConcept(c)).filter((p) => p.id !== pathId)
        if (inne.length) await keepConceptInPath(inne[0].id, c)
        else bezDomu.push(c)
      }
      if (!bezDomu.length) return
      const nazwy = (await db.concepts.bulkGet(bezDomu)).map((k) => `„${k?.name ?? '?'}"`)
      const ok = await dlgRef.current.confirm({
        title:
          bezDomu.length === 1
            ? `Usunąć kafelek ${nazwy[0]} na dobre?`
            : `Usunąć na dobre ${odmien(bezDomu.length, 'kafelek', 'kafelki', 'kafelków')}?`,
        message:
          (bezDomu.length > 1 ? `${nazwy.join(', ')}. ` : '') +
          'Mieszkały tylko w tej ścieżce i nie ma ich w żadnej innej. Usunięte znikną razem z wersjami i stronami. ' +
          'Jeśli chcesz je zachować, trafią do listy po lewej.',
        confirmLabel: 'Usuń na dobre',
        cancelLabel: 'Zachowaj w liście',
        danger: true,
      })
      for (const c of bezDomu) {
        if (ok) await deleteConcept(c)
        else await releaseConceptToLibrary(c)
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathId])

  /** Usuwa kafelek ze ścieżki (kafelek zostaje w bazie) wraz z jego strzałkami. */
  const removeNode = (id: string) => {
    wypuscZeSciezki([id])
    setRfNodes((ns) => ns.filter((n) => n.id !== id))
    setRfEdges((es) => es.filter((e) => e.source !== id && e.target !== id))
  }

  // -------------------------------------------------------------------------
  // Operacje łańcuchowe trybu liniowego
  // -------------------------------------------------------------------------

  const mkEdge = (source: string, target: string): Edge => ({
    id: crypto.randomUUID(),
    source,
    target,
    type: 'ordered',
    markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18 },
  })

  /** Zmierzona wysokość kafelka (React Flow podaje ją po narysowaniu). */
  const heightOf = (n: Node | undefined) => n?.measured?.height ?? 180

  /** Pozycja na mapie dla segmentu wstawianego między sąsiadów — pod spodem
   *  poprzednika, z zapasem na jego rzeczywistą wysokość. */
  const positionBetween = (afterId: string | null, beforeId: string | null) => {
    const nodeOf = (id: string | null) =>
      id ? rfNodes.find((n) => n.id === id) : undefined
    const a = nodeOf(afterId)
    const b = nodeOf(beforeId)
    if (a && b) {
      return { x: a.position.x, y: (a.position.y + b.position.y) / 2 }
    }
    if (a) return { x: a.position.x, y: a.position.y + heightOf(a) + 60 }
    if (b) return { x: b.position.x, y: b.position.y - heightOf(b) - 60 }
    return { x: 120, y: 80 }
  }

  /** Przesuwa pozycję w dół, dopóki nachodzi na istniejący kafelek —
   *  nowe kafelki nie lądują wtedy jeden na drugim. */
  const freeSpot = (x: number, y: number) => {
    const collides = (px: number, py: number) =>
      rfNodes.some((n) => {
        const w = n.measured?.width ?? 300
        const h = heightOf(n)
        return (
          px < n.position.x + w + 24 &&
          px + 300 + 24 > n.position.x &&
          py < n.position.y + h + 24 &&
          py + 160 + 24 > n.position.y
        )
      })
    let py = y
    for (let i = 0; i < 40 && collides(x, py); i++) py += 60
    return { x, y: py }
  }

  /** Układa wszystkie kafelki w jedną kolumnę w kolejności skryptu,
   *  z odstępami wg ich rzeczywistej wysokości. Komentarze idą na margines. */
  const autoArrange = () => {
    const ordered = topoOrder(rfNodes.map(fromRfNode), rfEdges.map(fromRfEdge))
    const byId = new Map(rfNodes.map((n) => [n.id, n]))
    const next = new Map<string, { x: number; y: number }>()
    let y = 40
    for (const o of ordered) {
      const n = byId.get(o.id)
      if (!n) continue
      if (n.type === 'comment') {
        // notatka boczna obok bieżącego miejsca w kolumnie
        next.set(n.id, { x: 560, y })
        continue
      }
      next.set(n.id, { x: 80, y })
      y += heightOf(n) + 50
    }
    setRfNodes((ns) => ns.map((n) => (next.has(n.id) ? { ...n, position: next.get(n.id)! } : n)))
    window.setTimeout(() => fitView({ maxZoom: 1, padding: 0.15, duration: 300 }), 60)
  }

  /** Wstawia węzeł w łańcuch: after → nowy → before (rozcina strzałkę after→before). */
  const chainInsert = (node: Node, afterId: string | null, beforeId: string | null) => {
    setRfNodes((ns) => [...ns, node])
    setRfEdges((es) => {
      let rest = es
      if (afterId && beforeId) {
        rest = rest.filter((e) => !(e.source === afterId && e.target === beforeId))
      }
      const add: Edge[] = []
      if (afterId) add.push(mkEdge(afterId, node.id))
      if (beforeId) add.push(mkEdge(node.id, beforeId))
      return [...rest, ...add]
    })
  }

  /** Wklejone kafelki: kopie zamieszkują w tej ścieżce i stają za
   *  zaznaczonym miejscem w Linii (bez niego — na końcu). */
  const miejsceWklejenia = useRef<(() => string | null) | null>(null)
  const wklejRef = useRef<(ids: string[]) => Promise<void>>(async () => {})
  wklejRef.current = async (ids) => {
    const nowe = await wklejKopie(ids, { folderId: null, pathId })
    const chain = topoOrder(rfNodes.map(fromRfNode), rfEdges.map(fromRfEdge))
    let afterId = miejsceWklejenia.current?.() ?? chain[chain.length - 1]?.id ?? null
    const i = chain.findIndex((n) => n.id === afterId)
    const beforeId = i >= 0 ? (chain[i + 1]?.id ?? null) : null
    for (const conceptId of nowe) {
      const id = crypto.randomUUID()
      chainInsert(
        {
          id,
          type: 'block',
          position: positionBetween(afterId, beforeId),
          data: { conceptId, versionId: null },
        },
        afterId,
        beforeId,
      )
      afterId = id
    }
  }
  useEffect(() => {
    const wklej = (e: Event) => void wklejRef.current((e as CustomEvent<string[]>).detail)
    window.addEventListener(WKLEJ_DO_SCIEZKI, wklej)
    return () => window.removeEventListener(WKLEJ_DO_SCIEZKI, wklej)
  }, [])

  /** Usuwa segment i zszywa łańcuch (poprzednik → następnik). */
  const removeSegmentHeal = (id: string) => {
    wypuscZeSciezki([id])
    zszyjBez(id)
  }

  /** Wyjmuje segment z łańcucha i łączy jego sąsiadów. */
  const zszyjBez = (id: string) => {
    setRfEdges((es) => {
      const inc = es.filter((e) => e.target === id).map((e) => e.source)
      const outs = es.filter((e) => e.source === id).map((e) => e.target)
      let rest = es.filter((e) => e.source !== id && e.target !== id)
      if (
        inc.length === 1 &&
        outs.length === 1 &&
        inc[0] !== outs[0] &&
        !rest.some((e) => e.source === inc[0] && e.target === outs[0])
      ) {
        rest = [...rest, mkEdge(inc[0], outs[0])]
      }
      return rest
    })
    setRfNodes((ns) => ns.filter((n) => n.id !== id))
  }

  /** Przenosi istniejący segment w inne miejsce łańcucha. */
  const moveSegment = (segId: string, afterId: string | null, beforeId: string | null) => {
    if (segId === afterId || segId === beforeId) return
    if (!rfNodes.some((n) => n.id === segId)) return
    const pos = positionBetween(afterId, beforeId)
    setRfEdges((es) => {
      const inc = es.filter((e) => e.target === segId).map((e) => e.source)
      const outs = es.filter((e) => e.source === segId).map((e) => e.target)
      let rest = es.filter((e) => e.source !== segId && e.target !== segId)
      if (
        inc.length === 1 &&
        outs.length === 1 &&
        inc[0] !== outs[0] &&
        !rest.some((e) => e.source === inc[0] && e.target === outs[0])
      ) {
        rest = [...rest, mkEdge(inc[0], outs[0])]
      }
      if (afterId && beforeId) {
        rest = rest.filter((e) => !(e.source === afterId && e.target === beforeId))
      }
      const add: Edge[] = []
      if (afterId) add.push(mkEdge(afterId, segId))
      if (beforeId) add.push(mkEdge(segId, beforeId))
      return [...rest, ...add]
    })
    setRfNodes((ns) => ns.map((n) => (n.id === segId ? { ...n, position: pos } : n)))
  }

  /** Tekst pisany w ścieżce ląduje w WĘŹLE ŚCIEŻKI, nie w kafelku.
   *
   *  Zmieniamy przez funkcję, a nie przez gotowy obiekt: przy szybkim pisaniu
   *  i przełączaniu wersji zapis zbudowany z danych sprzed chwili potrafiłby
   *  zgubić wcześniejszy wpis dla innej wersji. Do bazy trafia to zwykłym
   *  autozapisem układu ścieżki. */
  /** Odłożony zapis — jeden na kafelek i wersję.
   *
   *  Bez tego każde naciśnięcie klawisza zmienia węzły ścieżki, a to znaczy
   *  przeliczenie kolejności całej ścieżki i zbudowanie wszystkich ramek od
   *  nowa. Pole tekstowe i tak trzyma to, co piszesz, więc nikt nie zauważa,
   *  że ścieżka dowiaduje się o tym ułamek sekundy później. */
  const odlozoneRef = useRef(new Map<string, { t: number; akcja: () => void }>())
  const odloz = useCallback((klucz: string, akcja: () => void) => {
    const stary = odlozoneRef.current.get(klucz)
    if (stary) window.clearTimeout(stary.t)
    const t = window.setTimeout(() => {
      odlozoneRef.current.delete(klucz)
      akcja()
    }, 350)
    odlozoneRef.current.set(klucz, { t, akcja })
  }, [])
  useEffect(() => {
    const mapa = odlozoneRef.current
    // zamknięcie ścieżki nie może zjeść ostatniego zdania
    return () => {
      for (const { t, akcja } of mapa.values()) {
        window.clearTimeout(t)
        akcja()
      }
      mapa.clear()
    }
  }, [])

  const zapiszWlasna = useCallback(
    (nodeId: string, klucz: string, md: string) => {
      odloz(`${nodeId}|${klucz}`, () =>
        setRfNodes((ns) =>
          ns.map((n) =>
            n.id === nodeId
              ? {
                  ...n,
                  data: {
                    ...n.data,
                    wlasneTresci: {
                      ...((n.data.wlasneTresci as WlasneTresci | undefined) ?? {}),
                      [klucz]: md,
                    },
                  },
                }
              : n,
          ),
        ),
      )
    },
    [odloz],
  )

  /** Rozstrzyga, dokąd idzie pisanie w kafelku.
   *
   *  Zwykły kafelek: do ścieżki (biblioteka jest nietykalna — patrz zasada
   *  „ścieżka nie rusza kafelka"). Przykład należący do TEJ ścieżki: prosto do
   *  kafelka, bo nie ma go nigdzie indziej — tekst zapisany „obok" zostawiłby
   *  pusty kafelek, który po wyjęciu do biblioteki byłby czystą kartką. */
  const zapiszTresc = (
    nodeId: string,
    versionId: string,
    subpageId: string | null,
    md: string,
  ) => {
    const n = nodesRef.current.find((x) => x.id === nodeId)
    const cid = typeof n?.data.conceptId === 'string' ? n.data.conceptId : null
    if (cid && wlasneKlockiRef.current.has(cid)) {
      odloz(`${nodeId}|kafelek|${versionId}|${subpageId ?? ''}`, () => {
        if (subpageId) updateSubpage(subpageId, { content: md })
        else updateVersion(versionId, { content: md })
      })
      return
    }
    zapiszWlasna(nodeId, kluczWlasnej(versionId, subpageId), md)
  }

  /** „Trzymaj tylko tutaj": kafelek wchodzi do folderu ścieżki i od teraz ma
   *  jeden tekst. Najpierw dopisujemy to, co czeka na zapis — świeżo wpisane
   *  słowa też biorą udział w wyborze tekstu. */
  const trzymajTutaj = async (conceptId: string) => {
    for (const { t, akcja } of odlozoneRef.current.values()) {
      window.clearTimeout(t)
      akcja()
    }
    odlozoneRef.current.clear()
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    await wlozDoFolderuSciezki(pathId, conceptId, dlgRef.current.confirm, {
      naKoniec: false,
      nodes: nodesRef.current.map(fromRfNode),
    })
  }

  // Kafelki, które trafiły do folderu ścieżki, zanim obowiązywał jeden tekst,
  // mogą mieć jeszcze własną kopię. Raz po otwarciu porządkujemy je tym samym
  // pytaniem co przy wkładaniu (jeśli teksty są takie same — bez pytania).
  const uporzadkowaneRef = useRef(false)
  useEffect(() => {
    if (uporzadkowaneRef.current || !loadedRef.current || !pojeciaZBazy || !rfNodes.length) return
    uporzadkowaneRef.current = true
    const wezly = rfNodes.map(fromRfNode)
    const doUporzadkowania = [
      ...new Set(
        wezly
          .filter(
            (n) =>
              n.kind === 'block' &&
              ((n.wlasneTresci && Object.keys(n.wlasneTresci).length) || n.nazwa !== undefined),
          )
          .map((n) => (n.kind === 'block' ? n.conceptId : ''))
          .filter((c) => pojeciaZBazy.some((k) => k.id === c && k.pathId === pathId)),
      ),
    ]
    void (async () => {
      for (const c of doUporzadkowania) {
        await wlozDoFolderuSciezki(pathId, c, dlgRef.current.confirm, { naKoniec: false, nodes: wezly })
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pojeciaZBazy, rfNodes.length])

  // tekst kafelka w folderze ścieżki jest jeden — własna kopia ścieżki znika
  useEffect(() => {
    const zapomnij = (e: Event) => {
      const { pathId: p, conceptId } = (e as CustomEvent<{ pathId: string; conceptId: string }>).detail
      if (p !== pathId) return
      setRfNodes((ns) =>
        ns.map((n) =>
          n.data.conceptId === conceptId && (n.data.wlasneTresci || n.data.nazwa)
            ? { ...n, data: { ...n.data, wlasneTresci: undefined, nazwa: undefined } }
            : n,
        ),
      )
    }
    window.addEventListener(ZAPOMNIJ_WLASNE, zapomnij)
    return () => window.removeEventListener(ZAPOMNIJ_WLASNE, zapomnij)
  }, [pathId])

  /** Zapis treści ZŁOŻONEGO kafelka: strona główna albo jedna z jego stron.
   *
   *  Pierwszy zapis utrwala tekst w węźle. Do tej chwili blok pokazywał
   *  sklejkę z materiałów i w danych nie zmieniało się nic — dzięki temu
   *  ścieżki sprzed przebudowy wyglądają tak samo, dopóki się ich nie tknie. */
  const zapiszTrescBloku = useCallback(
    (nodeId: string, md: string, stronaId: string | null) => {
      odloz(nodeId + '|blok|' + (stronaId ?? 'tresc'), () =>
        setRfNodes((ns) =>
          ns.map((n) => {
            if (n.id !== nodeId) return n
            if (!stronaId) return { ...n, data: { ...n.data, content: md } }
            const strony = [...((n.data.strony as StronaBloku[]) ?? [])]
            const i = strony.findIndex((x) => x.id === stronaId)
            if (i < 0) return n
            strony[i] = { ...strony[i], content: md }
            return { ...n, data: { ...n.data, strony } }
          }),
        ),
      )
    },
    [odloz],
  )

  /** Porzucenie własnego tekstu kafelka. Kasuje coś, co użytkownik napisał,
   *  więc pyta — i mówi wprost, co się pojawi w zamian. */
  const wrocDoKlocka = useCallback(
    async (nodeId: string, klucz: string, index?: number) => {
      const ok = await dlgRef.current.confirm({
        title: 'Wrócić do treści kafelka?',
        message:
          'Tekst napisany w tej ścieżce zostanie porzucony, a kafelek zacznie ' +
          'pokazywać treść z biblioteki. Samego kafelka to nie zmienia.',
        confirmLabel: 'Wróć do treści z biblioteki',
        danger: true,
      })
      if (!ok) return
      const bez = (m: WlasneTresci | undefined) => {
        const nowe = { ...(m ?? {}) }
        delete nowe[klucz]
        return nowe
      }
      setRfNodes((ns) =>
        ns.map((n) => {
          if (n.id !== nodeId) return n
          if (index === undefined) {
            return {
              ...n,
              data: { ...n.data, wlasneTresci: bez(n.data.wlasneTresci as WlasneTresci) },
            }
          }
          const parts = [...((n.data.parts as FusionPart[]) ?? [])]
          const p = parts[index]
          if (!p) return n
          parts[index] = { ...p, wlasneTresci: bez(p.wlasneTresci) }
          return { ...n, data: { ...n.data, parts } }
        }),
      )
    },
    [],
  )

  /** Tekst ze ścieżki idzie do biblioteki jako nowa wersja kafelka. Kafelek
   *  wraca wtedy do żywego podglądu, bo jego treść to już ten sam tekst. */
  const wyslijTekst = useCallback(
    async (
      nodeId: string,
      conceptId: string,
      versionId: string,
      subpageId: string | null,
      tekst: string,
    ) => {
      const ok = await dlgRef.current.confirm({
        title: 'Wysłać ten tekst do biblioteki?',
        message:
          'Powstanie nowa wersja kafelka i stanie się bieżąca. Dotychczasowa ' +
          'wersja zostaje. Ścieżki, które nie mają własnego tekstu tego ' +
          'kafelka, zaczną pokazywać nową wersję.',
        confirmLabel: 'Wyślij do biblioteki',
      })
      if (!ok) return
      const bylaBiezaca = (await db.concepts.get(conceptId))?.currentVersionId
      const { wersjaId, mapaStron } = await wyslijDoBiblioteki(
        conceptId,
        versionId,
        subpageId,
        tekst,
        pathId,
      )
      const wyslany = kluczWlasnej(versionId, subpageId)
      setRfNodes((ns) => {
        // pozostałe węzły tego kafelka: ich tekst nie może zniknąć z oczu
        const przypiete = bylaBiezaca
          ? przypnijTekstDoWersji(ns.map(fromRfNode), conceptId, bylaBiezaca)
          : null
        return ns.map((n, i) => {
          if (n.id !== nodeId) {
            const p = przypiete?.[i]
            if (p?.kind === 'block') return { ...n, data: { ...n.data, versionId: p.versionId } }
            if (p?.kind === 'fusion') return { ...n, data: { ...n.data, parts: p.parts } }
            return n
          }
          // reszta tekstów tej wersji przechodzi razem z nią na nową
          const wlasne: WlasneTresci = {}
          for (const [k, v] of Object.entries((n.data.wlasneTresci as WlasneTresci) ?? {})) {
            if (k === wyslany) continue
            if (!k.startsWith(`${versionId}:`)) {
              wlasne[k] = v
              continue
            }
            const strona = k.slice(versionId.length + 1) || null
            wlasne[kluczWlasnej(wersjaId, strona ? (mapaStron[strona] ?? strona) : null)] = v
          }
          const strona = n.data.subpageId as string | null | undefined
          return {
            ...n,
            data: {
              ...n.data,
              wlasneTresci: wlasne,
              versionId: null,
              subpageId: strona ? (mapaStron[strona] ?? strona) : strona,
            },
          }
        })
      })
    },
    [pathId],
  )

  /** Przenosi kilka segmentów naraz — każdy ląduje za poprzednim, więc
   *  wzajemna kolejność zaznaczenia zostaje zachowana. */
  const moveSegments = (ids: string[], afterId: string | null, beforeId: string | null) => {
    let po = afterId
    for (const id of ids) {
      if (id === beforeId) continue
      moveSegment(id, po, beforeId)
      po = id
    }
  }

  const linearDropConcept = (conceptId: string, afterId: string | null, beforeId: string | null) => {
    chainInsert(
      {
        id: crypto.randomUUID(),
        type: 'block',
        position: positionBetween(afterId, beforeId),
        data: { conceptId, versionId: null },
      },
      afterId,
      beforeId,
    )
  }

  /** Rozdział w widoku liniowym — wstawiany w łańcuch jak zwykły segment. */
  const linearAddHeading = async (
    level: PoziomRozdzialu,
    afterId: string | null,
    beforeId: string | null,
  ) => {
    const text = await dlg.prompt({ title: `Nazwa ${NAZWA_CZEGO[level - 1]}`, confirmLabel: 'Dodaj' })
    if (!text) return
    chainInsert(
      {
        id: crypto.randomUUID(),
        type: 'heading',
        position: positionBetween(afterId, beforeId),
        data: { text: text.trim(), level },
      },
      afterId,
      beforeId,
    )
  }

  /** Wstawiony wprost w łańcuch Linii — bez chodzenia do biblioteki. */
  const linearAddExample = async (
    typeId: string,
    afterId: string | null,
    beforeId: string | null,
  ) => {
    const conceptId = await nowyTutejszy(typeId)
    chainInsert(
      {
        id: crypto.randomUUID(),
        type: 'block',
        position: positionBetween(afterId, beforeId),
        data: { conceptId, versionId: null },
      },
      afterId,
      beforeId,
    )
  }

  const linearAddNote = (
    kind: 'text' | 'comment',
    afterId: string | null,
    beforeId: string | null,
  ) => {
    const id = crypto.randomUUID()
    chainInsert(
      {
        id,
        type: kind,
        position: positionBetween(afterId, beforeId),
        data: { text: '' },
      },
      afterId,
      beforeId,
    )
    // W Linii nowa notatka nie otwiera okienka — pisze się ją na miejscu,
    // klikając w „pusta notatka". Okienko zostaje dla mapy, gdzie kafelek
    // jest za mały, żeby w nim pisać.
    if (mode !== 'linear' && mode !== 'nauka') setEditingNote(id)
  }

  const handlePaneContextMenu = (e: React.MouseEvent | MouseEvent) => {
    e.preventDefault()
    const sx = 'clientX' in e ? e.clientX : 0
    const sy = 'clientY' in e ? e.clientY : 0
    const pos = screenToFlowPosition({ x: sx, y: sy })
    setNodeMenu(null)
    setCtxMenu({ sx, sy, fx: pos.x, fy: pos.y })
  }

  const handleNodeContextMenu = (e: React.MouseEvent, node: Node) => {
    e.preventDefault()
    setCtxMenu(null)
    setNodeMenu({ sx: e.clientX, sy: e.clientY, nodeId: node.id, nodeType: node.type ?? '' })
  }

  const handleNodeDoubleClick = async (_: React.MouseEvent, node: Node) => {
    if (node.type === 'block') {
      onOpenConcept(node.data.conceptId as string)
    } else if (node.type === 'text' || node.type === 'comment') {
      setEditingNote(node.id)
    } else if (node.type === 'fusion') {
      setKomponowany(node.id)
    } else if (node.type === 'heading') {
      const text = await dlg.prompt({
        title: 'Nazwa rozdziału',
        value: (node.data.text as string) ?? '',
      })
      if (text) api.updateData(node.id, { text })
    }
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    let payload: { kind: string; id: string } | null = null
    try {
      const raw = e.dataTransfer.getData(MIME)
      payload = raw ? JSON.parse(raw) : null
    } catch {
      payload = null
    }
    if (!payload || payload.kind !== 'concept') return
    const p = screenToFlowPosition({ x: e.clientX, y: e.clientY })
    const pos = freeSpot(p.x, p.y)
    setRfNodes((ns) => [
      ...ns,
      {
        id: crypto.randomUUID(),
        type: 'block',
        position: pos,
        data: { conceptId: payload!.id, versionId: null },
      },
    ])
  }

  const selectedBlocks = rfNodes.filter(
    (n) => selected.includes(n.id) && n.type === 'block',
  ).length

  // React Flow wymaga zmemoizowanych handlerów — inaczej wpada w pętlę renderowania.
  const onNodesChange = useCallback(
    (chs: NodeChange[]) => {
      // klawisz Delete też jest wyjęciem ze ścieżki — przykłady mają wtedy
      // wrócić do biblioteki, a nie zostać bezdomne
      const kasowane = chs.filter((c) => c.type === 'remove').map((c) => c.id)
      if (kasowane.length) wypuscZeSciezki(kasowane)
      setRfNodes((ns) => applyNodeChanges(chs, ns))
    },
    [wypuscZeSciezki],
  )
  const onEdgesChange = useCallback(
    // strzałki powiązań są tylko pokazywane — nie należą do ścieżki,
    // więc żadna ich zmiana nie może trafić do zapisu (id z przedrostkiem rel-)
    (chs: EdgeChange[]) =>
      setRfEdges((es) => applyEdgeChanges(chs.filter((c) => !isRelationChange(c)), es)),
    [],
  )
  const onConnect = useCallback(
    (c: Connection) =>
      setRfEdges((es) =>
        addEdge(
          {
            ...c,
            type: 'ordered',
            markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18 },
          },
          es,
        ),
      ),
    [],
  )
  /** Powiązania z warstwy wiedzy jako dodatkowe, przerywane strzałki między
   *  kafelkami tej ścieżki. Nie należą do ścieżki — są tylko pokazywane. */
  /** Odcisk „które kafelki pokazują które pojęcia" — bez pozycji, żeby
   *  przeciąganie kafelka nie przeliczało strzałek przy każdej klatce. */
  const nodeConceptSig = rfNodes
    .map((n) =>
      n.type === 'block'
        ? `${n.id}:${n.data.conceptId as string}`
        : n.type === 'fusion'
          ? `${n.id}:${((n.data.parts as { conceptId: string }[]) ?? [])
              .map((p) => p.conceptId)
              .join('+')}`
          : '',
    )
    .filter(Boolean)
    .join('|')
  const nodesRef = useRef(rfNodes)
  nodesRef.current = rfNodes

  const relationEdges: Edge[] = useMemo(() => {
    if (!showRelations) return []
    const rfNodes = nodesRef.current
    // kafelki (także kafelki schowane w grupie) wskazujące na dane pojęcie
    const nodesByConcept = new Map<string, string[]>()
    for (const n of rfNodes) {
      const ids =
        n.type === 'block'
          ? [n.data.conceptId as string]
          : n.type === 'fusion'
            ? ((n.data.parts as { conceptId: string }[]) ?? []).map((p) => p.conceptId)
            : []
      for (const cid of ids) {
        nodesByConcept.set(cid, [...(nodesByConcept.get(cid) ?? []), n.id])
      }
    }
    const out: Edge[] = []
    for (const r of allRelations) {
      for (const source of nodesByConcept.get(r.fromId) ?? []) {
        for (const target of nodesByConcept.get(r.toId) ?? []) {
          if (source === target) continue
          out.push({
            id: `${REL_PREFIX}${r.id}-${source}-${target}`,
            source,
            target,
            selectable: false,
            deletable: false,
            focusable: false,
            className: `relation-edge rel-${r.kind}`,
            label: RELATION_LABELS[r.kind].forward,
            markerEnd: isSymmetricRelation(r.kind)
              ? undefined
              : { type: MarkerType.Arrow, width: 16, height: 16 },
          })
        }
      }
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showRelations, nodeConceptSig, allRelations])

  /** Stabilna tożsamość listy — inaczej React Flow przy każdym renderze
   *  wgrywa nową tablicę do swojego stanu i potrafi wpaść w pętlę. */
  const allEdges = useMemo(
    () => (relationEdges.length ? [...rfEdges, ...relationEdges] : rfEdges),
    [rfEdges, relationEdges],
  )

  const onSelectionChange = useCallback(
    ({ nodes }: { nodes: Node[] }) =>
      setSelected((prev) => {
        const ids = nodes.map((n) => n.id)
        return prev.length === ids.length && prev.every((v, i) => v === ids[i])
          ? prev
          : ids
      }),
    [],
  )

  const pasekSciezki = (
      <header className="path-toolbar">
        <span className="path-ukosnik">/</span>
        <input
          className="input path-name"
          size={Math.max(name.length, 12)}
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            updatePath(pathId, { name: e.target.value })
          }}
          placeholder="Nazwa ścieżki…"
        />
        {onZakotwicz && (
          <button
            className={`btn path-maly ${zakotwiczona ? 'btn-active' : ''}`}
            title={
              zakotwiczona
                ? 'Zdejmij kotwicę — zniknie przycisk powrotu'
                : 'Zakotwicz tę ścieżkę: przycisk powrotu w lewym górnym rogu i Alt+Z'
            }
            onClick={onZakotwicz}
          >
            <Icon name="anchor" size={1} />
          </button>
        )}
        <button className="btn btn-close path-maly" title="Zamknij ścieżkę" onClick={onClose}>
          ✕
        </button>
        <span className="path-odstep" />
        {mode === 'linear' && (
          <button
            className={`btn ${zakryte ? 'btn-active' : ''}`}
            title={
              zakryte
                ? 'Odkryj wszystko'
                : 'Tryb zakryty: widać, że kafelek jest, ale nie widać treści — przypominasz sobie i sprawdzasz kliknięciem'
            }
            onClick={() => setZakryte((z) => !z)}
          >
            <Icon name={zakryte ? 'odkryj' : 'zakryj'} size={1} />
            <span className="btn-napis">{zakryte ? 'Odkryj' : 'Zakryj treści'}</span>
          </button>
        )}
        <div className="view-switch">
          <button
            className={`btn ${mode === 'map' ? 'btn-active' : ''}`}
            title="Mapa: kafelki i strzałki na nieskończonej tablicy"
            onClick={() => setMode('map')}
          >
            Mapa
          </button>
          <button
            className={`btn ${mode === 'linear' ? 'btn-active' : ''}`}
            title="Linia: doklejanie segmentów skryptu jeden pod drugim"
            onClick={() => setMode('linear')}
          >
            Linia
          </button>
          <button
            className={`btn ${mode === 'nauka' ? 'btn-active' : ''}`}
            title="Nauka: Linia z sektorami, a obok panel — mapa sektora, pytania, powtórka zero"
            onClick={() => setMode('nauka')}
          >
            Nauka
          </button>
          <button
            className={`btn ${mode === 'script' ? 'btn-active' : ''}`}
            title="Skrypt: gotowy ciągły dokument (tylko odczyt)"
            onClick={() => setMode('script')}
          >
            Skrypt
          </button>
        </div>
        {mode === 'script' && (
          <button
            className="btn btn-primary"
            onClick={() => window.print()}
            title="Wydrukuj skrypt albo zapisz go jako PDF"
          >
            Drukuj / PDF
          </button>
        )}
        {onPrzelaczPdf && (
          <button
            className={`btn ${pdfWidoczny ? 'btn-active' : ''}`}
            title={pdfWidoczny ? 'Schowaj panel PDF' : 'Pokaż panel PDF'}
            onClick={onPrzelaczPdf}
          >
            PDF ▸
          </button>
        )}
      </header>
  )

  return (
    <section className="path-canvas">
      {pasekCel ? createPortal(pasekSciezki, pasekCel) : pasekSciezki}
      {mode === 'map' && (
        <div className="path-toolbar-tools">
          <button
            className="btn"
            onClick={handleAddText}
            title="Dodaj notatkę (tkankę łączną / intuicję)"
          >
            + Notatka
          </button>
          <button
            className="btn"
            onClick={() => {
              const rect = wrapRef.current?.getBoundingClientRect()
              const pos = screenToFlowPosition({
                x: (rect?.left ?? 0) + (rect?.width ?? 600) / 2 + 60,
                y: (rect?.top ?? 0) + (rect?.height ?? 400) / 2 + 60,
              })
              addCommentAt(pos.x, pos.y)
            }}
            title="Dodaj komentarz do ścieżki (nie trafia do skryptu)"
          >
            <Icon name="komentarz" size={1} /> Komentarz
          </button>
          <button
            className="btn"
            onClick={() => handleAddHeading(1)}
            title="Dodaj rozdział (dwuklik na kafelku zmienia nazwę, § zmienia poziom)"
          >
            <Icon name="rozdzial" size={1} /> Rozdział
          </button>
          <button
            className="btn"
            onClick={autoArrange}
            title="Ułóż kafelki w jedną kolumnę w kolejności skryptu, bez nakładania"
          >
            ⇅ Ułóż
          </button>
          <button
            className={`btn ${showRelations ? 'btn-active' : ''}`}
            onClick={() => setShowRelations((r) => !r)}
            title="Pokaż powiązania między kafelkami (zawieranie, skala, perspektywa) jako przerywane strzałki"
          >
            ⇢ Powiązania
          </button>
          <button
            className={`btn ${showGrid ? 'btn-active' : ''}`}
            onClick={() => setShowGrid((g) => !g)}
            title="Pokaż/ukryj siatkę (Shift podczas przesuwania przyciąga do linii)"
          >
            ⊞ Siatka
          </button>
          <button
            className="btn"
            onClick={handleFuse}
            disabled={selectedBlocks < 2}
            title="Scal zaznaczone kafelki w jeden bloczek (w tej ścieżce)"
          >
            <Icon name="scal" size={1} /> Scal ({selectedBlocks})
          </button>
        </div>
      )}
      {/* Podpowiedź tylko na Mapie: Linia to warsztat pisania, a Skrypt książka. */}
      {mode === 'map' && (
        <div className="path-hint">
          Przeciągnij kafelki z listy po lewej · łącz strzałkami (od dolnej kropki do górnej) ·
          prawy przycisk = nowy kafelek/notatka/komentarz · Ctrl+klik zaznacza wiele · Shift =
          przyciąganie do siatki · Delete usuwa
        </div>
      )}
      {mode === 'script' && (
        <ScriptBody
          pathId={pathId}
          onOpenConcept={onOpenConcept}
          onJumpToSource={onJumpToSource}
        />
      )}
      {(mode === 'linear' || mode === 'nauka') && (
        <div className={mode === 'nauka' ? 'nauka-uklad' : 'linia-uklad'}>
        {mode === 'nauka' && (
          <SpisNauki
            ordered={topoOrder(rfNodes.map(fromRfNode), rfEdges.map(fromRfEdge))}
            sektory={sektoryNauki ?? []}
            wybrany={sektorNauki}
            onWybierzSektor={setSektorNauki}
          />
        )}
        {mode === 'nauka' ? (
          <WidokSektorow
            pathId={pathId}
            ordered={topoOrder(rfNodes.map(fromRfNode), rfEdges.map(fromRfEdge))}
            sektory={sektoryNauki ?? []}
            wybieranySektor={wybieranySektor}
            onWybieraj={(id) => {
              setWybieranySektor(id)
              if (id) setSektorNauki(id)
            }}
            onWybierzSektor={setSektorNauki}
            onZaznaczenie={setZaznaczoneWLinii}
            onOtworz={onOpenConcept}
            onWstawKafelek={(conceptId, afterId, beforeId) => {
              const id = crypto.randomUUID()
              chainInsert(
                { id, type: 'block', position: positionBetween(afterId, beforeId), data: { conceptId, versionId: null } },
                afterId,
                beforeId,
              )
              return id
            }}
            onWyjmijZLinii={zszyjBez}
          />
        ) : (
        <LinearView
          ordered={topoOrder(rfNodes.map(fromRfNode), rfEdges.map(fromRfEdge))}
          celKlocek={celKlocek}
          pathId={pathId}
          zakryte={zakryte}
          miejsceWklejenia={miejsceWklejenia}
          onDropConcept={linearDropConcept}
          onMoveSegment={moveSegment}
          onMoveSegments={moveSegments}
          onAddNote={linearAddNote}
          onAddExample={linearAddExample}
          onPaskiStron={(segId, paski) =>
            setRfNodes((ns) =>
              ns.map((x) =>
                x.id === segId ? { ...x, data: { ...x.data, paskiStron: paski } } : x,
              ),
            )
          }
          onEtykietaCzesci={(segId, index, etykieta) =>
            setRfNodes((ns) =>
              ns.map((x) => {
                if (x.id !== segId) return x
                const parts = [...((x.data.parts as FusionPart[]) ?? [])]
                if (!parts[index]) return x
                parts[index] = { ...parts[index], etykieta }
                return { ...x, data: { ...x.data, parts } }
              }),
            )
          }
          onKeepHere={(conceptId, tutaj) =>
            tutaj ? trzymajTutaj(conceptId) : releaseConceptToLibrary(conceptId)
          }
          onRemove={removeSegmentHeal}
          onRemoveMany={(ids) => {
            wypuscZeSciezki(ids)
            for (const id of ids) zszyjBez(id)
          }}
          onEdit={(n) => {
            if (n.kind === 'block') onOpenConcept(n.conceptId)
            else if (n.kind === 'fusion') setKomponowany(n.id)
          }}
          onRenameSegment={(nodeId, nazwa) => {
            api.updateData(nodeId, { nazwa })
            // w folderze ścieżki nazwa jest jedna: po chwili ciszy idzie do
            // kafelka, a ścieżka przestaje trzymać swoją
            const n = nodesRef.current.find((x) => x.id === nodeId)
            const cid = typeof n?.data.conceptId === 'string' ? n.data.conceptId : null
            if (!cid || !wlasneKlockiRef.current.has(cid) || !nazwa.trim()) return
            odloz(`${nodeId}|nazwa`, () => {
              void updateConcept(cid, { name: nazwa.trim() }).then(() =>
                setRfNodes((ns) =>
                  ns.map((x) =>
                    x.id === nodeId && x.data.nazwa === nazwa
                      ? { ...x, data: { ...x.data, nazwa: undefined } }
                      : x,
                  ),
                ),
              )
            })
          }}
          /* Tekst pisany w ścieżce zostaje w ścieżce. Kafelek w bibliotece
             zachowuje swoją treść — poprawiona tutaj definicja nie zmienia
             tamtej i nie rozjeżdża innych ścieżek. */
          onEditBlock={(nodeId, versionId, subpageId, md) =>
            zapiszTresc(nodeId, versionId, subpageId, md)
          }
          onWyslijDoBiblioteki={wyslijTekst}
          onWrocDoKlocka={(nodeId, versionId, subpageId) =>
            wrocDoKlocka(nodeId, kluczWlasnej(versionId, subpageId))
          }
          onEditNote={(id, md) => api.updateData(id, { text: md })}
          onEditHeading={(id, text) => api.updateData(id, { text })}
          onPoziomRozdzialu={(id, level) => api.updateData(id, { level })}
          onRozmiarRozdzialu={(id, rozmiar) => api.updateData(id, { rozmiar })}
          onRozmiarTekstu={(id, rozmiarTekstu) => api.updateData(id, { rozmiarTekstu })}
          onOdstep={(id, pole, px) => api.updateData(id, { [pole]: px })}
          onStylRozdzialu={(id, styl) => api.updateData(id, { styl })}
          onRenameFusion={(id, name) => api.updateData(id, { name })}
          onEditFusion={(id, md, stronaId) => zapiszTrescBloku(id, md, stronaId)}
          onUnfuse={(id) => api.unfuse(id)}
          onToggleSide={(id) => {
            const n = rfNodes.find((x) => x.id === id)
            const cur = (n?.data.side as 'left' | 'right' | undefined) ?? 'right'
            api.updateData(id, { side: cur === 'right' ? 'left' : 'right' })
          }}
          onSetSubpage={(segId, subpageId) => api.updateData(segId, { subpageId })}
          onSetVersion={(segId, versionId) => api.updateData(segId, { versionId })}
          onSetPartVersion={(segId, index, versionId) =>
            setRfNodes((ns) =>
              ns.map((n) => {
                if (n.id !== segId) return n
                const parts = [...((n.data.parts as FusionPart[]) ?? [])]
                parts[index] = { ...parts[index], versionId }
                return { ...n, data: { ...n.data, parts } }
              }),
            )
          }
          onSetPartSubpage={(segId, index, subpageId) =>
            setRfNodes((ns) =>
              ns.map((n) => {
                if (n.id !== segId) return n
                const parts = [...((n.data.parts as FusionPart[]) ?? [])]
                parts[index] = { ...parts[index], subpageId }
                return { ...n, data: { ...n.data, parts } }
              }),
            )
          }
          onAddHeading={linearAddHeading}
          onGroupWithNext={(segId) => {
            const chain = topoOrder(rfNodes.map(fromRfNode), rfEdges.map(fromRfEdge))
            const i = chain.findIndex((n) => n.id === segId)
            const next = chain[i + 1]
            if (next) groupNodes([segId, next.id])
          }}
          /* Kolejność bierzemy taką, jaką podała Linia — czyli tę, którą
             widać na ekranie. Mapa sortuje po położeniu kafelków, a w Linii
             położenie nic nie znaczy. */
          onFuseSelected={(ids) => groupNodes(ids)}
          onJumpToSource={onJumpToSource}
          onOpenConcept={onOpenConcept}
          sektory={sektoryNauki}
          trybNauki={false}
          onZaznaczenie={setZaznaczoneWLinii}
          onMapaSektora={pokazMapeSektora}
          wybieranySektor={null}
          onWybieraj={(id) => {
            setWybieranySektor(id)
            if (id) setSektorNauki(id)
          }}
          onWstawKafelek={(conceptId, afterId, beforeId) => {
            const id = crypto.randomUUID()
            chainInsert(
              { id, type: 'block', position: positionBetween(afterId, beforeId), data: { conceptId, versionId: null } },
              afterId,
              beforeId,
            )
            return id
          }}
          onWyjmijZLinii={zszyjBez}
        />
        )}
        {mode === 'nauka' && (
          <PanelNauki
            pathId={pathId}
            ordered={topoOrder(rfNodes.map(fromRfNode), rfEdges.map(fromRfEdge))}
            zaznaczone={zaznaczoneWLinii}
            wybrany={sektorNauki}
            onWybierz={setSektorNauki}
            onStart={onStartNauka}
            onOtworz={onOpenConcept}
            wybierany={wybieranySektor}
            onWybieraj={setWybieranySektor}
            mapowany={mapowanySektor}
            onMapuj={setMapowanySektor}
          />
        )}
        </div>
      )}
      <div
        className="path-flow"
        ref={wrapRef}
        style={mode !== 'map' ? { display: 'none' } : undefined}
        onDrop={handleDrop}
        onDragOver={(e) => e.preventDefault()}
      >
        <CanvasCtx.Provider value={api}>
          <ReactFlow
            nodes={rfNodes}
            edges={allEdges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onSelectionChange={onSelectionChange}
            onPaneContextMenu={handlePaneContextMenu}
            onNodeContextMenu={handleNodeContextMenu}
            onNodeDoubleClick={handleNodeDoubleClick}
            onPaneClick={() => {
              setCtxMenu(null)
              setNodeMenu(null)
            }}
            onMoveStart={() => {
              setCtxMenu(null)
              setNodeMenu(null)
            }}
            zoomOnDoubleClick={false}
            snapToGrid={shiftDown}
            snapGrid={[20, 20]}
            selectionKeyCode={null}
            deleteKeyCode={['Delete', 'Backspace']}
            connectionRadius={60}
            fitView
            fitViewOptions={{ maxZoom: 1, padding: 0.15 }}
            proOptions={{ hideAttribution: true }}
          >
            {showGrid ? (
              <Background variant={BackgroundVariant.Lines} gap={20} color="#e9e4d7" />
            ) : (
              <Background gap={22} />
            )}
            <Controls showInteractive={false} />
          </ReactFlow>
        </CanvasCtx.Provider>
        {ctxMenu && (
          <div
            className="path-ctxmenu"
            ref={clampMenu}
            style={{ left: ctxMenu.sx, top: ctxMenu.sy }}
            onContextMenu={(e) => e.preventDefault()}
          >
            <DodajKafelek
              klasa="path-ctxmenu-item"
              onWybierz={(id) => {
                addExampleAt(ctxMenu.fx, ctxMenu.fy, id)
                setCtxMenu(null)
              }}
            />
            <DodajRozdzial
              klasa="path-ctxmenu-item"
              onWybierz={(p) => {
                addHeadingAt(ctxMenu.fx, ctxMenu.fy, p)
                setCtxMenu(null)
              }}
            />
            <button
              className="path-ctxmenu-item"
              onClick={() => {
                addTextAt(ctxMenu.fx, ctxMenu.fy)
                setCtxMenu(null)
              }}
            >
              📝 Nowa notatka tutaj
            </button>
            <button
              className="path-ctxmenu-item"
              onClick={() => {
                addCommentAt(ctxMenu.fx, ctxMenu.fy)
                setCtxMenu(null)
              }}
            >
              <Icon name="komentarz" size={1} /> Nowy komentarz tutaj
            </button>
          </div>
        )}
        {nodeMenu && (
          <div
            className="path-ctxmenu"
            ref={clampMenu}
            style={{ left: nodeMenu.sx, top: nodeMenu.sy }}
            onContextMenu={(e) => e.preventDefault()}
          >
            {nodeMenu.nodeType === 'block' && (
              <button
                className="path-ctxmenu-item"
                onClick={() => {
                  const n = rfNodes.find((x) => x.id === nodeMenu.nodeId)
                  if (n) onOpenConcept(n.data.conceptId as string)
                  setNodeMenu(null)
                }}
              >
                ✏ Edytuj kafelek
              </button>
            )}
            {(nodeMenu.nodeType === 'text' || nodeMenu.nodeType === 'comment') && (
              <button
                className="path-ctxmenu-item"
                onClick={() => {
                  setEditingNote(nodeMenu.nodeId)
                  setNodeMenu(null)
                }}
              >
                ✏ Edytuj
              </button>
            )}
            {nodeMenu.nodeType === 'fusion' && (
              <button
                className="path-ctxmenu-item"
                onClick={() => {
                  api.unfuse(nodeMenu.nodeId)
                  setNodeMenu(null)
                }}
              >
                <Icon name="rozdziel" size={1} /> Rozdziel fuzję
              </button>
            )}
            <button
              className="path-ctxmenu-item"
              onClick={() => {
                removeNode(nodeMenu.nodeId)
                setNodeMenu(null)
              }}
            >
              🗑 Usuń ze ścieżki
            </button>
          </div>
        )}
      </div>
      {komponowany &&
        (() => {
          const g = rfNodes.find((n) => n.id === komponowany)
          if (!g) return null
          const parts = (g.data.parts as FusionPart[]) ?? []
          return (
            <Komponowanie
              name={(g.data.name as string) ?? ''}
              type={(g.data.type as BlockType | undefined) ?? undefined}
              parts={parts}
              content={g.data.content as string | undefined}
              strony={(g.data.strony as StronaBloku[] | undefined) ?? []}
              zrodla={(g.data.zrodla as SourceRef[] | undefined) ?? []}
              onZmiana={(co) => api.updateData(g.id, co)}
              onClose={() => setKomponowany(null)}
            />
          )
        })()}

      {fusionTarget && (
        <ConceptPicker
          title="⧉ Dołóż kafelek do scalonego bloku"
          onPick={(c: { id: string }) => {
            setRfNodes((ns) =>
              ns.map((n) => {
                if (n.id !== fusionTarget) return n
                const parts = [
                  ...((n.data.parts as {
                    conceptId: string
                    versionId: string | null
                  }[]) ?? []),
                ]
                if (parts.some((p) => p.conceptId === c.id)) return n
                parts.push({ conceptId: c.id, versionId: null })
                return { ...n, data: { ...n.data, parts } }
              }),
            )
            setFusionTarget(null)
          }}
          onClose={() => setFusionTarget(null)}
        />
      )}

      {editingNote &&
        (() => {
          const n = rfNodes.find((x) => x.id === editingNote)
          if (!n) return null
          const isComment = n.type === 'comment'
          const text = (n.data.text as string) ?? ''
          return (
            <div className="note-modal-backdrop" onClick={() => setEditingNote(null)}>
              <div className="note-modal" onClick={(e) => e.stopPropagation()}>
                <header className="note-modal-head">
                  <h3>
                    {isComment ? '💬 Komentarz do ścieżki' : '✥ Notatka (intuicja)'}
                  </h3>
                  <div className="view-switch">
                    {(['wizualny', 'kod', 'podzial'] as const).map((m) => (
                      <button
                        key={m}
                        className={`btn ${noteView === m ? 'btn-active' : ''}`}
                        title={
                          m === 'wizualny'
                            ? 'Pisanie z wzorami renderowanymi w miejscu'
                            : m === 'kod'
                              ? 'Czysty Markdown + LaTeX'
                              : 'Kod i podgląd obok siebie'
                        }
                        onClick={() => setNoteView(m)}
                      >
                        {m === 'wizualny' ? 'Wizualny' : m === 'kod' ? 'Kod' : 'Podział'}
                      </button>
                    ))}
                  </div>
                  <button
                    className="btn btn-close"
                    title="Zamknij (Escape)"
                    onClick={() => setEditingNote(null)}
                  >
                    ✕
                  </button>
                </header>
                <div className={`note-modal-body view-${noteView}`}>
                  {noteView === 'wizualny' ? (
                    <RichEditor
                      key={n.id}
                      value={text}
                      editable
                      ruler={false}
                      autoFocus
                      onChange={(v) => api.updateData(n.id, { text: v })}
                    />
                  ) : (
                    <>
                      <div className="editor-code">
                        <CodeMirror
                          value={text}
                          onChange={(v) => api.updateData(n.id, { text: v })}
                          extensions={noteExtensions}
                          autoFocus
                          placeholder={'Markdown + LaTeX: $x^2$…'}
                          basicSetup={{
                            lineNumbers: false,
                            foldGutter: false,
                            autocompletion: false,
                          }}
                          style={{ height: '100%' }}
                        />
                      </div>
                      {noteView === 'podzial' && (
                        <div
                          className="editor-preview markdown-body"
                          dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }}
                        />
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          )
        })()}
    </section>
  )
}

export function PathCanvas(props: Props) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  )
}
