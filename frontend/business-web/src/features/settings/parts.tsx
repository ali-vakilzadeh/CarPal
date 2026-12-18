'use client';
// What every Settings tab shows while a read runs or after it failed.
import { StateBlock } from '@carpal/business-ui';
import { Button } from '@/components/ds/button';
import { useT } from '@/lib/i18n/client';

export function ReadState({
  failed,
  title,
  errorText,
  retry,
}: {
  failed: boolean;
  title: string;
  errorText: string;
  retry: () => unknown;
}) {
  const t = useT();
  if (!failed) return <div className="cpw-skeleton" aria-busy="true" aria-label={title} />;
  return (
    <StateBlock
      kind="error"
      title={errorText}
      action={
        <Button size="sm" variant="secondary" onClick={() => void retry()}>
          {t('common.actions.retry')}
        </Button>
      }
    />
  );
}
