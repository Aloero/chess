package app

import (
	"encoding/json"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"
)

// StreamHub is a minimal SSE broadcaster for game state updates.
type StreamHub struct {
	mu        sync.Mutex
	clients   map[chan []byte]streamClient
	register  chan streamClient
	remove    chan chan []byte
	broadcast chan streamMessage
}

type streamClient struct {
	ch     chan []byte
	gameID string
	token  string
}

type streamMessage struct {
	gameID string
	token  string
	data   []byte
}

func NewStreamHub() *StreamHub {
	return &StreamHub{
		clients:   map[chan []byte]streamClient{},
		register:  make(chan streamClient),
		remove:    make(chan chan []byte),
		broadcast: make(chan streamMessage, 32),
	}
}

func (h *StreamHub) Run() {
	for {
		select {
		case cli := <-h.register:
			h.mu.Lock()
			h.clients[cli.ch] = cli
			h.mu.Unlock()
		case c := <-h.remove:
			h.mu.Lock()
			delete(h.clients, c)
			close(c)
			h.mu.Unlock()
		case msg := <-h.broadcast:
			h.mu.Lock()
			for ch, cli := range h.clients {
				if msg.gameID != "" && cli.gameID != "" && cli.gameID != msg.gameID {
					continue
				}
				if msg.token != "" {
					if cli.token == "" || cli.token != msg.token {
						continue
					}
				}
				select {
				case ch <- msg.data:
				default:
					// slow consumer, drop
				}
			}
			h.mu.Unlock()
		}
	}
}

func (h *StreamHub) Subscribe(gameID, token string) chan []byte {
	ch := make(chan []byte, 8)
	h.register <- streamClient{ch: ch, gameID: gameID, token: token}
	return ch
}

func (h *StreamHub) Unsubscribe(ch chan []byte) {
	h.remove <- ch
}

func (h *StreamHub) Broadcast(msg streamMessage) {
	select {
	case h.broadcast <- msg:
	default:
		// drop if queue is full to avoid blocking state mutations
	}
}

func (a *App) handleStream(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	gameID := r.URL.Query().Get("game_id")
	token := strings.TrimSpace(r.URL.Query().Get("token"))
	session := a.ensureSession(defaultString(gameID, "default"))
	session.mu.Lock()
	whiteOwner := session.State.WhiteOwnerToken
	blackOwner := session.State.BlackOwnerToken
	session.mu.Unlock()
	if (whiteOwner != "" || blackOwner != "") && token != "" {
		if token != whiteOwner && token != blackOwner {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	send := func(payload map[string]any) {
		data, err := json.Marshal(payload)
		if err != nil {
			return
		}
		_, _ = w.Write([]byte("data: "))
		_, _ = w.Write(data)
		_, _ = w.Write([]byte("\n\n"))
		flusher.Flush()
	}

	// Send immediate snapshot so client hydrates without polling.
	func() {
		payload, err := a.snapshotPayload(time.Now(), gameID)
		if err == nil {
			send(payload)
		}
	}()

	client := a.stream.Subscribe(gameID, token)
	defer a.stream.Unsubscribe(client)

	notify := r.Context().Done()
	for {
		select {
		case <-notify:
			return
		case msg, ok := <-client:
			if !ok {
				return
			}
			_, _ = w.Write([]byte("data: "))
			_, _ = w.Write(msg)
			_, _ = w.Write([]byte("\n\n"))
			flusher.Flush()
		}
	}
}

func (a *App) broadcastState(payload map[string]any) {
	data, err := json.Marshal(payload)
	if err != nil {
		log.Printf("broadcast marshal: %v", err)
		return
	}
	gameID, _ := payload["game_id"].(string)
	a.stream.Broadcast(streamMessage{gameID: gameID, data: data})
	a.broadcastWS(payload)
}

// snapshotPayload builds a state payload without mutating clocks (for SSE init).
func (a *App) snapshotPayload(now time.Time, gameID string) (map[string]any, error) {
	session := a.ensureSession(defaultString(gameID, "default"))
	session.mu.Lock()
	defer session.mu.Unlock()

	whiteTime := session.State.WhiteTimeMS
	blackTime := session.State.BlackTimeMS
	elapsed := int(now.Sub(session.State.LastMoveAt).Milliseconds())
	if elapsed < 0 {
		elapsed = 0
	}
	turn := session.State.Turn()
	if elapsed > 0 {
		if turn == "white" {
			whiteTime -= elapsed
		} else {
			blackTime -= elapsed
		}
		if whiteTime < 0 {
			whiteTime = 0
		}
		if blackTime < 0 {
			blackTime = 0
		}
	}

	meta, err := a.computeBoardStatusLocked(&session.State)
	if err != nil {
		return nil, err
	}
	if session.State.TimeBaseSec > 0 {
		if whiteTime <= 0 || blackTime <= 0 {
			winner := "black"
			if whiteTime > blackTime {
				winner = "white"
			}
			meta.Status = "timeout"
			meta.Winner = &winner
		}
	}
	fen, err := a.gameEngine.FEN(session.State.Moves, session.State.BaseFEN)
	if err != nil {
		return nil, err
	}
	payload := a.buildStatePayload(session, meta, fen)
	if settings, ok := payload["settings"].(map[string]any); ok {
		settings["white_time_ms"] = whiteTime
		settings["black_time_ms"] = blackTime
		settings["turn_started_at"] = session.State.LastMoveAt.UnixMilli()
	}
	return payload, nil
}
