import type { Metadata } from 'next'
import { GeistSans } from 'geist/font/sans'
import { GeistMono } from 'geist/font/mono'
import './style.css'
export const metadata: Metadata = {
  title: 'Clara | The interactive crash test for AI agents',
  description:
    'Rewind a ticket purchase, break the network, and test how your agent handles uncertainty.',
}
export default function Root({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      data-theme="dark"
      className={GeistSans.variable + ' ' + GeistMono.variable}
      suppressHydrationWarning
    >
      <body>
        <script
          dangerouslySetInnerHTML={{
            __html:
              'try { if (localStorage.getItem("clara-theme")==="light") document.documentElement.dataset.theme="light" } catch {}',
          }}
        />
        {children}
      </body>
    </html>
  )
}
