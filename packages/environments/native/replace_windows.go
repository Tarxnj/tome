package main

import (
	"context"
	"os"
)

func replaceRevision(os.FileInfo) string { return "" }
func replaceFile(context.Context, string, request) (bool, error) {
	return false, &failure{Code: "not_supported", Message: "Conditional replacement is unavailable"}
}
