import { type ReactNode, useState, type CSSProperties } from 'react';
import { useMediaQuery } from '@astryxdesign/core/hooks';
import {
  VStack,
  HStack,
  Layout,
  LayoutContent,
  LayoutPanel,
} from '@astryxdesign/core/Layout';
import { List, ListItem } from '@astryxdesign/core/List';
import { Heading } from '@astryxdesign/core/Text';
import { Toolbar } from '@astryxdesign/core/Toolbar';
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import {
  BuildingOfficeIcon,
  DocumentTextIcon,
  ChevronRightIcon,
  ArrowLeftIcon,
} from '@heroicons/react/24/outline';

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

const NAV_ITEMS = [
  { label: '업체 관리', icon: BuildingOfficeIcon },
  { label: '시스템로그', icon: DocumentTextIcon },
];

export const AppShell = ({ children }: AppShellProps): React.ReactElement => {
  const isNarrow = useMediaQuery('(max-width: 768px)');
  const [mobileView, setMobileView] = useState<'nav' | 'detail'>('nav');
  const [activeNav, setActiveNav] = useState('업체 관리');

  const selectNav = (label: string) => {
    setActiveNav(label);
    setMobileView('detail');
  };

  const navList = (
    <VStack gap={4} style={sideNavPadding}>
      <Heading level={2} style={sideNavHeading}>
        PaperGen System
      </Heading>
      <List density="spacious">
        {NAV_ITEMS.map((item) => (
          <ListItem
            key={item.label}
            label={item.label}
            startContent={<Icon icon={item.icon} />}
            endContent={
              isNarrow ? (
                <Icon icon={ChevronRightIcon} size="sm" color="secondary" />
              ) : undefined
            }
            isSelected={!isNarrow && activeNav === item.label}
            onClick={() => selectNav(item.label)}
          />
        ))}
      </List>
    </VStack>
  );

  if (isNarrow && mobileView === 'nav') {
    return (
      <Layout
        height="fill"
        style={fillViewport}
        content={<LayoutContent padding={2}>{navList}</LayoutContent>}
      />
    );
  }

  return (
    <Layout
      height="fill"
      contentWidth={1200}
      style={fillViewport}
      start={
        isNarrow ? undefined : (
          <LayoutPanel hasDivider padding={0}>
            {navList}
          </LayoutPanel>
        )
      }
      content={
        <LayoutContent padding={4}>
          {isNarrow && (
            <Toolbar
              label={`Back to PaperGen System — ${activeNav}`}
              gap={2}
              startContent={
                <HStack gap={2} vAlign="center">
                  <Button
                    label="Back to PaperGen System"
                    variant="ghost"
                    size="sm"
                    isIconOnly
                    icon={<Icon icon={ArrowLeftIcon} size="sm" />}
                    onClick={() => setMobileView('nav')}
                  />
                  <Heading level={2}>{activeNav}</Heading>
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
