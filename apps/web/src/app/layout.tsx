import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Schoovanta',
  description: 'A focused school operations platform.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
