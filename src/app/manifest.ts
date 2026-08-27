import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Server Control',
    short_name: 'Servers',
    description: 'pm2, git and Claude Code Remote Control across servers',
    start_url: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#F5F7FA',
    theme_color: '#2557D6',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
}
