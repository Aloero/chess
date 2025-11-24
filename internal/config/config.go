package config

import (
	"os"
	"path/filepath"
	"strings"
)

type Config struct {
	BasePath           string
	StaticURLPath      string
	StaticDir          string
	TemplatePath       string
	ProjectRoot        string
	GameEnginePath     string
	AnalysisEnginePath string
	Port               string
	DataDir            string
}

// Load reads config.env (if present), applies env vars and returns resolved paths.
func Load() Config {
	root := detectProjectRoot()
	loadEnvFile(filepath.Join(root, "config.env"))

	basePath := normalizePath(os.Getenv("WEB_PATH"))
	staticURL := "/static"
	if basePath != "" {
		staticURL = basePath + "/static"
	}

	gamePath := os.Getenv("GAME_ENGINE_BIN")
	if strings.TrimSpace(gamePath) == "" {
		gamePath = filepath.Join(root, "chess")
	}
	analysisPath := os.Getenv("ANALYSIS_ENGINE_BIN")
	if strings.TrimSpace(analysisPath) == "" {
		if legacy := os.Getenv("ENGINE_BIN"); strings.TrimSpace(legacy) != "" {
			analysisPath = legacy
		}
	}
	if strings.TrimSpace(analysisPath) == "" {
		analysisPath = gamePath
	}

	port := strings.TrimSpace(os.Getenv("PORT"))
	if port == "" {
		port = "8000"
	}

	dataDir := os.Getenv("DATA_DIR")
	if strings.TrimSpace(dataDir) == "" {
		dataDir = filepath.Join(root, "data")
	}
	_ = os.MkdirAll(dataDir, 0o755)

	return Config{
		BasePath:           basePath,
		StaticURLPath:      staticURL,
		StaticDir:          filepath.Join(root, "server", "static"),
		TemplatePath:       filepath.Join(root, "server", "templates", "index.html"),
		ProjectRoot:        root,
		GameEnginePath:     gamePath,
		AnalysisEnginePath: analysisPath,
		Port:               port,
		DataDir:            dataDir,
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
