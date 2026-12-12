/** The Exgalidraw mark: a hand-drawn diamond enclosing code brackets. */
export function BrandMark({ size = 32, title }: { size?: number; title?: string }) {
  return <svg width={size} height={size} viewBox="0 0 512 512" role={title ? "img" : undefined}
    aria-label={title} aria-hidden={title ? undefined : true}>
    <rect width="512" height="512" rx="112" fill="#6965db" />
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d="M256 92 C306 142 356 196 414 254 C358 308 308 362 256 420 C206 366 154 310 98 256 C152 204 204 148 260 94"
        stroke="#fff" strokeWidth="24" />
      <path d="M254 104 C300 150 350 204 398 252" stroke="#fff" strokeWidth="10" opacity=".55" />
      <path d="M222 204 L178 254 L222 304 M290 204 L334 254 L290 304" stroke="#ffec99" strokeWidth="26" />
    </g>
  </svg>;
}

/** Welcome-screen logo: the mark followed by the wordmark in the canvas handwriting font. */
export function BrandLogo() {
  return <div className="exgalidraw-logo">
    <BrandMark size={46} />
    <span className="exgalidraw-logo-text">Exgalidraw</span>
  </div>;
}
