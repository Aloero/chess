package storage

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
)

// GameStore is a simple file-backed store for game payload snapshots keyed by ID.
// Each game is persisted as JSON under dataDir/games/<id>.json.
type GameStore struct {
	mu      sync.Mutex
	items   map[string][]byte
	dataDir string
}

func NewGameStore(dataDir string) *GameStore {
	dir := filepath.Join(dataDir, "games")
	_ = os.MkdirAll(dir, 0o755)
	return &GameStore{items: map[string][]byte{}, dataDir: dir}
}

func (s *GameStore) Save(id string, data []byte) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.items[id] = data
	_ = os.WriteFile(filepath.Join(s.dataDir, id+".json"), data, 0o644)
}

func (s *GameStore) Load(id string) ([]byte, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if val, ok := s.items[id]; ok {
		return val, ok
	}
	b, err := os.ReadFile(filepath.Join(s.dataDir, id+".json"))
	if err != nil {
		return nil, false
	}
	s.items[id] = b
	return b, true
}

func (s *GameStore) ListIDs() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]string, 0, len(s.items))
	entries, _ := os.ReadDir(s.dataDir)
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		name := e.Name()
		if filepath.Ext(name) == ".json" {
			id := name[:len(name)-5]
			out = append(out, id)
			if _, ok := s.items[id]; !ok {
				if data, err := os.ReadFile(filepath.Join(s.dataDir, name)); err == nil {
					s.items[id] = data
				}
			}
		}
	}
	for k := range s.items {
		found := false
		for _, id := range out {
			if id == k {
				found = true
				break
			}
		}
		if !found {
			out = append(out, k)
		}
	}
	return out
}

func (s *GameStore) LoadAll(into func(id string, payload json.RawMessage)) {
	for _, id := range s.ListIDs() {
		if data, ok := s.Load(id); ok {
			into(id, data)
		}
	}
}
