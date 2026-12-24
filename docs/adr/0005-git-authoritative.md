# 5. Git stays authoritative for code, specifications, and ADRs

Status: Accepted (2026-12-24)

## Context

Klaridata manages its own roadmap. Code, architecture documents, and ADRs already live in Git, with review and history.

## Decision

Keep code, specifications, and ADRs in Git only. The hub holds operational state around them, such as milestone status and decision records, and links to Git artifacts as evidence instead of copying their content.

## Consequences

- Each kind of information has one source of truth.
- A decision in the roadmap case and its ADR must be kept in step by hand until a connector automates it.
- Evidence links point to `main` and break if files move; commit links are more stable.

## Alternatives considered

- Storing specifications and ADRs in the hub: duplicates Git and loses code review.
