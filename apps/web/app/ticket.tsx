import { useId } from 'react'
import { PRICE } from './lab'

// A fixed pattern keeps the printed bars identical across server and browser renders.
const bars = Array.from({ length: 82 }, (_, i) => i).filter(
  (i) => Math.sin(i * 71) + Math.sin(i * 53) > -0.22,
)
const cut =
  'M9 0H389a11 11 0 0 0 22 0H491Q500 0 500 9V89a11 11 0 0 0 0 22V191Q500 200 491 200H411a11 11 0 0 0 -22 0H9Q0 200 0 191V111a11 11 0 0 0 0 -22V9Q0 0 9 0Z'

export function Ticket({ serial }: { serial: number }) {
  const id = useId().replaceAll(':', '')
  return (
    <svg
      className="ticket"
      viewBox="0 0 500 200"
      role="img"
      aria-label={'Solstice Music Festival, admit one, $' + PRICE + ', ticket ' + serial}
    >
      <defs>
        <clipPath id={id + 'cut'}>
          <path d={cut} />
        </clipPath>
        <linearGradient id={id + 'stock'} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#fff6e4" />
          <stop offset=".48" stopColor="#feeac7" />
          <stop offset="1" stopColor="#fff8eb" />
        </linearGradient>
      </defs>
      <g
        clipPath={'url(#' + id + 'cut)'}
        fill="#211810"
        fontFamily="var(--font-geist-mono), monospace"
      >
        <rect width="500" height="200" fill={'url(#' + id + 'stock)'} />
        <image href="/solstice.webp" width="400" height="200" />
        <g fill="#fff2d4">
          {Array.from({ length: 12 }, (_, i) => (
            <rect
              key={i}
              width="2.3"
              height="7.5"
              x="30"
              y="12"
              transform={'rotate(' + i * 30 + ' 31 23)'}
            />
          ))}
          <text x="49" y="26" fontSize="11.5" letterSpacing="2.8" fontWeight="700">
            MUSIC FESTIVAL
          </text>
          <text
            x="17"
            y="100"
            fontSize="73"
            fontFamily="Anton, sans-serif"
            letterSpacing="-1.6"
            textLength="219"
            lengthAdjust="spacingAndGlyphs"
          >
            SOLSTICE
          </text>
        </g>
        <g transform="translate(19 111)">
          <rect width="215" height="21" rx="3" fill="#221922" />
          <text
            fill="#ffeed2"
            x="107"
            y="14.5"
            textAnchor="middle"
            fontSize="11.5"
            fontWeight="600"
            letterSpacing=".5"
          >
            JUN 21 2027 · SAN FRANCISCO
          </text>
        </g>
        <path
          d="M400 11V190"
          stroke="#5f3825"
          strokeWidth="1.5"
          strokeDasharray="4 4"
          opacity=".75"
        />
        <g transform="translate(451 0)" textAnchor="middle">
          <text y="27" fontSize="11" letterSpacing="1.2" fontWeight="700">
            ADMIT ONE
          </text>
          <text
            y="56"
            fontFamily="var(--font-geist-sans), sans-serif"
            fontSize="28"
            fontWeight="780"
            letterSpacing="-1"
          >
            ${PRICE}
          </text>
          <g transform="translate(31 67) rotate(90)">
            {bars.map((i) => (
              <rect key={i} x={i * 1.23} width={i % 3 ? 1.34 : 0.8} height="62" />
            ))}
          </g>
          <text y="185" fontSize="11" letterSpacing="1" fontWeight="600">
            GA T-{serial}
          </text>
        </g>
        <path d={cut} fill="none" stroke="#fff1be" strokeOpacity=".44" strokeWidth="1.6" />
      </g>
    </svg>
  )
}
