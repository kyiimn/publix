import { createFileRoute } from '@tanstack/react-router';
import { Text } from '@astryxdesign/core/Text';

/**
 * Dept tab route — /system/companies/$companyUid/dept
 * Placeholder; full implementation comes in T6.
 */
export const Route = createFileRoute('/companies/$companyUid/dept')({
  component: DeptPage,
});

function DeptPage(): React.ReactElement {
  return <Text>Dept management</Text>;
}