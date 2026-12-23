package server

import "strings"

// buildFTS5TrigramQuery quotes the user query as a literal phrase for FTS5 trigram matching.
func buildFTS5TrigramQuery(raw string) string {
	return `"` + strings.ReplaceAll(raw, `"`, `""`) + `"`
}
