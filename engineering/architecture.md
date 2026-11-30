# Architecture

Python 3.11+ standard library HTTP server on 127.0.0.1, SQLite history, local JSON content, HTML/CSS and vanilla browser JavaScript. The no-install app uses self-review with prompt-specific criteria, word counts, recorded playback, and up to two actionable practice suggestions when objectively supported. Optional faster-whisper gives word timing, and optional Ollama gives evidence-grounded criterion review. The default makes no outbound requests. Distribute the optional setup via instructions instead of auto-installing dependencies or models.

Only send audio to the loopback server when the user explicitly requests local transcription. Keep video and ordinary audio in browser memory for the active drill, wipe when leaving it, never persist recordings server-side. Save transcripts or written responses only when the student analyzes/saves a drill. All history data is deletable.

## Visual specification

Call the website Interview Practice. Aim for a practical university media lab, with a timed capture view framed like a viewfinder. Palette: paper #EDF2F2, clear white #FFFFFF, ink #17282E, dark teal #005E62, soft aqua #D9EFEB, time warning #A53428. Type: system fallback for offline use, high-legibility sans text with a compact monospace timer. Setup is a desktop split: program list at left, selected format and start controls on the right. Use a concise title and visible open practice action. During a video drill center the camera directly above the prompt, with timer in the camera header. Results make playback, response and prompt-specific guidance available without crowding a narrow screen.

Distinctive element is the quiet camera viewfinder with visible state and a readable countdown, because maintaining eye-line is part of practice. Use text for recording status, accessible labeled inputs, visible focus, and reduced motion. Do not add generic marketing imagery or external fonts.
