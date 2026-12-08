import { DomainError } from '../../shared/errors.js';

// Error codes are a public contract (docs/api.md). Adding is fine; renaming is breaking.

export class JobNotOpenError extends DomainError {
  constructor(jobId: string) {
    super('JOB_NOT_OPEN', 'This job no longer takes applications', { jobId });
  }
}

export class InvalidCvError extends DomainError {
  constructor() {
    super('INVALID_CV', 'The CV must be a PDF, JPEG, WebP or PNG file');
  }
}

export class CvTooLargeError extends DomainError {
  constructor(bytes: number, max: number) {
    super('CV_TOO_LARGE', 'The CV file is too large', { bytes, max });
  }
}
