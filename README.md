# ShuVideo · Admissions Interview Practice Studio

Local practice studio for university interviews and supplemental applications (McMaster, U of T, Waterloo, Queen’s BHSc, and Western Casper). See the [requirements](engineering/requirements.md), [interface contracts](engineering/interface-contracts.md), and [question sources](SOURCES.md).

## Start

Run `run.bat` on Windows, or run `python app.py` with Python 3.11 or newer. Open [Interview Practice](http://127.0.0.1:8765) in a browser. Press Ctrl+C in the server window to stop it. The production build is served from `static/`, and the Python backend is in `app.py`. The standard runtime uses only Python's standard library.

Allow camera and microphone access for video recording. You can also type or paste a response. Recordings stay in the browser for the current drill. Audio is sent to the local server only on request and is processed in memory. Saved text and feedback are stored in `history.sqlite3`. Use History in the app to delete entries.

## Frontend Dev Stack (React + Three.js + GSAP + Vite + Gulp)

The frontend source lives in `frontend/` and compiles directly into `static/`:
- **React 18** (`src/App.jsx`, `src/components/`)
- **Three.js WebGL** (`src/components/CyeraCelScene.jsx`) — Custom GLSL 4-band Toon/Cel Shaders, inverted-hull ink outlines, 3D orbital studio capsule, and floating cel-shaded crystals inspired by Cyera's *Secure the Unknown*.
- **GSAP & Proximity Variable Typography** (`src/components/ExtrafazantLanding.jsx`, `src/components/VariableHeading.jsx`) — Real-time mouse-proximity variable font weight/scale morphing, hand-drawn cobalt scribble CTAs, and floating polaroid cards inspired by *Extrafazant*.
- **Gulp + Vite Build Pipeline** (`frontend/gulpfile.mjs`, `frontend/vite.config.js`):
  ```powershell
  cd frontend
  npm install
  npm run build   # Runs `gulp build` -> compiles and verifies ../static/{index.html,app.js,style.css}
  npm run watch   # Watches frontend/src/**/* and rebuilds automatically
  ```

## Optional cloud transcription and feedback

Add `DEEPGRAM_API_KEY` and `OPENCODE_GO_API_KEY` to the project root's `.env` file. Save it and restart the server with `run.bat`, then open [ShuVideo](http://127.0.0.1:8765). The file is ignored by Git. Leave either value blank to skip that provider. Environment variables take precedence, and `run-with-cloud.bat` can prompt for any missing keys.

`Send audio to Deepgram for transcription` sends the audio track to Nova-3. The feedback checkbox sends the prompt and written response or transcript to Gemini 4 Argon via OpenCode Go when you save. Video playback stays on-device. Keep OpenCode **Extra Usage** off to stop at your subscription allowance. Cloud keys take precedence for their respective feature. [Deepgram pricing](https://deepgram.com/pricing) · [OpenCode Go limits](https://opencode.ai/docs/console/go/#usage-limits)

## Optional Local Tools

With AI configured, **Analyze & save** transcribes recorded answers when needed and requests review in one step. Choose **Save with self-review only** to keep this action local. Scored reviews include a weighted practice percentage, five-axis radar chart and actionable feedback. Use **Listen to debrief** to synthesize the written summary using the Deepgram key already configured. Scores describe the drill itself. Admission decisions depend on the full application and, for Casper, results are relative to the official test cohort.

**Ask Argon** in a saved review uses the configured OpenCode Go key. Sending a message includes that attempt’s text, criteria, and the last six chat exchanges. The chat is kept in the current review screen and cleared when you leave it.

- **Local Speech-to-Text Transcription (`WHISPER_MODEL`)**: Install `faster-whisper`, download a compatible model, and set `WHISPER_MODEL` to its local directory before starting the app. Word timings and filler counts are approximate.
- **Local AI Feedback (`OLLAMA_MODEL`)**: Install Ollama and download a local model. Set `OLLAMA_NO_CLOUD=1` for the Ollama server and restart it. Set `OLLAMA_MODEL` to the installed model name before starting the app. The backend checks model metadata before sending any response text to Ollama on loopback. [Ollama local-only setup](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features)
