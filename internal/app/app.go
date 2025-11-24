package app

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"strings"
	"sync"

	"chessserver/internal/config"
	"chessserver/internal/engine"
	"chessserver/internal/game"
)

type App struct {
	cfg    config.Config
	engine *engine.Process

	mu    sync.Mutex
	games map[string]*GameSession
}

type GameSession struct {
	ID           string
	BaseFEN      string
	Moves        []string
	Mode         game.Mode
	White        game.Player
	Black        game.Player
	Limit        game.Limit
	LastAnalysis *engine.AnalyzeResult
}

var errGameFinished = errors.New("game already finished")

type GamePayload struct {
	ID             string                `json:"id"`
	BaseFEN        string                `json:"base_fen"`
	FEN            string                `json:"fen"`
	Moves          []string              `json:"moves"`
	Turn           string                `json:"turn"`
	InCheck        bool                  `json:"in_check"`
	Status         string                `json:"status"`
	Winner         *string               `json:"winner,omitempty"`
	LegalMoves     []string              `json:"legal_moves"`
	Mode           game.Mode             `json:"mode"`
	White          game.Player           `json:"white"`
	Black          game.Player           `json:"black"`
	Stockfish      game.Limit            `json:"stockfish"`
	LastEngineMove *string               `json:"last_engine_move,omitempty"`
	LastAnalysis   *engine.AnalyzeResult `json:"last_analysis,omitempty"`
}

func New(cfg config.Config) (*App, error) {
	proc, err := engine.NewProcess(cfg.StockfishPath)
	if err != nil {
		return nil, err
	}
	if err := proc.Reset(); err != nil {
		log.Printf("warn: engine reset: %v", err)
	}
	app := &App{
		cfg:    cfg,
		engine: proc,
		games:  map[string]*GameSession{},
	}
	app.ensureGame("local")
	return app, nil
}

func (a *App) Run() error {
	addr := ":" + a.cfg.Port
	log.Printf("listening on %s (base path %s, static %s)", addr, a.cfg.BasePath, a.cfg.StaticURLPath)
	return http.ListenAndServe(addr, a.routes())
}

func (a *App) routes() *http.ServeMux {
	mux := http.NewServeMux()
	staticHandler := http.StripPrefix(
		a.cfg.StaticURLPath,
		http.FileServer(http.Dir(a.cfg.StaticDir)),
	)
	mux.Handle(a.cfg.StaticURLPath+"/", staticHandler)
	mux.HandleFunc(a.prefixed("/"), a.handleIndex)
	if a.cfg.BasePath != "" {
		mux.HandleFunc(a.cfg.BasePath, a.handleIndex)
	}
	mux.HandleFunc(a.prefixed("/api/game/new"), a.handleNewGame)
	mux.HandleFunc(a.prefixed("/api/game/move"), a.handleMove)
	mux.HandleFunc(a.prefixed("/api/game/engine-move"), a.handleEngineMove)
	mux.HandleFunc(a.prefixed("/api/game/state"), a.handleState)
	mux.HandleFunc(a.prefixed("/api/game/analyse"), a.handleAnalyse)
	mux.HandleFunc(a.prefixed("/health"), a.handleHealth)
	return mux
}

func (a *App) handleIndex(w http.ResponseWriter, _ *http.Request) {
	data, err := os.ReadFile(a.cfg.TemplatePath)
	if err != nil {
		http.Error(w, "template missing", http.StatusInternalServerError)
		return
	}
	content := strings.ReplaceAll(string(data), "{{ static_path }}", a.cfg.StaticURLPath)
	content = strings.ReplaceAll(content, "{{ base_path }}", a.cfg.BasePath)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, _ = w.Write([]byte(content))
}

