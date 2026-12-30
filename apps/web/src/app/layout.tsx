import type { Metadata } from 'next';
import '@fontsource-variable/instrument-sans';
import '@fontsource-variable/newsreader';
import '@fontsource-variable/newsreader/standard-italic.css';
import '@fontsource-variable/jetbrains-mono';
import './globals.css';
import { ThemeProvider } from './components/theme-provider';
import { FormValidationProvider } from './components/form-validation-provider';
import { PageTransitionProvider } from './components/page-transition-provider';

export const metadata: Metadata = {
  title: 'Schoovanta | School operations, made clearer',
  description:
    'A clear school workspace for student records, fee plans, school-confirmed payment records and daily attendance.',
  icons: {
    icon: [{ url: '/brand/schoovanta-favicon.svg', type: 'image/svg+xml' }],
    shortcut: ['/brand/schoovanta-favicon.svg'],
    apple: [{ url: '/brand/schoovanta-favicon.svg', type: 'image/svg+xml' }],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <body>
        <script
          dangerouslySetInnerHTML={{
            __html:
              process.env.NEXT_PUBLIC_APP_ENV === 'development' &&
              process.env.NEXT_PUBLIC_DEV_PREVIEW === 'true'
                ? "try { sessionStorage.setItem('schoovanta_institution_slug', 'schoovanta-demo'); } catch {}"
                : '',
          }}
        />
        <ThemeProvider>
          <PageTransitionProvider>
            <FormValidationProvider>{children}</FormValidationProvider>
          </PageTransitionProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
