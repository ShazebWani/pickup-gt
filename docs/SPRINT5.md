# Sprint 5: what changed and how to run it

## Built this sprint

| Area | What | Where |
|---|---|---|
| Web app for testers | The Expo app as a web app on Vercel: icons, Leaflet map, date picker, alerts, add to home screen | `app/scripts/build-web.mjs`, `app/src/components/WebMap*` |
| Platform tagging | Every API call sends `X-Client-Platform`; events and court reports store `platform` (`ios`, `android`, `web`, `unknown` for older builds) | `server/src/middleware/auth.ts`, `app/src/lib/api.ts`, `app/src/lib/events.ts` |
| Stored A/B assignment | Variant saved in `assignments/{uid}` on first assignment. `balance` mode puts new players in the smaller group; players who already saw a card keep their hash variant | `server/src/services/experiment.ts` |
| Flags | `config/flags`: `assignmentMode` (`hash` or `balance`), `staleCutoffMinutes` (5 to 120, default 30) | `server/src/services/flags.ts` |
| Team list | Our own accounts, used only to separate our activity in analysis. From `TEAM_MEMBERS` env (emails, display names or uids) plus `config/team.uids` (toggled in the dashboard) | `server/src/services/team.ts` |
| Testing panel | Variant override and session screens only show on team accounts, so a real tester never sees fixture data | `app/app/(tabs)/profile.tsx`, `app/src/lib/experiment.ts` |
| Report form | Four time choices ("I'm here now", about 5, about 15, 30+ min) and no preselected time; records `formMs` (open to submit) | `app/src/components/CourtStatusPanel.tsx` |
| Operations dashboard | Second platform: team-only web dashboard. Live court board with who posted each status, coverage, funnel, A/B, platforms, settings, CSV export | `dashboard/`, `server/src/routes/admin.ts`, `server/src/services/admin.ts` |

## Not built
- Push notifications, reminders or invites. Testing stays natural: share the link, one real game.
- Native store builds. Testers use the web app; team phones can still use Expo Go.

## Data fields added
- `events.platform`
- `events.metadata.formMs` on `court_reported` (ms, capped at 30 min)
- `courtReports.platform`
- `assignments/{uid}`: `uid`, `variant`, `assignedBy` (`hash`, `balance`, `prior`), `assignedAt`
- `config/flags`, `config/team`

Clients cannot read or write `assignments` or `config` (no rule matches, so Firestore denies). Only the server's Admin SDK touches them.

## API
All `/api/admin/*` routes need a Firebase ID token for an admin: a verified email in `ADMIN_EMAILS` or a uid in `ADMIN_UIDS`.

| Method | Path | Does |
|---|---|---|
| GET | `/api/me/variant` | `{ variant, staleCutoffMinutes, team }` |
| GET | `/api/admin/overview?includeTeam=1` | Everything the dashboard shows |
| PUT | `/api/admin/flags` | `{ assignmentMode?, staleCutoffMinutes? }` |
| PUT | `/api/admin/team/:uid` | `{ team: true \| false }` |
| GET | `/api/admin/export/events` | CSV, testers labeled T01, T02 in order of first activity |
| GET | `/api/admin/export/reports` | CSV of court reports with role and platform |

The dashboard polls every 10 s. Reads are incremental (only documents newer than the last one seen), so this stays inside the Firestore free tier.

## Server env (Render)
```
ADMIN_EMAILS=shazeb.wani@gmail.com
TEAM_MEMBERS=shubhster,suyashb
SPRINT5_START=2026-12-01T00:00:00-05:00
```

## Architecture
```mermaid
flowchart LR
  T[Testers<br/>web app on Vercel] -->|HTTPS + Firebase token| API
  P[Team phones<br/>Expo Go] -->|HTTPS + Firebase token| API
  D[Ops dashboard<br/>Vercel, Google sign-in] -->|/api/admin| API
  T -. live game list .-> FS
  P -. live game list .-> FS
  API[Express API on Render] -->|Admin SDK| FS[(Firestore)]
  API --> FA[Firebase Auth]
```

## Code review notes
- Admin check needs a verified email, so someone cannot sign up with the admin address by email and password and get in.
- The team list never changes what a player sees except the Testing panel. Counts can be shown with or without the team.
- Exports and dashboard use T-numbers for testers. Team accounts show their in-app names.
- Assignments live in their own collection so they never race the client's one-time `users/{uid}` create (rules block client updates).
- Known limits: the incremental cache is per server instance and resets on restart (it reloads from `SPRINT5_START`). Render free tier sleeps, so the first request after a while takes up to a minute.

## Tests
```
cd server && npm test
```
14 unit tests, no emulator needed. The court integration test still needs the Firestore emulator (`npm run test:courts`).

## Screenshot checklist for the notebook
1. Web app: games list, map, game page, court card (A and B), report form with the time choices
2. Dashboard: whole page, live court board with Team and Tester badges, funnel, A/B table
3. A CSV export opened in Sheets
