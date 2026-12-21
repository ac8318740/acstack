---
status: open
mode: hitl
kind: element
label: "Review page"
summary: "Shows the design and sends answers to the review server. Should the saved answer stay visible?"
answers: "001"
blocked-by: []
---

# Review page

## Reading the design

Sam can expand a diagram to fill the window. If he selects the review server and closes the diagram, the document opens at the server's description.

## Checking an answer

The page waits for the [review server](#007) to [confirm the save](#confirm). We propose keeping the saved answer beside the question until the reviewer closes it. Sam could then check that he chose to hide staff email addresses before moving on.

<details>
<summary>Design element</summary>

```yaml
kind: application
parent: '006'
icon: panels-top-left
technology: [React 19, TypeScript, '@xyflow/react', react-markdown]
interfaces: [Question form, Comment panel]
change: added
channels:
- web
mocks:
- title: Order summary
  od:
    design: order-summary
    page: summary
  illustrative: true
- title: Reviewing a mock
  markdown: review-flow.md
- title: How a comment anchors
  mermaid: comment-anchor.mmd
- title: Saved comments
  fixture: comments.json
  schema: comments.schema.json
```
</details>
