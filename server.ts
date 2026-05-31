#!/usr/bin/env bun
/**
 * MLB Stats MCP Server
 *
 * Provides MLB game schedule, live/final summaries, and video highlights
 * via the public MLB Stats API (statsapi.mlb.com).
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'

// ── Team lookup ──────────────────────────────────────────────────────────

const TEAMS: Record<string, number> = {
  // AL East
  orioles: 110, 'red sox': 111, yankees: 147, rays: 139, 'blue jays': 141,
  // AL Central
  'white sox': 145, guardians: 114, tigers: 116, royals: 118, twins: 142,
  // AL West
  astros: 117, angels: 108, athletics: 133, mariners: 136, rangers: 140,
  // NL East
  braves: 144, marlins: 146, mets: 121, phillies: 143, nationals: 120,
  // NL Central
  cubs: 112, reds: 113, brewers: 158, pirates: 134, cardinals: 138,
  // NL West
  diamondbacks: 109, rockies: 115, dodgers: 119, padres: 135, giants: 137,
}

// Aliases for common shorthand
const TEAM_ALIASES: Record<string, string> = {
  bal: 'orioles', bos: 'red sox', nyy: 'yankees', tb: 'rays', tor: 'blue jays',
  cws: 'white sox', chw: 'white sox', cle: 'guardians', det: 'tigers', kc: 'royals', min: 'twins',
  hou: 'astros', laa: 'angels', oak: 'athletics', sea: 'mariners', tex: 'rangers',
  atl: 'braves', mia: 'marlins', nym: 'mets', phi: 'phillies', wsh: 'nationals', was: 'nationals',
  chc: 'cubs', cin: 'reds', mil: 'brewers', pit: 'pirates', stl: 'cardinals',
  ari: 'diamondbacks', col: 'rockies', lad: 'dodgers', sd: 'padres', sf: 'giants',
  'la dodgers': 'dodgers', 'la angels': 'angels', 'ny yankees': 'yankees', 'ny mets': 'mets',
  'd-backs': 'diamondbacks', dbacks: 'diamondbacks',
}

function resolveTeamId(name: string): number | null {
  const key = name.toLowerCase().trim()
  const resolved = TEAM_ALIASES[key] ?? key
  return TEAMS[resolved] ?? null
}

// ── API helpers ──────────────────────────────────────────────────────────

const BASE = 'https://statsapi.mlb.com'

async function mlbFetch(path: string): Promise<any> {
  const res = await fetch(`${BASE}${path}`)
  if (!res.ok) throw new Error(`MLB API ${res.status}: ${path}`)
  return res.json()
}

const DEFAULT_TZ = 'America/New_York'

/** All valid IANA timezone names this runtime supports. */
function validTimezones(): string[] {
  try {
    return (Intl as any).supportedValuesOf('timeZone')
  } catch {
    return [] // older runtime: supportedValuesOf unavailable
  }
}

/** Whether `tz` is a usable IANA timezone. */
function isValidTimezone(tz: string): boolean {
  const list = validTimezones()
  if (list.length) return list.includes(tz)
  // Fallback when the runtime can't enumerate: probe via DateTimeFormat.
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/**
 * Timezone used to resolve "today". Resolution order (first valid wins):
 *   1. MLB_TZ environment variable
 *   2. "timezone" field in config.json next to this server
 *   3. America/New_York (MLB's home zone)
 * Invalid candidates are skipped with a stderr warning.
 */
function resolveTimezone(): string {
  const candidates: Array<[string, string]> = []
  if (process.env.MLB_TZ?.trim()) candidates.push(['MLB_TZ env', process.env.MLB_TZ.trim()])
  try {
    const cfgPath = join(import.meta.dir, 'config.json')
    if (existsSync(cfgPath)) {
      const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'))
      if (typeof cfg.timezone === 'string' && cfg.timezone.trim()) {
        candidates.push(['config.json', cfg.timezone.trim()])
      }
    }
  } catch (err: any) {
    process.stderr.write(`mlb-stats: ignoring invalid config.json (${err.message})\n`)
  }
  for (const [source, tz] of candidates) {
    if (isValidTimezone(tz)) return tz
    process.stderr.write(
      `mlb-stats: ignoring invalid timezone "${tz}" from ${source}; run \`bun run timezones\` for valid values\n`,
    )
  }
  return DEFAULT_TZ
}

const TZ = resolveTimezone()

/** Current calendar date (YYYY-MM-DD) in the configured timezone. */
function today(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: TZ })
}

