// CarPal Workshop / «کارپال تعمیرگاه» (frontend/provider-dev-plan.json, deliverable D2): the provider route group
// /<locale>/provider of the consumer PWA. PW1: shell (business context and switch, tab bar, menu, Open in Web UI),
// Today, business notifications, the entry page and placeholders of the later tabs. PW2: the compact onboarding. PW3:
// appointment requests (list, detail, answer sheets). PW4: update job and close job. PW5: Replies (review inbox, reply
// with an AI draft, approval answers).
export { WorkshopProvider, useWorkshop, useActiveBusiness, useProviderBusinesses } from './context';
export { WorkshopFrame, WorkshopGate, OpenInWebUi } from './shell';
export { WorkshopToday } from './today';
export { WorkshopNotifications } from './notifications';
export { WorkshopEntry, WorkshopSoon } from './entry';
export { WorkshopOnboarding } from './onboarding';
export { WorkshopRequests } from './requests';
export { WorkshopRequestDetail } from './request-detail';
export { WorkshopJob } from './job';
export { WorkshopCloseJob } from './close-job';
export { WorkshopReplies } from './replies';
export { WorkshopReviewReply } from './review-reply';
export { WorkshopApproval } from './approval';
export * from './model';
