# Archive — superseded documentation

These documents are **retired**: they predate the locked engineering stack and are kept only for historical reference. Do not use them for implementation — follow the canonical documents in `docs/`.

| Archived file | Superseded by | Reason |
|---|---|---|
| `05-FILE-STRUCTURE.md` | `07-File-Structure.md` | Earlier draft with a different stack (Stripe/OneSignal/Python agents/Next.js web). The canonical monorepo tree is `07-File-Structure.md`. |
| `07-IMPLEMENTATION-GUIDE.md` | `07-File-Structure.md` + `12-Development-Roadmap.md` | Old-stack build guide (react-native-paper, Stripe, raw Gemini WebSocket, placeholder "encryption"). Contradicts `03-Tech-Stack.md`, `09-AI-System-Design.md`, `10-Security-RBAC-E2E.md`. |
| `09-DESIGN-SYSTEM.md` | `11-Design-System.md` | Superseded generic design spec. `11-Design-System.md` is the normative, implementation-ready successor (same locked palette; fixes icons, typography, mic color, contrast claims). |
| `Quick Start.md` / `Quick Start.html` | — | Unrelated third-party ("Moxt") product guide that was never part of the Choply docs. Removed entirely. |

## Rule

If content from an archived file is needed again, port it into the canonical document that superseded it — never un-archive the file.
