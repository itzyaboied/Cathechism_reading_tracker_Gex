import { defineManifest } from '@crxjs/vite-plugin';
import pkg from './package.json';

const MATCHES = [
  'https://www.vatican.va/archive/ENG0015/*',
  'https://www.vatican.va/archive/compendium_ccc/documents/archive_2005_compendium-ccc_en.html*',
];

export default defineManifest({
  manifest_version: 3,
  name: 'Catechism Reading Tracker',
  version: pkg.version,
  description:
    'Tracks your reading progress through the Catechism of the Catholic Church and its Compendium on vatican.va, privately.',
  icons: {
    16: 'icons/icon-16.png',
    32: 'icons/icon-32.png',
    48: 'icons/icon-48.png',
    128: 'icons/icon-128.png',
  },
  action: {
    default_title: 'Catechism Reading Tracker',
    default_popup: 'src/popup/popup.html',
    default_icon: {
      16: 'icons/icon-16.png',
      32: 'icons/icon-32.png',
    },
  },
  background: {
    service_worker: 'src/background/service-worker.ts',
    type: 'module',
  },
  content_scripts: [
    {
      matches: MATCHES,
      js: ['src/content/main.ts'],
      run_at: 'document_idle',
    },
  ],
  permissions: ['storage'],
});
