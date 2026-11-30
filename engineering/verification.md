# Verification

Validation on Windows with Python 3.12, Node 22, and Chrome.

- Start with `run.bat` or `python app.py`. The Windows launcher found the existing bundled Python and the application answered on loopback. The first catalog request measured 30 ms in the browser QA run and 206 ms in the independent fresh-server check against a 500 ms local smoke target. There is no C++ subsystem or workload throughput target.
- Run `python -m unittest -v test_backend` and `node --check static/app.js`. All six backend tests passed and were independently reproduced. They cover the catalog, filtered rotation, local history lifecycle, origin rejection, malformed JSON, word limits, unavailable transcription, and mocked acceptance of local Ollama metadata and rejection of remote aliases or incomplete metadata.
- Chrome browser checks covered keyboard access to the drill controls, the 390-pixel layout, Queen’s 335-word limit and timed submission, the shared Casper typed clock, sequential Casper video responses, McMaster’s recording transition and cutoff, local playback, and saving and deleting history. The recording tests used synthetic media. Clock transitions were accelerated or exercised with shorter test settings.
- Simulated camera permission denial reached untimed text fallback. Simulated microphone disconnection during an answer preserved a partial recording and reached review.
- The published questions and timing claims were audited against the linked official sources in SOURCES.md. The bank contains 34 unique prompts across eight presets.
- Optional faster-whisper and Ollama inference require locally installed models. The release evidence covers core offline practice and optional-tool failure handling. Inference with installed models and physical camera/microphone hardware still require verification.
