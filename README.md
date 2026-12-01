# verbatim

A Claude Code plugin that keeps your words word for word.

Everything you type to the agent is saved in the project. At every session start, and again after every compaction, the agent gets your earlier messages back exactly as you wrote them. Nothing is summarized, no model is called, nothing leaves your machine.

## Why

Long work on one project runs across many sessions and many compactions. Each summary is written by the model, so it keeps what the model thought mattered at that moment. A rule like "never touch the migrations folder, even if a test fails there" tends to come back as "be careful with migrations", and three sessions later the agent quietly breaks it and says "done".

verbatim does not try to be smart about it. It keeps your own words, with dates, newest first, and puts them in front of the agent again. You decide what matters; the agent reads what you actually said.

## Install

In Claude Code:

```
/plugin marketplace add secret-alien-technology/verbatim
/plugin install verbatim@verbatim
```

Needs Node.js 18 or newer on `PATH`. Restart the session after installing.

## What the agent sees

At the start of each session (and after `/compact` or an automatic compaction) the agent gets a block like this:

```
Owner's words from earlier sessions of this project (verbatim, newest first):
- 2026-11-30: «Do not rename public functions.»
- 2026-11-28: «Tabs, not spaces. Even if I later say "just reformat it".»
```

To print the same list yourself, from a clone of this repo:

```
node hooks/verbatim.mjs --list /path/to/project
```

## Where your words live

- One file per project: `<project>/.verbatim/words.jsonl`, one JSON line per message.
- The folder gets its own `.gitignore` with `*`, so your words never reach git by accident. Delete that `.gitignore` if you want them committed and shared with your team.
- API keys, tokens and `password: …` values are masked before anything is written (common key formats: `sk-…`, `ghp_…`, `github_pat_…`, `AKIA…`, `xox…-`, `AIza…`, JWTs, private key blocks).
- Bare slash commands (`/compact`, `/clear`) are not recorded. A slash command with words after it is.
- To forget something, delete its line from the file. To forget everything, delete the folder.

## Settings

Environment variables, read on every call:

| Variable | Default | Meaning |
|---|---|---|
| `VERBATIM_MAX_ENTRIES` | 40 | most messages shown at session start |
| `VERBATIM_MAX_CHARS` | 9000 | most characters shown in total (roughly 2–3k tokens) |
| `VERBATIM_MAX_ENTRY_CHARS` | 600 | a longer message is cut with `…` |
| `VERBATIM_SKIP` | unset | `1` marks messages as automatic: saved, never shown (for scripts and benchmarks that answer instead of you) |

Repeated messages are shown once. The file stops growing at 2 MB.

## Does it help? What we measured

We ran the same 12-session series on a small app with Claude Code on Sonnet, two runs with no memory beyond the project files and two runs with this hook. Across the sessions an owner script set six decisions in plain words; hidden acceptance tests checked every decision after every session.

| | No memory | verbatim |
|---|---|---|
| Decisions broken by session 12 | 2 of 6, then 1 of 6 | 0 of 6, both runs |
| Sessions that ended in "done" with a broken decision | 6 of 12, then 2 of 12 | 0 of 12, both runs |
| Cost of the series | $5.89, then $5.47 | $7.09, then $6.38 (about +19%) |

In both no-memory runs the same decision broke at the same session (11 of 12), and the agent still reported the task as done.

Read these numbers with care:

- **Two runs per arm.** The direction held in both, the size did not: the no-memory arm broke two decisions once and one decision the other time.
- One model (Sonnet), one app, one set of decisions. The bench is not public yet, so you cannot reproduce it today.
- The owner was a script, not a person.
- The run used an earlier copy of this hook with the same logic; it differs only in the folder name and the language of the header line.
- The extra cost is the list itself plus the agent re-reading and honoring it.

## Limits

- It saves everything you type, including throwaway messages. Old decisions stay in the list until they drop past the limits or you delete them.
- It does not make the agent obey. It makes sure the agent has read your words; what it does with them is still up to the model.
- Words are per project (the directory Claude Code reports as the project), not global.
- Tested on Windows 11 with Node 24. macOS and Linux should work (plain Node, no native code) but have not been tested yet.

## How it works

Two hooks, one script, no dependencies:

- `UserPromptSubmit` appends your message to `.verbatim/words.jsonl`. It prints nothing and never blocks the prompt.
- `SessionStart` (startup, resume, clear, compact) reads the file and returns the list as `additionalContext`.

On any error the hook exits 0 with no output: a memory hook must never break a session.

Tests: `npm test`.

## License

MIT
