'use client';
// P-ONB-03 "What do you repair?" in the Web UI (provider plan PP3b; Docs/11 Ch.2 step 3, Docs/90 P-ONB-03). The
// service systems as chips; each chosen one gets an experience level and, optionally, single tasks of that system.
// Saving writes a service category per new system (what the profile, completeness and the resume read) and a
// self-declared capability per system and per task (provider.capability_create: source 'self_declared', confidence 0,
// shown as "Offered" until jobs and reviews prove it, 54 §2.1). Saved choices stay selected and are changed in the
// catalog later; AI suggestions wait in their own list until the owner approves them (suggestions.tsx).
import type { Capability, ExperienceLevel, ServiceCategory, TaxonomyNode } from '@carpal/api-contracts';
import { StateBlock } from '@carpal/business-ui';
import { useState } from 'react';
import { Badge } from '@/components/ds/badge';
import { Button } from '@/components/ds/button';
import { Chip } from '@/components/ds/chip';
import { ApiProblem } from '@/lib/api/problem';
import { useApiClient } from '@/lib/api/query';
import { useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { useTaxonomyNodes } from '@/lib/taxonomy';
import { useCatalog, useCatalogChanged } from './catalog';
import { DEFAULT_EXPERIENCE, EXPERIENCE_LEVELS, offeredRows, repairWrites, type RepairChoice } from './model';
import { StepActions, StepFailed, type SetupData, type StepDone } from './onboarding';
import { Suggestions } from './suggestions';

export default function ServicesStep({ orgId, onDone }: { orgId: string; data: SetupData; onDone: StepDone }) {
  const t = useT();
  const systems = useTaxonomyNodes('service_system');
  const categories = useCatalog('provider.service_categories_list', orgId);
  const capabilities = useCatalog('provider.capabilities_list', orgId);
  const reads = [systems, categories, capabilities];
  if (reads.some((q) => q.isError))
    return (
      <StateBlock
        kind="error"
        headingLevel={2}
        title={t('provider.onboarding.services.loadError')}
        action={
          <Button
            onClick={() => {
              for (const q of reads) if (q.isError) void q.refetch();
            }}
          >
            {t('common.actions.retry')}
          </Button>
        }
      />
    );
  if (!systems.data || !categories.data || !capabilities.data)
    return (
      <p className="cpw-text-caption m-0" role="status">
        {t('provider.onboarding.checking')}
      </p>
    );
  return (
    <ServicesForm orgId={orgId} systems={systems.data} categories={categories.data} capabilities={capabilities.data} onDone={onDone} />
  );
}

/** What is already offered: a system with an active category or an active capability without a vehicle. */
function savedChoices(categories: readonly ServiceCategory[], capabilities: readonly Capability[]): Map<string, RepairChoice> {
  const out = new Map<string, RepairChoice>();
  const general = offeredRows(capabilities).filter((c) => !c.brand_node_id && !c.model_node_id && !c.series_node_id);
  for (const c of offeredRows(categories))
    out.set(c.taxonomy_node_id, { systemId: c.taxonomy_node_id, level: c.experience_level, taskIds: [] });
  for (const c of general) {
    const had = out.get(c.service_system_node_id) ?? { systemId: c.service_system_node_id, level: c.experience_level, taskIds: [] };
    out.set(c.service_system_node_id, c.service_task_node_id ? { ...had, taskIds: [...had.taskIds, c.service_task_node_id] } : had);
  }
  return out;
}

function ServicesForm({
  orgId,
  systems,
  categories,
  capabilities,
  onDone,
}: {
  orgId: string;
  systems: readonly TaxonomyNode[];
  categories: readonly ServiceCategory[];
  capabilities: readonly Capability[];
  onDone: StepDone;
}) {
  const t = useT();
  const api = useApiClient();
  const changed = useCatalogChanged();
  const saved = savedChoices(categories, capabilities);
  // The owner's new choices; saved systems and tasks are always part of the result and cannot be removed here.
  const [added, setAdded] = useState<Map<string, RepairChoice>>(new Map());
  const [missing, setMissing] = useState(false);
  const [failed, setFailed] = useState<MessageKey | null>(null);
  const [saving, setSaving] = useState<'next' | 'later' | null>(null);

  const choiceOf = (id: string): RepairChoice | undefined => {
    const s = saved.get(id);
    const a = added.get(id);
    if (s && a) return { ...s, taskIds: [...new Set([...s.taskIds, ...a.taskIds])] };
    return s ?? a;
  };
  const chosen = systems.filter((n) => saved.has(n.id) || added.has(n.id));

  const toggleSystem = (id: string) =>
    setAdded((m) => {
      const next = new Map(m);
      if (next.has(id)) next.delete(id);
      else next.set(id, { systemId: id, level: DEFAULT_EXPERIENCE, taskIds: [] });
      return next;
    });
  const setLevel = (id: string, level: ExperienceLevel) =>
    setAdded((m) => new Map(m).set(id, { ...(m.get(id) ?? { systemId: id, taskIds: [] }), level }));
  const toggleTask = (id: string, task: string) =>
    setAdded((m) => {
      const base = m.get(id) ?? { systemId: id, level: saved.get(id)?.level ?? DEFAULT_EXPERIENCE, taskIds: [] };
      const taskIds = base.taskIds.includes(task) ? base.taskIds.filter((x) => x !== task) : [...base.taskIds, task];
      return new Map(m).set(id, { ...base, taskIds });
    });

  const submit = async (later: boolean) => {
    setFailed(null);
    const choices = chosen.map((n) => choiceOf(n.id)!);
    if (!choices.length && !later) return setMissing(true);
    setMissing(false);
    setSaving(later ? 'later' : 'next');
    try {
      const writes = repairWrites(choices, categories, capabilities);
      const duplicate = (e: unknown) => e instanceof ApiProblem && e.code === 'DUPLICATE';
      for (const body of writes.categories)
        await api.api('provider.service_category_create', { path: { org_id: orgId }, body }).catch((e: unknown) => {
          if (!duplicate(e)) throw e;
        });
      for (const body of writes.capabilities)
        await api.api('provider.capability_create', { path: { org_id: orgId }, body }).catch((e: unknown) => {
          if (!duplicate(e)) throw e;
        });
      await changed('provider.service_categories_list', 'provider.capabilities_list');
      await onDone({}, { later });
    } catch (err) {
      console.warn('repairs not saved', err);
      setFailed('provider.onboarding.saveFailed');
      await changed('provider.service_categories_list', 'provider.capabilities_list');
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
      <p className="cpw-text-body m-0">{t('web.onboarding.services.intro')}</p>
      <fieldset className="cpw-fieldset">
        <legend className="cp-field-label">{t('provider.onboarding.services.systems')}</legend>
        <div className="cpw-chips">
          {systems.map((n) => (
            <Chip key={n.id} selected={saved.has(n.id) || added.has(n.id)} disabled={saved.has(n.id)} onClick={() => toggleSystem(n.id)}>
              {n.name.text}
            </Chip>
          ))}
        </div>
      </fieldset>
      {missing ? (
        <p className="cpw-error-text m-0" role="alert">
          {t('web.onboarding.services.missing')}
        </p>
      ) : null}
      {chosen.length ? (
        <ul className="cpw-onb-jobs" aria-label={t('web.onboarding.services.chosen')}>
          {chosen.map((n) => (
            <RepairRow
              key={n.id}
              node={n}
              choice={choiceOf(n.id)!}
              saved={saved.get(n.id)}
              onLevel={(l) => setLevel(n.id, l)}
              onTask={(task) => toggleTask(n.id, task)}
            />
          ))}
        </ul>
      ) : null}
      {saved.size ? <p className="cpw-text-caption m-0">{t('web.onboarding.services.savedNote')}</p> : null}
      <Suggestions orgId={orgId} kind="capabilities" />
      <StepFailed message={failed} />
      <StepActions saving={saving} onLater={() => void submit(true)}>
        {t('provider.onboarding.next')}
      </StepActions>
    </form>
  );
}

function RepairRow({
  node,
  choice,
  saved,
  onLevel,
  onTask,
}: {
  node: TaxonomyNode;
  choice: RepairChoice;
  saved: RepairChoice | undefined;
  onLevel: (l: ExperienceLevel) => void;
  onTask: (task: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const tasks = useTaxonomyNodes('service_task', node.id, open);
  const levelLabel = (l: ExperienceLevel) => t(`web.onboarding.services.levels.${l}` as MessageKey);
  return (
    <li className="cpw-onb-job">
      <span className="cpw-onb-job-body cpw-onb-form">
        <span className="cpw-onb-row-head">
          <span className="cpw-option-title">{node.name.text}</span>
          {saved ? <Badge tone="neutral">{t('web.onboarding.services.offered')}</Badge> : null}
        </span>
        {saved ? (
          <span className="cpw-text-caption">{t('web.onboarding.services.levelSaved', { level: levelLabel(saved.level) })}</span>
        ) : (
          <fieldset className="cpw-fieldset">
            <legend className="cp-field-label">{t('web.onboarding.services.level')}</legend>
            <div className="cpw-chips">
              {EXPERIENCE_LEVELS.map((l) => (
                <Chip key={l} selected={choice.level === l} onClick={() => onLevel(l)}>
                  {levelLabel(l)}
                </Chip>
              ))}
            </div>
          </fieldset>
        )}
        {open ? (
          <fieldset className="cpw-fieldset">
            <legend className="cp-field-label">{t('web.onboarding.services.tasks')}</legend>
            {tasks.isError ? (
              <span className="cpw-error-text">{t('web.onboarding.services.tasksError')}</span>
            ) : !tasks.data ? (
              <span className="cpw-text-caption" role="status">
                {t('provider.onboarding.checking')}
              </span>
            ) : tasks.data.length === 0 ? (
              <span className="cpw-text-caption">{t('web.onboarding.services.noTasks')}</span>
            ) : (
              <div className="cpw-chips">
                {tasks.data.map((task) => {
                  const isSaved = !!saved?.taskIds.includes(task.id);
                  return (
                    <Chip
                      key={task.id}
                      selected={isSaved || choice.taskIds.includes(task.id)}
                      disabled={isSaved}
                      onClick={() => onTask(task.id)}
                    >
                      {task.name.text}
                    </Chip>
                  );
                })}
              </div>
            )}
          </fieldset>
        ) : (
          <span>
            <Button size="sm" variant="ghost" icon="plus" onClick={() => setOpen(true)}>
              {t('web.onboarding.services.addTasks')}
            </Button>
          </span>
        )}
      </span>
    </li>
  );
}
