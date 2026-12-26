import { ToastProvider } from '@althobe/ui/components';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError } from './api';
import { createAppRouter } from './router';
import { UpdateNotice, watchForUpdates } from './update';
import { forgetUsage, startUsage, trackPage } from './usage';
import './styles.css';

const queryClient = new QueryClient({
  defaultOptions: {
    // Business refusals (4xx) are answers, not network blips: never retry them.
    queries: {
      // Each request crosses the internet (~0.5 s from Syria); a page opened again within 30 s
      // shows what it has without asking. Every save refreshes what it changed regardless.
      staleTime: 30_000,
      retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
      // ADR-026: with no internet, still ask: the till answers from what it kept. React Query's
      // default would pause every request instead and leave the till on «جارٍ التحميل».
      networkMode: 'always',
    },
    mutations: { networkMode: 'always' },
  },
});
const router = createAppRouter(queryClient);

// ADR-031: which pages are used and where people get stuck, to improve them.
router.subscribe('onResolved', ({ pathChanged }) => {
  const route = router.state.matches.at(-1)?.fullPath;
  if (route === '/login') forgetUsage();
  else if (pathChanged && route) trackPage(route);
});
startUsage();

// ADR-026: keeps the app's page and files on this computer, so the till opens without internet.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
}

// Says when a newer release is there. This file is in the built entry script, so its own address
// is the release this page runs.
if (import.meta.env.PROD) watchForUpdates(new URL(import.meta.url).pathname);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <RouterProvider router={router} />
        <UpdateNotice />
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
