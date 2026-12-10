# Element and design-wide config

Reference for [SKILL.md](SKILL.md): the YAML an element node and the root carry, and how to write each field.

## Element config

- Put the element's config in one collapsed block, so the node stays readable on GitHub:

````markdown
<details>
<summary>Design element</summary>

```yaml
kind: component        # actor | component | store | external-system
parent: "003"          # optional: the element that contains this one
channels: [cli, web]   # optional
location: PostgreSQL on Supabase  # required on a store or external system
tech: [React 19, zod]  # optional: platforms, packages, and libraries this element uses
change: added          # optional: added | changed | removed, against the current system
tables:                # optional, stores only: the database tables this store holds
    - name: orders
      summary: One row per checkout
      columns:
          - {name: id, type: uuid, key: primary}
          - {name: customer_id, type: uuid, references: customers.id}
          - {name: status, type: text, notes: "pending, paid, or shipped"}
          - {name: shipped_at, type: timestamptz, nullable: true}
connections:           # each connection declared once, on the acting element
    - to: "007"
      direction: one-way # one-way | bidirectional
      label: Reads design source
```
</details>
````

- Choose `kind` from `actor`, `component`, `store`, or `external-system`
    - An actor participates from outside the system, such as a person or an external autonomous agent
    - An agent built into the system is a component
- Give every `store` and `external-system` a `location` naming its technology and where it lives (for example "PostgreSQL on Supabase" or "Stripe API")
- List the platforms, packages, and libraries an element uses in `tech`; Architecture collects them into a stack table
- Describe a database store's tables in `tables`
    - Each column needs a `name` and `type`; add `key: primary`, `nullable: true`, `references: <table>.<column>`, and `notes` where they help
    - Table names are unique across the design, so a `references` value names one column; `--check` fails on one that names nothing
- Keep the top level to seven elements or fewer; nest related elements under a parent
- Name elements and connections with plain, specific words the reviewer already uses, such as "Order files" rather than "Persistence layer"
    - To show a sequence, start connection labels with step numbers: `1. Sends the order`
- Mark changes to an existing system with `change: added`, `changed`, or `removed`
    - The viewer then offers Changes, Before, and After views; Before fades added elements and After fades removed ones
    - Use markers for refactors and extensions, so the reviewer sees what moves; a new system needs none
- Use `parent` only for genuine containment, not dependencies or shared concerns
    - Each component represents one entity, shown as either a collapsed card or an expanded container, never both
    - Let nesting express containment without a duplicate "Contains" arrow
    - Never connect an ancestor and its descendant; nesting already expresses containment
    - Show interactions between the responsible components rather than between a container and its contents
- Declare each connection once, on the element that acts
    - Read every arrow as source → verb → target: `Checkout CLI → Reads → Order files`
    - Reading files points from the reader to the store, not along the returned data
    - Use a second connection, declared on the other element, when the opposite action needs a different label
    - Use `bidirectional` only when the same label describes both directions
- Use `channels` for software interfaces: `web`, `mobile`, `desktop`, `cli`, `agent`, `email`, `sms`, and `voice`
    - Put interface labels on the software that provides them, not on an actor that uses them
- Reference elements by node id. Quote ids so YAML keeps them as text
- Keep peer elements at comparable levels of abstraction, and model only real entities
- Put supporting explanations under nested, literal Markdown headings that name their contents
    - Each level summarizes its children; keep the opening synthesis before the first heading so it stays visible
    - The viewer folds H1-H6 sections through the next same-level or higher-level heading; skipped levels nest under the nearest parent
- Element and root prose support Markdown, GFM tables, fenced Mermaid diagrams, and nested `<details>` sections
    - Leave blank lines around Markdown inside HTML disclosure sections
    - Mermaid renders offline in an isolated frame; scripts and unsafe HTML are stripped

### Mocks on an element

Give an element concrete mocks, flows, and sample data under `mocks:` in its config block. Every element with a `web`, `mobile`, `desktop`, or `cli` channel needs one; `--check` fails without it. Read [mocks.md](mocks.md) for the entry kinds, file rules, and what to mock for each kind of element.

## Design-wide config on the root

The root's title and summary name the design, and its body is the Overview. Put worked examples and cross-element requirements in a `Design doc` block:

````markdown
<details>
<summary>Design doc</summary>

```yaml
flows:
    - id: checkout
      name: A customer places an order
      example: Priya buys two mugs and pays by card.
      steps:
          - title: Priya presses Pay
            elements: ["002", "004"]   # who acts; the diagram lights them and the arrow between them
            data: Cart with 2 mugs, total £24
          - title: The checkout service records the order
            elements: ["004", "005"]
            steps:                     # optional detail, up to three levels deep
                - title: Inserts a pending row in orders
                  elements: ["005"]
concerns:
    - id: offline-review
      name: Offline review
      elements: ["007", "008"]
      requirement: Reviewers can inspect the design without uploading project details.
      response: The server embeds validated graph data with bundled browser assets.
```
</details>
````

- Name at least two affected elements per concern
- Keep kind, concern, and channel separate: what an entity is, what requirement spans entities, and how interactions occur

## Workflow: a worked example

Each flow walks one concrete case through the design, so the reader sees every hand-off.

- Make `example` a real case with names and values, not a category ("Priya buys two mugs", not "a user makes a purchase")
- Give each step a plain `title` that names who does what, the `elements` that act, and the `data` that moves
- Keep the top level to the steps a newcomer needs; nest the mechanics under `steps`
- Steps are numbered by position, so link to one as `#<flow>.<n>`, for example `[payment](#checkout.2)`
- Add a flow for each journey a reviewer would ask about; one good flow beats three thin ones
