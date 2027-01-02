// The remote control server's process, which remote-client.ts starts in
// the background. Over Node's IPC channel it reports that it is ready, or
// why it couldn't start, and then lets go of the channel.

import { InUseError, RemoteServer } from './remote-server.js';

/** What it reports to the command that started it. */
export type StartReport = { ready: true } | { ready: false; inUse?: 'port' | 'socket'; error: string };

function report(message: StartReport): Promise<void> {
  return new Promise((resolve) => {
    if (!process.send) return resolve();
    process.send(message, () => {
      if (process.connected) process.disconnect();
      resolve();
    });
  });
}

try {
  const server = await RemoteServer.start();
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => void server.close());
  await report({ ready: true });
  await server.stopped;
  process.exit(0);
} catch (err) {
  await report({ ready: false, ...(err instanceof InUseError ? { inUse: err.what } : {}), error: (err as Error).message });
  process.exit(1);
}
