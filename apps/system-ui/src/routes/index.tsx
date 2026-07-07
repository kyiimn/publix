import { createFileRoute } from '@tanstack/react-router';
import { Heading } from '@astryxdesign/core/Heading';
import { VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

/**
 * Index route — /system
 * Redirects to /system/dashboard in production; shows landing for dev.
 */
export const Route = createFileRoute('/')({
  component: (): React.ReactElement => (
    <VStack gap={4} align="center" justify="center" style={{ minHeight: '100vh' }}>
      <Heading level={1}>System UI</Heading>
      <Text>Administration dashboard</Text>
    </VStack>
  ),
  beforeLoad: (): void => {
    // Uncomment to auto-redirect to dashboard:
    // throw redirect({ to: '/dashboard' });
  },
});