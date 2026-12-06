import type { Scope } from './api'

// An event's Sales report and door check, in the organizer's or admin's area
export const salesPath = (scope: Scope, id: string) =>
  `/${scope}/events/${id}/sales`
export const doorPath = (scope: Scope, id: string) =>
  `/${scope}/events/${id}/door`
export const doorIsOpen = (opensAt: string) => Date.parse(opensAt) <= Date.now()
