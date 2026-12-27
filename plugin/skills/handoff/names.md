# Name the receiving agent

The launch files decide when to read this file. A name tells the user which tab
holds which work.

A name reads `<topic>-<thread>-<step>`, such as `auth-bug-1-1`:

- **topic** names the work in one or two lower-case, hyphenated words
- **thread** numbers a line of work inside the workspace or space
- **step** counts the handoffs along that line. The session that started the line is step 0

| Name           | Who holds it                                 |
| -------------- | -------------------------------------------- |
| `auth-bug-1-0` | the session that started the line of work    |
| `auth-bug-1-1` | the agent that session hands to              |
| `auth-bug-1-2` | the agent the step 1 agent hands to          |
| `auth-bug-2-0` | a second line of work in the same place      |

Names are unique among live agents, start with a letter, and hold at most 32
characters from `a-z`, `0-9`, `-`, and `_`. List the names in use before you pick one, and
continue their numbering.
