import { HubConnectionBuilder } from '@microsoft/signalr';

/** Connection transport stays in a lazy chunk; its lifetime is tied to one private scope. */
export function connectLive(
  changed: (kind: string) => void,
  connection: (connected: boolean) => void,
): () => void {
  const hub = new HubConnectionBuilder()
    .withUrl('/api/live', { headers: { 'X-TalentFlow': 'web' } })
    .withAutomaticReconnect()
    .build();
  let stopped = false,
    attempts = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  hub.on('changed', (event: { kind: string }) => {
    if (!stopped) changed(event.kind);
  });
  hub.onreconnecting(() => {
    if (!stopped) connection(false);
  });
  hub.onreconnected(() => {
    if (!stopped) {
      connection(true);
      changed('all');
    }
  });
  const start = async () => {
    if (stopped) return;
    try {
      await hub.start();
      if (stopped) await hub.stop();
      else {
        attempts = 0;
        connection(true);
        changed('all');
      }
    } catch {
      if (!stopped) {
        connection(false);
        retry = setTimeout(
          () => void start(),
          Math.min(30000, 1000 * 2 ** Math.min(attempts++, 5)),
        );
      }
    }
  };
  hub.onclose(() => {
    if (!stopped) {
      connection(false);
      retry = setTimeout(() => void start(), 1000);
    }
  });
  void start();
  return () => {
    stopped = true;
    clearTimeout(retry);
    void hub.stop().catch(() => {});
  };
}
