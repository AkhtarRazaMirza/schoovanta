import type { Metadata } from 'next';
import './globals.css';
import './platform-dark-theme.css';
import './platform-light-theme.css';
import { ThemeProvider } from './components/theme-provider';
import { FormValidationProvider } from './components/form-validation-provider';

export const metadata: Metadata = {
  title: 'Schoovanta | School operations, made clearer',
  description:
    'A clear school workspace for student records, fee plans, school-confirmed payment records and daily attendance.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" data-theme="light">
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
          <FormValidationProvider>{children}</FormValidationProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
