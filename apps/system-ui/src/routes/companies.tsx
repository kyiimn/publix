import { createFileRoute } from '@tanstack/react-router';
import { Heading } from '@astryxdesign/core/Heading';
import { VStack } from '@astryxdesign/core/Layout';

/**
 * Company list route — /system/companies
 * Placeholder; full Table implementation comes in T5.
 */
export const Route = createFileRoute('/companies')({
  component: CompanyListPage,
});

function CompanyListPage(): React.ReactElement {
  return (
    <VStack gap={4}>
      <Heading level={1}>Company list</Heading>
    </VStack>
  );
}