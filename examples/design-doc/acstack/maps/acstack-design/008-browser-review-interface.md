---
status: open
mode: hitl
kind: element
label: "Browser review interface"
summary: "Shows the design and sends feedback to the server. The team must decide how reviewers check a saved answer."
answers: "001"
blocked-by: []
---

# Browser review interface

## Confirming an answer

The browser waits for the server to confirm the save. We propose keeping the saved answer beside the question until the reviewer closes it. Returning to the design immediately would save a click but make an accidental choice harder to catch.

## Reviewing a mock

The sample order summary demonstrates two layouts a reviewer can compare. Choosing a layout settles that choice only. The reviewer still needs to approve the whole design.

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
