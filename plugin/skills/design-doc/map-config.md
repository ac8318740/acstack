# Explain what happens in a workflow

Start with the [book search](#write-a-small-design-on-the-files-tracker). Put each outcome under `design.workflows` on the root. Give it an `id`, `title`, `summary`, and `steps`. Use `example` for a concrete case, including any values that help explain the result.

- Write the steps in order. Give each a stable `id` and a short action `title` that works on an arrow. Use `summary` for who does what. For a simple action, the title can stand in for the summary.
- Use `from` and `to` for the [elements](elements.md) involved. The connection must run in that direction. A `bidirectional` connection works either way. If a connection is missing, check who acts before adding it.
- Use `via` for the exact operation when known. Reference an interface ID on one endpoint, such as `lookup`. Give distinct operations distinct names across both endpoints. Name the target in the interface, such as `Read library.books`. Never infer an operation from a list of tables.
- Use unique IDs across workflows, steps, and code entries. Start with a lowercase letter. Use lowercase letters, digits, and single hyphens between words (80 characters maximum). Avoid map and flow IDs and reserve `brief`, `architecture`, `workflows`, `code`, and `plan`. Link to IDs in Markdown, never to display numbers.

## Group steps and show parallel work

Suppose the catalog searches two libraries. Add `service` elements with aliases `east` and `west` and a one-way `Searches` connection from the catalog to each. Replace the search workflow's `steps` with:

```yaml
steps:
  - id: find-copies
    title: Find copies at both libraries
    steps:
      - {id: request, title: Search by title, from: reader, to: catalog, via: lookup}
      - parallel:
          - {id: search-east, title: Search East Library, from: catalog, to: east}
          - {id: search-west, title: Search West Library, from: catalog, to: west}
  - id: results
    title: Show matching books
    summary: The catalog combines both libraries' results.
    mechanism: It groups copies by edition and lists the libraries that hold each edition.
    outcome: Jo can choose where to borrow a copy.
    exceptions: If one library times out, Jo sees which library is missing and can retry.
    from: catalog
    to: reader
```

With the group closed, the reader sees the search and its result. Open it to see both libraries start after `request`. Neither needs the other's result. `results` waits for the whole group.

- Nest detail under a nonempty `steps` list. Only a group can omit both endpoints. Without endpoints, omit `via` too.
- By default each step waits for the previous sibling. A `parallel` entry takes only a list of at least two sibling steps. They share the preceding dependency. The next sibling waits for them all.
- For a different dependency, `after` replaces the default. List distinct earlier sibling IDs, or use `after: []` to start independently. `after` describes prerequisites, never alternatives. A flat list with `parent: <earlier step ID>` also works.

## Explain failure and recovery

Say what the person sees at the point of failure. If East Library times out, can Jo distinguish an incomplete search from no matches? State the agreed behavior in the affected step's `exceptions`. For a separate recovery journey, add another workflow under `workflows`:

```yaml
- id: retry
  title: Retry an incomplete search
  summary: Jo can repeat the search without losing the title or seeing duplicate copies.
  example: East Library timed out. Jo retries the search for Dune.
  steps:
    - {id: repeat, title: Repeat the saved search, from: reader, to: catalog, via: lookup}
    - {id: replace, title: Replace the incomplete list, from: catalog, to: reader}
```

For writes, explain how the caller learns whether the first attempt succeeded before retrying. If the team has not agreed on recovery, [record the question](SKILL.md#questions-for-the-reviewer).

## Compare before and after

Mark affected elements, connections, workflows, and code entries with `change: added`, `changed`, or `removed`. Leave unchanged items unmarked. Keep removed items and their links for comparison. Supply proposed values directly and previous values under `before` where supported.

For example, if the catalog used to require the full title, add this under the catalog's `design`. Keep its current `interfaces` list from the small example:

```yaml
change: changed
before:
  summary: Finds books only when the reader enters the full title.
  interfaces: [{id: lookup, name: Search by exact title}]
```

- Elements accept earlier `summary`, `technology`, and `interfaces`. Keep an interface's ID and owner when renaming it. `via: lookup` then shows the right name in each version.
- A workflow must have valid endpoints, connections, and interfaces in every version where it appears. If the route changes, describe the removed and added workflows with distinct IDs.
- Changed code entries accept earlier `name`, `summary`, `elements`, and `steps`. Use `[]` for links that did not exist before.

## Link code and shared requirements

For a code design, add `summaries.code` and `structure` alongside `workflows` under the root's `design`. Start with how the modules divide the work. Add `concerns` for requirements that span elements.

```yaml
summaries:
  architecture: The catalog combines results from two libraries.
  workflows: Jo searches once and can retry if one library fails to answer.
  code: A library client reports each timeout. Search keeps the title and replaces incomplete results on retry.
concerns:
  - id: completeness
    name: Incomplete searches
    elements: [catalog, east, west]
    requirement: Readers can tell when a library did not answer.
    response: The catalog names each missing library above the results.
structure:
  - {id: packages, name: packages/, parent: code, kind: Directory, summary: Groups the repository's packages.}
  - {id: search-package, name: search/, parent: packages, kind: Package, summary: Combines library results for readers.}
  - {id: src, name: src/, parent: search-package, kind: Directory, summary: Handles catalog requests.}
  - id: search-module
    name: search.ts
    parent: src
    kind: Module
    summary: Combines matches and reports missing libraries.
    elements: [catalog]
    steps: [results, replace]
    constraint: A timeout must never count as an empty result.
    dependencies:
      - {target: library-client, label: Requests matches and timeout reports from each library.}
    interfaces:
      - signature: "search(title: string): SearchResult"
        status: proposed
        results:
          - {result: Complete, when: Both libraries reply.}
          - {result: Incomplete, when: At least one library times out.}
    implementation:
      - Group copies by edition.
      - Replace the previous list and name any missing libraries.
    rationale: Replacing the list prevents duplicate copies after a retry.
    failures: Keep the title available for retry even if both libraries time out.
  - id: library-client
    name: library.ts
    parent: src
    kind: Module
    summary: Requests titles from one library and reports whether it replied.
    elements: [catalog]
    steps: [search-east, search-west]
    interfaces:
      - {signature: "lookup(library: Library, title: string): Reply", status: existing}
    failures: Return a timeout to search so it can name the missing library.
```

- Name at least two affected elements per concern. Explain how they meet the requirement.
- `code` represents the target repository root. Use `parent: code` only for its immediate children. For every other entry, set `parent` to the ID of its immediate `Package` or `Directory`. Give each `name` one path segment. End package and directory names with `/`.
- Include every ancestor of each relevant path. Leave `change` unset on unchanged parents and omit unrelated siblings. For `packages/search/src/search.ts` above, keep `packages/`, `search/`, and `src/` even if only `search.ts` changes.
- [Plan the work](SKILL.md#plan-the-work-on-the-map) on the map itself.

## Describe each affected module

Write each level so a reviewer can stop there. Older maps can omit the extra fields. For new designs, include the details that apply:

1. **Boundary and rules.** Give `summary` one responsibility. Make clear what another module owns. Put the rules that must hold even on failure in `constraint`.
2. **Role in the workflow.** Link `elements` to the components the module implements and `steps` to the actions it performs. Follow those steps to check its role in the example. Never invent a step to fill a gap.
3. **Dependencies.** For each direct dependency, set `target` to another `Module` entry's structure ID and `label` to what the caller needs. List each target once. Verify the relationship in the code or the proposal. Shared folders, elements, and steps alone establish no dependency.
4. **Caller contract.** Give each public interface a `signature` and `status` (`existing` or `proposed`). List distinct `results` with the condition (`when`) for each. Use `failures` for what goes wrong, what stays safe, and how the caller recovers.
5. **Implementation and rationale.** List the main actions in `implementation` in order. Explain the choice and its trade-off in `rationale`.

Like `constraint`, these extra details describe the proposed version. For a removed entry they describe the old version. Every dependency target must exist in that version. Keep these fields outside `before`.

## GitHub and existing maps

Keep the [GitHub issue header and labels](../map/trackers/github.md) or the existing files tracker's node fields. In the body, put the contents of `design` directly inside one collapsed YAML block. Use `Design doc` on the root and `Design element` on each element. Never combine the block and `design` frontmatter on one node. [Design questions](SKILL.md#questions-for-the-reviewer) use their own body block.

````markdown
<details>
<summary>Design doc</summary>

```yaml
workflows:
  - id: search
    title: Find a book
    summary: Readers see matching titles and authors.
    steps:
      - {id: request, title: Search by title, from: reader, to: catalog, via: lookup}
      - {id: results, title: Show matches, from: catalog, to: reader}
```
</details>
````

````markdown
<details>
<summary>Design element</summary>

```yaml
kind: service
alias: catalog
interfaces: [{id: lookup, name: Search by title}]
connections:
  - {to: reader, direction: one-way, label: Shows results to}
```
</details>
````

### Existing narrative flows

The [worked map](../../examples/design-doc/acstack/maps/acstack-design/001-acstack-design-review.md) includes legacy `flows` alongside `workflows`. Both appear under Flows. Only directed workflows trace interactions on Architecture. Keep existing positional links such as `[first search](#books.1)` intact. For new examples use `workflows[].example`.

```yaml
flows:
  - id: books
    name: Find a book
    example: Jo looks for Dune.
    steps:
      - title: Jo enters the title
        elements: [reader, catalog]
        data: Dune
        detail: Jo does not need the author's name.
```

Legacy steps take a `title`, optional `elements`, `data`, and `detail`, and nested `steps` up to three levels deep. Their numbers follow list positions.

## Write a small design on the files tracker

For a new `book-search` map, save these files under `<project folder>/maps/book-search/`. In an existing map, extend its root and use free node numbers. Never overwrite existing nodes with the example.

`001-search.md` gives the Overview and one workflow:

```markdown
---
kind: destination
label: Book search
summary: Readers can find books by title without knowing the author.
design:
  workflows:
    - id: search
      title: Find a book
      summary: Readers see matching titles and authors, or a message if nothing matches.
      example: Jo searches for Dune and sees Dune by Frank Herbert.
      steps:
        - {id: request, title: Search by title, from: reader, to: catalog, via: lookup}
        - id: results
          title: Show matching books
          from: catalog
          to: reader
          summary: The catalog lists matching books.
          mechanism: It keeps books whose titles contain the search text and pairs each title with its author.
          outcome: Jo can tell which author wrote each book.
          exceptions: If no title matches, Jo sees a prompt to try a shorter phrase.
---

Jo can [check the author](#results) before choosing a book.
```

`002-reader.md` names the person who starts the search:

```markdown
---
kind: element
label: Reader
summary: Chooses a book from the search results.
design:
  kind: actor
  alias: reader
  connections:
    - {to: catalog, direction: one-way, label: Searches}
---
```

`003-catalog.md` names the service that answers:

```markdown
---
kind: element
label: Catalog
summary: Finds books whose titles contain the search text.
design:
  kind: service
  alias: catalog
  interfaces: [{id: lookup, name: Search by title}]
  connections:
    - {to: reader, direction: one-way, label: Shows results to}
---
```

Run `~/.claude/acstack/bin/acstack design-doc book-search --check`. Expect a warning about missing work until you [plan the work](SKILL.md#plan-the-work-on-the-map).

The YAML between `---` lines is frontmatter. With `design:`, the title defaults to `label`, status to `open`, and mode to `hitl` (human decision). An element without `answers` points to the sole root. Other node kinds still need normal tracker fields and a `# Title`.
