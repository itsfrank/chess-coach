/** An error whose message is safe to show the user (the CLI prints it without a stack). */
export class UserError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
/** Kept for modules ported from chess-app's server. */
export { UserError as HttpError };

export const errorMessage = (error: unknown, fallback = 'Request failed') =>
  error instanceof Error && error.message ? error.message : fallback;
