# Live games

```
API-Football --(1 live=all call/min while games are on)--> live loop on Robert's PC (football-data repo, tools/run-matches) --> football-data DB: ref.fixtures / ref.fixture_events
                                                                                                                              |
                                                                                           view ref.v_fixture_state (read-only role myteamcompanion_ro)
                                                                                                                              |
                                                                              Cloudflare Pages Function /api/live (cached 20s)
                                                                                                                              |
                                                                              app polls every 30s while a game is on (Home, match sheet, Tables)
```

The live feed is owned by the football-data live loop (`tools/load-matches.mjs live` in the football-data repo). The view `ref.v_fixture_state`
(migration `004_state_view.sql`) gives every fixture's score, minute, events and line-ups in one JSON shape.

## To switch on
1. Cloudflare Pages (MyTeamCompanion project) > Settings > Variables and secrets > set `LIVE_DATABASE_URL` (Production) to the connection string of the
   read-only role `myteamcompanion_ro` on the football-data Neon project (the same string as the GitHub secret `FOOTBALL_DATABASE_URL`). Redeploy.
2. `GET /api/live` should return JSON. Until the variable is set it answers 503 and the app just shows no live games.
   (If it still points at the old Statto database, the `ref.v_fixture_state` query fails and the endpoint answers 502.)

## In the app
- Home: a red card for the followed club's game with minute and score, tap for goals, cards and substitutions; live games in "Next fixtures" show score and minute.
- Tables: the league (and European) table is recalculated with in-play scores and flagged "Live"; it settles when the feed's own table refreshes.
- Polling runs only while the app is open: every 30s around a followed-club kick-off or while any game is on, otherwise every 5 minutes.
- Clubs are matched by name (API-Football's spelling mapped through the same alias list the reference-data sync uses).
- If API-Football is down, the football-data loop falls back to BBC for results and tables only (and a GitHub Action in that repo does the same when the PC loader has not run for 30 hours); there are no live minutes or events then.