// ── Tool implementations ─────────────────────────────────────────────────

async function getSchedule(date?: string) {
  const d = date ?? today()
  const data = await mlbFetch(`/api/v1/schedule?sportId=1&date=${d}&hydrate=team,linescore`)
  const games = data.dates?.[0]?.games ?? []
  if (games.length === 0) return { date: d, games: [], message: 'No games scheduled.' }

  return {
    date: d,
    totalGames: data.totalGames,
    games: games.map((g: any) => {
      const away = g.teams.away
      const home = g.teams.home
      const ls = g.linescore
      const status = g.status.detailedState

      const result: any = {
        gamePk: g.gamePk,
        status,
        away: { team: away.team.name, score: away.score },
        home: { team: home.team.name, score: home.score },
        venue: g.venue?.name,
        gameDate: g.gameDate,
      }

      if (ls) {
        result.inning = ls.currentInning
        result.inningHalf = ls.inningHalf
        result.balls = ls.balls
        result.strikes = ls.strikes
        result.outs = ls.outs
      }

      return result
    }),
  }
}

async function getGameSummary(gamePk: number) {
  const data = await mlbFetch(`/api/v1.1/game/${gamePk}/feed/live`)
  const game = data.gameData
  const line = data.liveData.linescore
  const box = data.liveData.boxscore

  const away = game.teams.away
  const home = game.teams.home
  const status = game.status.detailedState

  // Scoring plays
  const scoringPlays = (data.liveData.plays?.scoringPlays ?? []).map((idx: number) => {
    const play = data.liveData.plays.allPlays[idx]
    return {
      inning: play.about.halfInning === 'top'
        ? `Top ${play.about.inning}`
        : `Bot ${play.about.inning}`,
      description: play.result.description,
      awayScore: play.result.awayScore,
      homeScore: play.result.homeScore,
    }
  })

  // Pitchers
  const decisions: any = {}
  const dec = data.liveData.decisions ?? {}
  if (dec.winner) decisions.winner = `${dec.winner.fullName} (${dec.winner.id})`
  if (dec.loser) decisions.loser = `${dec.loser.fullName} (${dec.loser.id})`
  if (dec.save) decisions.save = `${dec.save.fullName} (${dec.save.id})`

  // Home runs from scoring plays
  const homeRuns = scoringPlays.filter((p: any) =>
    /home run|homer/i.test(p.description)
  )

  return {
    gamePk,
    status,
    away: { team: away.name, score: line.teams?.away?.runs },
    home: { team: home.name, score: line.teams?.home?.runs },
    venue: game.venue?.name,
    weather: game.weather,
    inning: line.currentInning,
    inningHalf: line.inningHalf,
    scoringPlays,
    homeRuns,
    decisions,
    lineScore: {
      away: line.teams?.away,
      home: line.teams?.home,
    },
  }
}

async function getHighlights(gamePk: number, type?: string) {
  const data = await mlbFetch(`/api/v1/game/${gamePk}/content`)
  const items = data.highlights?.highlights?.items ?? []

  let filtered = items
  if (type) {
    const t = type.toLowerCase()
    filtered = items.filter((item: any) => {
      const kw = (item.keywordsAll ?? []).map((k: any) => k.value?.toLowerCase() ?? '')
      const title = (item.title ?? '').toLowerCase()
      const desc = (item.description ?? '').toLowerCase()
      return kw.some((k: string) => k.includes(t)) || title.includes(t) || desc.includes(t)
    })
  }

  return {
    gamePk,
    filter: type ?? 'all',
    count: filtered.length,
    highlights: filtered.map((item: any) => {
      const playbacks = (item.playbacks ?? [])
        .filter((p: any) => p.url)
        .map((p: any) => ({ name: p.name, url: p.url }))

      // Prefer mp4 playback
      const mp4 = playbacks.find((p: any) => /mp4/i.test(p.name) && /2500K|1800K/i.test(p.name))
        ?? playbacks.find((p: any) => /mp4/i.test(p.name))
        ?? playbacks[0]

      return {
        title: item.title,
        description: item.description,
        duration: item.duration,
        video: mp4 ?? null,
        allPlaybacks: playbacks,
      }
    }),
  }
}

