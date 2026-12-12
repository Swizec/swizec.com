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
  const listRef = useRef<HTMLOListElement>(null)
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
    const header = document.querySelector<HTMLElement>(".site-header")
    const desktop = window.matchMedia("(min-width: 961px)")
    let frame = 0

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
        return { id, top: line.top, bottom: line.bottom, height: rows[index]?.offsetHeight ?? 0 }
      })
      const rowId = (selector: string) => {
        const row = rows.find((row) => row.matches(selector))
        return row ? Number(row.dataset.citationId) : undefined
      }
      const activeId = rowId(":hover")
        ?? citations.find(({ link }) => link.matches(":hover"))?.id
        ?? rowId(":focus-within")
        ?? citations.find(({ link }) => link.matches(":focus"))?.id
      const positions = layoutReferenceCallouts(measurements, {
        railTop: rail.top,
        viewportTop,
        viewportBottom: Math.min(window.innerHeight, rail.bottom),
        activeId,
      })

      // Keep scroll geometry out of React state. Read rectangles first,
      // then update transforms together once per animation frame.
      positions.forEach(({ top, visible }, index) => {
        const row = rows[index]
        if (!row) return
        row.style.transform = `translateY(${top - rail.top}px)`
        row.dataset.visible = String(visible)
      })
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(position) }
    scheduleRef.current = schedule
    position()
    window.addEventListener("scroll", schedule, { passive: true })
    window.addEventListener("resize", schedule)
    desktop.addEventListener("change", schedule)
    // Repeated citations can share a number, so their focus/hover can move
    // without changing the shared highlight state.
    const interactionEvents = ["mouseover", "mouseout", "focusin", "focusout"]
    for (const target of [article, list]) {
      for (const event of interactionEvents) target.addEventListener(event, schedule)
    }
    const resize = new ResizeObserver(schedule)
    for (const element of [article, list, ...rows]) resize.observe(element)

    return () => {
      scheduleRef.current = () => {}
      cancelAnimationFrame(frame)
      resize.disconnect()
      window.removeEventListener("scroll", schedule)
      window.removeEventListener("resize", schedule)
      desktop.removeEventListener("change", schedule)
      for (const target of [article, list]) {
        for (const event of interactionEvents) target.removeEventListener(event, schedule)
      }
    }
  }, [articleRef, citations])

  useEffect(() => { scheduleRef.current() }, [active])

  return (
    <section className="article-references article-references-desktop" aria-label="Article references">
      <h2>References</h2>
      <ol ref={listRef}>
        {citations.map(({ id, reference }) => (
          <li key={id} data-citation-id={id} data-source-number={reference.number}>
            <ReferenceSource reference={reference} />
          </li>
        ))}
      </ol>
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
