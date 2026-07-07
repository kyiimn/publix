import { createFileRoute } from '@tanstack/react-router';
import { CompanyTable } from '../components/company/CompanyTable';

export const Route = createFileRoute('/companies')({
  component: CompanyListPage,
});

function CompanyListPage(): React.ReactElement {
  return <CompanyTable />;
}