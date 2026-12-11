package main

import (
	_ "embed"
	"encoding/json"
	"strings"
)

//go:embed routes.json
var goRouteManifest []byte

type goRoute struct {
	Method string
	Path   string
	parts  []string
}

var goRoutes = readGoRoutes()

func readGoRoutes() []goRoute {
	var routes []goRoute
	if err := json.Unmarshal(goRouteManifest, &routes); err != nil {
		panic(err)
	}
	for i := range routes {
		routes[i].parts = strings.Split(routes[i].Path, "/")
	}
	return routes
}

// Only registered operations become counter keys. Never persist a request path.
func goStatsPath(method, path string) string {
	path = strings.TrimSuffix(path, "/")
	for _, route := range goRoutes {
		if route.Method == method && route.Path == path {
			return route.Path
		}
	}
	parts := strings.Split(path, "/")
	for _, route := range goRoutes {
		if route.Method != method || len(parts) != len(route.parts) {
			continue
		}
		match := true
		for i, part := range route.parts {
			if part == parts[i] || (strings.HasPrefix(part, "{") && parts[i] != "") {
				continue
			}
			match = false
			break
		}
		if match {
			return route.Path
		}
	}
	return ""
}
