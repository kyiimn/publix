import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/')({
  component: IndexPage,
});

function IndexPage(): React.ReactElement {
  return <h1>layout-ui</h1>;
}