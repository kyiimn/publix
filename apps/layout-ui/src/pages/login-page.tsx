import * as React from 'react';

import { Button } from '@publix/ui';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@publix/ui';
import { Logo } from '@publix/ui';
import { Input } from '@publix/ui';
import { Label } from '@publix/ui';
import { getErrorMessage } from '@/lib/api';
import { useAuth } from '@/stores/auth-store';

export const LoginPage = (): React.ReactElement => {
  const [id, setId] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [isLoading, setIsLoading] = React.useState(false);
  const { login } = useAuth();

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);
    setIsLoading(true);
    try {
      await login(id, password);
    } catch (err: unknown) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
      <div className="w-full max-w-sm">
        <Card className="shadow-2xl">
          <CardHeader className="mb-6">
            <CardTitle className="flex flex-row items-end mb-1 justify-center gap-2">
              <div className="flex items-center -ml-2">
                <Logo className="size-12" />
              </div>
              <h1 className="mb-1 text-3xl font-bold tracking-tight">
                PUBLIX
              </h1>
            </CardTitle>
            <CardDescription className="justify-center text-center">
              서비스를 이용하기 위해 로그인이 필요합니다.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form className="flex flex-col gap-6" onSubmit={handleSubmit}>
              <div className="flex flex-row gap-2">
                <div className="flex items-center w-16">
                  <Label htmlFor="id">ID</Label>
                </div>
                <Input
                  id="id"
                  type="text"
                  required
                  value={id}
                  onChange={(event) => setId(event.target.value)}
                />
              </div>
              <div className="flex flex-row gap-2">
                <div className="flex items-center w-16">
                  <Label htmlFor="password">비밀번호</Label>
                </div>
                <Input
                  id="password"
                  type="password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </div>
              {error && (
                <div className="text-destructive text-sm">{error}</div>
              )}
              <Button type="submit" className="w-full" disabled={isLoading}>
                로그인
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};