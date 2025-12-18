import { serve } from '@hono/node-server';
import { createAgentGateApp, seedDefaultFixtures } from './app.ts';
import { AgentGateStore } from './store.ts';

async function main(): Promise<void> {
  const port = Number(process.env.PORT ?? 4001);
  const dbPath = process.env.AGENTGATE_DB_PATH ?? null;
  const store = await AgentGateStore.create(dbPath);
  const { app, bus } = createAgentGateApp(store);

  if (process.env.AGENTGATE_SEED !== 'false') {
    seedDefaultFixtures(store, bus);
  }

  serve(
    {
      fetch: app.fetch,
      port,
    },
    (info) => {
      process.stdout.write(`AgentGate proxy listening on http://127.0.0.1:${info.port}\n`);
    },
  );
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`);
  process.exit(1);
});
