import { createFileRoute, useLocation, Outlet, Link } from '@tanstack/react-router';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { Heading } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/Layout';

type TabValue = 'dept' | 'user' | 'media';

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
    <VStack gap={4}>
      <Heading level={2}>회사 상세</Heading>
      <TabList value={currentTab} onChange={() => {}}>
        <Tab
          value="dept"
          label="부서"
          href={`/companies/${companyUid}/dept`}
          as={Link}
        />
        <Tab
          value="user"
          label="사용자"
          href={`/companies/${companyUid}/user`}
          as={Link}
        />
        <Tab
          value="media"
          label="매체"
          href={`/companies/${companyUid}/media`}
          as={Link}
        />
      </TabList>
      <Outlet />
    </VStack>
  );
}