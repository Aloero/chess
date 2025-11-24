package config

import (
	"os"
	"path/filepath"
	"strings"
)

type Config struct {
	BasePath      string
	StaticURLPath string
	StaticDir     string
	TemplatePath  string
	ProjectRoot   string
	StockfishPath string
	Port          string
}

// Load reads environment variables and resolves paths for the minimal server.
func Load() Config {
	root := detectProjectRoot()
	loadEnvFile(filepath.Join(root, "config.env"))

	basePath := normalizePath(os.Getenv("WEB_PATH"))
	staticURL := "/static"
	if basePath != "" {
		staticURL = basePath + "/static"
	}

	stockfish := strings.TrimSpace(os.Getenv("STOCKFISH_BIN"))
	if stockfish == "" {
		stockfish = filepath.Join(root, "stockfish", "stockfish-ubuntu-x86-64-avx2")
	}

	port := strings.TrimSpace(os.Getenv("PORT"))
	if port == "" {
		port = "8000"
	}

	return Config{
		BasePath:      basePath,
		StaticURLPath: staticURL,
		StaticDir:     filepath.Join(root, "server", "static"),
		TemplatePath:  filepath.Join(root, "server", "templates", "index.html"),
		ProjectRoot:   root,
		StockfishPath: stockfish,
		Port:          port,
	}
}

func detectProjectRoot() string {
	candidates := []string{}
	if wd, err := os.Getwd(); err == nil {
		candidates = append(candidates, wd)
	}
	if exe, err := os.Executable(); err == nil {
		dir := filepath.Dir(exe)
		candidates = append(candidates, dir, filepath.Dir(dir))
	}
	for _, c := range candidates {
		if _, err := os.Stat(filepath.Join(c, "server", "static")); err == nil {
			return c
		}
	}
	if len(candidates) > 0 {
		return candidates[0]
	}
	return "."
}

func normalizePath(p string) string {
	base := strings.TrimSpace(p)
	if base == "" || base == "/" {
		return ""
	}
	if !strings.HasPrefix(base, "/") {
		base = "/" + base
	}
	return strings.TrimRight(base, "/")
}

// loadEnvFile loads KEY=VALUE pairs unless already defined in environment.
func loadEnvFile(path string) {
	data, err := os.ReadFile(path)
	if err != nil {
		return
	}
	lines := strings.Split(string(data), "\n")
	for _, raw := range lines {
		line := strings.TrimSpace(raw)
		if line == "" || strings.HasPrefix(line, "#") || !strings.Contains(line, "=") {
			continue
		}
		parts := strings.SplitN(line, "=", 2)
		key := strings.TrimSpace(parts[0])
		val := strings.TrimSpace(parts[1])
		if key == "" {
			continue
		}
		if _, exists := os.LookupEnv(key); !exists {
			_ = os.Setenv(key, val)
		}
	}
}
