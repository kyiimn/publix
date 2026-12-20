import * as React from 'react';
import { createFileRoute, redirect } from '@tanstack/react-router';
import { Button, Input, Label } from '@publix/ui';
import { getErrorMessage } from '@publix/core';
import { useAuth } from '@/stores/auth-store';

const LoginPage = (): React.ReactElement => {
  const { login } = useAuth();
  const [loginId, setLoginId] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  const handleSubmit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await login(loginId, password);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 p-4">
      <form onSubmit={(e) => void handleSubmit(e)} className="w-full max-w-sm space-y-3 rounded border bg-background p-6">
        <h1 className="text-xl font-semibold">PUBLIX DTP</h1>
        <div className="space-y-1">
          <Label htmlFor="login-id">로그인 ID</Label>
          <Input
            id="login-id"
            value={loginId}
            onChange={(e) => setLoginId(e.target.value)}
            required
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="password">비밀번호</Label>
          <Input
            id="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        {error !== null && <div role="alert" className="text-xs text-destructive">{error}</div>}
        <Button type="submit" className="w-full" disabled={submitting}>
          로그인
        </Button>
      </form>
    </div>
  );
};

export const Route = createFileRoute('/login')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (context.auth.isAuthenticated) throw redirect({ to: '/' });
  },
  component: LoginPage,
});
