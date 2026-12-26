<div align="center">

<h1>agentgate</h1>

<p>
  <img alt="Node 22+" src="https://img.shields.io/badge/Node-22%2B-0d9488?style=flat&logo=nodedotjs&logoColor=white" />
  <img alt="Hono" src="https://img.shields.io/badge/Hono-4.7-f59e0b?style=flat" />
  <img alt="Macaroons HMAC" src="https://img.shields.io/badge/Macaroons-HMAC-0f766e?style=flat" />
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-sql.js-334155?style=flat&logo=sqlite&logoColor=white" />
</p>

<img alt="AgentGate capability firewall, caveat chain, and audit receipt walkthrough" src="./docs/demo.gif" width="100%" />

</div>

All tools would typically be available to a worker, given an API key from its parent. `agentgate` proxies calls to all tools via Hono on port 4001, and provides a web interface to approve calls, running on port 3000. It uses Macaroons instead of fixed API keys, with an HMAC key chain. Various caveats may be added to a Macaroon by the parent, for example restricting sets of tools, ranges of values for individual arguments, time to live, or total cost of calls made under that Macaroon, all performed in-process.

Any calls falling within these limits are performed and an 'allow' receipt recorded. Others cause a 202 response, code `step_up_required`, and are stored pending approval. Approval generates a nonce valid only for that Macaroon plus SHA-256 of the arguments to the call.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/architecture-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="./docs/architecture-light.svg">
  <img alt="AgentGate Macaroon capability proxy and step-up topology" src="./docs/architecture-light.svg" width="100%">
</picture>

## Example delegation run

A number of operations are performed in the example: generating a Macaroon; adding 9 caveats to it; making various permitted reads; breaching one caveat and obtaining human approval to refund some money; attempting to re-use the nonce; and checking the chain of SHA-256 receipts.

```bash
npm install
npm run demo
```

![AgentGate Macaroon delegation and step-up consent terminal demo](./docs/demo-terminal.svg)

## Delegation sequence

```mermaid
sequenceDiagram
    participant Parent as Parent Agent
    participant Worker as Worker Subagent
    participant Proxy as AgentGate Proxy
    participant Gate as SQLite & Next.js UI
    participant Ledger as Tool & Receipt Chain

    Parent->>Proxy: POST /api/v1/tokens/mint (root caveats, spend cap)
    Proxy-->>Parent: Root Macaroon token
    Parent->>Worker: attenuateLocally("tools, arg bounds, cent cap")
    Worker->>Proxy: POST /api/v1/proxy/invoke (read-only tool)
    Proxy->>Ledger: Fast-path execute & append allow receipt
    Ledger-->>Worker: 200 OK (result)
    Worker->>Proxy: POST /api/v1/proxy/invoke (mutating tool)
    Proxy->>Gate: Queue consentId bound to tokenDigest + args SHA-256
    Proxy-->>Worker: 202 Accepted (step_up_required, consentId)
    Gate-->>Gate: SSE /api/v1/events, human POST /api/v1/consents/:id/decide
    Gate-->>Worker: Single-use approvalNonce
    Worker->>Proxy: POST /api/v1/proxy/invoke (consentId, approvalNonce)
    Proxy->>Ledger: Execute tool & append SHA-256 linked receipt
    Ledger-->>Worker: 200 OK (executed)
```

## Proxy endpoints

| Endpoint | Purpose |
| --- | --- |
| `POST /api/v1/tokens/mint` | Mint a root Macaroon with initial tool, budget, and expiry caveats |
| `POST /api/v1/tokens/attenuate` | Append narrower caveats (`revoke` and `inspect` sit under `/api/v1/tokens/*`) |
| `POST /api/v1/proxy/invoke` | Evaluate caveat chain; execute allowed calls or return `202` with a `consentId` |
| `GET /api/v1/consents` | List queued step-up requests (`POST /api/v1/consents/:id/decide` approves or denies) |
| `GET /api/v1/receipts/verify` | Walk the `/api/v1/receipts` hash chain and report tampered rows |
| `GET /api/v1/events` | SSE stream feeding the Next.js approval queue |

## Running locally

You can start each of Hono (which requires at least Node 22) and Next.js in separate windows, or use Docker Compose. `'test'` will run all Vitest tests and check TS types.

```bash
npm run dev:api
npm run dev
```

```bash
npm test
```

## Related Video & Author

- Video explainer: [Why OAuth Breaks for AI Agents (And What Replaces It)](https://youtu.be/zaPccVZzvqM) ([Watch page](https://padamjitsandhu.com/videos/oauth-ai-agents/))
- Built by [Padamjit (Padam) Sandhu](https://padamjitsandhu.com/) ([YouTube](https://www.youtube.com/@PadamSandhu) · [ORCID](https://orcid.org/0009-0007-1494-9638)). Personal open-source project; opinions and code are my own.
