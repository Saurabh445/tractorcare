import type { Metadata } from 'next';
import localFont from 'next/font/local';
import type { ReactNode } from 'react';
import { Providers } from '@/components/providers';
import './globals.css';

// Self-hosted (SIL Open Font Licence, files and licences in ./fonts): Inter for everything, headings included. Nothing
// is fetched from a font service at run time.
const inter = localFont({
  variable: '--font-inter',
  display: 'swap',
  src: [
    { path: './fonts/Inter-Regular.woff2', weight: '400' },
    { path: './fonts/Inter-Medium.woff2', weight: '500' },
    { path: './fonts/Inter-SemiBold.woff2', weight: '600' },
    { path: './fonts/Inter-Bold.woff2', weight: '700' },
  ],
});

export const metadata: Metadata = { title: 'TractorMitra admin', description: 'Operations dashboard' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
