import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { Layout, LayoutPanel, LayoutHeader, LayoutContent } from '@astryxdesign/core/Layout';
import { List, ListItem } from '@astryxdesign/core/List';
import { Heading } from '@astryxdesign/core/Heading';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { fetchApi, ApiError } from '../../lib/api';
import type { CompanyResponse, CompanyListResponse } from '@paper-gen/dto';

interface AppShellProps {
  children: ReactNode;
}

/**
 * Application shell layout with sidebar navigation and header.
 * The sidebar shows a live company list fetched from the API.
 * Clicking a company navigates to /companies/:uid.
 */
export const AppShell = ({ children }: AppShellProps): ReactNode => {
  const [companies, setCompanies] = useState<CompanyResponse[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const loadCompanies = useCallback(async () => {
    setIsLoading(true);
    try {
      const result = await fetchApi<CompanyListResponse>('/company');
      setCompanies(result?.items ?? []);
    } catch (_err) {
      // Sidebar silently fails — main content handles its own errors
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCompanies();
  }, [loadCompanies]);

  const sidebarContent = isLoading ? (
    <List header="회사 목록" density="balanced">
      <ListItem label={<Skeleton height={14} width={80} radius={1} />} description={<Skeleton height={10} width={40} radius={1} />} />
      <ListItem label={<Skeleton height={14} width={60} radius={1} />} description={<Skeleton height={10} width={36} radius={1} />} />
      <ListItem label={<Skeleton height={14} width={72} radius={1} />} description={<Skeleton height={10} width={44} radius={1} />} />
    </List>
  ) : (
    <List header="회사 목록" density="balanced">
      {companies.map((company) => (
        <ListItem
          key={company.uid}
          label={company.name}
          description={company.isUse ? '활성' : '비활성'}
          href={`/companies/${company.uid}`}
        />
      ))}
    </List>
  );

  return (
    <Layout
      height="fill"
      header={
        <LayoutHeader hasDivider role="banner">
          <Heading level={1}>시스템 관리</Heading>
        </LayoutHeader>
      }
      start={
        <LayoutPanel hasDivider role="navigation" label="사이드바 네비게이션" width={240}>
          <nav>
            {sidebarContent}
          </nav>
        </LayoutPanel>
      }
      content={
        <LayoutContent role="main" padding={4}>
          {children}
        </LayoutContent>
      }
    />
  );
};