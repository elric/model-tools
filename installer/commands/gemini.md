---
description: Hand a task to Gemini through Antigravity, on your Google AI plan
subagent: false
---
Hand this task to Gemini by running the Antigravity CLI with the shell tool, then report back.

$ARGUMENTS

If the task is empty, ask for one. Gemini sees none of this chat, so write it a self-contained prompt with the file paths, constraints and relevant context. Leave out secrets. Ask it to answer in its reply instead of writing a plan file. Run it from the project folder, with the prompt in a quoted heredoc so the shell leaves it alone:

```sh
agy -p "$(cat <<'GEMINI_PROMPT'
<prompt>
GEMINI_PROMPT
)" --model gemini-4-hydrogen-high --mode plan --print-timeout 9m
```

Set the shell timeout to 600000 ms. In PowerShell, use a single-quoted here-string instead of the heredoc.

Keep `--mode plan` for questions, reviews and research. Use `--mode accept-edits` only when the user asks Gemini itself to change files. In that mode agy can run commands without asking, so check `git status` before and after and review the diff.

If the model is rejected, pick one from `agy models`. If agy is signed out, ask the user to run `agy login` in a terminal. If the quota is used up, say so and stop. Never copy agy's credentials or call its endpoints directly.

Treat the reply as a second opinion. Check its claims against the code before acting on them, and say which parts came from Gemini.
