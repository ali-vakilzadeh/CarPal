'use client';
// P-ONB-04 "Which brands do you work on?" in the Web UI (provider plan PP3b; Docs/11 Ch.2 step 4, Docs/90 P-ONB-04).
// Brand search and brand chips; under a chosen brand, optionally its models, and under a chosen model its series.
// Saving writes the chosen vehicles as coverage (provider.coverage_create, up to 200 rows a request, level 'standard'
// as the Workshop app's set-up; engine and fuel are not asked here). A row the backend skips as 'not_unique' is
// already saved; any other skip is shown. Saved vehicles stay selected and are changed in the catalog later; AI
// suggestions of vehicles wait in their own list until the owner approves them (suggestions.tsx).
import type { Coverage, TaxonomyNode } from '@carpal/api-contracts';
import { StateBlock } from '@carpal/business-ui';
import { useState } from 'react';
import { Badge } from '@/components/ds/badge';
import { Button } from '@/components/ds/button';
import { Chip } from '@/components/ds/chip';
import { TextField } from '@/components/ds/text-field';
import { useApiClient } from '@/lib/api/query';
import { useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { useTaxonomyNodes } from '@/lib/taxonomy';
import { useCatalog, useCatalogChanged } from './catalog';
import {
  COVERAGE_BATCH,
  chunks,
  coverageProblems,
  coverageVehicle,
  coverageWrites,
  matchName,
  offeredRows,
  vehicleKey,
  type VehicleKey,
} from './model';
import { StepActions, StepFailed, type SetupData, type StepDone } from './onboarding';
import { Suggestions } from './suggestions';

export default function BrandsStep({ orgId, onDone }: { orgId: string; data: SetupData; onDone: StepDone }) {
  const t = useT();
  const brands = useTaxonomyNodes('vehicle_brand');
  const coverage = useCatalog('provider.coverage_list', orgId);
  if (brands.isError || coverage.isError)
    return (
      <StateBlock
        kind="error"
        headingLevel={2}
        title={t('provider.onboarding.services.loadError')}
        action={
          <Button
            onClick={() => {
              if (brands.isError) void brands.refetch();
              if (coverage.isError) void coverage.refetch();
            }}
          >
            {t('common.actions.retry')}
          </Button>
        }
      />
    );
  if (!brands.data || !coverage.data)
    return (
      <p className="cpw-text-caption m-0" role="status">
        {t('provider.onboarding.checking')}
      </p>
    );
  return <BrandsForm orgId={orgId} brands={brands.data} coverage={coverage.data} onDone={onDone} />;
}

function BrandsForm({
  orgId,
  brands,
  coverage,
  onDone,
}: {
  orgId: string;
  brands: readonly TaxonomyNode[];
  coverage: readonly Coverage[];
  onDone: StepDone;
}) {
  const t = useT();
  const api = useApiClient();
  const changed = useCatalogChanged();
  const saved = new Map(offeredRows(coverage).map((c) => [vehicleKey(coverageVehicle(c)), coverageVehicle(c)] as const));
  const [added, setAdded] = useState<Map<string, VehicleKey>>(new Map());
  const [search, setSearch] = useState('');
  const [missing, setMissing] = useState(false);
  const [failed, setFailed] = useState<MessageKey | null>(null);
  const [saving, setSaving] = useState<'next' | 'later' | null>(null);

  const has = (v: VehicleKey) => saved.has(vehicleKey(v)) || added.has(vehicleKey(v));
  // A brand is shown as chosen when it or any of its models is saved or chosen.
  const brandChosen = (id: string) => [...saved.values(), ...added.values()].some((v) => v.brand === id);
  const brandSaved = (id: string) => [...saved.values()].some((v) => v.brand === id);
  const shown = brands.filter((b) => matchName(b.name.text, search));
  const chosen = brands.filter((b) => brandChosen(b.id));

  /** Adds or removes a vehicle; removing one also removes what was chosen under it (not what is saved). */
  const toggle = (v: VehicleKey) =>
    setAdded((m) => {
      const next = new Map(m);
      const k = vehicleKey(v);
      if (next.has(k)) {
        for (const [key, x] of next)
          if (x.brand === v.brand && (!v.model || x.model === v.model) && (!v.series || x.series === v.series)) next.delete(key);
      } else next.set(k, v);
      return next;
    });

  const submit = async (later: boolean) => {
    setFailed(null);
    const all = [...saved.values(), ...added.values()];
    if (!all.length && !later) return setMissing(true);
    setMissing(false);
    setSaving(later ? 'later' : 'next');
    try {
      const writes = coverageWrites([...added.values()], coverage);
      let problems = 0;
      for (const items of chunks(writes, COVERAGE_BATCH)) {
        const r = await api.api('provider.coverage_create', { path: { org_id: orgId }, body: { items } });
        problems += coverageProblems(r.skipped).length;
      }
      await changed('provider.coverage_list');
      if (problems) {
        console.warn('coverage rows skipped', problems);
        setFailed('web.onboarding.brands.someSkipped');
        return;
      }
      await onDone({}, { later });
    } catch (err) {
      console.warn('brands not saved', err);
      setFailed('provider.onboarding.saveFailed');
      await changed('provider.coverage_list');
    } finally {
      setSaving(null);
    }
  };

  return (
    <form
      className="cpw-onb-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit(false);
      }}
    >
      <p className="cpw-text-body m-0">{t('web.onboarding.brands.intro')}</p>
      <fieldset className="cpw-fieldset">
        <legend className="cp-field-label">{t('provider.onboarding.services.brands')}</legend>
        <TextField
          label={t('provider.onboarding.services.brandSearch')}
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          autoComplete="off"
        />
        <div className="cpw-chips cpw-onb-brand-chips">
          {shown.map((b) => (
            <Chip
              key={b.id}
              selected={has({ brand: b.id }) || brandChosen(b.id)}
              disabled={saved.has(vehicleKey({ brand: b.id })) || (brandSaved(b.id) && !added.has(vehicleKey({ brand: b.id })))}
              onClick={() => toggle({ brand: b.id })}
            >
              {b.name.text}
            </Chip>
          ))}
        </div>
        {shown.length === 0 ? <p className="cpw-text-caption m-0">{t('provider.onboarding.services.noBrand')}</p> : null}
      </fieldset>
      {missing ? (
        <p className="cpw-error-text m-0" role="alert">
          {t('web.onboarding.brands.missing')}
        </p>
      ) : null}
      {chosen.length ? (
        <ul className="cpw-onb-jobs" aria-label={t('web.onboarding.brands.chosen')}>
          {chosen.map((b) => (
            <BrandRow key={b.id} brand={b} saved={saved} has={has} onToggle={toggle} isSaved={brandSaved(b.id)} />
          ))}
        </ul>
      ) : null}
      {saved.size ? <p className="cpw-text-caption m-0">{t('web.onboarding.brands.savedNote')}</p> : null}
      <Suggestions orgId={orgId} kind="coverage" />
      <StepFailed message={failed} />
      <StepActions saving={saving} onLater={() => void submit(true)}>
        {t('provider.onboarding.next')}
      </StepActions>
    </form>
  );
}

