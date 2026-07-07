import { type ReactNode } from 'react';
import { Layout, LayoutPanel, LayoutHeader, LayoutContent } from '@astryxdesign/core/Layout';
import { List, ListItem } from '@astryxdesign/core/List';
import { Heading } from '@astryxdesign/core/Heading';

/**
 * Placeholder sidebar items — will be wired to company data in T5.
 */
const SIDEBAR_ITEMS = [
  { label: '회사 A', description: '스터디 그룹' },
  { label: '회사 B', description: '컨설팅' },
  { label: '회사 C', description: 'IT 서비스' },
] as const;

interface AppShellProps {
  /** Route outlet rendered in the content area. */
  children: ReactNode;
}

/**
 * Application shell layout with sidebar navigation and header.
 *
 * Composes Astryx Layout + LayoutPanel (sidebar) + LayoutHeader + LayoutContent.
 * The sidebar shows a placeholder company list (List + ListItem)
 * that will be connected to real data in T5.
 */
export const AppShell = ({ children }: AppShellProps): ReactNode => (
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
          <List header="회사 목록" density="balanced">
            {SIDEBAR_ITEMS.map((item) => (
              <ListItem
                key={item.label}
                label={item.label}
                description={item.description}
              />
            ))}
          </List>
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