import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRouter, RouterProvider } from '@tanstack/react-router';
import { configureApi } from '@publix/core';
import { routeTree } from './routeTree.gen';
import './index.css';

configureApi({ getOrigin: () => import.meta.env.VITE_API_ORIGIN || '' });

const basepath = (import.meta.env.VITE_BASE_PATH as string | undefined) || '/';

const router = createRouter({
  routeTree,
  basepath,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('Root element #root not found');
}

createRoot(rootElement).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
