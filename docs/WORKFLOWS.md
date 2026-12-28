# Sugar Daddy workflows

Use a GitHub issue for the outcome and acceptance criteria, then open a scoped PR
from a branch cut from `main`. Use `<type>/<issue-number>-<description>` for the
branch and link the issue in the PR. The
[Exxk standards](https://github.com/EPW80/exxk-engineering/tree/main/standards)
are the company reference for review and release.

## Classify the change

| Class | Sugar Daddy examples | Decision |
| --- | --- | --- |
| Technical-only | Refactors, fixtures, documentation, dormant code | Technical review |
| Business decision | Homepage copy, newsletter experience or published editorial changes | Technical review and written business approval before release |
| Activation or data collection | Enabling live Mailchimp signup or adding an analytics destination | Technical review, written business approval and release evidence before activation |

Technical review covers the linked issue, passing checks, resolved review threads
and approval from a human other than the author. Route access, credentials, PII,
infrastructure, CI/CD and public API changes to a technical admin. Record whether
each material review finding was fixed, deferred to an issue with an owner, or
dismissed with a reason. Cross-link the companion Exxk documentation PR for
operational changes that affect deployment, migrations, recovery or access.

For business review, record a safe HTTPS preview on the PR using
`Preview: https://…`, or record the agreed private review method on the issue.
Keep private drafts behind Cloudflare Access. Record the business decision in
writing. Editorial and signup approvals also follow the project-specific
[launch instructions](../DEVELOPMENT.md#live-signup-launch-gate).

## Workflow gates

| Gate | Status | Evidence or completion reference |
| --- | --- | --- |
| Issue and PR intake | Implemented | [Issue form](../.github/ISSUE_TEMPLATE/change.yml) and [PR template](../.github/pull_request_template.md) collect scope and evidence. Reviewers verify metadata. |
| Automated verification | Implemented | [CI](../.github/workflows/ci.yml) runs `lint`, `test` and `studio` on PRs. The `perf` job runs on schedule and manual dispatch. |
| Local preflight | Implemented | [Preflight](../scripts/preflight.mjs) checks committed-branch conflicts, scans tracked files and reports review signals. |
| Required human review at merge | Placeholder | Human review is the documented gate. GitHub branch protection and active rulesets need maintainer configuration. No workflow job enforces approval. |
| Automatic staging | Placeholder | CI job `deploy-staging` is implemented and opt-in. [PR #19](https://github.com/EPW80/sugar-daddy-blog/pull/19) disabled it after the staging Worker was removed. |
| Business decision | Implemented | Manual written decision on the issue or release. [Issue #2](https://github.com/EPW80/sugar-daddy-blog/issues/2) tracks the Issue No. 01 and signup launch. |
| Production deployment | Placeholder | [Cloudflare release instructions](../DEVELOPMENT.md#cloudflare-worker-release) describe a manual release. The shared Exxk workflow and protected production environment need to be confirmed before pipeline adoption. |
| Release verification | Implemented | `deploy-staging` smoke-tests the deployed URL when enabled. Production smoke checks are manual. |

## Customization ledger

### Completed

- The Worker build, isolated fixture checks and route smoke tests run through
  [Sugar Daddy CI](../.github/workflows/ci.yml).
- The [Sanity editorial build](https://github.com/EPW80/sugar-daddy-blog/pull/14)
  produces revision evidence for release verification.

### Outstanding

- Restore a staging target, with its own backing resources and Cloudflare Access
  for private drafts, before enabling the staging job. See
  [PR #19](https://github.com/EPW80/sugar-daddy-blog/pull/19).
- Configure enforced PR review and connect production deployment once the
  shared workflow, target environment and approvers are available. These
  repository controls have no linked tracking issue yet.

## Release and recovery

Record the issue, PR, environment, exact tested commit, artifact checksum, approvals
and approved Sanity revisions in the release. Include the verification URL or
private review method, deployment time, operator and previous verified Worker version.
Apply any approved D1 migration separately against the intended environment.
Document backward compatibility, rollback safety and a recovery point before
applying a migration. After deployment, run the route and feature checks in the
[release instructions](../DEVELOPMENT.md#staging-and-production) and record
health within 15 minutes. If verification fails, stop rollout and record the
decision to restore the previous known-good Worker version or fix forward.
Use the agreed migration recovery plan when a schema change has already run.
