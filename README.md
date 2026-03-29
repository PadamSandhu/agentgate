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

## HTTP Routes

- `GET /api/health`
- `POST /api/v1/tokens/mint` / `POST /api/v1/tokens/attenuate`
- `POST /api/v1/tokens/revoke` / `POST /api/v1/tokens/inspect`
- `POST /api/v1/proxy/invoke`
- `GET /api/v1/consents` / `POST /api/v1/consents/:id/decide`
- `GET /api/v1/receipts` / `GET /api/v1/receipts/verify`
- `GET /api/v1/events`

## Tests

```bash
npm test
```

## License

MIT
