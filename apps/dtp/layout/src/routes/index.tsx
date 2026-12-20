import * as React from 'react';
import { createFileRoute, Link, redirect } from '@tanstack/react-router';
import { fetchApi, getErrorMessage } from '@publix/core';
import type { TitleResponse } from '@publix/dtp-dto';
import { useAuth } from '@/stores/auth-store';

const TitleListPage = (): React.ReactElement => {
  const auth = useAuth();
  const [titles, setTitles] = React.useState<TitleResponse[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      try {
        const data = await fetchApi<{ items: TitleResponse[]; total: number }>('/titles?mine=true');
        if (!cancelled) setTitles(data?.items ?? []);
      } catch (err) {
        if (!cancelled) setError(getErrorMessage(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">출판물 목록</h1>
        <span className="text-sm text-muted-foreground">{auth.user?.name ?? ''}</span>
      </div>
      {error !== null && <div role="alert" className="text-sm text-destructive">{error}</div>}
      <ul className="divide-y rounded border">
        {titles.map((title) => (
          <li key={title.uid} className="flex items-center justify-between px-3 py-2">
            <Link
              to="/editions/$titleUid"
              params={{ titleUid: title.uid }}
              className="text-sm font-medium underline-offset-2 hover:underline"
            >
              {title.name}
            </Link>
            <span className="text-xs text-muted-foreground">{title.publicationType}</span>
          </li>
        ))}
        {loading && (
          <li className="px-3 py-6 text-center text-sm text-muted-foreground">불러오는 중...</li>
        )}
        {!loading && titles.length === 0 && (
          <li className="px-3 py-6 text-center text-sm text-muted-foreground">출판물이 없습니다.</li>
        )}
      </ul>
    </div>
  );
};

export const Route = createFileRoute('/')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (!context.auth.isAuthenticated) throw redirect({ to: '/login' });
  },
  component: TitleListPage,
});
