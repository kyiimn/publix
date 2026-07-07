import { type ReactNode, useCallback, useEffect, useState, type CSSProperties } from 'react';
import { useLocation, Link as RouterLink } from '@tanstack/react-router';
import { useMediaQuery } from '@astryxdesign/core/hooks';
import {
  Layout,
  LayoutPanel,
  LayoutHeader,
  LayoutContent,
  VStack,
  HStack,
} from '@astryxdesign/core/Layout';
import { List, ListItem } from '@astryxdesign/core/List';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { Toolbar } from '@astryxdesign/core/Toolbar';
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { fetchApi } from '../../lib/api';
import type { CompanyResponse, CompanyListResponse } from '@paper-gen/dto';
import { ArrowLeftIcon, BuildingOfficeIcon } from '@heroicons/react/24/outline';

interface AppShellProps {
  children: ReactNode;
}

const fillViewport: CSSProperties = {
  minHeight: '100dvh',
};

const sideNavPadding: CSSProperties = {
  paddingBlock: 'var(--spacing-4)',
  paddingInline: 'var(--spacing-3)',
};

const sideNavHeading: CSSProperties = {
  marginInline: 'var(--spacing-4)',
};

const navLinkStyle: CSSProperties = {
  textDecoration: 'none',
  color: 'inherit',
  display: 'block',
};

export const AppShell = ({ children }: AppShellProps): ReactNode => {
  const isNarrow = useMediaQuery('(max-width: 768px)');
  const [mobileView, setMobileView] = useState<'nav' | 'detail'>('nav');
  const [companies, setCompanies] = useState<CompanyResponse[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const location = useLocation();

  const loadCompanies = useCallback(async () => {
    setIsLoading(true);
    setHasError(false);
    try {
      const result = await fetchApi<CompanyListResponse>('/company');
      setCompanies(result?.items ?? []);
    } catch {
      setHasError(true);
      setCompanies([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCompanies();
  }, [loadCompanies]);

  const activeCompanyUid = location.pathname.split('/')[2] ?? '';

  const selectCompany = () => {
    if (isNarrow) {
      setMobileView('detail');
    }
  };

  const navList = (
    <VStack gap={4} style={sideNavPadding}>
      <Heading level={2} style={sideNavHeading}>
        회사 목록
      </Heading>
      <List density="spacious">
        {isLoading ? (
          <>
            <ListItem
              label={<Skeleton height={14} width={80} radius={1} />}
              description={<Skeleton height={10} width={40} radius={1} />}
            />
            <ListItem
              label={<Skeleton height={14} width={60} radius={1} />}
              description={<Skeleton height={10} width={36} radius={1} />}
            />
            <ListItem
              label={<Skeleton height={14} width={72} radius={1} />}
              description={<Skeleton height={10} width={44} radius={1} />}
            />
          </>
        ) : hasError ? (
          <VStack gap={3} style={{ paddingInline: 'var(--spacing-4)' }}>
            <Text type="body" color="secondary">
              회사를 불러올 수 없습니다.
            </Text>
            <Button
              label="다시 시도"
              variant="secondary"
              size="sm"
              onClick={loadCompanies}
            />
          </VStack>
        ) : (
          companies.map((company) => {
            const href = `/companies/${company.uid}`;
            return (
              <RouterLink
                key={company.uid}
                to={href}
                style={navLinkStyle}
                onClick={selectCompany}
              >
                <ListItem
                  label={company.name}
                  description={company.isUse ? '활성' : '비활성'}
                  startContent={<Icon icon={BuildingOfficeIcon} size="sm" />}
                  isSelected={activeCompanyUid === company.uid}
                />
              </RouterLink>
            );
          })
        )}
      </List>
    </VStack>
  );

  if (isNarrow && mobileView === 'nav') {
    return (
      <Layout
        height="fill"
        style={fillViewport}
        header={
          <LayoutHeader hasDivider padding={4}>
            <Heading level={1}>시스템 관리</Heading>
          </LayoutHeader>
        }
        content={<LayoutContent padding={2}>{navList}</LayoutContent>}
      />
    );
  }

  return (
    <Layout
      height="fill"
      contentWidth={1200}
      style={fillViewport}
      header={
        <LayoutHeader hasDivider padding={4}>
          <Heading level={1}>시스템 관리</Heading>
        </LayoutHeader>
      }
      start={
        isNarrow ? undefined : (
          <LayoutPanel hasDivider padding={0} role="navigation" label="사이드바 네비게이션">
            {navList}
          </LayoutPanel>
        )
      }
      content={
        <LayoutContent padding={4}>
          {isNarrow && (
            <Toolbar
              label="회사 목록으로 돌아가기"
              gap={2}
              startContent={
                <HStack gap={2} vAlign="center">
                  <Button
                    label="회사 목록으로 돌아가기"
                    variant="ghost"
                    size="sm"
                    isIconOnly
                    icon={<Icon icon={ArrowLeftIcon} size="sm" />}
                    onClick={() => setMobileView('nav')}
                  />
                  <Heading level={2}>회사 상세</Heading>
                </HStack>
              }
            />
          )}
          {children}
        </LayoutContent>
      }
    />
  );
};