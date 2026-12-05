YALLA NEL3AB! — Phase 2: game setup

1. In Supabase SQL Editor, run 04_game_setup.sql in a NEW query after the
   previous Phase 1 schema and sample package queries. It adds start_game()
   and updates join_room() and leave_room(); it does not drop any tables.
2. Back up the existing project. Replace index.html, style.css and script.js
   with the versions in this folder. config.js is an unchanged copy of your
   uploaded config; you can keep your existing config.js instead.
3. Open index.html with VS Code Live Server or serve the folder over HTTP.
4. In one browser create a room. In another browser, incognito window or
   another device, join using the code. Two tabs in the same browser profile
   usually share one Supabase anonymous session and will count as one player.
5. Host: select a package and inspect its questions, or choose custom mode
   and add/edit/delete/reorder questions. Start requires two players and at
   least one question. Custom lists and packs have a maximum of 50 questions.
6. Start the game. Both devices should show the same first question and
   answer type. New guests cannot join after start; existing members can
   rejoin using the room code and their original anonymous session.

Database verification (SQL Editor):
select code, game_status, current_question from public.rooms;
select room_id, position, question_text, answer_type
from public.room_questions order by room_id, position;

Design choices: one package OR one custom list, text/image/either types,
minimum 2 players. Custom questions remain local drafts until Start;
refreshing or leaving before starting clears the draft. Realtime updates
for room changes and player inserts/updates are supplemented by 5-second
polling for deletes/missed events. Closing a browser does not automatically
remove that player's database row; presence cleanup is a future step.

Tested: JavaScript syntax and browser flow with a MOCK Supabase client:
package selection, preview, custom add/edit/reorder, start and display,
leave, guest-only waiting UI, and mobile layout. Live database execution
and cross-device synchronization must be tested on your own Supabase project.
Not included yet: answer submission, storage/image uploads, revealing answers,
next question, scoring, or finishing game. To restart testing, have both
players leave and create a new room.
