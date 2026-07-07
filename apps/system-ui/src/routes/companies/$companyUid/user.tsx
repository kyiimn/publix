import { createFileRoute } from '@tanstack/react-router';
import { UserTable } from '../../../components/user/UserTable';

/**
 * User tab route — /system/companies/$companyUid/user
 */
export const Route = createFileRoute('/companies/$companyUid/user')({
  component: UserPage,
});

function UserPage(): React.ReactElement {
  const { companyUid } = Route.useParams();
  return <UserTable companyUid={companyUid} />;
}