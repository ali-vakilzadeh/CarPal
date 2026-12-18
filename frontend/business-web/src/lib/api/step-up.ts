// A refused second step (RFC 9470, BA-11): the actions marked AAL2 answer 401 STEP_UP_REQUIRED until the person has
// signed in again at that level. The page is left for the hosted sign-in, which comes back to the same address.
import { goTo } from '@/lib/browser';
import { ApiProblem } from './problem';
import { loginUrl } from './session';

/** Goes to the second step when `err` asks for it and returns true; every other error is left to the page. */
export function goToStepUp(err: unknown): boolean {
  if (!(err instanceof ApiProblem) || !err.stepUp) return false;
  goTo(loginUrl({ stepUp: err.stepUp.acrValues }));
  return true;
}
