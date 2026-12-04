## Gemini API CLI (`gemini-api`)

You have access to `gemini-api` through the shell. Use it to generate text or media (images, speech, music, video), analyze documents and recordings, or run and manage Gemini managed agents.

1. Run `gemini-api --help` or `gemini-api <command> --help` to choose a command and check flags. Avoid printing `--usage` (~49 KB) or `--schema` (~92-102 KB for interaction commands) directly into context; redirect them to a file (`> schema.json`) or filter with `jq` (for example, `gemini-api generate --schema | jq '."$defs".ModelInteraction.properties | keys'`).
2. Preview unfamiliar or complex calls offline with `--dry-run -o json` and confirm every nested `--body` field is preserved in the preview.
3. For a single JSON result or `--jq` filtering on `generate` or `agent run`, pass `--stream=false -o json` (or `--stream=false --jq '<expr>'` so results stay single-object even when `GEMINI_OUTPUT_FORMAT` is set).
4. To chain multi-step workflows, capture the output paths that media and transcription commands print to stdout (if `-o json` or `--agent-mode` is active, use `--jq '.path'` for `image`/`tts`/`music`/`video`, `--jq '.results[].path'` for `transcribe`, and `--jq '.name'` for `files upload`), and the `id` values returned by `generate` or `agent run`.
