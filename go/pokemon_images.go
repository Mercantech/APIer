package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"sync/atomic"
	"time"
)

var pokemonImageBase = func() string {
	if base := strings.TrimRight(os.Getenv("S3_PUBLIC_BASE_PATH"), "/"); base != "" {
		return base
	}
	return "/assets"
}()

var pokemonMissingImages atomic.Pointer[map[string]struct{}]

func pokemonAssetBase(r *http.Request) string {
	if !strings.HasPrefix(pokemonImageBase, "/") {
		return pokemonImageBase
	}
	scheme := "http"
	if r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https" {
		scheme = "https"
	}
	return scheme + "://" + r.Host + pokemonImageBase
}

func pokemonImageURL(base string, id int, variant, source string) string {
	if source == "" {
		return ""
	}
	key := fmt.Sprintf("pokemon/%s/%d.png", variant, id)
	if missing := pokemonMissingImages.Load(); missing != nil {
		if _, absent := (*missing)[key]; absent {
			return ""
		}
	}
	return base + "/" + key
}

func refreshPokemonImages(ctx context.Context, manifestURL string) {
	if manifestURL == "" {
		return
	}
	client := &http.Client{Timeout: 5 * time.Second}
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for {
		loadPokemonImages(ctx, client, manifestURL)
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func loadPokemonImages(ctx context.Context, client *http.Client, manifestURL string) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, manifestURL, nil)
	if err != nil {
		return
	}
	res, err := client.Do(req)
	if err != nil {
		return
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return
	}

	var manifest struct {
		Stored  []string `json:"stored"`
		Missing []string `json:"missing"`
	}
	const maxManifestBytes = 2 << 20
	decoder := json.NewDecoder(io.LimitReader(res.Body, maxManifestBytes))
	if err := decoder.Decode(&manifest); err != nil {
		return
	}
	if manifest.Stored == nil || manifest.Missing == nil {
		return
	}

	missing := make(map[string]struct{}, len(manifest.Missing))
	for _, key := range manifest.Missing {
		if strings.HasPrefix(key, "pokemon/") {
			missing[key] = struct{}{}
		}
	}
	for _, key := range manifest.Stored {
		delete(missing, key)
	}
	pokemonMissingImages.Store(&missing)
}
