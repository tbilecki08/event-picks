import { StrictMode, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import './styles.css';
import Join from './pages/Join';
import Play from './pages/Play';
import Live from './pages/Live';
import How from './pages/How';
import { Loading } from './ui';

// After a new deploy, a page opened earlier may ask for files that no longer exist.
// Reload once to pick up the new version instead of showing a blank screen.
function reloadOnce() {
  try {
    const last = Number(sessionStorage.getItem('pb_reloaded_at') || 0);
    if (Date.now() - last < 30000) return; // avoid reload loops
    sessionStorage.setItem('pb_reloaded_at', String(Date.now()));
  } catch {}
  window.location.reload();
}
window.addEventListener('vite:preloadError', (e) => { e.preventDefault(); reloadOnce(); });
const lazyPage = <T,>(load: () => Promise<T>) => lazy(() => load().catch((err) => { reloadOnce(); throw err; }) as any);

const Tv = lazyPage(() => import('./pages/Tv'));
const Admin = lazyPage(() => import('./pages/admin/Admin'));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<Join />} />
          <Route path="/play" element={<Play />} />
          <Route path="/live" element={<Live />} />
          <Route path="/how" element={<How />} />
          <Route path="/tv" element={<Tv />} />
          <Route path="/admin/*" element={<Admin />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  </StrictMode>,
);
