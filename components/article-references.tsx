"use client"

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { SmartLink } from "./link"

export type ArticleReference = { number: number; href: string; title: string }

type ReferenceContext = {
  references: ArticleReference[]
  encountered: Set<number>
  active: number | null
  hover: (number: number | null) => void
  focus: (number: number | null) => void
  updateTitles: (references: ArticleReference[]) => void
}

const References = createContext<ReferenceContext | null>(null)

function sourceAddress(href: string) {
  return href.replace(/^https?:\/\//, "").replace(/^www\./, "")
}

export function ArticleReferenceList({ mobile = false }: { mobile?: boolean }) {
  const context = useContext(References)
  const listRef = useRef<HTMLOListElement>(null)
  const active = context?.active

  // Bring a hovered citation into the independently scrollable source list,
  // without moving the article or stealing keyboard focus.
  useEffect(() => {
    if (mobile || active == null) return
    const list = listRef.current
    const item = list?.querySelector<HTMLElement>(`[data-source-number="${active}"]`)
    if (!list || !item) return
    const listBox = list.getBoundingClientRect()
    const itemBox = item.getBoundingClientRect()
    if (itemBox.top < listBox.top) list.scrollTop += itemBox.top - listBox.top
    else if (itemBox.bottom > listBox.bottom) list.scrollTop += itemBox.bottom - listBox.bottom
  }, [active, mobile, context?.references])

  if (!context || context.references.length === 0) return null
  const { references, encountered, hover, focus } = context
  const visible = mobile
    ? references
    : references.filter((reference) => encountered.has(reference.number) || active === reference.number)

  return (
    <section
      className={`article-references article-references-${mobile ? "mobile" : "desktop"}`}
      aria-label="Article references"
    >
      <h2>References</h2>
      {!mobile && visible.length === 0 && (
        <p className="article-references-hint">Sources appear here as you read.</p>
      )}
      <ol ref={listRef}>
        {visible.map((reference) => (
          <li key={reference.number} data-source-number={reference.number}>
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
  const [encountered, setEncountered] = useState<Set<number>>(() => new Set())
  const [hovered, hover] = useState<number | null>(null)
  const [focused, focus] = useState<number | null>(null)
  const active = hovered ?? focused
  const articleRef = useRef<HTMLElement>(null)

  useEffect(() => {
    const article = articleRef.current
    if (!article) return
    const links = [...article.querySelectorAll<HTMLAnchorElement>("a[data-reference-number]")]
    let frame = 0

    // A scroll-position check also catches fast scrolling, restored positions,
    // and fragment navigation that skip past an IntersectionObserver target.
    const collect = () => {
      frame = 0
      const readingEdge = window.innerHeight * 0.85
      const reached = links
        .filter((link) => link.getBoundingClientRect().top < readingEdge)
        .map((link) => Number(link.dataset.referenceNumber))
      setEncountered((previous) => {
        if (reached.every((number) => previous.has(number))) return previous
        return new Set([...previous, ...reached])
      })
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(collect) }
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

    collect()
    window.addEventListener("scroll", schedule, { passive: true })
    window.addEventListener("resize", schedule)
    article.addEventListener("mouseover", enter)
    article.addEventListener("mouseout", leave)
    article.addEventListener("focusin", enter)
    article.addEventListener("focusout", leave)
    const resize = new ResizeObserver(schedule)
    resize.observe(article)
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      window.removeEventListener("scroll", schedule)
      window.removeEventListener("resize", schedule)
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
    <References.Provider value={{ references, encountered, active, hover, focus, updateTitles }}>
      <article ref={articleRef}>{children}</article>
      <aside className="article-sidebar" aria-label="Books and article references">
        {books}
        <ArticleReferenceList />
      </aside>
    </References.Provider>
  )
}
