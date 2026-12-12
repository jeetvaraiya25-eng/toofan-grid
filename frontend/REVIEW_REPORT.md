# Personal review • Toofan Grid

## Local release candidate

The [landing page](http://localhost:3173/) presents an illustrated storm, contact uncertainty, a synthetic SMS relay, human review, a switchable schematic route, stored evidence and a captured product view. The [command centre](http://localhost:3173/command) links to /inbox, /verification, /villages, /resources, /allocation, /roads, /evidence and /audit. Visit Evidence Lab → Carrier SMS → Inspect this allocation for the recorded Nilgiri Halt plan.

## Integration and provenance

The shared API returned health OK, 10 villages and 100 verified kits on 8003. Its operator endpoints required authentication and the local environment lacked the credential. The owner selected an isolated copy. The review launcher binds to loopback and uses the frozen backend with a separate SQLite backup. Its API returned nine messages, two plans and the recorded proposal. A separate QA copy received the automated changes. Neither physical message nor the demonstration proposal was modified. No carrier message or paid inference was sent. No original listener was restarted.

The recorded proposal had an optimal solver status, 90 allocated kits, 10 unmet, a five-kit fairness shortfall and a valid independent constraint certificate. The explanation identified reachable Danpur and Nilgiri Halt with unmet demand. All three warehouses retained stock and had used all six vehicles between them. QA counterfactual solves each changed one Puri input. One extra vehicle and five extra kits of capacity separately yielded 96 allocated. Ten extra kits in inventory yielded 90. These are hypothetical, snapshot-specific observations. The backend omits fairness details for those trials. Approval never records delivery.

The first carrier record is in the frozen publication. The later Nilgiri Halt narrative is attributed to the owner’s retest log and linked to matching stored plan data when present. The older handoff mentions just the first test. The interface treats the gateway as a stored webhook with separately reported availability. It infers extraction methods only from recognised evidence descriptions. Secondary aggregate evidence omitted from the API is read locally by the server with frozen SHA-256 checks. Changed publications require renewed review. Missing values stay unavailable. The historical and revised proportional results are independent. The public graph receives aggregate data only.

## Verification

- Strict TypeScript, ESLint, production Vite build and four Node evidence tests passed. Vite emitted two nonfatal Lucide client-directive warnings in the browser bundle. The entry JS is 221.80 kB before compression, 69.67 kB gzip estimate. The local test server serves uncompressed files.
- Chrome and Playwright WebKit at 1440 × 920 and 375 × 812 exercised all ten paths. The first pass exposed the pending overview capture. After inclusion the repeated checks found no document overflow, error alerts, failed resources, uncaught exceptions or console errors. Client rendering uses no hydration step.
- WebKit at 820 × 1050 checked mobile menu and anchor, illustrative closure, product reveal, inbox source and search, explicit private reveal and conceal, contact priority to village, missing evidence, failed request with retry and an empty event. Unavailability checks used test-only intercepted responses.
- The isolated Chrome workflow exercised the exact objective, certificate, counterfactuals, generation, approval of a new test proposal, road simulation and revision, unchanged roads and inventory, disabled simulation approval, structured simulator, verification, corrections, duplicate confirmation, audit filtering, inventory editing, scenario and evidence tabs, map controls and proxy access rejection. This is representative coverage. Fleet writes, all negative review branches and every conflict race were not browser-tested.
- A separate unthrottled 1440 × 920 Chrome run sampled the first three seconds after the primary element appeared. The story measured first contentful paint 52 ms, largest contentful paint 396 ms, layout shift sum 0 and 877,102 resource transfer bytes. Overview measured 32 ms, 400 ms, 0.074 and 349,812 bytes respectively. Single local observations only. No Lighthouse score, FPS guarantee or field performance claim.
- Desktop and mobile screenshot review led to shorter, balanced hero copy, improved contrast, vertical signal motion on narrow screens, a moving glass highlight, richer retest evidence, an explicit stale refresh warning and a collapsed full route explanation so the coverage table is visible sooner.

## Captures

[Opening](review/hero.webp) · [Mobile](review/mobile.webp) · [Coast](review/coast.webp) · [Relay](review/journey.webp) · [Review](review/extract.webp) · [Routing](review/solve.webp) · [Benchmark](review/proof.webp) · [Product capture](public/overview.webp) · [Footer](review/footer.webp) · [Map](review/command.webp) · [Plan](review/allocation.webp) · [Lab](review/evidence.webp)

## Limits and follow-up

This loopback prototype assumes a trusted local operator. Same-origin protections do not provide user accounts. Never tunnel it. Data changes in the copy reset on restart. No independent operator test on 8003 was possible. The map projects the synthetic graph without map tiles. Inbox search covers one 40-message page and its extraction join uses the most recent 200 reports. Road selection uses the newest 100 runs plus a linked parent and up to 200 disruptions. Screenshots are historical captures. WebKit is a compatibility check, not the installed Safari application. Recommended final acceptance includes Safari, VoiceOver and trackpad review on the owner’s Mac. Before any shared deployment, address per-user authentication and authorisation. No deployment was attempted.

## Assets

Storm and coastal images are original AI-generated illustrations converted to WebP, with no claim of actual satellite observation. The cyclone mark, diagrams and motion are project artwork. The product view was captured from the actual isolated frontend. Geist Variable is self-hosted under SIL OFL 1.1. Lucide uses ISC and includes MIT notices. React, React DOM and Scheduler use MIT. See [notices](THIRD_PARTY_NOTICES.txt) and the [research notes](DEVELOPMENT_PLAN.md). No third-party site imagery was reused. Include AI usage in hackathon materials under organiser rules.
