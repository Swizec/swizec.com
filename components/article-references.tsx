"use client"

import {
  createContext,
  Suspense,
  use,
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from "react"
import { SmartLink } from "./link"
import { layoutReferenceCallouts } from "../lib/reference-layout"
import type { ArticleReference } from "../lib/reference-titles"

type Highlight = { number: number; preview: boolean }
type ReferenceContext = {
  references: ArticleReference[]
  titles: Promise<string[]>
  articleRef: RefObject<HTMLElement | null>
  active: Highlight | null
  hover: (highlight: Highlight | null) => void
  focus: (highlight: Highlight | null) => void
}

const References = createContext<ReferenceContext | null>(null)

// Both the MDX anchor and its matching sources use the same hover/focus state.
export function ReferenceLink({
  number, preview = true, className, ...props
}: ComponentProps<typeof SmartLink> & { number: number; preview?: boolean }) {
  const context = useContext(References)
  if (!context) return <SmartLink className={className} {...props} />
  const { active, hover, focus } = context
  const highlight = { number, preview }
  const archive = context.references[number - 1]?.archive
  return (
    <SmartLink
      {...props}
      data-originalurl={archive?.original}
      data-versionurl={archive?.snapshot}
      data-versiondate={archive?.linked}
      className={active?.number === number ? `${className} is-active` : className}
      onMouseEnter={() => hover(highlight)}
      onMouseLeave={() => hover(null)}
      onFocus={() => focus(highlight)}
      onBlur={() => focus(null)}
    />
  )
}

// All copies of a title read the same server promise. Only the text suspends,
// so neither the anchor nor its focus is replaced as metadata arrives.
function SourceTitle({ number }: { number: number }) {
  const { titles } = useContext(References)!
  return use(titles)[number - 1]
}

function ReferenceSource({ reference, preview = false }: { reference: ArticleReference; preview?: boolean }) {
  const { href, number, title } = reference
  return (
    <ReferenceLink href={href} number={number} preview={preview} className="article-reference-source">
      <span className="article-reference-number">[{number}]</span>
      <span className="article-reference-details">
        <span className="article-reference-title">
          <Suspense fallback={title}><SourceTitle number={number} /></Suspense>
        </span>
        <span className="article-reference-url">{href.replace(/^https?:\/\//, "").replace(/^www\./, "")}</span>
      </span>
    </ReferenceLink>
  )
}

export function ArticleReferenceList() {
  const context = useContext(References)
  if (!context?.references.length) return null
  return (
    <section id="article-references" className="article-references article-references-footer" aria-label="Article references">
      <h2>References</h2>
      <ol>
        {context.references.map(reference => (
          <li key={reference.number} data-source-number={reference.number}>
            <ReferenceSource reference={reference} />
            {reference.archive && (
              <a className="archived-copy" href={reference.archive.snapshot}>
                Archived copy · <time dateTime={reference.archive.captured}>{reference.archive.captured}</time>
              </a>
            )}
          </li>
        ))}
      </ol>
    </section>
  )
}

function ArticleReferenceWell({ citations }: { citations: number[] }) {
  const { articleRef, references, active } = useContext(References)!
  const listRef = useRef<HTMLOListElement>(null)

  useEffect(() => {
    const article = articleRef.current
    const list = listRef.current
    if (!article || !list) return
    const clearArea = list.parentElement!
    const rows = Array.from(list.children) as HTMLLIElement[]
    const texts = article.querySelectorAll<HTMLElement>(".article-reference-link .article-reference-text")
    const desktop = window.matchMedia("(min-width: 961px)")

    // The article and sticky well can move independently at both ends of
    // the page. Scrolling only moves the list, never lays out its rows.
    const align = () => {
      const offset = article.getBoundingClientRect().top - clearArea.getBoundingClientRect().top
      list.style.transform = `translateY(${offset}px)`
    }
    const measure = () => {
      if (!desktop.matches) return
      const origin = article.getBoundingClientRect().top
      const positions = layoutReferenceCallouts(rows.map((row, id) => {
        // Use the final line of a wrapping citation.
        const lines = texts[id].getClientRects()
        const line = lines[lines.length - 1] ?? texts[id].getBoundingClientRect()
        return { top: line.top - origin, height: row.getBoundingClientRect().height }
      }))
      positions.forEach((top, id) => { rows[id].style.top = `${top}px` })
      align()
      list.style.visibility = "visible"
    }
    const resize = new ResizeObserver(measure)
    // A masked link can still receive keyboard focus. Only include fully
    // visible cards in the tab order and show a preview for clipped sources.
    const visibility = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const clear = entry.intersectionRatio >= 1
        entry.target.toggleAttribute("data-clear", clear)
        entry.target.querySelector("a")!.tabIndex = clear ? 0 : -1
      }
    }, { root: clearArea, threshold: 1 })

    const observe = () => {
      if (desktop.matches) {
        for (const element of [article, clearArea, ...rows]) resize.observe(element)
        rows.forEach(row => visibility.observe(row))
        window.addEventListener("scroll", align, { passive: true })
      } else {
        disconnect()
      }
    }
    function disconnect() {
      resize.disconnect()
      visibility.disconnect()
      window.removeEventListener("scroll", align)
    }
    observe()
    desktop.addEventListener("change", observe)
    return () => {
      desktop.removeEventListener("change", observe)
      disconnect()
    }
  }, [articleRef, citations])

  const inspected = active?.preview && references[active.number - 1]
  return (
    <section className="article-references article-references-desktop" aria-label="Article references">
      <h2>References</h2>
      <div className="article-reference-stage">
        <div className="article-reference-viewport">
          <div className="article-reference-clear-area">
            <ol ref={listRef}>
              {citations.map((number, id) => (
                <li key={id} data-citation-id={id} data-source-number={number}>
                  <ReferenceSource reference={references[number - 1]} />
                </li>
              ))}
            </ol>
          </div>
        </div>
        {inspected && (
          <div className="article-reference-inspection">
            <ReferenceSource reference={inspected} preview />
          </div>
        )}
      </div>
    </section>
  )
}

export function ArticleReferences({
  references, citations, titles, books, children,
}: {
  references: ArticleReference[]
  citations: number[]
  titles: Promise<string[]>
  books: ReactNode
  children: ReactNode
}) {
  const articleRef = useRef<HTMLElement>(null)
  const [hovered, setHovered] = useState<Highlight | null>(null)
  const [focused, focus] = useState<Highlight | null>(null)
  const dismiss = useRef<ReturnType<typeof setTimeout>>(undefined)
  const hover = (highlight: Highlight | null) => {
    clearTimeout(dismiss.current)
    // Allow the pointer to cross the gutter to the inspection preview.
    if (!highlight && hovered?.preview) dismiss.current = setTimeout(() => setHovered(null), 250)
    else setHovered(highlight)
  }
  return (
    <References.Provider value={{ references, titles, articleRef, active: hovered ?? focused, hover, focus }}>
      <article className="h-entry" ref={articleRef}>{children}</article>
      <aside className="article-sidebar" aria-label="Books and article references">
        {books}
        {citations.length > 0 && <ArticleReferenceWell citations={citations} />}
      </aside>
    </References.Provider>
  )
}
