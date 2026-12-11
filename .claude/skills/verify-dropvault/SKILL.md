---
name: verify-dropvault
description: Runs the four DropVault proof tests against the running stack and prints a pass/fail report with stock numbers. Use before committing inventory, payment, or expiry changes, and before submission.
---

Mirrors `.agents/skills/verify-dropvault/SKILL.md`; both invoke `./scripts/verify.sh`.

1. Check the stack is up: `curl -fsS http://localhost:8080/api/health`. If it fails, tell the user to run
   `./scripts/bootstrap.sh && docker compose up --build` and stop. Do not start or change the stack yourself.
2. Run `./scripts/verify.sh`. It runs the `proof-tests` container against the running stack, sequentially
   (`00`→`04`). Test #4 resets the fake clock in its teardown, and `scripts/verify.sh` installs an
   `EXIT`/`INT`/`TERM` trap to reset the clock if interrupted.
3. Print the report table exactly as the script outputs it. On failure, quote the failing assertion and the
   stock numbers. Do not retry, and do not edit tests to make them pass.
4. Confirm `clockOffsetMs` is `0` in `http://localhost:8080/api/health` afterwards; report it if not.
