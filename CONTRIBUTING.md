# Contributing to SubsSlayer

Thank you for helping make subscription tracking private, transparent, and free of dark patterns!

All contributions to SubsSlayer are licensed under the **Apache License 2.0** (see [LICENSE](./LICENSE)). By submitting a Pull Request, you agree that your contributions will be licensed under the same terms.

---

## Ways to Contribute

### 1. Add or Update a Vendor Playbook (No Coding Required)
Our community registry lives in `registry/vendors/*.yaml`. You can add:
- Bank statement billing descriptors (e.g., `ADOBE *800-833`, `APPLE.COM/BILL`)
- Direct cancellation URLs
- Dark pattern warnings (e.g., phone-only cancellation, hidden cancel buttons, early termination fees)
- Step-by-step cancellation instructions

If you prefer not to edit YAML directly, open an issue using the **New Vendor Playbook** template.

### 2. Contribute Code (Rust, TypeScript, React, WXT)
1. Fork the repository and create a feature branch from `main`:
   ```bash
   git checkout -b feat/your-feature-name
   ```
2. Check [task.md](./task.md) and [docs/BLUEPRINT.md](./docs/BLUEPRINT.md) for current architecture and open tasks.
3. Keep business logic inside `crates/subsslayer-core` whenever possible so it remains testable independently of Tauri UI.
4. Ensure all checks pass before opening a PR:
   - `cargo test`
   - `cargo clippy --all-targets -- -D warnings`
   - `cargo deny check` (verifies Apache-2.0 license compatibility)
   - Frontend/extension tests & lint (`pnpm test`, `pnpm lint`)

---

## Commit Convention

We follow [Conventional Commits](https://www.conventionalcommits.org/):
- `feat:` new feature or vendor playbook batch
- `fix:` bug fix
- `docs:` documentation updates
- `chore:` tooling, CI, dependencies
- `test:` adding or fixing tests
- `refactor:` code restructuring without behavior change

---

## Privacy & Security Rules for Contributors
- **Never** commit real bank statements, real emails, or personal financial data into tests or fixtures. Use synthetic/anonymized data only.
- **Never** introduce external telemetry, analytics SDKs, or cloud data uploads that violate our zero-knowledge local-first principle.
