import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Enable Ctrl/Cmd + mouse wheel zoom inside the Electron desktop app (matching browser behavior)
if (typeof window !== 'undefined' && window.chatlyDesktop?.zoomStep) {
  window.addEventListener(
    'wheel',
    (event) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        if (event.deltaY !== 0) {
          window.chatlyDesktop?.zoomStep?.(event.deltaY < 0 ? 1 : -1)?.catch?.(() => {});
        }
      }
    },
    { passive: false }
  );
}

// Recover gracefully once if a new deployment invalidated cached lazy chunk URLs
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    try {
      const key = 'chatly_chunk_reload_at';
      const last = Number(window.sessionStorage.getItem(key) || '0');
      if (Date.now() - last > 15_000) {
        window.sessionStorage.setItem(key, String(Date.now()));
        window.location.reload();
      }
    } catch {
      window.location.reload();
    }
  });
}

createRoot(document.getElementById('root')!).render(<App />);
