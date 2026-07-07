import { createFileRoute } from '@tanstack/react-router';
import { Heading } from '@astryxdesign/core/Heading';
import { VStack } from '@astryxdesign/core/Layout';
import { CompanyTable } from '../components/company/CompanyTable';

export const Route = createFileRoute('/companies')({
  component: CompanyListPage,
});

function CompanyListPage(): React.ReactElement {
  return (
    <VStack gap={4}>
      <Heading level={1}>회사 관리</Heading>
      <CompanyTable />
    </VStack>
  );
}