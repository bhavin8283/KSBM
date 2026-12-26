import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        // Prompt background check for updated shell worker without interrupting the user
        void reg.update().catch(() => {});
      })
      .catch(() => {
        // Ignore service worker registration errors in restricted preview iframes
      });
  });
}

createRoot(document.getElementById('root')!).render(<App />);
