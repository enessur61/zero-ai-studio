import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { localPreviewVersion } from './lib/studioSession.ts';
import './index.css';

createRoot(document.getElementById('root')!).render(<App />);

if ('serviceWorker' in navigator && import.meta.env.PROD && !localPreviewVersion()) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((error: unknown) => {
      console.warn('ZERO offline shell could not be registered:', error);
    });
  });
}
