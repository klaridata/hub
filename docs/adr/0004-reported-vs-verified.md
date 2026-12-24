# 4. Label all client input as reported

Status: Accepted (2026-12-24)

## Context

The hub cannot yet authenticate clients or check evidence. Treating client claims as facts would overstate what the history proves.

## Decision

Every event stores the client-supplied actor as `reported_actor`. Every evidence link has `assurance: "reported"`, the only value milestone 1 allows. A future verifier will record verified evidence as new events with a distinct assurance level, alongside the original reported claim.

## Consequences

- Readers can tell what the hub was told from what it checked.
- Adding verification is additive: no stored event changes meaning.
- Until then, nothing in the hub counts as verified, and the documentation says so.

## Alternatives considered

- Treating client input as trusted: simpler, but wrong for attribution and evidence.
