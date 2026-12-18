# Text generation models

T3 Code uses an LLM for lightweight background text tasks: thread titles, branch names, commit messages, PR titles/descriptions, and voice transcript cleanup. Configure the default in **Settings → Threads → Text generation model** (overridable separately in **Settings → Source control & issues** and **Settings → Voice**).

The selected agent handles each task in a separate session. Review guides need an agent that can read the checkout. Choose one under **Settings → Source control & issues → Review guide model**.
