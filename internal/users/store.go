package users

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
	"time"
)

type User struct {
	ID       int     `json:"id"`
	Name     string  `json:"name"`
	Token    string  `json:"token"`
	LastSeen float64 `json:"last_seen"`
}

type UserView struct {
	ID   int    `json:"id"`
	Name string `json:"name"`
}

type Challenge struct {
	ID        string  `json:"id"`
	FromID    int     `json:"from_id"`
	ToID      int     `json:"to_id"`
	FromName  string  `json:"from_name"`
	ToName    string  `json:"to_name"`
	FromToken string  `json:"from_token,omitempty"`
	ToToken   string  `json:"to_token,omitempty"`
	Base      int     `json:"base"`
	Inc       int     `json:"inc"`
	GameID    string  `json:"game_id,omitempty"`
	Color     string  `json:"color,omitempty"`
	TS        float64 `json:"ts"`
}

type Store struct {
	mu         sync.Mutex
	users      map[string]*User
	challenges map[string]*Challenge
	filePath   string
}

func NewStore(path ...string) *Store {
	fp := ""
	if len(path) > 0 {
		fp = strings.TrimSpace(path[0])
	}
	s := &Store{
		users:      map[string]*User{},
		challenges: map[string]*Challenge{},
		filePath:   fp,
	}
	if fp != "" {
		_ = s.load()
	}
	return s
}

func (s *Store) now() float64 {
	return float64(time.Now().UnixNano()) / 1e9
}

func (s *Store) prune(maxUserAgeSec, maxChallengeAgeSec int) {
	cutUser := s.now() - float64(maxUserAgeSec)
	for tok, u := range s.users {
		if u.LastSeen < cutUser {
			delete(s.users, tok)
		}
	}
	cutCh := s.now() - float64(maxChallengeAgeSec)
	for id, ch := range s.challenges {
		if ch.TS < cutCh {
			delete(s.challenges, id)
		}
	}
}

func (s *Store) touch(u *User) {
	u.LastSeen = s.now()
}

func (s *Store) Register(name, token string) (string, *User) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.prune(240, 1200)
	nm := strings.TrimSpace(name)
	if nm == "" {
		nm = "Гость"
	}
	if tok := strings.TrimSpace(token); tok != "" {
		if u, ok := s.users[tok]; ok {
			u.Name = nm
			s.touch(u)
			return tok, &User{ID: u.ID, Name: u.Name, Token: u.Token}
		}
	}
	newToken := randomHex(16)
	nextID := 0
	for _, u := range s.users {
		if u.ID > nextID {
			nextID = u.ID
		}
	}
	nextID++
	u := &User{ID: nextID, Name: nm, Token: newToken}
	s.touch(u)
	s.users[newToken] = u
	s.persistLocked()
	return newToken, &User{ID: u.ID, Name: u.Name, Token: u.Token}
}

func (s *Store) Active(token string) (current *User, active []UserView, incoming, outgoing []*Challenge) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.prune(240, 1200)
	if u, ok := s.users[token]; ok {
		current = u
		s.touch(u)
	}
	for _, u := range s.users {
		if s.now()-u.LastSeen < 260 {
			active = append(active, UserView{ID: u.ID, Name: u.Name})
		}
	}
	if current != nil {
		for _, ch := range s.challenges {
			if ch.ToID == current.ID {
				incoming = append(incoming, ch)
			}
			if ch.FromID == current.ID {
				outgoing = append(outgoing, ch)
			}
		}
	}
	return
}

func (s *Store) IssueChallenge(token string, targetID, base, inc int, gameID, color string) (*Challenge, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.prune(240, 1200)
	current, ok := s.users[strings.TrimSpace(token)]
	if !ok {
		return nil, ErrUnauthorized
	}
	target := s.findUserByID(targetID)
	if target == nil {
		return nil, ErrOpponentNotFound
	}
	if target.ID == current.ID {
		return nil, ErrSelfChallenge
	}
	if base < 30 {
		base = 30
	}
	if inc < 0 {
		inc = 0
	}
	ch := &Challenge{
		ID:        randomHex(8),
		FromID:    current.ID,
		ToID:      target.ID,
		FromName:  current.Name,
		ToName:    target.Name,
		FromToken: current.Token,
		ToToken:   target.Token,
		Base:      base,
		Inc:       inc,
		GameID:    strings.TrimSpace(gameID),
		Color:     strings.ToLower(strings.TrimSpace(color)),
		TS:        s.now(),
	}
	s.challenges[ch.ID] = ch
	s.persistLocked()
	return ch, nil
}

func (s *Store) AcceptChallenge(token, id string) (*Challenge, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.prune(240, 1200)
	current, ok := s.users[strings.TrimSpace(token)]
	if !ok {
		return nil, ErrUnauthorized
	}
	ch, ok := s.challenges[id]
	if !ok {
		return nil, ErrChallengeNotFound
	}
	if ch.ToID != current.ID {
		return nil, ErrNotYourChallenge
	}
	delete(s.challenges, id)
	s.persistLocked()
	return ch, nil
}

func (s *Store) findUserByID(id int) *User {
	for _, u := range s.users {
		if u.ID == id {
			return u
		}
	}
	return nil
}

func (s *Store) persistLocked() {
	if s.filePath == "" {
		return
	}
	data := map[string]any{
		"users":      s.users,
		"challenges": s.challenges,
	}
	tmp := s.filePath + ".tmp"
	if b, err := json.MarshalIndent(data, "", "  "); err == nil {
		if err := os.WriteFile(tmp, b, 0o644); err == nil {
			_ = os.Rename(tmp, s.filePath)
		}
	}
}

func (s *Store) load() error {
	b, err := os.ReadFile(s.filePath)
	if err != nil {
		return err
	}
	var payload struct {
		Users      map[string]*User      `json:"users"`
		Challenges map[string]*Challenge `json:"challenges"`
	}
	if err := json.Unmarshal(b, &payload); err != nil {
		return err
	}
	if payload.Users != nil {
		s.users = payload.Users
	}
	if payload.Challenges != nil {
		s.challenges = payload.Challenges
	}
	return nil
}

func randomHex(n int) string {
	buf := make([]byte, n)
	if _, err := rand.Read(buf); err != nil {
		return fmt.Sprintf("%x", time.Now().UnixNano())
	}
	return fmt.Sprintf("%x", buf)
}

var (
	// ErrUnauthorized returned when token is missing or invalid.
	ErrUnauthorized      = errors.New("unauthorized")
	ErrOpponentNotFound  = errors.New("opponent_not_found")
	ErrSelfChallenge     = errors.New("self_challenge")
	ErrChallengeNotFound = errors.New("challenge_not_found")
	ErrNotYourChallenge  = errors.New("not_your_challenge")
)
