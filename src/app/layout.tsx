import type { Metadata, Viewport } from 'next';
import './globals.css';
import { RegisterSW } from '@/components/RegisterSW';
import { DemoBanner } from '@/components/DemoBanner';

export const metadata: Metadata = {
  title: 'Server Control',
  description: 'pm2, git and Claude Code Remote Control across servers',
  applicationName: 'Server Control',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    title: 'Servers',
    statusBarStyle: 'black-translucent',
  },
  icons: {
    icon: [{ url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover', // lets us pad for the Dynamic Island and home indicator ourselves
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F5F7FA' },
    { media: '(prefers-color-scheme: dark)', color: '#0F1318' },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <DemoBanner />
        {children}
        <RegisterSW />
      </body>
    </html>
  );
}
