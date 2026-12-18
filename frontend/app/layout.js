import './globals.css';
import '@/components/ui/login-form.css';
import Providers from '@/components/Providers';

export const metadata = {
  title: 'SIMKOS - Sistem Informasi Manajemen Kos & Kontrakan',
  description: 'Platform modern pencarian, reservasi, dan manajemen kos serta kontrakan.',
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  viewportFit: 'cover',
};

export default function RootLayout({ children }) {
  return (
    <html lang="id">
      <body>
        <a href="#main-content" className="skip-link">Lewati ke konten utama</a>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
