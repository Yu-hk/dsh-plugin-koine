![Koine Contract Gate Live Workbench](preview.png)

## Why install Koine Contract Gate?

Adapting legacy production APIs (FastAPI / Spring Boot / Flask / OpenAPI) carries two classic failure modes:
1. **Clients speak plain business pain points**, not field names—jumping straight into code edits breaks old mobile apps and downstream consumers.
2. **Implicit constraints get lost after the call** (PII masking, timeout rules, WMS/ERP sync), causing painful production rework.

**Koine Contract Gate** ships 7 zero-dependency DeepSeek Harness tools backed by the bundled deterministic **Koine MCP** engine:

| Tool | What it does |
| :--- | :--- |
| `koine_fde_quick_review` | **All-in-one workflow (start here)**: feed plain business demand / transcript + optional legacy repo & PPTX to get additive-safe suggestions, live Koine MCP drift check, and missed-constraint audit in one call |
| `koine_fde_analyze_vague_demand` | Turns vague business requests into additive-safe suggestion cards + plain-business confirmation questions (zero premature edits) |
| `koine_fde_check_breaking_drift` | Runs bundled Koine MCP `bridge_validate` + `bridge_check` to block breaking drift without touching source code |
| `koine_fde_parse_deck` | Zero-dep `.pptx` / `.md` parser extracting upstream/downstream systems, speaker notes, and comments |
| `koine_fde_signoff_audit` | Post-meeting missed-NFR audit, PPT scope check, and per-change speaker quote evidence chain |
| `koine_fde_meeting_bridge` | Detects active local meeting apps (Tencent Meeting, Feishu, DingTalk, Zoom, Teams, Meet) and imports `.vtt`/`.srt`/minutes transcripts |
| `koine_fde_workbench` | On-demand `start` / `status` / `stop` for the local minimalist web meeting workbench (auto-cleaned on Cordis `dispose`) |

## Try these 3 prompts right after enabling

- *"Run `koine_fde_quick_review` on this request: VIP urgent orders should jump ahead of normal orders, support needs to see who cancelled an order, and the legacy mobile app must not break."*
- *"Use `koine_fde_check_breaking_drift` to check whether changing `Order.status` from `string` to `int` causes breaking drift."*
- *"Use `koine_fde_meeting_bridge` to detect my running local meeting apps, or start the Koine local meeting workbench."*
