'use client'

/* Apps & Scripts Technologies mark — the real brand logo image.
   Rendered at whatever size the caller needs; no background box, since the
   logo itself is a standalone mark (works on light or dark surfaces). */
export default function Logo({ size = 34 }) {
  return (
    <img
      src="/images/logo.png"
      alt="Apps & Scripts Technologies"
      style={{ width: size, height: size, objectFit: 'contain', flexShrink: 0 }}
    />
  )
}
