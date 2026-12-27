# Vision

Klaridata is an open-source, headless control plane for human and AI collaboration on business operations.

It connects operational context, existing systems, reusable capabilities and verifiable outcomes without imposing a new user interface or replacing established tools.

Users choose how they communicate, manage and visualize their work. Organizations retain ownership of their data, credentials, infrastructure and operational knowledge.

Klaridata prioritizes integration over implementation, federation over duplication, and verified outcomes over reported success.

Its purpose is to make existing tools work better together, not to become another tool that users must manage.

## Earned opinions and minimalism

Klaridata maintains a broad vision but a deliberately narrow implementation.

It does not attempt to support every possible tool, infrastructure configuration or operational pattern. Instead, it evolves through practical experimentation, integrating existing open-source solutions wherever possible.

Architectural opinions must be earned through demonstrated operational needs. New abstractions must reduce complexity rather than merely accommodate hypothetical flexibility.

Prefer proven conventions, reproducible configurations and portable skills before introducing new software.

The core should grow more slowly than the ecosystem around it.

## What this means today

Much of the vision does not exist yet. Two pieces run today. The hub is an early local prototype, kept as an archive since 2026-12-25. New shared work goes to the task server in [klaridata/lab](https://github.com/klaridata/lab/tree/main/beads): beads behind agentgateway at `hub.klaridata.com`, for non-sensitive work only.

- **Control means record and verify.** Klaridata holds context, checks results against the systems that own them, and flags contradictions. It does not run actions; people and agents act through their existing tools.
- **Approvals are in scope in the lab, and frozen.** The maintainer decided on 2026-12-27 that a person approving or rejecting a beads gate with a passkey on the lab server is in scope. The feature is frozen at what exists. The last addition is [lab PR #26](https://github.com/klaridata/lab/pull/26), plain approval addresses after a passkey sign-in, once its review fixes are in. After that, only bug and security fixes. Running actions and a general frontend stay out of scope.
- **Other tools keep their own work items.** A case links to an item in GitHub, Linear, or Notion, and that tool stays authoritative for the item's status. The hub's own tasks are for work with no other home.
- **Verification covers state, not yet outcomes.** The hub can read an object back and compare it with a claim. It cannot yet judge whether a business outcome was met. See [ADR 0006](adr/0006-checked-evidence.md).
- **Reusable capabilities are a hypothesis.** Pilots test whether the steps and checks written for one process carry over to others. Nothing in the hub depends on it yet.
- **Shared work is remote, but the hub is still local.** On the lab server, agentgateway checks each caller's signed identity and records it in place of the name the client reported, in beads and in the hub it starts there. The hub itself still has no remote transport or authentication: run on its own, it records reported names. See [Security limitations](security.md).

The [roadmap](roadmap.md) lists the milestones toward the rest.
