import { useId } from "react";

/** The Exgalidraw mark: a hand-drawn diamond enclosing code brackets. */
export function BrandMark({ size = 32, title }: { size?: number; title?: string }) {
  const id = useId();
  return <svg width={size} height={size} viewBox="0 0 512 512" role={title ? "img" : undefined}
    aria-label={title} aria-hidden={title ? undefined : true}>
    <defs>
      <linearGradient id={`${id}-fill`} x1=".15" y1="0" x2=".85" y2="1">
        <stop offset="0" stopColor="#8f80ff" /><stop offset="1" stopColor="#4c37d4" />
      </linearGradient>
      <linearGradient id={`${id}-shine`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#fff" stopOpacity=".22" /><stop offset=".5" stopColor="#fff" stopOpacity="0" />
      </linearGradient>
    </defs>
    <rect width="512" height="512" rx="116" fill={`url(#${id}-fill)`} />
    <rect width="512" height="512" rx="116" fill={`url(#${id}-shine)`} />
    <path d="M256 100 C304 150 354 200 408 254 C356 306 306 356 256 408 C206 358 156 308 104 256 C154 206 206 154 262 100"
      fill="none" stroke="#fff" strokeWidth="30" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M220 208 L176 254 L220 300 M292 208 L336 254 L292 300"
      fill="none" stroke="#ffcf5c" strokeWidth="30" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

/** Welcome-screen logo: the mark followed by the wordmark in the canvas handwriting font. */
export function BrandLogo() {
  return <div className="exgalidraw-logo">
    <BrandMark size={46} />
    <span className="exgalidraw-logo-text">Exgalidraw</span>
  </div>;
}
