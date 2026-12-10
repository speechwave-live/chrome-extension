# Domain Docs

How the engineering skills should consume domain documentation when working in the extension. The domain model belongs to the server; this repo holds only extension-only decisions.

## Before exploring, read these

- **`../speechwave/GLOSSARY.md`**: the single glossary for server, extension, and docs site. It is the source of truth for terminology.
- **`../speechwave/docs/adr/`**: decisions that span repos, including extension ones (e.g. 0003 overlay anchoring, 0004 duplicated defaults). Read ADRs that touch the area you're about to work in.
- **`docs/adr/`** in this repo, if it exists: decisions only the extension cares about.

If any of these don't exist, proceed silently. `/domain-modeling` creates them when a term or decision actually gets resolved.

## Where new material goes

- **Glossary terms**: always `../speechwave/GLOSSARY.md`. This repo has no glossary of its own.
- **ADRs**: `../speechwave/docs/adr/` when the decision touches the server, the wire format, or user-facing terminology; otherwise `docs/adr/` here, numbered from 0001.

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in the glossary. Don't drift to synonyms the glossary explicitly avoids.

If the concept you need isn't in the glossary yet, either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR, in either repo, surface it explicitly rather than silently overriding:

> _Contradicts ADR-0003 (overlay anchored to present iframe), but worth reopening because…_
