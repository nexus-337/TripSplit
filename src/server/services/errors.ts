export class AppError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}

interface PgErrorShape {
  code?: string;
  constraint?: string;
  detail?: string;
  cause?: {
    code?: string;
    constraint?: string;
    detail?: string;
  };
}

/**
 * Extracts PostgreSQL SQLSTATE code and constraint details from a Drizzle/Neon error or its `cause`.
 */
export function getPgErrorInfo(err: unknown): {
  code?: string;
  constraint: string;
  detail: string;
} {
  const e = err as PgErrorShape | null | undefined;
  return {
    code: e?.code ?? e?.cause?.code,
    constraint: e?.constraint ?? e?.cause?.constraint ?? "",
    detail: e?.detail ?? e?.cause?.detail ?? "",
  };
}

/**
 * Checks whether an error is a PostgreSQL `23505` unique-constraint violation matching `token`.
 */
export function isUniqueViolationFor(
  err: unknown,
  token: string,
  options?: { allowBlankConstraint?: boolean },
): boolean {
  const { code, constraint, detail } = getPgErrorInfo(err);
  if (code !== "23505") return false;
  if (options?.allowBlankConstraint && constraint === "") return true;
  return constraint.includes(token) || detail.includes(token);
}
