import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/')({
  component: IndexPage,
});

function IndexPage(): React.ReactElement {
  return <div />; // Empty content area — sidebar is the main UI
}
