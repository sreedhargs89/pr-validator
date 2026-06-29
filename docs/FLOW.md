# pr-validator — Flow Diagrams

Mermaid diagrams (GitHub renders these automatically) for the **pr-validator**
GitHub App: the runtime validation flow, the merge gate, and how the whole
thing was set up.

---

## 1. Runtime — what happens when a PR is opened

```mermaid
sequenceDiagram
    actor Dev as Developer
    participant GH as GitHub (repo)
    participant CF as cloudflared tunnel
    participant App as pr-validator server
    participant J as Jira (mock)
    participant CI as CircleCI (mock)

    Dev->>GH: Open / update PR (e.g. "PROJ-101 Add login")
    GH->>CF: POST webhook (pull_request.opened)<br/>x-hub-signature-256
    CF->>App: forward to /webhooks (raw body)
    App->>App: verify HMAC signature
    App-->>GH: 200 OK (ack immediately, <10s)

    Note over App: process asynchronously
    par Three independent validators (Promise.all)
        App->>GH: create check run "Jira ticket" (in_progress)
        App->>J: getTicket(PROJ-101)
        J-->>App: { status: In Progress }
        App->>GH: complete → success
    and
        App->>GH: create check run "CircleCI build" (in_progress)
        App->>CI: checkBuildStatus(sha)
        CI-->>App: pass / fail (by SHA last digit)
        App->>GH: complete → success | failure
    and
        App->>GH: create check run "Rules" (in_progress)
        App->>App: checkCustomRules(pr)
        App->>GH: complete → success | failure
    end

    GH-->>Dev: 3 checks shown on the PR
```

---

## 2. The merge gate (branch protection on `main`)

```mermaid
flowchart TD
    A[PR ready] --> B{All 3 required checks green?}
    B -- "Jira ✓ AND CircleCI ✓ AND Rules ✓" --> C[mergeStateStatus = CLEAN]
    B -- "any check ✗" --> D[mergeStateStatus = BLOCKED]
    C --> E[Merge allowed]
    D --> F[Merge prohibited by branch policy]
    E --> G[pull_request.closed merged=true]
    G --> H[transitionTicket key → Done]

    classDef ok fill:#d4f7d4,stroke:#2da44e,color:#000;
    classDef bad fill:#ffd7d5,stroke:#cf222e,color:#000;
    class C,E,G,H ok;
    class D,F bad;
```

Each check reports **independently** — a green ✓ on one check (e.g. Rules)
does *not* unblock merge. The gate requires **all three** to be green.

---

## 3. What we proved (the 4 demo PRs)

```mermaid
flowchart LR
    subgraph neg["Negative path"]
        P3["PR #3 · PROJ-101<br/>SHA fails CI"] --> R3["Jira ✗ · CircleCI ✗ · Rules ✓"] --> B3["BLOCKED<br/>merge rejected"]
    end
    subgraph pos["Positive path"]
        P4["PR #4 · PROJ-101<br/>SHA passes CI"] --> R4["Jira ✓ · CircleCI ✓ · Rules ✓"] --> B4["CLEAN<br/>mergeable"]
    end

    classDef ok fill:#d4f7d4,stroke:#2da44e,color:#000;
    classDef bad fill:#ffd7d5,stroke:#cf222e,color:#000;
    class R4,B4 ok;
    class R3,B3 bad;
```

---

## 4. How it was set up (one-time deployment)

```mermaid
flowchart TD
    S1["gh repo create<br/>pr-validator-test (sandbox target)"] --> S2
    S2["cloudflared tunnel → localhost:3000<br/>get public HTTPS URL"] --> S3
    S3["Manifest flow: temp setup server<br/>+ browser click → create GitHub App"] --> S4
    S4["GitHub returns id + pem + webhook_secret<br/>→ written to .env"] --> S5
    S5["Install app on account<br/>(browser click)"] --> S6
    S6["node src/index.js<br/>(tunnel forwards webhooks here)"] --> S7
    S7["Open PRs in sandbox → checks run live"]

    classDef manual fill:#fff3cd,stroke:#d4a72c,color:#000;
    class S3,S5 manual;
```

> Yellow steps required a manual browser click — there is no GitHub API to
> *create* or *install* an App.

---

## Components at a glance

```mermaid
flowchart LR
    subgraph local["Local machine"]
        APP["pr-validator server<br/>(Express + @octokit/app)<br/>:3000"]
        TUN["cloudflared tunnel"]
    end
    subgraph gh["GitHub"]
        APPREG["GitHub App<br/>merge-guard-atko"]
        REPO["pr-validator-test repo<br/>(PRs + check runs)"]
    end

    REPO -- "webhook (PR events)" --> TUN
    TUN --> APP
    APP -- "Checks API (create/complete check runs)" --> REPO
    APP -- "auth as installation" --> APPREG
    APPREG -. "installed on" .-> REPO
```
