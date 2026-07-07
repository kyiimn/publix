import { createFileRoute } from '@tanstack/react-router';
import { DeptTable } from '../../../components/dept/DeptTable';

/**
 * Dept tab route — /system/companies/$companyUid/dept
 * Company-scoped department CRUD.
 */
export const Route = createFileRoute('/companies/$companyUid/dept')({
  component: DeptPage,
});

function DeptPage(): React.ReactElement {
  const { companyUid } = Route.useParams();
  return <DeptTable companyUid={companyUid} />;
}