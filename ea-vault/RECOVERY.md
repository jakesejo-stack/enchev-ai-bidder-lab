# EA Bidding Vault — recovered original source

Recovered unchanged from Jake's Vercel preview deployment
`dpl_BEDLTtdyEuvNFyLyp8Kbfk6yRTcZ` (project enchev-ai-bidder-lab, 2026-11-24).
Every file was checked against the deployment's file IDs (SHA-1 of the content): 22 of 22 match.
No design or code changes. Only `tests/` and this file were added.

This is the passcode version (6-digit code, scrypt hash, 5-try lockout, signed HttpOnly cookies, QR handoff).
The later face/fingerprint (passkey) version was delivered only as a zip and was never deployed,
so it could not be recovered from Vercel.

Preview / Sandbox only. No real money.

## Run locally
    EA_SESSION_SECRET=<32+ random chars> node ea-vault/tests/local-server.cjs ea-vault 4310
    node ea-vault/tests/e2e.cjs     # 19 browser checks (Playwright)

## Deploy
Upload the `ea-vault/` folder (minus `tests/`) to Vercel, no build step, and set `EA_SESSION_SECRET`.
