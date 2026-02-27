# agentgate

A Hono HTTP proxy and Next.js interface for gating tool calls made by AI agents using HMAC-chained Macaroon tokens. Tokens carry caveats (such as allowed tool names, argument bounds, expiry, or total spend in cents) that a parent agent can narrow further before handing a token to a worker; read-only calls within budget run directly, and write calls wait in SQLite until approved or denied in the UI.

## Quick Start

```bash
npm install --no-package-lock
npm run demo
```

Run the Hono proxy API and Next.js console in separate terminals:

```bash
npm run dev:api
npm run dev
```

## License

MIT