async function getTeamSchedule(teamName: string, startDate?: string, endDate?: string) {
  const teamId = resolveTeamId(teamName)
  if (!teamId) {
    return { error: `Unknown team: "${teamName}". Try full name (e.g. "dodgers") or abbreviation (e.g. "LAD").` }
  }

  const start = startDate ?? today()
  // Default: 7 days from start
  const end = endDate ?? new Date(new Date(start).getTime() + 7 * 86400000).toISOString().slice(0, 10)

  const data = await mlbFetch(
    `/api/v1/schedule?sportId=1&teamId=${teamId}&startDate=${start}&endDate=${end}&hydrate=team,linescore`
  )

  const games: any[] = []
  for (const date of data.dates ?? []) {
    for (const g of date.games ?? []) {
      games.push({
        gamePk: g.gamePk,
        date: date.date,
        status: g.status.detailedState,
        away: { team: g.teams.away.team.name, score: g.teams.away.score },
        home: { team: g.teams.home.team.name, score: g.teams.home.score },
        venue: g.venue?.name,
        gameDate: g.gameDate,
      })
    }
  }

  return { team: teamName, teamId, startDate: start, endDate: end, games }
}

// ── MCP Server ───────────────────────────────────────────────────────────

const server = new Server(
  { name: 'mlb-stats', version: '0.1.0' },
  { capabilities: { tools: {} } }
)

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'get_schedule',
      description: "Get today's MLB schedule with scores and game status.",
      inputSchema: {
        type: 'object' as const,
        properties: {
          date: { type: 'string', description: 'Date in YYYY-MM-DD format. Defaults to today in the configured timezone (MLB_TZ, default America/New_York).' },
        },
      },
    },
    {
      name: 'get_game_summary',
      description: 'Get detailed game summary: line score, scoring plays, home runs, pitching decisions.',
      inputSchema: {
        type: 'object' as const,
        properties: {
          game_pk: { type: 'number', description: 'The gamePk identifier from the schedule.' },
        },
        required: ['game_pk'],
      },
    },
    {
      name: 'get_highlights',
      description: 'Get video highlights for a game. Filter by type (e.g. "home run", "strikeout").',
      inputSchema: {
        type: 'object' as const,
        properties: {
          game_pk: { type: 'number', description: 'The gamePk identifier.' },
          type: { type: 'string', description: 'Filter highlights by keyword (e.g. "home run", "catch", "strikeout"). Omit for all.' },
        },
        required: ['game_pk'],
      },
    },
    {
      name: 'list_timezones',
      description: 'List valid IANA timezone values accepted by MLB_TZ / config.json, optionally filtered by substring (e.g. "Auckland", "America", "Tokyo").',
      inputSchema: {
        type: 'object' as const,
        properties: {
          filter: { type: 'string', description: 'Case-insensitive substring to filter zone names. Omit to list all.' },
        },
      },
    },
    {
      name: 'get_team_schedule',
      description: "Get a team's schedule for a date range. Accepts team name or abbreviation (e.g. 'dodgers', 'LAD').",
      inputSchema: {
        type: 'object' as const,
        properties: {
          team: { type: 'string', description: 'Team name or abbreviation (e.g. "dodgers", "LAD", "yankees", "NYY").' },
          start_date: { type: 'string', description: 'Start date YYYY-MM-DD. Defaults to today in the configured timezone (MLB_TZ).' },
          end_date: { type: 'string', description: 'End date YYYY-MM-DD. Defaults to start + 7 days.' },
        },
        required: ['team'],
      },
    },
  ],
}))

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params

  try {
    let result: any
    switch (name) {
      case 'get_schedule':
        result = await getSchedule(args?.date as string | undefined)
        break
      case 'get_game_summary':
        result = await getGameSummary(args?.game_pk as number)
        break
      case 'get_highlights':
        result = await getHighlights(args?.game_pk as number, args?.type as string | undefined)
        break
      case 'list_timezones': {
        const f = (args?.filter as string | undefined)?.toLowerCase()
        const all = validTimezones()
        const zones = f ? all.filter((z) => z.toLowerCase().includes(f)) : all
        result = { current: TZ, filter: f ?? null, count: zones.length, timezones: zones }
        break
      }
      case 'get_team_schedule':
        result = await getTeamSchedule(
          args?.team as string,
          args?.start_date as string | undefined,
          args?.end_date as string | undefined,
        )
        break
      default:
        return { content: [{ type: 'text', text: `Unknown tool: ${name}` }], isError: true }
    }

    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
  } catch (err: any) {
    return { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true }
  }
})

// ── Start ────────────────────────────────────────────────────────────────

const transport = new StdioServerTransport()
await server.connect(transport)
process.stderr.write(`mlb-stats MCP server running (timezone: ${TZ})\n`)
