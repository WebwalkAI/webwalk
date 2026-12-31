# Measuring the app

`node eval/run.mjs` builds a feed from each wish in `wishes.json`, the way a person who has never used
Webwalk would: one sentence, and nothing said after it. It then says what came out, in counts and in a
grader's marks. It is how a change to the director, the judge or the way a feed is built is shown to
have made feeds better and not only different.

It is not one of the checks (`tests/`). The checks contact nobody and prove that the app does what it
is built to do. This uses a real AI plan and reads YouTube, and says how good the result is.

## The rules it keeps

- **YouTube only, and a limit.** The only reader that reaches a platform is YouTube's, and each wish may
  read a set number of pages (14 unless told otherwise; a read of playlists counts as four). The limit is in the readers (`eval/readers`),
  not in the runner, so nothing the measured copy does can go past it.
- **TikTok and Facebook are never read.** A source the development copy has read before is answered
  from what it found then; any other is answered "nothing found". Such a source is counted apart
  (`sourcesNotRead`) and must not make a feed score worse, or improving the score would teach the app to
  stop using those platforms. How many sources a recipe has on each platform is in the counts, to be
  watched for exactly that.
- **Nobody's installed copy is touched.** A measured copy has a port, a data folder and an index of its
  own, under `data/eval/`, which is not in the repository.
- **It costs a plan.** The director, the scout and the judge run through Claude Code's program, and so
  does the grader (two questions for the videos of a feed it has not marked before). Run it when a
  number is needed, not in passing.
- **On ChatGPT it uses the person's own sign-in.** With `--ai chatgpt` the three are OpenAI's models on
  the ChatGPT plan that was signed in to from a copy of the app run from the project (the sign-in stays
  in the project's data folder; the measured copy is only told where it is). Only this way is a new
  feed researched on the web and looked at a second time, so only this way is the whole of what a
  person gets measured. That copy of the app has to be closed meanwhile: two programs renewing one
  sign-in can sign each other out. `--no-search` switches the search of the web off, and with it
  everything that follows from it; `--director-effort high` asks the director to think harder. What
  each question cost (tokens read and written, how many of them thinking, searches, time) is written
  down beside the feed (`usage.jsonl`) and summed in its counts. A run ends at once when OpenAI says a
  usage limit is reached. A number from ChatGPT is not to be put beside one from Claude Code: the
  models differ, and so does what the app does.
- **Some wishes are held back.** They are for the end of a round of work. A wish that was looked at
  while the app was being changed says little afterwards about wishes nobody looked at.

## What it says

For each wish, in `data/eval/run-…/<wish>/feed.json`: the recipe, what the director said, the list of
changes, every read, the feed's videos in order with the mark of each of the first thirty, and the
feed's card.

**The marks.** The grader (`grade.mjs`) is a stronger model than the app's judge, with instructions of
its own. For every wish, `wishes.json` says in words what counts as "on" (what was asked for) and as
"could" (the right kind of video, whose title cannot say more); anything else is "off". A video is
marked once and the mark is kept (`data/eval/marks.json`), so the same video has the same mark in
every run and in every version of the app. The grader sees the videos it has not marked yet in a
shuffled order, never where they stood in a feed, and is asked twice; where its two answers differ
the lower is kept.

A video that a YouTube search found comes with a line of its description and the names of its
chapters, and the grader is shown them as the app's judge is. Such a mark is kept apart from one
given on the title alone (under the video's number with a "+" after it), because the same video may
stand in a kept run with nothing but its title. `WEBWALK_EVAL_TITLES=1` marks by titles alone, which
tells what the app did apart from what the grader now sees.

**The card** (`score.mjs`) is about the first thirty places of a feed, always thirty: a shorter feed
has empty places, so that none scores better for being cut short. What the person stated and the
platform says (a length, an age, no Shorts) is checked by code, and a video that breaks it is off
whatever its title says; so is a title that was already there further up. The card holds:

- `fit` and `firstTen`: out of a hundred, "on" a whole point and "could" half, over the thirty places
  and over the first ten. These are the two numbers to steer by.
- `on` among the first five, ten and thirty; `could`, `off`, `empty`; `among`, the same sum over the
  videos that are there, for a feed that is small and right.
- how many broke a stated condition, how many titles came twice, how many facts the platform did not
  give, the longest run of one maker, and for a wish that asked for the most viewed first, how much of
  the order holds.
- `places`: the thirty in a row, to be read at a glance (`O` on, `c` could, `o` off, `x` broke a
  condition, `=` a title again, `?` no mark).

The counts beside the card are the costs and the make-up of the feed: videos, pages read, seconds,
what the app asked, how many sources on each platform, how many it could not read here.

## Three ways to use it

- `node eval/run.mjs --label <word>` builds every feed anew: a real director, real reads. The director
  writes another recipe every time, so one wish moves by as much as twenty by itself; run it three
  times before believing a difference (`node eval/sum.mjs baseline <word>` puts two groups side by side).
- `node eval/run.mjs --replay baseline --label <word>` builds nothing: this copy of the app makes the
  lists of the kept runs again, from the videos and the judge's answers kept there. No read, no AI but
  the grader for a video it has not marked. The same videos in, so a difference is the change's own.
  This is the way to try a change to how a list is put in order or filtered.
- `node eval/score.mjs baseline` scores kept runs again as they stand, after a change to the scoring.

Like the judge, the grader sees titles and not videos. A wish about what is said inside videos is
graded with the same blind spot the app has.
