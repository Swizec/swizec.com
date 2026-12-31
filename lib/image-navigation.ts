const IMAGE_PATH = /\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i

// Keep absolute URLs on Timber Link's normal validation path.
export function isLocalImageHref(href: string) {
  const path = href.split(/[?#]/, 1)[0]
  return IMAGE_PATH.test(path) && !/^[^/]*:|^[\\/]{2}/.test(path)
}

// Timber intercepts even plain anchors via the Navigation API. Its fallback
// after fetching an image as RSC leaves the router suspended on a cached Back.
// Register before Timber boots so clicks and Forward load the image natively.
export const imageNavigationScript = `
window.navigation?.addEventListener("navigate", event => {
  if (!event.canIntercept || event.destination.sameDocument || event.formData || event.downloadRequest != null) return
  const url = new URL(event.destination.url)
  if (url.origin === location.origin && ${IMAGE_PATH}.test(url.pathname)) {
    event.stopImmediatePropagation()
  }
})
`
