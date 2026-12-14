import crypto from 'node:crypto';

export type DomainEventName =
  | 'identity.otp_requested'
  | 'identity.user_authenticated'
  | 'organization.created'
  | 'candidate.created'
  | 'interview.scheduled'
  | 'interview.status_changed'
  | 'question.published'
  | 'question.evaluated'
  | 'evaluation.completed'
  | 'decision.finalized'
  | 'notification.dispatched';

export interface DomainEventPayload<T = Record<string, unknown>> {
  eventId: string;
  eventName: DomainEventName;
  organizationId: string;
  correlationId: string;
  idempotencyKey: string;
  producerService: string;
  occurredAt: string;
  payload: T;
}

export function createCorrelationId(): string {
  return `cor_${crypto.randomUUID()}`;
}

export function buildDomainEvent<T = Record<string, unknown>>(params: {
  eventName: DomainEventName;
  organizationId: string;
  correlationId: string;
  producerService: string;
  idempotencyKey?: string;
  payload: T;
}): DomainEventPayload<T> {
  return {
    eventId: `evt_${crypto.randomUUID()}`,
    eventName: params.eventName,
    organizationId: params.organizationId,
    correlationId: params.correlationId,
    idempotencyKey: params.idempotencyKey || `${params.eventName}:${crypto.randomUUID()}`,
    producerService: params.producerService,
    occurredAt: new Date().toISOString(),
    payload: params.payload,
  };
}
