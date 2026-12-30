---
title: "Work across projects"
weight: 25
lede: "Let an objective name what it needs in another project, and see what is ready, blocked or unknown across all of them."
---

Some work is larger than one project. Each project keeps its own roadmap, and a
**program** links the objectives that depend on each other. Since 3.6.0 AOForge
reads those links and shows the state of the whole program.

## Say what an objective needs

Add `needs:` to the frontmatter of its `OBJECTIVE.md`:

```yaml
needs:
  - billing:12             # objective 12 of the project billing
  - billing:12@v1.4.0      # the objective, and its tag v1.4.0 published
  - shop#208               # issue 208 of the project shop
```

`needs:` replaces the roadmap's "Depends on" text for that objective, so list the
objectives of the same project too. `needs: []` says that nothing is needed.

Until an objective has `needs:`, its links are proposed from the "Depends on" text
and labelled `proposed`. A `depends_on:` key is not read; AOForge says so when it
finds one.

## Write the program file

Keep it in a repository that holds planning and no product code:

```yaml
name: shop
members:
  shop:
    repo: example-org/shop
    objectives: [7, 8, 9]
  billing:
    repo: example-org/billing
    objectives: [12, 13]
external:
  - title: Vendor contract
    blocks: [shop:8]
```

An `external` entry blocks its objectives until you set `cleared: true`.

## Check the links, then read the status

```bash
aof-tools program check programs/shop.yaml     # what is wrong with the links
aof-tools program status programs/shop.yaml    # done, ready, blocked, unknown
```

Both read each project's `main` branch on GitHub through `gh`, so you need read
access to every repository. They write nothing, and they never read a local clone.
Whatever cannot be read is unknown, never ready.

`check` exits 1 when it finds a problem, such as a missing objective, a cycle or
links that disagree. Notices do not change the exit code.

## Register the projects on your machine

Planning can look for related work in your other projects. It reads a list that you
keep, and no longer searches your folders:

```bash
aof-tools projects add ~/code/billing
aof-tools projects list
```

`program` does not use this list. Every finding, state and exit code is described in
`docs/USER-GUIDE.md`, "Work across projects".
