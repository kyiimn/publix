import { createFileRoute, useLocation, Outlet } from '@tanstack/react-router';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { Heading } from '@astryxdesign/core/Heading';
import { VStack } from '@astryxdesign/core/Layout';
import * as stylex from '@stylexjs/stylex';

const styles = stylex.create({
  container: {
    paddingInline: 24,
    paddingTop: 16,
  },
  tabPanel: {
    paddingTop: 16,
  },
});

type TabValue = 'dept' | 'user' | 'media';

/**
 * Company detail layout — /system/companies/$companyUid
 * Renders a TabList with three tabs (부서, 사용자, 매체)
 * and an <Outlet /> for child routes.
 */
export const Route = createFileRoute('/companies/$companyUid')({
  component: CompanyDetailLayout,
});

function CompanyDetailLayout(): React.ReactElement {
  const { companyUid } = Route.useParams();
  const location = useLocation();

  const currentTab: TabValue = (() => {
    const suffix = location.pathname.split('/').pop() ?? '';
    if (suffix === 'user') return 'user';
    if (suffix === 'media') return 'media';
    return 'dept';
  })();

  return (
    <VStack gap={4} {...stylex.props(styles.container)}>
      <Heading level={2}>Company: {companyUid}</Heading>
      <TabList value={currentTab} onChange={() => { /* navigation via Tab href */ }}>
        <Tab value="dept" label="부서" href={`/companies/${companyUid}/dept`} />
        <Tab value="user" label="사용자" href={`/companies/${companyUid}/user`} />
        <Tab value="media" label="매체" href={`/companies/${companyUid}/media`} />
      </TabList>
      <div {...stylex.props(styles.tabPanel)}>
        <Outlet />
      </div>
    </VStack>
  );
}