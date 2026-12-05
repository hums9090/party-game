YALLA NEL3AB! — FINAL VERSION 4.0
================================
Upgrade from your existing Phase 3 database (do not delete or recreate it).
Finish/leave current games before installing; use a new room to test.

REQUIRED INSTALLATION
1. Supabase > SQL Editor > New query: paste and run 06_final_game.sql.
   Assumes Phase 1 (rooms, players, question_packs, questions, room_questions,
   answers), 04_game_setup.sql and 05_game_answers.sql already ran. Earlier
   SQL files included for reference, not for re-running after this migration.
2. Back up and replace index.html, style.css and script.js. Keep config.js.
   The included config.js is your original public/publishable configuration.
   Never add a service-role/secret key to the browser files.
3. Open index.html with Live Server and hard-refresh (Ctrl+F5). Create a
   new room, join from a second browser profile/incognito or other device.
   When testing on different devices they must be able to reach the website
   (e.g. published HTTPS site or reachable LAN server).

HOW TO PLAY
- Host selects a premade pack or creates custom questions and starts.
- Each player sends one answer (text, picture, or either as specified).
- Host reveals answers, then everyone can vote for one OTHER player's answer.
- Host closes voting; one vote is one point. The round's vote counts and
  earned points are saved once, and the leaderboard updates for everyone.
- Host advances to the next question, or finishes after the final question.
- All tied highest positive scores win together. If nobody earned points,
  the screen shows no competitive winner. Host may start a new game in the
  same room. Rematch resets scores and deletes previous question/answer rows.
- Votes are not changeable after submission. Names are hidden in voting UI
  (not cryptographically anonymous: room members can read answer player IDs).
  Host may reveal answers or close voting early after confirming.
- Departed players' own rows/answers are deleted by the existing leave-room
  cascade; their prior awarded points do not remain on the active leaderboard.
  If someone leaves during voting, their votes or votes for their removed
  answers are dropped. Awarded scores and other answers' round counts persist.
- Reload restores room membership in the same tab while its guest session
  still exists. New devices/profiles are separate players.
- Heartbeats run roughly every minute while the app is active. After 5 min
  without a host heartbeat, another active member can automatically become
  host. Lobby guests inactive 15 min may be pruned. In-game inactive players
  are kept so their answers/points are not lost; host can proceed without them.
  Browser background throttling/network issues can affect these timeouts.

OPTIONAL BUT RECOMMENDED: AUTOMATIC SERVER-SIDE CLEANUP
The website works without this setup. Physical image deletion does NOT happen
until this worker is deployed and scheduled; SQL row deletion alone is not
sufficient. No additional web hosting service is required.
1. In Supabase > Edge Functions, create/deploy a function named yalla-cleanup
   using supabase/functions/yalla-cleanup/index.ts (Dashboard editor or CLI).
   Disable the function's built-in JWT verification: the worker instead
   checks its own long random secret header. The included config.toml sets
   verify_jwt=false for CLI deployments. If using Dashboard, set this option
   there. Never deploy without the secret check. The worker uses the default
   SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY server-only environment vars.
2. In Edge Functions > Secrets, create YALLA_CLEANUP_SECRET with a new long
   random secret (at least 32 random bytes, e.g. use a password generator).
   Do not use the browser publishable key as this secret.
3. Open 07_schedule_cleanup.sql; replace both placeholders with your project
   URL and the same random secret. Run it once in SQL Editor. It stores the
   URL/secret in Vault and schedules a job at minute 17 of every hour.
   Enable pg_cron, pg_net and Vault in Dashboard if required by your project.
   This file is a TEMPLATE, not a public website asset; do not publish your
   filled-in copy. Publish only index.html, style.css, script.js, config.js.
4. Check Edge Function logs / Cron runs for successful requests. The worker
   removes rooms where all players have been inactive at least 24 hours and
   old unreferenced images (at least 24h old, never from an active answering
   question). It handles up to 100 rooms and 100 paths per run. It does not
   delete referenced images while the associated answer exists. Image cleanup
   uses the official Storage API, not direct deletes from storage.objects.
   Unused images may be retained longer until a later successful job.
   To stop the schedule: select cron.unschedule('yalla-cleanup-hourly');

TESTING / LIMITATIONS
JavaScript syntax and browser flows tested with a mock backend in Chromium:
image upload/preview, text answers, host and guest voting, no self/repeat vote
in the UI, results, leaderboard, winner, rematch and mobile width. SQL and
Edge Function have NOT been executed against your Supabase project; verify
with two real sessions and check the cleanup logs after deployment. Guest
session expiration, intermittent connections and very long inactivity can
require rejoining. Signed image URLs are valid for one hour after generation.
No service-role key or cleanup secret is embedded in the distributed code.

Official documentation:
https://supabase.com/docs/guides/functions/quickstart-dashboard
https://supabase.com/docs/guides/functions/schedule-functions
https://supabase.com/docs/guides/storage/management/delete-objects
