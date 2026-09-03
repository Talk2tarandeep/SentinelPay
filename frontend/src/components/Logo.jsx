import { useId } from 'react'

/**
 * SentinelPay mark.
 *
 * A shield built from concentric detection rings around an S monogram, with two
 * full-width slots cut horizontally through the whole figure. Those slots are
 * the point of the design: they sever the shield's flanks into free-standing
 * wings and split the rings into stacked arcs, so the mark reads as a scan in
 * progress rather than a static badge.
 *
 * Two variants, because a figure with this much interior detail turns to mush
 * below about 28px:
 *
 *   full     shield + rings + slots + monogram. 28px and up.
 *   compact  solid shield, monogram knocked out. Crisp at 16px.
 *
 * `variant="auto"` (the default) picks by size, so callers just pass a size.
 *
 * A NOTE ON THE COLOUR. The mark is crimson-to-magenta, and this app already
 * spends red on its most important signal: high risk. Measured against the
 * status palette, the brand magenta sits ΔE 12.0 from status-critical red under
 * normal vision — below the 15 separation floor — and 5.9 under tritanopia,
 * which is indistinguishable. So the gradient is confined to the logo, where
 * the shield silhouette carries the identity and no hue comparison is being
 * asked of the reader. Interactive chrome (active nav, links, focus rings)
 * stays teal. In a fraud console red must mean exactly one thing.
 */

const SHIELD = 'M50 4 L89 26 V53 C89 74 72 90 50 98 C28 90 11 74 11 53 V26 Z'
const MONOGRAM = 'M63 38 H46 a6.5 6.5 0 0 0 0 13 h8 a6.5 6.5 0 0 1 0 13 H37'
const MONOGRAM_BOLD = 'M63 37 H46 a7.5 7.5 0 0 0 0 15 h8 a7.5 7.5 0 0 1 0 15 H37'

function Gradient({ id }) {
  return (
    <linearGradient id={id} x1="50" y1="2" x2="50" y2="98" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stopColor="#F5253A" />
      <stop offset="50%" stopColor="#F02651" />
      <stop offset="100%" stopColor="#F52D82" />
    </linearGradient>
  )
}

export function Logo({ size = 32, variant = 'auto', className = '', title = 'SentinelPay' }) {
  // useId keeps gradient/mask ids unique per instance — without it a second
  // mounted copy would reference the first one's defs and render unfilled.
  const uid = useId().replace(/:/g, '')
  const g = `g${uid}`
  const m = `m${uid}`
  const compact = variant === 'compact' || (variant === 'auto' && size < 28)

  if (compact) {
    return (
      <svg
        width={size} height={size} viewBox="0 0 100 100" fill="none"
        xmlns="http://www.w3.org/2000/svg" className={className}
        role="img" aria-label={title}
      >
        <defs>
          <Gradient id={g} />
          <mask id={m}>
            <rect width="100" height="100" fill="white" />
            <path
              d={MONOGRAM_BOLD} stroke="black" strokeWidth="11" fill="none"
              strokeLinecap="round" strokeLinejoin="round"
            />
          </mask>
        </defs>
        <path d={SHIELD} fill={`url(#${g})`} mask={`url(#${m})`} />
      </svg>
    )
  }

  return (
    <svg
      width={size} height={size} viewBox="0 0 100 100" fill="none"
      xmlns="http://www.w3.org/2000/svg" className={className}
      role="img" aria-label={title}
    >
      <defs>
        <Gradient id={g} />
        {/* The two slots. Full width on purpose: they cut the shield's flanks
            as well as the rings, which is what produces the detached wings. */}
        <mask id={m}>
          <rect width="100" height="100" fill="white" />
          <rect x="0" y="32" width="100" height="6" fill="black" />
          <rect x="0" y="63" width="100" height="6" fill="black" />
        </mask>
      </defs>

      <g mask={`url(#${m})`}>
        <path d={SHIELD} stroke={`url(#${g})`} strokeWidth="8" fill="none" />
        <circle cx="50" cy="51" r="30" stroke={`url(#${g})`} strokeWidth="7" fill="none" />
        <circle cx="50" cy="51" r="18.5" stroke={`url(#${g})`} strokeWidth="7" fill="none" />
      </g>

      {/* The monogram is drawn over the slots, not through them — it is the one
          element that must stay continuous for the mark to read as an S. */}
      <path d={MONOGRAM} stroke={`url(#${g})`} strokeWidth="8" fill="none" strokeLinecap="butt" />
    </svg>
  )
}

/** Mark plus wordmark, for the sidebar and the mobile header. */
export function Wordmark({ size = 34, subtitle = 'Fraud console', className = '' }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <Logo size={size} />
      <span className="leading-tight">
        <span className="block text-sm font-semibold tracking-tight text-ink">SentinelPay</span>
        {subtitle && (
          <span className="block text-[10px] uppercase tracking-wider text-ink-3">{subtitle}</span>
        )}
      </span>
    </span>
  )
}

export default Logo
