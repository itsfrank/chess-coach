/**
 * The shared board at chess.frk.gg: authenticated requests with the stored API key.
 * `GET /api/help` on the board is the source of truth for its endpoints.
 */
import { CHESS_BASE } from '../config.ts';
import { UserError } from '../errors.ts';
import { SECRETS, readSecret } from '../store/secrets.ts';

/** The chess.frk.gg API key: `CHESS_API_KEY`, then the data-dir file. '' when unset. */
export function chessApiKey(): string {
  return readSecret('chess');
}

export type BoardResponse = { status: number; ok: boolean; contentType: string; body: string };

/** Turns `sessions/x`, `/sessions/x` or `/api/sessions/x` (or a full board URL) into a URL. */
export function boardUrl(path: string, base = CHESS_BASE): string {
  if (/^https?:\/\//.test(path)) {
    if (!path.startsWith(base + '/')) throw new UserError(400, `${path} is not on ${base}`);
    return path;
  }
  const clean = path.replace(/^\/+/, '');
  return `${base}/${clean.startsWith('api/') ? clean : `api/${clean}`}`;
}

/**
 * One request to the board API. `body` is sent as JSON (a string is sent as is). Throws a
 * `UserError` when no key is stored; HTTP errors come back as a response with `ok: false`.
 */
export async function boardRequest(
  method: string,
  path: string,
  body?: unknown,
  options: { base?: string; key?: string; timeoutMs?: number } = {},
): Promise<BoardResponse> {
  const key = options.key ?? chessApiKey();
  if (!key) {
    throw new UserError(
      401,
      `No ${SECRETS.chess.label}. Create a \`chess\` key at https://frk.gg/?newKey=chess&label=chess-agent, ` +
        'then save it once with `pbpaste | chess-coach key set chess`.',
    );
  }
  const headers: Record<string, string> = { Authorization: `Bearer ${key}`, Accept: 'application/json, text/*' };
  let payload: string | undefined;
  if (body !== undefined) {
    payload = typeof body === 'string' ? body : JSON.stringify(body);
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(boardUrl(path, options.base), {
    method: method.toUpperCase(),
    headers,
    body: payload,
    signal: AbortSignal.timeout(options.timeoutMs ?? 60_000),
  });
  return {
    status: response.status,
    ok: response.ok,
    contentType: response.headers.get('content-type') ?? '',
    body: await response.text(),
  };
}
