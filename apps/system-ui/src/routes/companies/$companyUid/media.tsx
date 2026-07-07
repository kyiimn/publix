import { createFileRoute } from '@tanstack/react-router';
import { Text } from '@astryxdesign/core/Text';

/**
 * Media tab route — /system/companies/$companyUid/media
 * Placeholder; full implementation comes in T8.
 */
export const Route = createFileRoute('/companies/$companyUid/media')({
  component: MediaPage,
});

function MediaPage(): React.ReactElement {
  return <Text>Media management</Text>;
}