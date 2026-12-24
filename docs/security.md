# Security limitations

Klaridata Hub milestone 1 is a local prototype for synthetic or non-sensitive information. It is not production software and makes none of the guarantees below.

## No authentication or authenticated attribution

The server trusts whoever can start it. Any process that can run `dist/cli.js` or open the database file can read and write every case. The `actor` on each event is a free-text name the client supplied; anyone can claim any name. The hub stores it as `reported_actor` and never treats it as identity.

## No tamper resistance

Events are append-only only through the hub. SQLite triggers stop accidental `UPDATE` and `DELETE` statements, but anyone with write access to the file can drop the triggers, edit rows, or replace the file. Nothing detects such changes: there is no hash chain, signature, or external anchor. The history is a convenience record, not an audit log.

## Evidence is not verified

Evidence links are references a client asserted. The hub does not fetch URLs, resolve commits, or hash documents, so a link may be wrong, unavailable, or changed since it was linked. Every link is marked `assurance: "reported"`.

## Data is stored in plain text

The SQLite file is not encrypted. It is protected only by file permissions: the hub creates its directory, by default `~/.klaridata/`, readable by your user only, but leaves the mode of a directory that already exists unchanged. Back it up and delete it like any other local file. Deleting a case or event is not supported; remove sensitive data by deleting the database.

## What crosses the model boundary

Everything a tool returns goes to the AI client and its model provider. Do not put credentials, personal data, or confidential content into cases, notes, rationales, or evidence summaries. Evidence should point to material, not contain it.

## Not implemented

Credential management, connectors to external systems, remote transports, access control, rate limiting, and data retention are out of scope for milestone 1. The [roadmap](roadmap.md) lists the milestones that address attribution, tamper evidence, verified evidence, credentials, and remote access.

## Reporting a problem

Open an issue at https://github.com/klaridata/hub/issues. Do not include real sensitive data.
