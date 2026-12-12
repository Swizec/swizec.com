"use client"

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type RefObject,
  type ReactNode,
} from "react"
import { SmartLink } from "./link"
import { layoutReferenceCallouts } from "../lib/reference-layout"

export type ArticleReference = { number: number; href: string; title: string }

type ReferenceContext = {
  references: ArticleReference[]
  articleRef: RefObject<HTMLElement | null>
  active: number | null
  hover: (number: number | null) => void
  focus: (number: number | null) => void
  updateTitles: (references: ArticleReference[]) => void
}

const References = createContext<ReferenceContext | null>(null)

function sourceAddress(href: string) {
  return href.replace(/^https?:\/\//, "").replace(/^www\./, "")
}

export function ArticleReferenceList({ variant = "footer" }: { variant?: "footer" | "sidebar" }) {
  const context = useContext(References)
  if (!context || context.references.length === 0) return null
  if (variant === "sidebar") return <ArticleReferenceWell />

  return (
    <section id="article-references" className="article-references article-references-footer" aria-label="Article references">
      <h2>References</h2>
      <ol>
        {context.references.map((reference) => (
          <li key={reference.number} data-source-number={reference.number}>
            <ReferenceSource reference={reference} />
          </li>
        ))}
      </ol>
    </section>
  )
}

function ReferenceSource({ reference }: { reference: ArticleReference }) {
  const { active, hover, focus } = useContext(References)!
  return (
    <SmartLink
      href={reference.href}
      className={`article-reference-source${active === reference.number ? " is-active" : ""}`}
      onMouseEnter={() => hover(reference.number)}
      onMouseLeave={() => hover(null)}
      onFocus={() => focus(reference.number)}
      onBlur={() => focus(null)}
    >
      <span className="article-reference-number">[{reference.number}]</span>
      <span className="article-reference-details">
        <span className="article-reference-title">{reference.title}</span>
        <span className="article-reference-url">{sourceAddress(reference.href)}</span>
      </span>
    </SmartLink>
  )
}

type Citation = { id: number; link: HTMLAnchorElement; reference: ArticleReference }

function ArticleReferenceWell() {
  const { articleRef, references, active } = useContext(References)!
  const [citations, setCitations] = useState<Citation[]>([])
  const [inspectionId, setInspectionId] = useState<number | null>(null)
  const listRef = useRef<HTMLOListElement>(null)
  const inspectionRef = useRef<HTMLDivElement>(null)
  const inspectedCitationRef = useRef<number | null>(null)
  const scheduleRef = useRef<() => void>(() => {})

  useEffect(() => {
    const links = articleRef.current?.querySelectorAll<HTMLAnchorElement>("a[data-reference-number]") ?? []
    const byNumber = new Map(references.map((reference) => [reference.number, reference]))
    // Each occurrence gets its own attached callout, even when two links
    // share a reference number. The footer lists each destination once.
    setCitations([...links].flatMap((link, id) => {
      const reference = byNumber.get(Number(link.dataset.referenceNumber))
      return reference ? [{ id, link, reference }] : []
    }))
  }, [articleRef, references])

  useEffect(() => {
    const article = articleRef.current
    const list = listRef.current
    if (!article || !list) return
    const rows = [...list.querySelectorAll<HTMLElement>("[data-citation-id]")]
    const inspection = inspectionRef.current
    const header = document.querySelector<HTMLElement>(".site-header")
    const desktop = window.matchMedia("(min-width: 961px)")
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)")
    let frame = 0
    let dismissTimer: ReturnType<typeof setTimeout> | undefined
    const showInspection = (id: number | null) => {
      clearTimeout(dismissTimer)
      dismissTimer = undefined
      inspectedCitationRef.current = id
      setInspectionId((previous) => previous === id ? previous : id)
    }

    const position = () => {
      frame = 0
      if (!desktop.matches) return
      const rail = list.getBoundingClientRect()
      const viewportTop = Math.max(0, header?.getBoundingClientRect().bottom ?? 0)
      const measurements = citations.map(({ id, link }, index) => {
        // A wrapping link's final line contains the reference marker. Using
        // its last text rectangle also gives us the actual line's bottom.
        const text = link.querySelector(".article-reference-text") ?? link
        const lines = text.getClientRects()
        const line = lines[lines.length - 1] ?? link.getBoundingClientRect()
        return { id, top: line.top, bottom: line.bottom, height: rows[index]?.getBoundingClientRect().height ?? 0 }
      })
      const viewportBottom = Math.min(window.innerHeight, rail.bottom)
      const positions = layoutReferenceCallouts(measurements, {
        railTop: rail.top,
        viewportTop,
        viewportBottom,
      })
      // Ease into the bottom of the well, then disappear quickly once
      // clipping starts beneath the books. Tie the fade to scroll position
      // so reversing direction never leaves a delayed animation behind.
      const entryDistance = Math.min(120, Math.max(1, rail.height / 3))
      const opacities = positions.map(({ top, clipTop }, index) => {
        if (reducedMotion.matches) return 1
        const entry = Math.max(0, Math.min(1, (viewportBottom - top - clipTop) / entryDistance))
        const exitDistance = Math.min(28, Math.max(1, measurements[index].height))
        const exit = Math.max(0, 1 - clipTop / exitDistance)
        return entry * entry * (3 - 2 * entry) * exit * exit
      })

      // Inspect a faded or clipped citation in a fixed preview. Highlighting
      // must never repack the stack beneath the pointer and retrigger hover.
      const inline = citations.find(({ link }) => link.matches(":hover"))
        ?? citations.find(({ link }) => link.matches(":focus"))
      const focusedRow = rows.find((row) => row.matches(":focus-within"))
      const inspectionHasPointer = inspection?.matches(":hover, :focus-within")
      const inspectedId = inline?.id
        ?? (inspectionHasPointer ? inspectedCitationRef.current : undefined)
        ?? (focusedRow ? Number(focusedRow.dataset.citationId) : undefined)
      const index = citations.findIndex(({ id }) => id === inspectedId)
      const card = positions[index]
      const line = measurements[index]
      const obscured = card && line && (
        card.clipTop > 0 || card.top < rail.top || card.top + line.height > viewportBottom || opacities[index] < 1
      )
      const nextInspection = obscured && line.bottom > viewportTop && line.top < window.innerHeight
        ? inspectedId ?? null
        : null

      // Keep scroll geometry out of React state. Read rectangles first,
      // then update transforms together once per animation frame.
      positions.forEach(({ top, visible, clipTop }, index) => {
        const row = rows[index]
        if (!row) return
        const opacity = opacities[index]
        row.style.transform = `translateY(${top - rail.top}px)`
        row.style.clipPath = `inset(${clipTop}px 0 0)`
        row.style.opacity = String(opacity)
        row.dataset.visible = String(visible && opacity > 0)
      })
      if (nextInspection !== null) {
        showInspection(nextInspection)
      } else if (inspectedCitationRef.current !== null) {
        const previousLine = measurements.find(({ id }) => id === inspectedCitationRef.current)
        if (inline || focusedRow || !previousLine || previousLine.bottom <= viewportTop || previousLine.top >= window.innerHeight) {
          showInspection(null)
        } else if (dismissTimer === undefined) {
          // Give the pointer time to cross the gutter and reach the source.
          dismissTimer = setTimeout(() => showInspection(null), 250)
        }
      }
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(position) }
    scheduleRef.current = schedule
    position()
    window.addEventListener("scroll", schedule, { passive: true })
    window.addEventListener("resize", schedule)
    desktop.addEventListener("change", schedule)
    reducedMotion.addEventListener("change", schedule)
    // Repeated citations can share a number, so their focus/hover can move
    // without changing the shared highlight state.
    const interactionEvents = ["mouseover", "mouseout", "focusin", "focusout"]
    for (const target of [article, list, inspection]) {
      if (!target) continue
      for (const event of interactionEvents) target.addEventListener(event, schedule)
    }
    const resize = new ResizeObserver(schedule)
    for (const element of [article, list, ...rows]) resize.observe(element)

    return () => {
      scheduleRef.current = () => {}
      cancelAnimationFrame(frame)
      clearTimeout(dismissTimer)
      resize.disconnect()
      window.removeEventListener("scroll", schedule)
      window.removeEventListener("resize", schedule)
      desktop.removeEventListener("change", schedule)
      reducedMotion.removeEventListener("change", schedule)
      for (const target of [article, list, inspection]) {
        if (!target) continue
        for (const event of interactionEvents) target.removeEventListener(event, schedule)
      }
    }
  }, [articleRef, citations])

  useEffect(() => { scheduleRef.current() }, [active])

  const inspected = citations.find(({ id }) => id === inspectionId)

  return (
    <section className="article-references article-references-desktop" aria-label="Article references">
      <h2>References</h2>
      <div className="article-reference-stage">
        <ol ref={listRef}>
          {citations.map(({ id, reference }) => (
            <li key={id} data-citation-id={id} data-source-number={reference.number}>
              <ReferenceSource reference={reference} />
            </li>
          ))}
        </ol>
        <div ref={inspectionRef} className="article-reference-inspection" hidden={!inspected}>
          {inspected && <ReferenceSource reference={inspected.reference} />}
        </div>
      </div>
    </section>
  )
}

