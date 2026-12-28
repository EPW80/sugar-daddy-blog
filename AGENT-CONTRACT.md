# Sugar Daddy agent contract

Sugar Daddy is a Vite editorial site with a Sanity Studio and a Cloudflare Worker
for Inner Circle signup. Read [DEVELOPMENT.md](DEVELOPMENT.md) for the relevant
feature and [the workflow guide](docs/WORKFLOWS.md) for review and release gates.
The original [design handoff](README.md) supplies design context.

Use Node 24 and the committed lockfiles. Run the relevant checks in
[Run and verify](DEVELOPMENT.md#run-and-verify). Before opening a PR, run
`npm run preflight -- origin/main` for the committed branch and `npm run check`
for the site. Use fixtures and mock provider calls for local and CI verification.
Keep private drafts, subscriber data, credentials and generated private previews
out of Git, public artifacts, logs and PR evidence.

Agents may implement, test and review changes. Human reviewers own approvals,
merges and authorization to release or activate live capabilities. Follow
[security reporting](SECURITY.md) for suspected exposure.

| Change | Review responsibility |
| --- | --- |
| Any diff | Correctness and regression risk |
| New design or consequential architecture decision | Architecture and alternatives |
| Dependency or provider | Dependency provenance and integration risks |
| Access, secrets, signup data, infrastructure or CI/CD | Security and technical-admin review |
| Worker API, D1 migration or Sanity schema | Contract compatibility and data recovery |
| Changed behavior | Test coverage and verification evidence |
| Documentation | Commands, paths and references |
| Merge conflict or release | Conflict resolution or release evidence, as applicable |

The preflight flags path-based signals. Reviewers assess behavior and impact.
The workflow guide identifies which controls run in CI and which depend on
repository settings or human review.
