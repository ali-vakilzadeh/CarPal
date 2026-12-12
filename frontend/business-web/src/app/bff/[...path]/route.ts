// /bff/* → the portal BFF (PP1.T2): OAuth client cp-web-portal (private_key_jwt + DPoP), session view, CSRF token.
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
