// PW-SYS-01 "Set up this phone" (provider plan PW8): the first run on a device, and again from the Workshop menu.
// Private page.
import { WorkshopSetup } from '@/features/provider';
import { workshopMetadata, type LocaleParams } from '../../_shared';

export const generateMetadata = ({ params }: { params: LocaleParams }) => workshopMetadata(params, 'provider.setup.title');

export default function Page() {
  return <WorkshopSetup />;
}