func (a *App) handleNewGame(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Mode       string     `json:"mode"`
		HumanColor string     `json:"human_color"`
		BaseFEN    string     `json:"base_fen"`
		Stockfish  game.Limit `json:"stockfish"`
		ID         string     `json:"id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "bad json"})
		return
	}
	mode := parseMode(body.Mode)
	limit := game.NormalizeLimit(body.Stockfish)
	baseFEN := strings.TrimSpace(body.BaseFEN)
	if baseFEN == "" {
		baseFEN = "startpos"
	}
	id := strings.TrimSpace(body.ID)
	if id == "" {
		id = a.newID()
	}
	humanColor := strings.ToLower(strings.TrimSpace(body.HumanColor))
	if humanColor != "black" {
		humanColor = "white"
	}

	a.mu.Lock()
	defer a.mu.Unlock()

	session := &GameSession{
		ID:      id,
		BaseFEN: baseFEN,
		Moves:   []string{},
		Mode:    mode,
		Limit:   limit,
	}
	if mode == game.ModeHumanVsStockfish {
		if humanColor == "white" {
			session.White = game.PlayerHuman
			session.Black = game.PlayerEngine
		} else {
			session.White = game.PlayerEngine
			session.Black = game.PlayerHuman
		}
	} else {
		session.White = game.PlayerEngine
		session.Black = game.PlayerEngine
	}
	a.games[id] = session

	var lastEngineMove *string
	if session.Mode == game.ModeHumanVsStockfish && currentRole(session) == game.PlayerEngine {
		if mv, err := a.playEngineMoveLocked(session); err == nil && mv != "" {
			lastEngineMove = &mv
		}
	}
	payload, err := a.buildPayloadLocked(session, lastEngineMove)
	if err != nil {
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	respondJSON(w, http.StatusOK, payload)
}

func (a *App) handleState(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.URL.Query().Get("id"))
	if id == "" {
		id = "local"
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	session := a.ensureGame(id)
	payload, err := a.buildPayloadLocked(session, nil)
	if err != nil {
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	respondJSON(w, http.StatusOK, payload)
}

func (a *App) handleMove(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ID   string `json:"id"`
		Move string `json:"move"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "bad json"})
		return
	}
	id := strings.TrimSpace(body.ID)
	if id == "" {
		id = strings.TrimSpace(r.URL.Query().Get("id"))
	}
	if id == "" {
		id = "local"
	}
	move := strings.TrimSpace(body.Move)
	if len(move) < 4 {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid move"})
		return
	}

	a.mu.Lock()
	defer a.mu.Unlock()
	session := a.ensureGame(id)
	if session.Mode != game.ModeHumanVsStockfish {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "human moves are only valid in HUMAN_VS_STOCKFISH mode"})
		return
	}
	if currentRole(session) != game.PlayerHuman {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "now engine turn"})
		return
	}
	legal, err := a.engine.LegalMoves(session.Moves, session.BaseFEN)
	if err != nil {
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if !contains(legal, move) {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "illegal move"})
		return
	}
	session.Moves = append(session.Moves, move)
	session.LastAnalysis = nil

	var lastEngineMove *string
	if session.Mode == game.ModeHumanVsStockfish && currentRole(session) == game.PlayerEngine {
		if mv, err := a.playEngineMoveLocked(session); err == nil && mv != "" {
			lastEngineMove = &mv
		}
	}
	payload, err := a.buildPayloadLocked(session, lastEngineMove)
	if err != nil {
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	respondJSON(w, http.StatusOK, payload)
}

func (a *App) handleEngineMove(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ID string `json:"id"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	id := strings.TrimSpace(body.ID)
	if id == "" {
		id = strings.TrimSpace(r.URL.Query().Get("id"))
	}
	if id == "" {
		id = "local"
	}

	a.mu.Lock()
	defer a.mu.Unlock()
	session := a.ensureGame(id)
	if currentRole(session) != game.PlayerEngine {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "human turn"})
		return
	}
	mv, err := a.playEngineMoveLocked(session)
	if err != nil {
		if errors.Is(err, errGameFinished) {
			payload, perr := a.buildPayloadLocked(session, nil)
			if perr != nil {
				respondJSON(w, http.StatusInternalServerError, map[string]string{"error": perr.Error()})
				return
			}
			respondJSON(w, http.StatusOK, payload)
			return
		}
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	payload, err := a.buildPayloadLocked(session, &mv)
	if err != nil {
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	respondJSON(w, http.StatusOK, payload)
}

func (a *App) handleAnalyse(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ID        string     `json:"id"`
		Moves     []string   `json:"moves"`
		BaseFEN   string     `json:"base_fen"`
		Stockfish game.Limit `json:"stockfish"`
		MultiPV   int        `json:"multipv"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "bad json"})
		return
	}
	id := strings.TrimSpace(body.ID)
	if id == "" {
		id = strings.TrimSpace(r.URL.Query().Get("id"))
	}

	a.mu.Lock()
	session := a.ensureGame(defaultString(id, "local"))
	moves := body.Moves
	if len(moves) == 0 {
		moves = append([]string{}, session.Moves...)
	}
	baseFEN := strings.TrimSpace(body.BaseFEN)
	if baseFEN == "" {
		baseFEN = session.BaseFEN
	}
	limit := game.NormalizeLimit(body.Stockfish)
	if body.Stockfish.Mode == "" {
		limit = session.Limit
	}
	multipv := body.MultiPV
	if multipv == 0 {
		multipv = 3
	}
	multipv = clampMultiPV(multipv)
	a.mu.Unlock()

	moveTime := 0
	depth := 0
	if limit.Mode == "depth" {
		depth = limit.Value
	} else {
		moveTime = limit.Value
	}
	result, err := a.engine.Analyze(moves, moveTime, depth, baseFEN, multipv)
	if err != nil {
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	a.mu.Lock()
	session = a.ensureGame(defaultString(id, "local"))
	session.LastAnalysis = result
	a.mu.Unlock()

	respondJSON(w, http.StatusOK, result)
}

