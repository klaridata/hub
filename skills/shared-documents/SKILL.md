---
name: shared-documents
description: Decide where a document an agent wrote should live so other agents and people can read it from Git, publish durable technical assessments as Markdown in the right repository, and link them to Klaridata Hub cases, tasks or decisions. Use when an assessment, proposal or report from one agent (such as an Amp artifact) must be read by another agent (such as ChatGPT or Claude) or kept beyond the conversation, or when another agent hands you such a document.
---

# Shared documents

Agents keep their own documents, such as Amp artifacts and conversation history, and those stay where they are. Git is the place every agent with GitHub access can read. Publish there only what is worth keeping, once, in the repository whose readers may see it, and let the Hub point to it.

## 1. Decide whether to publish at all

| The document is | Where it goes |
| --- | --- |
| Working notes, a draft, or a result nobody will reopen | Stays in the agent's own storage. Do not publish. |
| A durable technical assessment, proposal or result with nothing sensitive | Markdown in the public repository it is about, such as `docs/assessments/` in that project. |
| Operational or business material, or anything naming private systems, people, customers, money or machines | A private repository of that organisation, or the document store it already uses. |
| Credentials, personal data, or confidential documents | Nowhere new. Point to where they already are, if anywhere. |

A document that mixes both goes private as a whole, unless the durable part stands on its own. Then publish only that part as a new document and leave the rest where it is. Do not keep two versions of the same text in sync.

## 2. Check it before it leaves

Read the whole text and remove or keep private:

- tokens, keys, passwords, internal URLs with credentials, and environment values
- names or emails of people who did not publish them, and customer or supplier names
- names of private repositories, projects and companies, local paths, and inventories of a machine's configuration
- amounts, account numbers and other business data that is not synthetic

Never change a private thread, artifact or document to public, or widen who can open it, so that another agent can read it. Publish a cleaned copy in Git instead, or share through a private repository the other agent can already read. If you are unsure whether something is sensitive, ask the owner before publishing.

## 3. Publish

1. Write the file as Markdown, named `YYYY-MM-DD-<topic>.md`, starting with:

   ```markdown
   ---
   title: <title>
   date: <YYYY-MM-DD the assessment was made>
   status: current
   source: <link to the original, such as the Amp artifact with ?version=N> (private)
   source_thread: <link to the conversation that produced it> (private)
   hub: <case title, and the task or decision IDs it supports>
   ---
   ```

   Keep links to private threads and artifacts and mark them private. They help their owner and expose nothing to others.
2. Keep the original's text. Change only what step 2 removed, and links that need a stable target: link Git files at a commit, not a branch.
3. Commit through the repository's usual route, such as a pull request. Follow its rules about who may merge.
4. From then on, Git holds the current version. Make later changes there. When the assessment no longer holds, set `status: superseded by <link>` instead of deleting it.

## 4. Link it in the Hub

After the commit is on the default branch, link it with `link_evidence` on the case, task or decision it supports:

- `kind`: `document`
- `uri`: the file at that commit, such as `https://github.com/<owner>/<repo>/blob/<sha>/docs/assessments/<file>.md`. This is the immutable revision.
- `invocation`: `{ "tool": "git push", "object_ref": "<owner>/<repo>/<sha>" }`

Then check it with `check_evidence`, tool `get_commit`, arguments `owner`, `repo`, `sha`, expecting `{ "sha": "<sha>" }`. A squash merge creates a new commit, so take the SHA from the default branch, not from the pull request. Until it merges, link the pull request as `url` evidence.

This check shows only that the commit exists. A commit that was never merged passes it too. To show that it reached the default branch, also link the CI run that the merge started there:

- `kind`: `url`, with the run's address as `uri`
- `invocation`: `{ "tool": "git push", "object_ref": "<owner>/<repo>/<run ID>" }`

Check it with tool `actions_get`, arguments `owner`, `repo`, `method` as `get_workflow_run` and `resource_id` as the run ID, expecting `{ "head_sha": "<sha>", "head_branch": "<default branch>", "event": "push" }`. Without such a run, say in the summary that the commit being on the default branch is reported, not checked.

Neither check shows that the file is in the commit. Open the pinned URL yourself, and report that as read by you, not verified.

If the Hub does not yet link the original (the Amp artifact or thread), link it too, so the history stays traceable. Never paste the document's text into the Hub.

## 5. Share and receive

- To hand a document to another agent, give it the repository, path and commit, or the pinned URL. It reads the document with its own GitHub access.
- When another agent writes back, ask it to commit to a branch or open a pull request in the same repository. Read it there, and link the merged commit as above.
- If the other agent cannot read the repository, tell the owner. Do not move the document somewhere more public.
