// /api/* → the portal BFF forwarder (PP1.T2): consumer and organization operations 1:1 to the api host (SEC-WEB-5);
// admin-plane and every other /api path answers 404 problem+json.
import { handleBff } from '@/server/bff-runtime';

export const dynamic = 'force-dynamic';

export {
  handleBff as GET,
  handleBff as POST,
  handleBff as PUT,
  handleBff as PATCH,
  handleBff as DELETE,
  handleBff as HEAD,
  handleBff as OPTIONS,
};
