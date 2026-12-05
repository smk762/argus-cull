# workflow_run job may check out and build untrusted pull-request code i

## Night conductor remediation

I triaged the scanner hits only. I had no file contents for . in this context, so I could not inspect the workflows, trigger configs, permissions blocks or the source code. Reachability is therefore unconfirmed. I collapsed the 14 mutable-ref hits into one supply-chain hardening finding. I deepened the pages.yml workflow_run plus PR checkout hit as the only potentially HIGH issue (pwn-request pattern), conditional on what it checks out and what it executes. I did not dismiss anything as a false positive, because that would need the files. Open PR#149 is an argus-curator sync that touches docker-compose/json/docs and none of the workflows, so neither finding duplicates it.

### Finding
```json
{
  "category": "ci-untrusted-checkout",
  "file": ".github/workflows/pages.yml",
  "line": 45,
  "symbol": "workflow_run job checkout step",
  "severity": "HIGH",
  "title": "workflow_run job may check out and build untrusted pull-request code in a privileged context",
  "call_path": [
    "fork PR triggers upstream workflow (ci.yml?)",
    "workflow_run fires pages.yml in base-repo context",
    "actions/checkout with ref = github.event.workflow_run.head_sha/head_branch (pages.yml:45-46)",
    "build/deploy steps (pages.yml:52, :72) run PR-controlled code with GITHUB_TOKEN/pages permissions"
  ],
  "missing_evidence": "Severity is provisional. I have not seen the file and need to confirm four things. (1) Is the workflow_run source triggered by pull_request from forks, or does pages.yml filter on branches/event == 'push' or head_repository == repository? (2) Is the checked-out ref the PR head SHA/branch rather than the default branch? (3) Do any later steps execute repo-controlled content (npm/pip install, build scripts, mkdocs/sphinx plugins, Makefile)? (4) What does the permissions block grant (pages: write, id-token: write, contents: write) and are any secrets exposed? If the trigger is restricted to push \u2026"
}
```

### Agent work pack
- id: `pack-argus-cull-4b111f434a` (look it up in the audit API's pack list)

Draft PR — do not auto-merge.

