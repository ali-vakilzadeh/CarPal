import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiProblem } from './problem';
import { goToStepUp } from './step-up';

const goTo = vi.hoisted(() => vi.fn());
vi.mock('@/lib/browser', async (real) => ({ ...(await real<typeof import('@/lib/browser')>()), goTo }));

beforeEach(() => {
  goTo.mockReset();
  window.history.replaceState(null, '', '/en/provider/settings?t=consents');
});

describe('goToStepUp', () => {
  it('sends a refused second step to the sign-in at the asked level, back to this page', () => {
    const err = new ApiProblem(401, { code: 'STEP_UP_REQUIRED' }, { wwwAuthenticate: 'DPoP acr_values="aal2", max_age=600' });
    expect(goToStepUp(err)).toBe(true);
    const url = new URL(goTo.mock.calls[0]![0] as string, 'https://x');
    expect(url.pathname).toBe('/bff/login');
    expect(url.searchParams.get('step_up')).toBe('aal2');
    expect(url.searchParams.get('return_to')).toBe('/en/provider/settings?t=consents');
  });

  it('leaves every other error to the page', () => {
    expect(goToStepUp(new ApiProblem(403, { code: 'FORBIDDEN' }))).toBe(false);
    expect(goToStepUp(new Error('x'))).toBe(false);
    expect(goTo).not.toHaveBeenCalled();
  });
});
