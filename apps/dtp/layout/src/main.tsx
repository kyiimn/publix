import { StrictMode, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createRouter, RouterProvider } from '@tanstack/react-router';
import { configureApi } from '@publix/core';
import { routeTree } from './routeTree.gen';
import { AuthProvider, useAuth, setRouterForAuth } from './stores/auth-store';
import { registerLayoutLoaders } from './lib/layout-loader';
import { assetImageUrlLoader, releaseAssetImageCache } from './lib/asset-image-loader';
import './index.css';

configureApi({ getOrigin: () => import.meta.env.VITE_API_ORIGIN || '' });
registerLayoutLoaders({
  imageUrlLoader: assetImageUrlLoader,
  releaseImageCache: releaseAssetImageCache,
});

const INITIAL_AUTH_CONTEXT = {
  user: null,
  isAuthenticated: false,
  isLoading: true,
  login: async (): Promise<void> => undefined,
  logout: async (): Promise<void> => undefined,
  loadUser: async (): Promise<void> => undefined,
};

const router = createRouter({
  routeTree,
  context: { auth: INITIAL_AUTH_CONTEXT },
});

setRouterForAuth(router);

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

const InnerApp = (): ReactElement => {
  const auth = useAuth();
  return <RouterProvider router={router} context={{ auth }} />;
};

const App = (): ReactElement => (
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
