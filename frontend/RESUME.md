# Local review checkpoint

Open [the story](http://localhost:3173/) or [the operator workspace](http://localhost:3173/command). The current mode works on a temporary copy. Reviewers can exercise the UI without changing the original SMS demonstration. Restarting resets ALL copy-only decisions.

## Start again

From the repository root on this Mac, with ports 3173 and 8173 free, use the installed Node 24 build. The default Homebrew Node 26 installation failed to load its simdjson library. The system installation has been left alone.

```sh
export PATH="/opt/homebrew/opt/node@24/bin:$PATH"
cd frontend
npm ci
npm run build
npm start
```

The local launcher requires the existing backend virtual environment, migrated backend/toofan_sms_demo.db, contract and benchmark files. It uses SQLite backup from a read-only source and starts the frozen FastAPI application from a private temporary directory. The process receives an ephemeral local credential, no provider settings and no .env. Port 8173 is loopback only. Ctrl+C stops this pair. Avoid concurrent starts. The ignored root token was blank at inspection. Explicit --operator mode would target 8003 using the server environment. It can change shared records and was neither selected nor verified. Do not use that mode for automated testing.

## Repeat verification

Run npm run types if the contract changes. Run npm run lint, npm run build and npm test. With npm start running, use node tests/smoke.mjs, node tests/states.mjs and node tests/performance.mjs. Chrome and Playwright WebKit must be installed. Captures appear under ignored tmp/screens. Use only the isolated demo for capture.

For write tests launch node server.mjs --test-copy in a separate terminal. It creates a fresh database on 8174 with frontend 3174. Run node tests/workflows.mjs once per fresh test instance. It checks the test flag and approves only a newly generated plan. Stop this pair after the run. The main review session remains independent.

## Next decision

The owner reviews the site in Safari. Check motion, SMS privacy, retest evidence, a road simulation and the comparison. Keep the frozen backend intact. No push, deployment, tunnel, release or merge without explicit owner approval. Preserve the separate hackathon disclosure requirement.
