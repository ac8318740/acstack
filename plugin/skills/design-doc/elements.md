# Describe a component on the architecture diagram

Give each person, system, or component one `kind: element` node. In the [small example](map-config.md#write-a-small-design-on-the-files-tracker), `Reader` and `Catalog` are labels on the diagram. Their summaries explain what each does.

## Name the component and its interfaces

Put these fields under the node's `design` on the files tracker or in the [collapsed element block](map-config.md#github-and-existing-maps) on GitHub. This example describes a store:

```yaml
kind: store
alias: orders
location: PostgreSQL on Supabase, shop.sales
technology: [PostgreSQL]
interfaces: [{id: find-orders, name: Read shop.sales.orders}]
tables:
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

Choose `design.kind` by responsibility:

| Kind | What it represents | What to put in `location` |
| --- | --- | --- |
| `actor` | A person or autonomous participant outside the system | Usually omit |
| `external-system` | Someone else's system | Required: provider and interface |
| `application` | User-facing software | Where it runs |
| `service` | Software serving callers | Where it runs |
| `component` | An internal part such as a built-in agent | Module or entry point |
| `store` | Persisted data | Required: platform, database, and schema, or storage service and bucket, directory, or device scope |

Use verified names or clearly proposed ones. Never guess missing identifiers or include credentials. Keep the label short and concrete (e.g., "Order files"). Give the card one sentence explaining its responsibility. Put technical facts in their own fields:

- Use a unique `alias` such as `orders` in design references, or quote a node number such as `"003"`. Keep node numbers in tracker links and Markdown links.
- List platforms, packages, and libraries in `technology`. Existing `tech` lists also work. The overview shows location and table names. Without a location it shows interfaces or, failing that, technology.
- For each operation in `interfaces`, give a stable `id` and a readable `name`. Use the ID in `via` on a workflow step. Keep it unique across the two endpoints. For a plain string interface, `via` must match that string exactly.
- The icon defaults to the role or channel. Override `icon` only when another symbol such as `server`, `database`, `user-round`, `terminal`, or `panels-top-left` fits better.
- Only stores take `tables`. Give each column a `name` and `type`. Add `key: primary`, `nullable: true`, `references: <table>.<column>`, and `notes` where helpful. Keep table names unique across the design. `--check` rejects missing reference targets.

## Show containment and interactions

Aim for seven or fewer top-level elements. Keep peers at comparable levels of detail. Use `parent` only for genuine containment. A component appears as a collapsed card or an expanded container. Never connect an ancestor to its descendant. Nesting already shows containment.

Declare each connection once, on the element that acts. For example, a checkout service can declare:

```yaml
connections:
  - {to: orders, direction: one-way, label: Reads orders from}
```

- Read the arrow as source → verb → target. Check the label on its own, too. Use a complete action such as "Reads orders" rather than "Reads from the".
- Reading points from the reader to the store, regardless of which way the data returns. Connect the components that interact. Keep sequence in [workflows](map-config.md) so several journeys can reuse a connection.
- Use a second connection on the other element when the opposite action needs a different label. Use `bidirectional` only when the same label fits both directions.
- For an existing system, [compare before and after](map-config.md#compare-before-and-after).

## Show the interface

Use `channels` for how people interact with the software and `location` for where it runs and who can reach it. `web` displays as **Browser**. A browser can open a local review server, an internal site, or a public site. Never infer internet access from the channel. For a local review, specify `location: Local review server (loopback only)` and explain any private tunnel separately.

List `channels` on the software that provides them: `web`, `mobile`, `desktop`, `cli`, `agent`, `email`, `sms`, or `voice`. Give each new or retained interface this design builds (`web`, `mobile`, `desktop`, or `cli`) an entry under `mocks`. For a loose element, `--check` fails without it. See [mocks.md](mocks.md) for file rules, examples, and sample data.

## Add supporting detail

Keep the opening synthesis before the first heading so it stays visible. Use nested, literal Markdown headings. Each level summarizes its children. The Overview shows headings and text together. In element details, the viewer folds each heading through the next same-level or higher-level heading.

Root and element prose support Markdown, GitHub-style tables, fenced Mermaid diagrams, and nested `<details>` sections. Leave blank lines around Markdown inside HTML disclosures. Mermaid renders offline in an isolated frame. The viewer strips scripts and unsafe HTML.
