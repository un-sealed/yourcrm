/**
 * A request that is well formed and still cannot be done: the record is in
 * the wrong state, or the values do not fit what is stored by now. A service
 * throws it with a message written for the person who reads it. The API
 * answers 409 and puts the message next to `field` when there is one.
 */
export class RefusedError extends Error {
  readonly code = "REFUSED"
  constructor(
    message: string,
    readonly field?: string,
  ) {
    super(message)
    this.name = "RefusedError"
  }
}
