export class KitError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'KitError';
  }
}

// A validated error response from the helper, distinct from a transport failure.
export class RemoteError extends KitError {}

export function failure(error: unknown): { code: string; message: string } {
  if (error instanceof KitError) return { code: error.code, message: error.message };
  if (error instanceof Error && error.name === 'AbortError') {
    return { code: 'CANCELLED', message: 'Operation cancelled.' };
  }
  // Never serialize local exception stacks, process arguments or environment.
  return {
    code: 'INTERNAL',
    message: 'Unexpected ssh-kit error. Check the local runtime and configuration.',
  };
}

export function isErrno(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}
