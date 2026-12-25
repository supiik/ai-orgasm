export class ValidationError extends Error {
  readonly errors: string[]
  constructor(errors: string[]) {
    super(errors.join('; '))
    this.name = 'ValidationError'
    this.errors = errors
  }
}

export class UnauthorizedError extends Error {
  constructor(message = 'Missing or invalid bearer token') {
    super(message)
    this.name = 'UnauthorizedError'
  }
}

export class NotLinkedError extends Error {
  constructor(message = 'No contributor linked to this account') {
    super(message)
    this.name = 'NotLinkedError'
  }
}

export class SuspendedError extends Error {
  constructor(message = 'Organization is suspended. Please contact support.') {
    super(message)
    this.name = 'SuspendedError'
  }
}

export class ForbiddenError extends Error {
  constructor(message = 'Insufficient permissions') {
    super(message)
    this.name = 'ForbiddenError'
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NotFoundError'
  }
}

export class ConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConflictError'
  }
}

export class VersionConflictError extends Error {
  constructor(message = 'Item was modified concurrently') {
    super(message)
    this.name = 'VersionConflictError'
  }
}

export class UpstreamError extends Error {
  constructor(message = 'Upstream service unavailable') {
    super(message)
    this.name = 'UpstreamError'
  }
}
