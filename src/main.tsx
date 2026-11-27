import { StrictMode, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import './styles.css';
import Join from './pages/Join';
import Play from './pages/Play';
import Live from './pages/Live';
import How from './pages/How';
import { Loading } from './ui';

const Tv = lazy(() => import('./pages/Tv'));
const Admin = lazy(() => import('./pages/admin/Admin'));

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