// Mounted by a streamed server component after source metadata resolves.
// The article and its links are usable while remote websites respond.
export function ArticleReferenceTitles({ references }: { references: ArticleReference[] }) {
  const updateTitles = useContext(References)?.updateTitles
  useEffect(() => { updateTitles?.(references) }, [references, updateTitles])
  return null
}

export function ArticleReferences({
  references: initialReferences,
  books,
  children,
}: {
  references: ArticleReference[]
  books: ReactNode
  children: ReactNode
}) {
  const [references, updateTitles] = useState(initialReferences)
  const [hovered, hover] = useState<number | null>(null)
  const [focused, focus] = useState<number | null>(null)
  const active = hovered ?? focused
  const articleRef = useRef<HTMLElement>(null)

  useEffect(() => {
    const article = articleRef.current
    if (!article) return
    const sourceLink = (target: EventTarget | null) =>
      target instanceof Element ? target.closest<HTMLAnchorElement>("a[data-reference-number]") : null
    const enter = (event: Event) => {
      const link = sourceLink(event.target)
      if (link) (event.type === "focusin" ? focus : hover)(Number(link.dataset.referenceNumber))
    }
    const leave = (event: MouseEvent | FocusEvent) => {
      const link = sourceLink(event.target)
      if (link && link !== sourceLink(event.relatedTarget)) (event.type === "focusout" ? focus : hover)(null)
    }

    article.addEventListener("mouseover", enter)
    article.addEventListener("mouseout", leave)
    article.addEventListener("focusin", enter)
    article.addEventListener("focusout", leave)
    return () => {
      article.removeEventListener("mouseover", enter)
      article.removeEventListener("mouseout", leave)
      article.removeEventListener("focusin", enter)
      article.removeEventListener("focusout", leave)
    }
  }, [])

  useEffect(() => {
    const links = articleRef.current?.querySelectorAll<HTMLAnchorElement>("a[data-reference-number]")
    links?.forEach((link) => link.classList.toggle("is-active", Number(link.dataset.referenceNumber) === active))
  }, [active])

  return (
    <References.Provider value={{ references, articleRef, active, hover, focus, updateTitles }}>
      <article ref={articleRef}>{children}</article>
      <aside className="article-sidebar" aria-label="Books and article references">
        {books}
        <ArticleReferenceList variant="sidebar" />
      </aside>
    </References.Provider>
  )
}
