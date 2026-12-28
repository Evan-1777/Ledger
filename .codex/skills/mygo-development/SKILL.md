---
name: mygo-development
description: Core architecture rules, anti-hallucination guardrails, and development disciplines for building desktop applications with github.com/egoist/mygo. Use whenever creating or modifying MyGo applications, configuring Native UI vs Webview modes, or implementing Go-to-TypeScript IPC.
---

# MyGo development

Start in the application module. Check its Go toolchain, replacements and MyGo source with
`go list -m -f '{{.Version}} {{.Dir}}' github.com/egoist/mygo`. Follow the pinned module
when it differs from an installed guide. Never upgrade the dependency just to match a guide.

## Load the matching guidance

Run the first supported command and follow the CLI instructions for the task:

- `go tool mygo skills` for a declared Go tool
- `./node_modules/.bin/mygo skills` for the project's web CLI
- `go run github.com/egoist/mygo/cmd/mygo skills` for a module dependency

For older releases or offline work, inspect the module's `ui/doc.go`, relevant examples,
and `docs/ui/migration.md` for upgrades. Use mygo-maintenance and mygo-automation only
where their APIs agree with that source. Check `mygo-automation version` before driving an app.

## Architecture and verification

- For native UI, identify the rendering model first. In immediate-mode releases, keep
  elements local to a build pass and use stable keys and handles. In retained versions,
  build the tree once and use signals and bindings for updates. Check the pinned API
  before applying lifetime, identity, threading or testing rules.
- For system webviews, preserve the project's typed Go services, events and generated
  TypeScript client. Regenerate bindings with the project's CLI after changing services.
- Use the module's build settings and platform requirements. Run focused regression tests,
  `go test ./...`, `go vet ./...`, and `go build ./...`. Run the pinned MyGo vet command
  when available. Exercise changed UI interactions and report untested platforms.
