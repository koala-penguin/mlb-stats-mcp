# MLB Stats MCP Server

An MCP server for Claude Code that provides MLB game schedules, live scores, game summaries, and video highlights via the public MLB Stats API. No API key required.

## Tools

| Tool | Description |
|------|-------------|
| `get_schedule` | Today's MLB schedule with scores and game status |
| `get_game_summary` | Detailed game: line score, scoring plays, home runs, pitcher decisions |
| `get_highlights` | Video highlight clips with MP4 URLs, filterable by keyword |
| `get_team_schedule` | A team's games over a date range — supports names & abbreviations |
| `list_timezones` | List valid IANA timezone values for `MLB_TZ` / `config.json`, optionally filtered |

## Prerequisites

- [Bun](https://bun.sh) — install with `curl -fsSL https://bun.sh/install | bash`
- Claude Code CLI

## Installation

### 1. Place the server files

Create a directory for the server and copy both files into it:

```bash
mkdir -p ~/.claude/plugins/lib/mlb-stats
cp server.ts ~/.claude/plugins/lib/mlb-stats/
cp package.json ~/.claude/plugins/lib/mlb-stats/
```

### 2. Register with Claude Code

Open `~/.claude.json` and add the server under your project's `mcpServers`. If you don't have a project entry yet, create one:

```json
{
  "projects": {
    "/path/to/your/project": {
      "mcpServers": {
        "mlb-stats": {
          "type": "stdio",
          "command": "bun",
          "args": [
            "run",
            "--cwd", "/Users/YOUR_USERNAME/.claude/plugins/lib/mlb-stats",
            "--shell=bun",
            "--silent",
            "start"
          ],
          "env": {
            "MLB_TZ": "America/New_York"
          }
        }
      }
    }
  }
}
```

Replace `/Users/YOUR_USERNAME` with your actual home directory path.

> **Tip:** To make it available across all projects, add it under every project path you use, or check if your Claude Code version supports a global `mcpServers` key.

### 3. Restart Claude Code

Quit and reopen Claude Code (or reload the window). The `mlb-stats` tools will appear automatically.

### 4. Verify

Ask Claude: *"What MLB games are on today?"* — it should call `get_schedule` and return results.

## Usage Examples

```
What MLB games are on today?
Get the summary for game 747066
Show me home run highlights from last night's Dodgers game
What's the Yankees schedule this week?
How did the Rays do yesterday?
```

Team names and abbreviations are both supported: `dodgers`, `LAD`, `lad`, `la dodgers` all work.

## Configuration

The timezone used to resolve "today" is configurable. Resolution order (first match wins):

1. **`MLB_TZ` environment variable** — set in the MCP server `env` block
2. **`config.json`** next to `server.ts`:
   ```json
   {
     "timezone": "America/New_York"
   }
   ```
3. **Default** — `America/New_York` (MLB's home zone)

Use any IANA timezone, e.g. `Pacific/Auckland`, `Europe/London`, `Asia/Tokyo`. The resolved zone is printed to stderr at startup. An invalid timezone or `config.json` is ignored (falls through to the default) with a warning.

**Valid values:** see [TIMEZONES.md](TIMEZONES.md) for the full list, run `bun run timezones` to print what your runtime supports, or ask Claude (the `list_timezones` tool, optionally filtered: *"list timezones matching Auckland"*).

## Notes

- "Today" resolves to the calendar date in `MLB_TZ` (default US Eastern, MLB's home zone)
- No authentication required — uses the public `statsapi.mlb.com` API
- Video highlight URLs are direct MP4 links from MLB's CDN

## License

MIT — see [LICENSE](LICENSE).
