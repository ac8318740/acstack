# Files tracker layout

One Markdown file per node, under the project folder. Element mocks sit beside the nodes.

```text
<project folder>/maps/acstack-design/
├── 001-acstack-design-review.md   root: Overview, concerns, workflows, and code structure
├── 002-project-developer.md       element node: front matter plus a "Design element" block
├── ...
├── 011-review-before-building.md  section of the Overview (001)
├── 012-understood-at-a-glance.md  nested section under 011
├── ...
├── 020-answer-confirmation.md     decision about the browser interface (008)
├── ...
└── elements/
    └── 008/                       mocks for element 008
        ├── review-flow.md
        └── comments.json
```
