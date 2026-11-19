import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRouter, RouterProvider } from '@tanstack/react-router';
import { configureApi } from '@publix/core';
import { routeTree } from './routeTree.gen';
import { AuthProvider, useAuth, setRouterForAuth } from './stores/auth-store';
import { registerLayoutLoaders } from './lib/layout-loader';
import { normalizeBasePath } from './lib/base-path';
import { preventRefresh } from './lib/prevent-refresh';
import './index.css';

configureApi({ getOrigin: () => import.meta.env.VITE_API_ORIGIN || '' });
preventRefresh();

// Register custom API loaders before any FontLoader/ColorRegistry.init() call.
// This replaces the default fetch('fonts.json') / fetch('color.json') with
// calls to /code/font-info and /code/color-info.
registerLayoutLoaders();

const basepath = normalizeBasePath(import.meta.env.VITE_BASE_PATH);

const router = createRouter({
  routeTree,
  basepath,
  context: { auth: undefined! },
});

setRouterForAuth(router);

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

const InnerApp = (): React.ReactElement => {
  const auth = useAuth();
  return <RouterProvider router={router} context={{ auth }} />;
};

const App = (): React.ReactElement => (
  <StrictMode>
    <AuthProvider>
      <InnerApp />
    </AuthProvider>
  </StrictMode>
);

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('Root element #root not found');
}

createRoot(rootElement).render(<App />);