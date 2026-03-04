---
name: daily-summary
description:
  Use this skill to access and query daily session summaries. It helps the agent retrieve past conversation history, user patterns, and key interactions for personalization, context recovery, and continuity across sessions.
---

# Daily Summary

This skill gives the agent access to structured daily summary files that capture session history, user behavior patterns, and key interactions.

## Summary File Location

Daily summaries are stored as Markdown files in the Crux data directory:

- **macOS**: `~/Library/Application Support/Crux/daily-summaries/YYYY-MM-DD.md`
- **Linux**: `~/.local/share/crux/daily-summaries/YYYY-MM-DD.md`
- **Windows**: `%LOCALAPPDATA%\Crux\daily-summaries\YYYY-MM-DD.md`

Each file covers one calendar day and is named by date (e.g., `2025-06-15.md`).

## File Format

Each daily summary Markdown file contains four sections:

### `## Sessions`
A list of sessions that occurred on that day:
```
- **Session Title** (`abcd1234...`)
```

### `## Chats`
One-line summaries of the main topics and tasks discussed across all sessions:
```
- Built a React dashboard with chart components
- Debugged CORS issue in Express API
```

### `## User Patterns`
Observed user behavior patterns (communication style, preferences, domain interests):
```
- Prefers concise code with minimal comments
- Frequently works on full-stack TypeScript projects
```

### `## Key Interactions`
Notable interactions such as breakthroughs, errors resolved, or decisions made:
```
- Resolved persistent auth token refresh bug after 3 attempts
- Decided to migrate from REST to GraphQL for the orders API
```

## How to Use

### List available summaries
Use file tools to list all `.md` files in the daily-summaries directory to see which days have summaries.

### Read a specific day's summary
Read the file at `daily-summaries/YYYY-MM-DD.md` for a particular day.

### Search across summaries
Use text search tools to find mentions of specific topics, tools, or patterns across all summary files.

### Get recent context
Read the most recent summary files (sorted by date) to understand what the user has been working on.

## Use Cases

- **Personalization**: Learn the user's communication style and preferences from the User Patterns section.
- **Context Recovery**: When a user references past work, search summaries to find relevant sessions.
- **Sprint Tracking**: Review summaries over a date range to understand project progress.
- **Session History**: Look up what was accomplished in specific sessions by title or date.
- **Continuity**: Pick up where a previous session left off by reading the most recent summary.