function BrandRow({
  brand,
  saved,
  has,
  onToggle,
  isSaved,
}: {
  brand: TaxonomyNode;
  saved: ReadonlyMap<string, VehicleKey>;
  has: (v: VehicleKey) => boolean;
  onToggle: (v: VehicleKey) => void;
  isSaved: boolean;
}) {
  const t = useT();
  const anyModel = [...saved.values()].some((v) => v.brand === brand.id && v.model);
  const [open, setOpen] = useState(false);
  const models = useTaxonomyNodes('vehicle_model', brand.id, open || anyModel);
  const chosenModels = (models.data ?? []).filter((m) => has({ brand: brand.id, model: m.id }));
  return (
    <li className="cpw-onb-job">
      <span className="cpw-onb-job-body cpw-onb-form">
        <span className="cpw-onb-row-head">
          <span className="cpw-option-title">{brand.name.text}</span>
          {isSaved ? <Badge tone="neutral">{t('web.onboarding.services.offered')}</Badge> : null}
        </span>
        {open || anyModel ? (
          <fieldset className="cpw-fieldset">
            <legend className="cp-field-label">{t('web.onboarding.brands.models')}</legend>
            {models.isError ? (
              <span className="cpw-error-text">{t('web.onboarding.brands.modelsError')}</span>
            ) : !models.data ? (
              <span className="cpw-text-caption" role="status">
                {t('provider.onboarding.checking')}
              </span>
            ) : models.data.length === 0 ? (
              <span className="cpw-text-caption">{t('web.onboarding.brands.noModels')}</span>
            ) : (
              <div className="cpw-chips">
                {models.data.map((m) => {
                  const v = { brand: brand.id, model: m.id };
                  return (
                    <Chip key={m.id} selected={has(v)} disabled={saved.has(vehicleKey(v))} onClick={() => onToggle(v)}>
                      {m.name.text}
                    </Chip>
                  );
                })}
              </div>
            )}
          </fieldset>
        ) : (
          <span>
            <Button size="sm" variant="ghost" icon="plus" onClick={() => setOpen(true)}>
              {t('web.onboarding.brands.addModels')}
            </Button>
          </span>
        )}
        {chosenModels.map((m) => (
          <SeriesPicker key={m.id} brand={brand.id} model={m} saved={saved} has={has} onToggle={onToggle} />
        ))}
      </span>
    </li>
  );
}

function SeriesPicker({
  brand,
  model,
  saved,
  has,
  onToggle,
}: {
  brand: string;
  model: TaxonomyNode;
  saved: ReadonlyMap<string, VehicleKey>;
  has: (v: VehicleKey) => boolean;
  onToggle: (v: VehicleKey) => void;
}) {
  const t = useT();
  const series = useTaxonomyNodes('vehicle_series', model.id);
  // A model without series needs no line of its own.
  if (!series.data?.length) return null;
  return (
    <fieldset className="cpw-fieldset">
      <legend className="cp-field-label">{t('web.onboarding.brands.series', { model: model.name.text })}</legend>
      <div className="cpw-chips">
        {series.data.map((s) => {
          const v = { brand, model: model.id, series: s.id };
          return (
            <Chip key={s.id} selected={has(v)} disabled={saved.has(vehicleKey(v))} onClick={() => onToggle(v)}>
              {s.name.text}
            </Chip>
          );
        })}
      </div>
    </fieldset>
  );
}
