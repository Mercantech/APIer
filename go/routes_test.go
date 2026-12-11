package main

import "testing"

func TestGoStatsPath(t *testing.T) {
	tests := []struct{ method, path, want string }{
		{"GET", "/go/", "/go"},
		{"GET", "/go/health", "/go/health"},
		{"POST", "/go/seed", "/go/seed"},
		{"GET", "/go/seed", ""},
		{"GET", "/go/pokemon/types", "/go/pokemon/types"},
		{"GET", "/go/pokemon/25", "/go/pokemon/{id}"},
		{"GET", "/go/pokemon/25/evolutions", "/go/pokemon/{id}/evolutions"},
		{"GET", "/go/pokemon/generation/1", "/go/pokemon/generation/{n}"},
		{"GET", "/go/pokemon/type/fire", "/go/pokemon/type/{type}"},
		{"GET", "/go/minecraft/recipes/diamond_pickaxe", "/go/minecraft/recipes/{name}"},
		{"GET", "/go/pokemon/type/fire/extra", ""},
		{"GET", "/go/private-input", ""},
	}
	for _, tt := range tests {
		if got := goStatsPath(tt.method, tt.path); got != tt.want {
			t.Errorf("%s %s: got %q, want %q", tt.method, tt.path, got, tt.want)
		}
	}
}
