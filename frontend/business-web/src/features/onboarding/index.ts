// The pure hours and availability-rule helpers of the business set-up (PP4.T2), shared with the calendar's settings
// (PP6.T2): both save the same rules (one per open day) and then the location's hours.
export {
  APPOINTMENT_TYPES,
  BUFFER_CHOICES,
  DEFAULT_CAPACITY,
  MAX_CONCURRENT,
  SLOT_CHOICES,
  badDays,
  capacityFrom,
  hoursFromRules,
  hoursFromSpec,
  hoursSpec,
  ifMatchOf,
  needsCapacityTools,
  openDays,
  planRules,
  presetHours,
  weekOrder,
  type Capacity,
  type DayHours,
  type RuleChange,
} from './model';

// The business set-up's step forms, reused by the profile editor (PP7.T1) in its editing mode (SetupProvider editing),
// and the preview with publishing (PP7.T3).
export { BusinessStep, ProfilePreview, SetupProvider, SetupSteps, type SetupData, type SetupSettings, type StepDone } from './onboarding';
export { regionCountry, type WebStep } from './model';

// The AI suggestions of skills and cars, the name of a skill and the full catalog lists, shared with Insights (PP11).
export { useCatalog } from './catalog';
export { CapabilityName, Suggestions } from './suggestions';
