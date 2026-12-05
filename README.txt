YALLA NEL3AB! — Phase 3: answering and revealing

Upgrade from Phase 2:
1. Supabase > SQL Editor > New query: copy and run 05_game_answers.sql.
   It creates the private yalla-answers bucket (5 MiB, JPG/PNG/WEBP/GIF),
   storage policies, answer visibility policy, RPCs and answer Realtime.
   The Phase 1 tables and 04_game_setup.sql must already be installed.
   04_game_setup.sql is included for reference; do not rerun it if installed.
2. Back up your website files and replace index.html, style.css and script.js.
   Keep your config.js; the included one is the original unchanged file.
3. Reload with Live Server (Ctrl+F5), use a normal and an incognito browser,
   create a fresh room, and select a pack with image and text questions.
4. Click the large dashed upload area for picture questions. Select a picture,
   preview it, and click إرسال الإجابة. Text questions have a text field;
   mixed questions allow either a text answer or a picture.
5. The counter updates through Realtime where permitted and a 5-second poll.
   Once everyone answers, the host clicks عرض الإجابات. The host can reveal
   earlier after confirming. All connected members see the results. Next
   question or Finish is host-only. One answer per player per question.

The browser uploads images to private Storage; answers.image_path stores a
path, not a public URL. RLS permits reading submitted images only to their
submitter or members of the room after reveal. Short-lived signed links are
used to display the results (valid for 1 hour). Anyone who obtains a signed
link can use it until expiry. User-selected image MIME/size and preview are
validated in the UI; bucket limits and RPC checks enforce server rules.

Database test query (administrator only):
select room_id, room_question_id, player_id, answer_text, image_path
from public.answers order by submitted_at desc;

Tested locally: JavaScript syntax and mocked Chromium browser flow for file
selection, invalid file rejection, preview/removal, upload, text/either,
submission confirmation, counter, reveal, next, finish and mobile/guest
controls. SQL has not been executed against your live Supabase project.

Known limits: no scoring or automatic storage garbage collection. Leaving a
room may remove answer rows through your existing cascade rules, but physical
files remain. Failed/replaced uploads may also leave unused objects. Delete
unused files through the Supabase Storage dashboard/API, not by deleting
storage.objects rows directly. Existing browser-close player cleanup is still
not implemented. No new sign-in screen or service-role key is needed.
