package app

import (
	"encoding/json"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/gorilla/websocket"
)

type wsHub struct {
	clients    map[*websocket.Conn]*wsClient
	register   chan *wsClient
	unregister chan *websocket.Conn
	broadcast  chan wsMessage
}

type wsMessage struct {
	gameID string
	token  string
	data   []byte
}

type wsClient struct {
	conn   *websocket.Conn
	gameID string
	token  string
}

func newWsHub() *wsHub {
	return &wsHub{
		clients:    make(map[*websocket.Conn]*wsClient),
		register:   make(chan *wsClient),
		unregister: make(chan *websocket.Conn),
		broadcast:  make(chan wsMessage, 32),
	}
}

func (h *wsHub) run() {
	for {
		select {
		case cli := <-h.register:
			h.clients[cli.conn] = cli
		case c := <-h.unregister:
			delete(h.clients, c)
			_ = c.Close()
		case msg := <-h.broadcast:
			for c, cli := range h.clients {
				if msg.gameID != "" && cli.gameID != "" && cli.gameID != msg.gameID {
					continue
				}
				if msg.token != "" {
					if cli.token == "" || cli.token != msg.token {
						continue
					}
				}
				if err := c.WriteMessage(websocket.TextMessage, msg.data); err != nil {
					delete(h.clients, c)
					_ = c.Close()
				}
			}
		}
	}
}

var upgrader = websocket.Upgrader{
	CheckOrigin: func(r *http.Request) bool { return true },
}

func (a *App) handleWS(w http.ResponseWriter, r *http.Request) {
	gameID := r.URL.Query().Get("game_id")
	if strings.TrimSpace(gameID) == "" {
		gameID = "default"
	}
	token := r.URL.Query().Get("token")
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		log.Printf("ws upgrade: %v", err)
		return
	}
	a.ws.register <- &wsClient{conn: conn, gameID: gameID, token: strings.TrimSpace(token)}
	defer func() { a.ws.unregister <- conn }()

	// send initial snapshot
	if payload, err := a.snapshotPayload(time.Now(), gameID); err == nil {
		if data, err := jsonMarshal(payload); err == nil {
			_ = conn.WriteMessage(websocket.TextMessage, data)
		}
	}

	for {
		if _, _, err := conn.NextReader(); err != nil {
			return
		}
	}
}

func (a *App) broadcastWS(payload map[string]any) {
	data, err := jsonMarshal(payload)
	if err != nil {
		log.Printf("ws marshal: %v", err)
		return
	}
	gameID, _ := payload["game_id"].(string)
	token, _ := payload["token"].(string)
	select {
	case a.ws.broadcast <- wsMessage{gameID: gameID, token: token, data: data}:
	default:
	}
}

func jsonMarshal(v any) ([]byte, error) {
	return json.Marshal(v)
}
