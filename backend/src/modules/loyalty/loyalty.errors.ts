import { DomainError } from '../../shared/errors.js';

// Error codes are a public contract (docs/api.md). Adding is fine; renaming is breaking.

export class MemberPhoneTakenError extends DomainError {
  constructor(phone: string, memberId: string) {
    super('MEMBER_PHONE_TAKEN', 'This phone already belongs to a member', { phone, memberId });
  }
}

export class MemberStoppedError extends DomainError {
  constructor(memberId: string) {
    super('MEMBER_STOPPED', 'This member is stopped', { memberId });
  }
}

export class PointsDisabledError extends DomainError {
  constructor() {
    super('POINTS_DISABLED', 'Points are turned off on «العضوية»');
  }
}

export class NotEnoughPointsError extends DomainError {
  constructor(wanted: number, balance: number) {
    super('NOT_ENOUGH_POINTS', 'The member does not have that many points', { wanted, balance });
  }
}

export class PointsBelowMinimumError extends DomainError {
  constructor(wanted: number, minimum: number) {
    super('POINTS_BELOW_MINIMUM', 'Fewer points than may be spent at once', { wanted, minimum });
  }
}

export class PointsOverTotalError extends DomainError {
  constructor(pointsSyp: bigint, total: bigint) {
    super('POINTS_OVER_TOTAL', 'The points are worth more than what is left to pay', {
      pointsSyp,
      total,
    });
  }
}
