"use client"

import {
  createContext,
  Suspense,
  use,
  useContext,
  useEffect,
  useId,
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
  return (
    <SmartLink
      {...props}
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
          </li>
        ))}
      </ol>
    </section>
  )
}

function MobileArticleReferences({ citations }: { citations: number[] }) {
  const { articleRef, references, hover, focus } = useContext(References)!
  const [visibleNumbers, setVisibleNumbers] = useState<number[]>([])
  const [openedNumbers, setOpenedNumbers] = useState<number[]>([])
  const dialogRef = useRef<HTMLDialogElement>(null)
  const dialogId = useId()

  useEffect(() => {
    const article = articleRef.current
    if (!article) return
    const mobile = window.matchMedia("(max-width: 960px)")
    // The superscript follows the last line of a wrapping link. Leave room
    // below it for the trigger and the phone's safe area.
    const markers = article.querySelectorAll(".article-reference-link .article-reference-marker")
    const visible = new Set<Element>()
    const observer = new IntersectionObserver((entries) => {
      if (!mobile.matches) return
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target)
        else visible.delete(entry.target)
      }
      // Keep repeated sources in reading order, even when scrolling up.
      const nearby = citations.filter((_, id) => visible.has(markers[id]))
      setVisibleNumbers([...new Set(nearby)])
    }, { rootMargin: "0px 0px -88px 0px" })

    function observe() {
      if (mobile.matches) {
        markers.forEach((marker) => observer.observe(marker))
      } else {
        observer.disconnect()
        visible.clear()
        setVisibleNumbers([])
        dialogRef.current?.close()
      }
    }
    if (mobile.matches) observe()
    mobile.addEventListener("change", observe)
    return () => {
      observer.disconnect()
      mobile.removeEventListener("change", observe)
    }
  }, [articleRef, citations])

  const count = visibleNumbers.length
  return (
    <>
      <button
        type="button"
        className="article-reference-mobile-trigger"
        hidden={!count}
        aria-haspopup="dialog"
        aria-controls={dialogId}
        aria-label={`Sources here: ${count} ${count === 1 ? "source" : "sources"} in this part of the article`}
        onClick={() => {
          // Freeze the selected passage while titles continue streaming.
          setOpenedNumbers(visibleNumbers)
          dialogRef.current?.showModal()
        }}
      >
        Sources here <span className="article-reference-mobile-count">{count}</span>
      </button>
      <dialog
        ref={dialogRef}
        id={dialogId}
        className="article-reference-mobile-sheet"
        aria-labelledby={`${dialogId}-title`}
        onClose={() => {
          setOpenedNumbers([])
          hover(null)
          focus(null)
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget || (event.target as Element).closest("a")) {
            event.currentTarget.close()
          }
        }}
      >
        <div className="article-reference-mobile-panel">
          <header className="article-reference-mobile-header">
            <div>
              <h2 id={`${dialogId}-title`}>Sources here</h2>
              <p>In this part of the article</p>
            </div>
            <button type="button" autoFocus onClick={() => dialogRef.current?.close()} aria-label="Close sources">✕</button>
          </header>
          <div className="article-references article-reference-mobile-list">
            <ol>
              {openedNumbers.map((number) => (
                <li key={number}><ReferenceSource reference={references[number - 1]} /></li>
              ))}
            </ol>
          </div>
        </div>
      </dialog>
    </>
  )
}

function ArticleReferenceWell({ citations, books }: { citations: number[]; books: ReactNode }) {
  const { articleRef, references, active } = useContext(References)!
  const listRef = useRef<HTMLOListElement>(null)

  useEffect(() => {
    const article = articleRef.current
    const list = listRef.current
    if (!article || !list) return
    const sidebar = list.closest(".article-sidebar")!
    const frame = sidebar.querySelector(".article-sidebar-sticky")!
    const clearArea = sidebar.querySelector(".article-reference-clear-area")!
    const rows = Array.from(list.children) as HTMLLIElement[]
    const texts = article.querySelectorAll<HTMLElement>(".article-reference-link .article-reference-text")

    // The list shares the article's scroll position, including during touch
    // momentum. Only a layout change can move a card relative to its line.
    const measure = () => {
      const origin = list.getBoundingClientRect().top
      const positions = layoutReferenceCallouts(rows.map((row, id) => {
        const lines = texts[id].getClientRects()
        const line = lines[lines.length - 1] ?? texts[id].getBoundingClientRect()
        return { top: line.top - origin, height: row.getBoundingClientRect().height }
      }))
      positions.forEach((top, id) => { rows[id].style.top = `${top}px` })
      list.style.visibility = "visible"
    }

    // The sticky frame covers the books and fades. Use its clear portion
    // for keyboard focus and hover previews only, never for positioning.
    let visibility: IntersectionObserver | undefined
    const resize = new ResizeObserver(entries => {
      if (!list.offsetWidth) {
        visibility?.disconnect()
        return
      }
      if (entries.some(entry => entry.target !== clearArea)) measure()
      if (!entries.some(entry => entry.target === clearArea)) return
      const bounds = frame.getBoundingClientRect()
      const clear = clearArea.getBoundingClientRect()
      visibility?.disconnect()
      visibility = new IntersectionObserver(entries => {
        for (const entry of entries) {
          const visible = entry.intersectionRatio >= 1
          entry.target.toggleAttribute("data-clear", visible)
          entry.target.querySelector("a")!.tabIndex = visible ? 0 : -1
        }
      }, {
        rootMargin: `${bounds.top - clear.top}px 0px ${clear.bottom - bounds.bottom}px 0px`,
        threshold: 1,
      })
      for (const row of rows) visibility.observe(row)
    })

    for (const element of [article, clearArea, ...rows]) resize.observe(element)
    return () => {
      resize.disconnect()
      visibility?.disconnect()
    }
  }, [articleRef, citations])

  const inspected = active?.preview && references[active.number - 1]
  return (
    <>
      <div className="article-sidebar-sticky">
        <div className="article-sidebar-header">
          {books}
          <h2 className="article-references-desktop">References</h2>
        </div>
        <div className="article-reference-stage article-references-desktop">
          <div className="article-reference-clear-area" />
          {inspected && (
            <div className="article-references article-reference-inspection">
              <ReferenceSource reference={inspected} preview />
            </div>
          )}
        </div>
      </div>
      <div className="article-references article-references-desktop article-reference-viewport">
        <ol ref={listRef} aria-label="Article references">
          {citations.map((number, id) => (
            <li key={id} data-citation-id={id} data-source-number={number}>
              <ReferenceSource reference={references[number - 1]} />
            </li>
          ))}
        </ol>
      </div>
    </>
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
      <article ref={articleRef}>{children}</article>
      <aside className="article-sidebar" aria-label="Books and article references">
        {citations.length ? <ArticleReferenceWell citations={citations} books={books} /> : books}
      </aside>
      {citations.length > 0 && <MobileArticleReferences citations={citations} />}
    </References.Provider>
  )
}
