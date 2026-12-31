![Koine Contract Gate Live Workbench](preview.png)

## Why install Koine Contract Gate?

Adapting legacy production APIs (FastAPI / Spring Boot / Flask / OpenAPI) carries two classic failure modes:
1. **Clients speak plain business pain points**, not field names—jumping straight into code edits breaks old mobile apps and downstream consumers.
2. **Implicit constraints get lost after the call** (PII masking, timeout rules, WMS/ERP sync), causing painful production rework.

**Koine Contract Gate v0.2.0** ships a **native DeepSeek Harness Web sidebar workbench + dedicated traffic-light tool cards**, backed by 9 zero-dependency tools and the bundled deterministic **Koine MCP** engine:

### Native Web UI Surfaces
- **Sidebar entry ("Koine Gate")**: opens a full-width native panel (automatically following light/dark host themes) with local workbench & meeting radar probing, an interactive task composer, 6 quick-launch workflows, and a filterable tool directory.
- **Traffic-light tool cards**: every `koine_fde_*` tool call renders green/red gate badges, breaking/additive counters, business confirmation choices, missed NFR warnings, and code previews right inside the conversation.

### All 9 End-to-End Tools

| Tool | What it does |
| :--- | :--- |
| `koine_fde_quick_review` | **All-in-one workflow (start here)**: feed plain business demand / transcript + optional legacy repo & PPTX to get additive-safe suggestions, live Koine MCP drift check, and missed-constraint audit |
| `koine_fde_discover_apis` | **Legacy API discovery**: read-only scan of a legacy repo or live URL returning ranked API docs, routes, and core model schemas |
| `koine_fde_check_breaking_drift` | **Red/green drift gate**: runs bundled Koine MCP `bridge_validate` + `bridge_check` to block breaking drift without touching source code |
| `koine_fde_generate_adapter` | **Polyglot adapter codegen**: gate-checked generation for TypeScript / Python / Go / Java clients, servers, or contract tests (`dryRun=true` safe preview by default) |
| `koine_fde_analyze_vague_demand` | Turns vague business requests into additive-safe suggestion cards + plain-business confirmation questions (zero premature edits) |
| `koine_fde_parse_deck` | Zero-dep `.pptx` / `.md` parser extracting upstream/downstream systems, speaker notes, and comments |
| `koine_fde_signoff_audit` | Post-meeting missed-NFR audit, PPT scope check, and per-change speaker quote evidence chain |
| `koine_fde_meeting_bridge` | Detects active local meeting apps (Tencent Meeting, Feishu, DingTalk, Zoom, Teams, Meet) and imports `.vtt`/`.srt`/minutes transcripts |
| `koine_fde_workbench` | On-demand `start` / `status` / `stop` for the local minimalist web meeting workbench (auto-cleaned on Cordis `dispose`) |

## Try these 3 ways right after enabling

1. Click **Koine Gate** in the left navigation bar to open the native workbench panel and launch a workflow directly into a new chat.
2. Ask: *"Run `koine_fde_quick_review` on: VIP urgent orders should jump ahead of normal orders, support needs to see who cancelled, legacy mobile apps must not break, and phone numbers must be masked in exports."*
3. Ask: *"Scan my legacy repo with `koine_fde_discover_apis`, then preview a TypeScript client with `koine_fde_generate_adapter` (`dryRun=true`)."*
