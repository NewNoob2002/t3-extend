# Text generation models

T3 Code uses an LLM for lightweight background text tasks: thread titles, branch names, commit messages, PR titles/descriptions, and voice transcript cleanup. Configure the default in **Settings → Threads → Text generation model** (overridable separately in **Settings → Source control & issues** and **Settings → Voice**).

The selected agent handles each task in a separate session. Review guides need an agent that can read the checkout. Choose one under **Settings → Source control & issues → Review guide model**.

## Improve a draft

Type a message in the composer and choose **Enhance draft**. The text generation model
receives the draft text, including any references it contains. Compare the preview with
**Original draft**, then choose **Apply to draft** or **Cancel**. Attachments stay in place.
Use **Undo draft enhancement** before editing the revision to restore the original.
Send the draft when you are ready.
