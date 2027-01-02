![Koine Contract Gate Live Workbench](preview.png)

## Why install Koine Contract Gate?

Editing legacy production APIs (FastAPI / Spring Boot / Flask / OpenAPI) with AI agents carries three daily risks:
1. **Unintentional breaking changes before commit**: a quick refactor changes a field type or drops a route and breaks old mobile apps.
2. **Colloquial client demands & lost NFRs**: jumping straight into code drops masking, timeout, and downstream system constraints.
3. **High cold-start friction**: new users want to see red/green contract gating in action immediately without preparing sample repos.

**Koine Contract Gate v0.3.0** upgrades the native DeepSeek Harness Web workbench into a **daily Git-diff guardrail + 10s built-in sandbox + 12-tool deterministic contract suite**:

### Dual-Engine Highlights (Meeting Integration + Daily Git-Diff Guardrail)
- **🎙️ Meeting Software Integration & PPTX Sync (`koine_fde_meeting_bridge` / `koine_fde_parse_deck` / `koine_fde_signoff_audit`)**:
  - Zero-dependency local meeting radar for **Tencent Meeting, Feishu, DingTalk, WeCom, Zoom, Teams, and Google Meet**, plus `.vtt`/`.srt`/minutes transcript import, PPTX upstream/downstream system parsing, live slide sync & red-circle annotations;
  - Enforces **zero premature code edits during meetings**: turns plain business demands into additive-safe proposal cards & confirmation choices, then audits missed NFRs (PII masking, timeouts, reconciliation) with **verbatim speaker-quote evidence chains** at sign-off.
- **🛡️ `koine_fde_check_git_diff`**: read-only comparison between Git baseline (`HEAD` / `main`) and your working tree using bundled Koine MCP—catches breaking API changes before commit and outputs a ready-to-paste PR Review Markdown report (also works standalone via `npx dsh-plugin-koine` & GitHub Action).
- **🧪 `koine_fde_sandbox_demo`**: zero-setup 10-second live demo running real Koine MCP on an ephemeral FastAPI service + PPTX deck (red-gate block → green-gate pass → TypeScript client preview, auto-cleaned).
- **📋 `koine_fde_audit_history`**: local persistent audit ledger tracking cumulative red/green checks and exporting PR Review reports.
- **Native Web Sidebar + 12 Dedicated Traffic-Light Tool Cards**: seamlessly follows host light/dark themes and `zh`/`en` locales.

### All 12 End-to-End Tools

| Tool | What it does |
| :--- | :--- |
| `koine_fde_check_git_diff` | **Pre-commit Git-diff guardrail**: read-only diff against `HEAD`/`main` blocking breaking API changes with PR Review Markdown |
| `koine_fde_sandbox_demo` | **10s zero-setup sandbox**: live Koine MCP demo of red-gate blocking, green-gate compatibility, and TS client preview |
| `koine_fde_audit_history` | **Audit history & PR export**: inspect cumulative gate stats and export ready-to-paste PR review Markdown |
| `koine_fde_quick_review` | **All-in-one review**: vague demand / transcript + optional legacy repo & PPTX → proposals, MCP gate, and missed NFR audit |
| `koine_fde_discover_apis` | **Legacy API discovery**: read-only scan returning ranked API docs, routes, and core model schemas |
| `koine_fde_check_breaking_drift` | **Red/green drift gate**: runs bundled Koine MCP `bridge_validate` + `bridge_check` without editing source code |
| `koine_fde_generate_adapter` | **Polyglot adapter codegen**: gate-checked generation for TS / Python / Go / Java clients, servers, or contract tests (`dryRun=true` default) |
| `koine_fde_analyze_vague_demand` | Turns vague business requests into additive-safe proposals + plain-business confirmation choices |
| `koine_fde_parse_deck` | Zero-dep `.pptx` / `.md` parser extracting upstream/downstream systems, speaker notes, and comments |
| `koine_fde_signoff_audit` | Post-meeting missed-NFR audit, PPT scope check, and per-change verbatim quote evidence |
| `koine_fde_meeting_bridge` | Detects active local meeting apps and imports `.vtt`/`.srt`/minutes transcripts |
| `koine_fde_workbench` | On-demand `start` / `status` / `stop` for the local minimalist web meeting workbench |

## Try these 3 ways right after enabling

1. Click **Koine Gate** in the left navigation bar and hit **🧪 10s Sandbox Demo** for an instant zero-setup walkthrough.
2. Before committing: *"Run `koine_fde_check_git_diff` against `HEAD` on this repo and give me a PR review report."*
3. During requirement review: *"Run `koine_fde_quick_review` on: VIP urgent orders should jump ahead, support needs cancellation tracking, legacy mobile apps must not break."*
