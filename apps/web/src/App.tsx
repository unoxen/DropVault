import { ErrorBody, HealthResponse } from '@dropvault/shared';
import { useEffect, useState } from 'react';

type State =
  | { kind: 'loading' }
  | { kind: 'ok'; health: HealthResponse }
  | { kind: 'error'; message: string; requestId?: string };

export function App() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    let cancelled = false;

    fetch('/api/health')
      .then(async (res) => {
        const json: unknown = await res.json();
        if (cancelled) return;

        const health = HealthResponse.safeParse(json);
        if (health.success) {
          setState({ kind: 'ok', health: health.data });
          return;
        }

        const err = ErrorBody.safeParse(json);
        if (err.success) {
          setState({
            kind: 'error',
            message: err.data.message,
            requestId: err.data.requestId,
          });
          return;
        }

        setState({ kind: 'error', message: `Unexpected response (${res.status})` });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setState({
          kind: 'error',
          message: err instanceof Error ? err.message : 'Network error',
        });
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: '2rem' }}>
      <h1>DropVault</h1>
      {state.kind === 'loading' && <p>Checking API health...</p>}
      {state.kind === 'ok' && (
        <p>
          API {state.health.status} / DB {state.health.db} / server time {state.health.serverTime}
        </p>
      )}
      {state.kind === 'error' && (
        <p>
          Error: {state.message}
          {state.requestId ? ` (requestId: ${state.requestId})` : ''}
        </p>
      )}
    </main>
  );
}
