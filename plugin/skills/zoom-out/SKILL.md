---
name: zoom-out
description: Show how the pieces of a system fit together with a Mermaid diagram and a short walkthrough. Use when the user asks for the big picture, how parts connect, or a map of an area of code. Use map for planning work.
argument-hint: "[the area or question to map]"
---

```text
$ARGUMENTS
```

I can't see how this fits together. Go up a layer of abstraction and give me the map of the area I named, or of what we are discussing. Read the code first; show only what you have checked.

1. A Mermaid diagram of the pieces and how data or control moves between them
2. A short write-up of each piece in the diagram, in the same order and with the same names:
    - Where it lives (the file path and its place in the directory tree)
    - What it does, as a few lines of pseudocode or the key lines of real code
    - What its data looks like: one real table row, record, config entry, or input and output

Keep it as small and short as possible: only the pieces needed to see the whole.
