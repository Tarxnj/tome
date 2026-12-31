//go:build (!linux && !darwin) || android

package main

import "context"

func terminalCommand(string) bool { return false }
func terminalOperation(_ context.Context, r request) (any, error) {
	if action, _ := arg[string](r, 0); action == "capabilities" {
		return map[string]int{"version": 0}, nil
	}
	return nil, invalid("This worker cannot keep a terminal")
}
