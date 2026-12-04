import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'Postula',
  description:
    'Encuentra licitaciones del SECOP II a las que tu pyme puede presentarse, ordenadas por relevancia.',
  // Follow the OS text size (Dynamic Type, Android font scale); sizes are in rem.
  other: { 'text-scale': 'scale' },
};

// Native controls (select pickers, file inputs, scrollbars) follow the page's theme.
export const viewport: Viewport = { colorScheme: 'light dark' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
