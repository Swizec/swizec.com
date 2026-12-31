"use client"

import { Link } from "@timber-js/app/client"
import type { AnchorHTMLAttributes, MouseEvent } from "react"
import { isLocalImageHref } from "../lib/image-navigation"
import { trackEvent } from "../lib/track"

export function SmartLink({
  href,
  plausibleEvent,
  onClick,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & { plausibleEvent?: string }) {
  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    if (plausibleEvent) trackEvent(plausibleEvent)
    onClick?.(event)
  }

  // Authored links to full-size images must also skip Link's hover prefetch
  // and click handler.
  if (href && isLocalImageHref(href)) {
    return <a href={href} onClick={handleClick} {...props} />
  }
  return <Link href={href ?? "#"} prefetch onClick={handleClick} {...props} />
}
