# TOPIK 단어

An offline vocabulary trainer for TOPIK II. I built it to prepare for my own exam: about 1,150 advanced words with example sentences, collocations, hanja breakdowns and recorded Korean audio.

It runs as a PWA, so you can install it on a phone or iPad and study without a connection.

## Features

- **Spaced repetition.** An Anki-style SM-2 scheduler with short learning steps. It counts down to your exam date and caps review intervals at about a third of the days left, so nothing drops out of rotation before the test.
- **Six quiz modes.** Flashcards, multiple choice, listening, typing the Korean word, filling the blank in an example sentence, and handwriting with Apple Pencil (on by default on tablets).
- **Hanja word maps.** Each character opens a web of the deck words that share it, colored by how well you know each one. You can jump between linked characters or study a whole word family at once.
- **Native-sounding audio.** Every word and example sentence is pre-recorded with a Korean neural voice. Anything without a clip, like most collocations, falls back to the browser's speech synthesis.
- **Your own words.** Paste extra words from a spreadsheet or a Quizlet export. Progress stays in `localStorage`, with export and import for backups.

## Tech

Plain HTML, CSS and JavaScript with no framework or build step. A network-first service worker caches the app shell and keeps audio clips cached across updates.

| File | What it does |
|---|---|
| `app.js` | UI, scheduler, quiz modes, storage |
| `hanja.js` | Hanja dictionary (character, 훈음, English meaning) |
| `words.csv` | The deck: word, meaning, hanja, collocation, example, level, frequency rank |
| `sw.js` | Offline caching |
| `tools/gen_audio.py` | Records audio for every word in the deck |

## Run it locally

Service workers need a server, so opening `index.html` directly won't work offline.

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Regenerate audio

Audio is recorded with [edge-tts](https://github.com/rany2/edge-tts) using the `ko-KR-SunHiNeural` voice. Files go to `audio/w`, `audio/c` and `audio/e`, named after the `order` column in `words.csv`.

```bash
python3 -m venv .ttsenv && .ttsenv/bin/pip install edge-tts
.ttsenv/bin/python tools/gen_audio.py          # only missing files
.ttsenv/bin/python tools/gen_audio.py --force  # re-record everything
```

## Related

[between-lines](https://github.com/ha-anna/between-lines) is my reading companion for Korean learners. This repo is the exam-focused drill.
