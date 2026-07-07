import { createFileRoute } from '@tanstack/react-router';
import { MediaTable } from '../../../components/media/MediaTable';

/**
 * Media tab route — /system/companies/$companyUid/media
 */
export const Route = createFileRoute('/companies/$companyUid/media')({
  component: MediaPage,
});

function MediaPage(): React.ReactElement {
  const { companyUid } = Route.useParams();
  return <MediaTable companyUid={companyUid} />;
}