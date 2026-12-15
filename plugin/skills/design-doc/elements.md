# Element and design-wide config

Reference for [SKILL.md](SKILL.md): the YAML an element node and the root carry, and how to write each field.

## Element config

- Put the element's config in one collapsed block, so the node stays readable on GitHub:

````markdown
<details>
<summary>Design element</summary>

```yaml
kind: store            # actor | component | application | service | store | external-system
parent: "003"          # optional: the element that contains this one
location: PostgreSQL on Supabase  # required on a store or external system
technology: [PostgreSQL]
interfaces: [Orders query]
icon: database
change: added          # optional: added | changed | removed, against the current system
tables:                # optional, stores only: the database tables this store holds
    - name: orders
      summary: One row per checkout
      columns:
          - {name: id, type: uuid, key: primary}
          - {name: customer_id, type: uuid, references: customers.id}
          - {name: status, type: text, notes: "pending, paid, or shipped"}
          - {name: shipped_at, type: timestamptz, nullable: true}
    - name: customers
      summary: One row per customer
      columns:
          - {name: id, type: uuid, key: primary}
```
</details>
````

- Choose `kind` by responsibility:
    - `actor` for a person or autonomous participant outside the system, `external-system` for another system
    - `application` for user-facing software, `service` for software serving callers
    - `store` for persisted data, `component` for an internal part such as a built-in agent
- Give every `store` and `external-system` a `location` naming its technology and where it lives (for example "PostgreSQL on Supabase" or "Stripe API")
- List platforms, packages, and libraries in `technology`. Existing `tech` lists also work. Name operations and contracts in `interfaces`, separate from the ways users reach the software (`channels`)
- Optionally choose a supported `icon` such as `server`, `database`, `user-round`, `terminal`, or `panels-top-left`. Omit it when the default fits
- Describe a database store's tables in `tables`
    - Each column needs a `name` and `type`; add `key: primary`, `nullable: true`, `references: <table>.<column>`, and `notes` where they help
    - Table names are unique across the design, so a `references` value names one column; `--check` fails on one that names nothing
- Keep the top level to seven elements or fewer; nest related elements under a parent
- Name elements and connections with plain, specific words the reviewer already uses, such as "Order files" rather than "Persistence layer"
    - Keep sequence in `workflows` so several journeys can reuse a connection
- For an existing system, mark affected elements, connections, workflows, and code entries with `change: added`, `changed`, or `removed`. Leave unchanged items unmarked
    - Give proposed values directly. For changed elements, put previous values of `summary`, `technology`, or `interfaces` in `before`
    - Keep removed items and links for comparison. Check that each version makes sense on its own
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

Give each new or retained interface this design builds (`web`, `mobile`, `desktop`, or `cli`) an entry under `mocks:`. For a loose element, `--check` fails without it. See [mocks.md](mocks.md) for file rules, examples, and sample data.

## Design-wide config on the root

The root's title, summary, and body form the brief. Put worked examples and shared requirements in its single `Design doc` block. Add [summaries, directed workflows, and code structure](map-config.md) in that same block.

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

## Worked examples with `flows`

Each flow walks one concrete case through the design, so the reader sees every hand-off.

- Make `example` a real case with names and values, not a category ("Priya buys two mugs", not "a user makes a purchase")
- Give each step a plain `title` that names who does what, the `elements` that act, and the `data` that moves
- Keep the top level to the steps a newcomer needs; nest the mechanics under `steps`
- Steps are numbered by position, so link to one as `#<flow>.<n>`, for example `[payment](#checkout.2)`
- Add a flow for each journey a reviewer would ask about; one good flow beats three thin ones
