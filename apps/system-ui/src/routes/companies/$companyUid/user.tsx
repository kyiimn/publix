import { createFileRoute } from '@tanstack/react-router';
import { Text } from '@astryxdesign/core/Text';

/**
 * User tab route — /system/companies/$companyUid/user
 * Placeholder; full implementation comes in T7.
 */
export const Route = createFileRoute('/companies/$companyUid/user')({
  component: UserPage,
});

function UserPage(): React.ReactElement {
  return <Text>User management</Text>;
}