func (a *App) handleHealth(w http.ResponseWriter, _ *http.Request) {
	respondJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (a *App) playEngineMoveLocked(session *GameSession) (string, error) {
	if session == nil {
		return "", fmt.Errorf("session missing")
	}
	legal, err := a.engine.LegalMoves(session.Moves, session.BaseFEN)
	if err != nil {
		return "", err
	}
	if len(legal) == 0 {
		return "", errGameFinished
	}
	limit := game.NormalizeLimit(session.Limit)
	movetime := 0
	depth := 0
	if limit.Mode == "depth" {
		depth = limit.Value
	} else {
		movetime = limit.Value
	}
	move, _, err := a.engine.BestMove(session.Moves, movetime, depth, session.BaseFEN)
	if err != nil {
		return "", err
	}
	if move == "" || move == "0000" || move == "(none)" {
		return "", errGameFinished
	}
	session.Moves = append(session.Moves, move)
	session.LastAnalysis = nil
	return move, nil
}

func (a *App) buildPayloadLocked(session *GameSession, lastEngineMove *string) (GamePayload, error) {
	fen, err := a.engine.FEN(session.Moves, session.BaseFEN)
	if err != nil {
		return GamePayload{}, err
	}
	legal, err := a.engine.LegalMoves(session.Moves, session.BaseFEN)
	if err != nil {
		return GamePayload{}, err
	}
	inCheck, err := a.engine.InCheck(session.Moves, session.BaseFEN)
	if err != nil {
		return GamePayload{}, err
	}
	turn := game.Turn(session.BaseFEN, session.Moves)
	status := "playing"
	var winner *string
	if len(legal) == 0 {
		if inCheck {
			status = "checkmate"
			w := opposite(turn)
			winner = &w
		} else {
			status = "stalemate"
		}
	}
	if status == "playing" && onlyKingsLeft(fen) {
		status = "draw"
	}
	return GamePayload{
		ID:             session.ID,
		BaseFEN:        session.BaseFEN,
		FEN:            fen,
		Moves:          append([]string{}, session.Moves...),
		Turn:           turn,
		InCheck:        inCheck,
		Status:         status,
		Winner:         winner,
		LegalMoves:     legal,
		Mode:           session.Mode,
		White:          session.White,
		Black:          session.Black,
		Stockfish:      session.Limit,
		LastEngineMove: lastEngineMove,
		LastAnalysis:   session.LastAnalysis,
	}, nil
}

// onlyKingsLeft reports whether the board has only the two kings remaining.
func onlyKingsLeft(fen string) bool {
	parts := strings.Fields(fen)
	if len(parts) == 0 {
		return false
	}
	board := parts[0]
	for _, ch := range board {
		if ch == '/' || (ch >= '1' && ch <= '8') {
			continue
		}
		if ch != 'k' && ch != 'K' {
			return false
		}
	}
	return true
}

func (a *App) ensureGame(id string) *GameSession {
	if g, ok := a.games[id]; ok {
		return g
	}
	g := &GameSession{
		ID:      id,
		BaseFEN: "startpos",
		Moves:   []string{},
		Mode:    game.ModeHumanVsStockfish,
		White:   game.PlayerHuman,
		Black:   game.PlayerEngine,
		Limit:   game.NormalizeLimit(game.Limit{}),
	}
	a.games[id] = g
	return g
}

func (a *App) prefixed(path string) string {
	if a.cfg.BasePath == "" {
		return path
	}
	return a.cfg.BasePath + path
}

func (a *App) newID() string {
	buf := make([]byte, 8)
	if _, err := rand.Read(buf); err != nil {
		return fmt.Sprintf("g-%d", len(a.games)+1)
	}
	return fmt.Sprintf("%x", buf)
}

func currentRole(s *GameSession) game.Player {
	if game.Turn(s.BaseFEN, s.Moves) == "white" {
		return s.White
	}
	return s.Black
}

func opposite(color string) string {
	if color == "white" {
		return "black"
	}
	return "white"
}

func parseMode(raw string) game.Mode {
	switch strings.ToUpper(strings.TrimSpace(raw)) {
	case string(game.ModeStockfishVsStockfish):
		return game.ModeStockfishVsStockfish
	default:
		return game.ModeHumanVsStockfish
	}
}

func respondJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func contains(list []string, needle string) bool {
	for _, v := range list {
		if v == needle {
			return true
		}
	}
	return false
}

func defaultString(val, fallback string) string {
	if strings.TrimSpace(val) == "" {
		return fallback
	}
	return val
}

func clampMultiPV(v int) int {
	if v < 1 {
		return 1
	}
	if v > 5 {
		return 5
	}
	return v
}
