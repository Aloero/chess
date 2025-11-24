package app

import (
	"crypto/rand"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"chessserver/internal/config"
	"chessserver/internal/engine"
	"chessserver/internal/game"
	"chessserver/internal/storage"
	"chessserver/internal/users"
)

type App struct {
	cfg            config.Config
	gameEngine     *engine.Process
	analysisEngine *engine.Process

	sessionsMu sync.Mutex
	sessions   map[string]*GameSession
	store      *storage.GameStore
	userStore  *users.Store
	stream     *StreamHub
	ws         *wsHub
}

type GameSession struct {
	ID           string
	State        game.State
	LastAnalysis *engine.AnalyzeResult
	mu           sync.Mutex
}

func New(cfg config.Config) (*App, error) {
	gameEngine, err := engine.NewProcess(cfg.GameEnginePath)
	if err != nil {
		return nil, err
	}
	analysisEngine := gameEngine
	if cfg.AnalysisEnginePath != cfg.GameEnginePath {
		analysisEngine, err = engine.NewProcess(cfg.AnalysisEnginePath)
		if err != nil {
			return nil, err
		}
	}
	app := &App{
		cfg:            cfg,
		gameEngine:     gameEngine,
		analysisEngine: analysisEngine,
		sessions:       map[string]*GameSession{},
		store:          storage.NewGameStore(cfg.DataDir),
		userStore:      users.NewStore(filepath.Join(cfg.DataDir, "users.json")),
		stream:         NewStreamHub(),
		ws:             newWsHub(),
	}
	if err := app.gameEngine.Reset(); err != nil {
		log.Printf("warn: engine reset: %v", err)
	}
	app.loadStoredGames()
	_ = app.ensureSession("default")
	go app.stream.Run()
	go app.ws.run()
	return app, nil
}

func (a *App) Run() error {
	addr := ":" + a.cfg.Port
	log.Printf("listening on %s (base path %s, static %s)", addr, a.cfg.BasePath, a.cfg.StaticURLPath)
	return http.ListenAndServe(addr, a.routes())
}

func (a *App) ensureSession(id string) *GameSession {
	a.sessionsMu.Lock()
	defer a.sessionsMu.Unlock()
	if s, ok := a.sessions[id]; ok {
		return s
	}
	s := &GameSession{ID: id}
	s.State.Reset("white", 2000, 5, "time", false, "startpos", "player", "stockfish", 180, 2)
	a.sessions[id] = s
	a.saveSessionSnapshotLocked(id, s)
	return s
}

func (a *App) newSessionID() string {
	return randomHex(10)
}

func randomHex(n int) string {
	buf := make([]byte, n)
	if _, err := rand.Read(buf); err != nil {
		return fmt.Sprintf("%x", time.Now().UnixNano())
	}
	return fmt.Sprintf("%x", buf)
}

func (a *App) saveSessionSnapshotLocked(id string, session *GameSession) {
	payload := a.buildStatePayload(session, game.StatusMeta{Status: "playing", Legal: []string{}}, session.State.BaseFEN)
	data, err := json.Marshal(payload)
	if err != nil {
		return
	}
	a.store.Save(id, data)
}

func (a *App) loadStoredGames() {
	a.store.LoadAll(func(id string, payload json.RawMessage) {
		var state map[string]any
		if err := json.Unmarshal(payload, &state); err != nil {
			return
		}
		movesAny, _ := state["moves"].([]any)
		var moves []string
		for _, m := range movesAny {
			if s, ok := m.(string); ok {
				moves = append(moves, s)
			}
		}
		settings, _ := state["settings"].(map[string]any)
		playerColor, _ := settings["player_color"].(string)
		mode, _ := settings["mode"].(string)
		whiteSide, _ := settings["white_side"].(string)
		blackSide, _ := settings["black_side"].(string)
		whiteOwner, _ := settings["white_owner_token"].(string)
		blackOwner, _ := settings["black_owner_token"].(string)
		timeBase := toInt(settings["time_base_sec"], 180)
		inc := toInt(settings["time_increment_sec"], 0)
		moveTime := toInt(settings["move_time_ms"], 2000)
		depth := toInt(settings["depth"], 5)
		s := &GameSession{ID: id}
		baseFen := settings["base_fen"]
		baseFenStr, _ := baseFen.(string)
		if baseFenStr == "" {
			baseFenStr = "startpos"
		}
		s.State.Reset(playerColor, moveTime, depth, mode, false, baseFenStr, whiteSide, blackSide, timeBase, inc)
		s.State.WhiteOwnerToken = whiteOwner
		s.State.BlackOwnerToken = blackOwner
		s.State.Moves = moves
		s.State.LastMoveAt = time.Now()
		a.sessionsMu.Lock()
		a.sessions[id] = s
		a.sessionsMu.Unlock()
	})
}

func toInt(v any, def int) int {
	switch t := v.(type) {
	case float64:
		return int(t)
	case int:
		return t
	case json.Number:
		if i, err := t.Int64(); err == nil {
			return int(i)
		}
	}
	return def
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
	mux.HandleFunc(a.prefixed("/api/games"), a.handleListGames)
	mux.HandleFunc(a.prefixed("/api/game/create"), a.handleCreateGame)
	mux.HandleFunc(a.prefixed("/api/state"), a.handleState)
	mux.HandleFunc(a.prefixed("/api/new"), a.handleNew)
	mux.HandleFunc(a.prefixed("/api/move"), a.handleMove)
	mux.HandleFunc(a.prefixed("/api/undo"), a.handleUndo)
	mux.HandleFunc(a.prefixed("/api/analyze"), a.handleAnalyze)
	mux.HandleFunc(a.prefixed("/api/hint"), a.handleHint)
	mux.HandleFunc(a.prefixed("/api/engine_stats"), a.handleEngineStats)
	mux.HandleFunc(a.prefixed("/api/register"), a.handleRegister)
	mux.HandleFunc(a.prefixed("/api/users"), a.handleUsers)
	mux.HandleFunc(a.prefixed("/api/challenge"), a.handleChallenge)
	mux.HandleFunc(a.prefixed("/api/challenge/accept"), a.handleChallengeAccept)
	mux.HandleFunc(a.prefixed("/api/stream"), a.handleStream)
	mux.HandleFunc(a.prefixed("/api/ws"), a.handleWS)
	mux.HandleFunc(a.prefixed("/health"), a.handleHealth)
	return mux
}

func (a *App) handleCreateGame(w http.ResponseWriter, _ *http.Request) {
	id := a.newSessionID()
	_ = a.ensureSession(id)
	respondJSON(w, http.StatusOK, map[string]string{"game_id": id})
}

func (a *App) handleListGames(w http.ResponseWriter, _ *http.Request) {
	ids := a.store.ListIDs()
	respondJSON(w, http.StatusOK, map[string]any{"games": ids})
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

func (a *App) handleState(w http.ResponseWriter, _ *http.Request) {
	session := a.sessionFromRequestOrDefault(w, nil)
	if session == nil {
		return
	}
	now := time.Now()
	session.mu.Lock()
	defer session.mu.Unlock()
	meta, timedOut, err := a.computeStatusLocked(session, now)
	if err != nil {
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if timedOut {
		fen, _ := a.gameEngine.FEN(session.State.Moves, session.State.BaseFEN)
		payload := a.buildStatePayload(session, meta, fen)
		respondJSON(w, http.StatusOK, payload)
		a.broadcastState(payload)
		return
	}
	if session.State.WhiteSide != "player" && session.State.BlackSide != "player" {
		meta, err = a.maybeEnginePlayLocked(session, now)
		if err != nil {
			respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
	}
	fen, err := a.gameEngine.FEN(session.State.Moves, session.State.BaseFEN)
	if err != nil {
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	payload := a.buildStatePayload(session, meta, fen)
	respondJSON(w, http.StatusOK, payload)
	a.broadcastState(payload)
}

func (a *App) handleNew(w http.ResponseWriter, r *http.Request) {
	session := a.sessionFromRequestOrDefault(w, r)
	if session == nil {
		return
	}
	requestedID := strings.TrimSpace(r.URL.Query().Get("game_id"))
	var body struct {
		PlayerColor      string `json:"player_color"`
		MoveTimeMS       int    `json:"move_time_ms"`
		Depth            int    `json:"depth"`
		Mode             string `json:"mode"`
		Adaptive         bool   `json:"adaptive"`
		InitialFEN       string `json:"initial_fen"`
		WhiteSide        string `json:"white_side"`
		BlackSide        string `json:"black_side"`
		TimeBaseSec      int    `json:"time_base_sec"`
		TimeIncrementSec int    `json:"time_increment_sec"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "bad json"})
		return
	}
	moveTime := body.MoveTimeMS
	if moveTime == 0 {
		moveTime = 2000
	}
	depth := body.Depth
	if depth == 0 {
		depth = 5
	}
	timeBase := body.TimeBaseSec
	if timeBase == 0 {
		timeBase = 180
	}
	if session.ID == "default" && requestedID == "" {
		session = a.ensureSession(a.newSessionID())
	}
	now := time.Now()
	session.mu.Lock()
	defer session.mu.Unlock()
	session.State.Reset(
		defaultString(body.PlayerColor, "white"),
		moveTime,
		depth,
		defaultString(body.Mode, "time"),
		body.Adaptive,
		defaultString(body.InitialFEN, "startpos"),
		defaultString(body.WhiteSide, "player"),
		defaultString(body.BlackSide, "stockfish"),
		timeBase,
		body.TimeIncrementSec,
	)
	session.State.LastMoveAt = now
	_ = a.gameEngine.Reset()
	session.LastAnalysis = nil
	meta, err := a.maybeEnginePlayLocked(session, now)
	if err != nil {
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	fen, err := a.gameEngine.FEN(session.State.Moves, session.State.BaseFEN)
	if err != nil {
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	payload := a.buildStatePayload(session, meta, fen)
	respondJSON(w, http.StatusOK, payload)
	a.broadcastState(payload)
}

func (a *App) handleMove(w http.ResponseWriter, r *http.Request) {
	session := a.sessionFromRequestOrDefault(w, r)
	if session == nil {
		return
	}
	var body struct {
		Move  string `json:"move"`
		Token string `json:"token"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "bad json"})
		return
	}
	move := strings.TrimSpace(body.Move)
	if len(move) < 4 {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid move"})
		return
	}
	now := time.Now()
	session.mu.Lock()
	defer session.mu.Unlock()
	requestToken := tokenFromRequest(r, body.Token)
	meta, timedOut, err := a.computeStatusLocked(session, now)
	if err != nil {
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if timedOut {
		fen, _ := a.gameEngine.FEN(session.State.Moves, session.State.BaseFEN)
		respondJSON(w, http.StatusConflict, a.buildStatePayload(session, meta, fen))
		return
	}
	currentRole := session.State.WhiteSide
	expectedToken := session.State.WhiteOwnerToken
	if session.State.Turn() == "black" {
		currentRole = session.State.BlackSide
		expectedToken = session.State.BlackOwnerToken
	}
	// allow human to move either side if both are player, or single-player role matches
	if !(currentRole == "player" || (session.State.WhiteSide == "player" && session.State.BlackSide == "player")) {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "now engine turn"})
		return
	}
	if expectedToken != "" && requestToken != "" && expectedToken != requestToken {
		respondJSON(w, http.StatusForbidden, map[string]string{"error": "not your move"})
		return
	}
	legal, err := a.gameEngine.LegalMoves(session.State.Moves, session.State.BaseFEN)
	if err != nil {
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if !contains(legal, move) {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "illegal move"})
		return
	}
	engineStart := len(session.State.Moves) + 1
	moverSide := session.State.Turn()
	session.State.Moves = append(session.State.Moves, move)
	a.applyIncrementLocked(&session.State, moverSide)
	session.State.LastMoveAt = now
	meta, err = a.maybeEnginePlayLocked(session, now)
	if err != nil {
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	var engineMove *string
	if len(session.State.Moves) > engineStart {
		mv := session.State.Moves[engineStart]
		engineMove = &mv
	}
	fen, err := a.gameEngine.FEN(session.State.Moves, session.State.BaseFEN)
	if err != nil {
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	payload := a.buildStatePayload(session, meta, fen)
	if engineMove != nil {
		payload["engine_move"] = *engineMove
	}
	respondJSON(w, http.StatusOK, payload)
	a.broadcastState(payload)
}

func (a *App) handleUndo(w http.ResponseWriter, _ *http.Request) {
	session := a.sessionFromRequestOrDefault(w, nil)
	if session == nil {
		return
	}
	now := time.Now()
	session.mu.Lock()
	defer session.mu.Unlock()
	if len(session.State.Moves) == 0 {
		fen, _ := a.gameEngine.FEN(session.State.Moves, session.State.BaseFEN)
		meta, _, _ := a.computeStatusLocked(session, now)
		respondJSON(w, http.StatusOK, a.buildStatePayload(session, meta, fen))
		return
	}
	session.State.Moves = session.State.Moves[:len(session.State.Moves)-1]
	for len(session.State.Moves) > 0 {
		role := session.State.WhiteSide
		if session.State.Turn() == "black" {
			role = session.State.BlackSide
		}
		if role == "player" {
			break
		}
		session.State.Moves = session.State.Moves[:len(session.State.Moves)-1]
	}
	session.State.LastMoveAt = now
	session.State.LastEvalCP = nil
	meta, timedOut, err := a.computeStatusLocked(session, now)
	if err != nil {
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if timedOut {
		meta.Status = "playing"
		meta.Winner = nil
	}
	fen, err := a.gameEngine.FEN(session.State.Moves, session.State.BaseFEN)
	if err != nil {
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	payload := a.buildStatePayload(session, meta, fen)
	respondJSON(w, http.StatusOK, payload)
	a.broadcastState(payload)
}

func (a *App) handleAnalyze(w http.ResponseWriter, r *http.Request) {
	session := a.sessionFromRequestOrDefault(w, r)
	if session == nil {
		return
	}
	var body struct {
		Moves    []string `json:"moves"`
		Mode     string   `json:"mode"`
		MoveTime int      `json:"move_time_ms"`
		Depth    int      `json:"depth"`
		BaseFEN  string   `json:"base_fen"`
		MultiPV  int      `json:"multipv"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "bad json"})
		return
	}
	session.mu.Lock()
	stateCopy := session.State
	stateMoves := append([]string{}, session.State.Moves...)
	session.mu.Unlock()
	moves := body.Moves
	if len(moves) == 0 {
		moves = stateMoves
	}
	mode := defaultString(body.Mode, stateCopy.Mode)
	movetime := body.MoveTime
	if movetime == 0 {
		movetime = stateCopy.MoveTimeMS
	}
	depth := body.Depth
	if depth == 0 {
		depth = stateCopy.Depth
	}
	baseFEN := defaultString(body.BaseFEN, stateCopy.BaseFEN)
	multipv := clampMultiPV(body.MultiPV)
	if mode == "depth" {
		movetime = 0
	} else {
		depth = 0
	}
	result, err := a.analysisEngine.Analyze(moves, movetime, depth, baseFEN, multipv)
	if err != nil {
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	result.BaseFEN = baseFEN
	session.mu.Lock()
	session.State.LastEvalCP = result.Score
	session.LastAnalysis = result
	session.mu.Unlock()
	respondJSON(w, http.StatusOK, result)
}

func (a *App) handleHint(w http.ResponseWriter, r *http.Request) {
	session := a.sessionFromRequestOrDefault(w, r)
	if session == nil {
		return
	}
	var body struct {
		Moves    []string `json:"moves"`
		BaseFEN  string   `json:"base_fen"`
		MoveTime int      `json:"move_time_ms"`
		Depth    int      `json:"depth"`
		Mode     string   `json:"mode"`
		MultiPV  int      `json:"multipv"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "bad json"})
		return
	}
	session.mu.Lock()
	stateCopy := session.State
	stateMoves := append([]string{}, session.State.Moves...)
	session.mu.Unlock()
	moves := body.Moves
	if len(moves) == 0 {
		moves = stateMoves
	}
	mode := defaultString(body.Mode, stateCopy.Mode)
	moveTime := body.MoveTime
	if moveTime == 0 && stateCopy.Mode == "time" {
		moveTime = stateCopy.MoveTimeMS
	}
	depth := body.Depth
	if depth == 0 && stateCopy.Mode == "depth" {
		depth = stateCopy.Depth
	}
	baseFEN := defaultString(body.BaseFEN, stateCopy.BaseFEN)
	multipv := clampMultiPV(body.MultiPV)
	if mode == "depth" {
		moveTime = 0
	} else {
		depth = 0
		if moveTime == 0 {
			moveTime = 1200
		}
	}
	result, err := a.analysisEngine.Analyze(moves, moveTime, depth, baseFEN, multipv)
	if err != nil {
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	respondJSON(w, http.StatusOK, result)
}

func (a *App) handleEngineStats(w http.ResponseWriter, _ *http.Request) {
	session := a.ensureSession("default")
	session.mu.Lock()
	payload := map[string]any{
		"stockfish_cpu": a.analysisEngine.CPULoad(),
		"engine_pid":    a.analysisEngine.PID(),
		"last_eval_cp":  session.State.LastEvalCP,
		"moves_played":  len(session.State.Moves),
		"last_analysis": session.LastAnalysis,
	}
	session.mu.Unlock()
	respondJSON(w, http.StatusOK, payload)
}

func (a *App) handleRegister(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name  string `json:"name"`
		Token string `json:"token"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "bad json"})
		return
	}
	token, user := a.userStore.Register(body.Name, body.Token)
	respondJSON(w, http.StatusOK, map[string]any{"token": token, "user": map[string]any{"id": user.ID, "name": user.Name}})
}

func (a *App) handleUsers(w http.ResponseWriter, r *http.Request) {
	token := r.URL.Query().Get("token")
	current, active, incoming, outgoing := a.userStore.Active(token)
	if current != nil {
		a.userStore.Register(current.Name, current.Token)
	}
	respondJSON(w, http.StatusOK, map[string]any{"users": active, "incoming": incoming, "outgoing": outgoing})
}

func (a *App) handleChallenge(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Token  string `json:"token"`
		Target int    `json:"target"`
		Base   int    `json:"base"`
		Inc    int    `json:"inc"`
		GameID string `json:"game_id"`
		Color  string `json:"color"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "bad json"})
		return
	}
	gameID := strings.TrimSpace(body.GameID)
	if gameID == "" {
		gameID = a.newSessionID()
	}
	color := strings.ToLower(strings.TrimSpace(body.Color))
	if color != "white" && color != "black" {
		color = ""
	}
	ch, err := a.userStore.IssueChallenge(body.Token, body.Target, body.Base, body.Inc, gameID, color)
	if err != nil {
		switch err {
		case users.ErrUnauthorized:
			respondJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		case users.ErrOpponentNotFound:
			respondJSON(w, http.StatusNotFound, map[string]string{"error": "оппонент не найден"})
		case users.ErrSelfChallenge:
			respondJSON(w, http.StatusBadRequest, map[string]string{"error": "нельзя вызвать себя"})
		default:
			respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		}
		return
	}
	respondJSON(w, http.StatusOK, map[string]any{"challenge": ch, "game_id": gameID})
}

func (a *App) handleChallengeAccept(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Token string `json:"token"`
		ID    string `json:"id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "bad json"})
		return
	}
	ch, err := a.userStore.AcceptChallenge(body.Token, body.ID)
	if err != nil {
		switch err {
		case users.ErrUnauthorized:
			respondJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		case users.ErrChallengeNotFound:
			respondJSON(w, http.StatusNotFound, map[string]string{"error": "вызов не найден"})
		case users.ErrNotYourChallenge:
			respondJSON(w, http.StatusForbidden, map[string]string{"error": "не ваш вызов"})
		default:
			respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		}
		return
	}
	gameID := ch.GameID
	if strings.TrimSpace(gameID) == "" {
		gameID = a.newSessionID()
		ch.GameID = gameID
	}
	a.initSessionFromChallenge(gameID, ch)
	respondJSON(w, http.StatusOK, map[string]any{"challenge": ch, "game_id": gameID})
}

func (a *App) handleHealth(w http.ResponseWriter, _ *http.Request) {
	respondJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (a *App) buildStatePayload(session *GameSession, meta game.StatusMeta, fenStr string) map[string]any {
	var lastLines any
	if session.LastAnalysis != nil {
		lastLines = session.LastAnalysis.Lines
	}
	var evalHistory any
	if session.LastAnalysis != nil && len(session.LastAnalysis.Lines) > 0 {
		evalHistory = session.LastAnalysis.EvalHistory
	}
	return map[string]any{
		"fen":         fenStr,
		"moves":       append([]string{}, session.State.Moves...),
		"turn":        session.State.Turn(),
		"legal_moves": meta.Legal,
		"in_check":    meta.InCheck,
		"status":      meta.Status,
		"winner":      meta.Winner,
		"settings": map[string]any{
			"player_color":       session.State.PlayerColor,
			"move_time_ms":       session.State.MoveTimeMS,
			"depth":              session.State.Depth,
			"mode":               session.State.Mode,
			"adaptive":           session.State.Adaptive,
			"last_eval_cp":       session.State.LastEvalCP,
			"base_fen":           session.State.BaseFEN,
			"white_side":         session.State.WhiteSide,
			"black_side":         session.State.BlackSide,
			"last_lines":         lastLines,
			"time_base_sec":      session.State.TimeBaseSec,
			"time_increment_sec": session.State.TimeIncrementSec,
			"white_time_ms":      session.State.WhiteTimeMS,
			"black_time_ms":      session.State.BlackTimeMS,
			"turn_started_at":    session.State.LastMoveAt.UnixMilli(),
			"eval_history":       evalHistory,
			"white_owner_token":  session.State.WhiteOwnerToken,
			"black_owner_token":  session.State.BlackOwnerToken,
		},
		"game_id": session.ID,
	}
}

func (a *App) sessionFromRequestOrDefault(w http.ResponseWriter, r *http.Request) *GameSession {
	gameID := "default"
	if r != nil {
		if q := r.URL.Query().Get("game_id"); strings.TrimSpace(q) != "" {
			gameID = q
		} else if hdr := r.Header.Get("X-Game-ID"); strings.TrimSpace(hdr) != "" {
			gameID = hdr
		}
	}
	session := a.ensureSession(gameID)
	return session
}

func (a *App) initSessionFromChallenge(gameID string, ch *users.Challenge) {
	session := a.ensureSession(gameID)
	session.mu.Lock()
	defer session.mu.Unlock()
	now := time.Now()
	playerColor := "white"
	whiteOwner := ""
	blackOwner := ""
	if ch.FromToken != "" && ch.Color == "white" {
		whiteOwner = ch.FromToken
		blackOwner = ch.ToToken
	}
	if ch.FromToken != "" && ch.Color == "black" {
		whiteOwner = ch.ToToken
		blackOwner = ch.FromToken
		playerColor = "black"
	}
	if ch.Color == "" {
		whiteOwner = ch.FromToken
		blackOwner = ch.ToToken
	}
	if ch.Color == "black" {
		playerColor = "black"
	}
	// Оба игрока управляют своими цветами; без движков
	session.State.Reset(playerColor, 2000, 5, "time", false, "startpos", "player", "player", ch.Base, ch.Inc)
	session.State.LastMoveAt = now
	session.State.WhiteOwnerToken = whiteOwner
	session.State.BlackOwnerToken = blackOwner
	a.saveSessionSnapshotLocked(gameID, session)
}

func (a *App) prefixed(path string) string {
	if a.cfg.BasePath == "" {
		return path
	}
	return a.cfg.BasePath + path
}

func (a *App) maybeEnginePlayLocked(session *GameSession, now time.Time) (game.StatusMeta, error) {
	meta, timedOut, err := a.computeStatusLocked(session, now)
	if err != nil {
		return meta, err
	}
	if timedOut {
		return meta, nil
	}
	iterations := 0
	maxLoops := 200
	for meta.Status == "playing" {
		currentSide := session.State.Turn()
		role := session.State.WhiteSide
		if currentSide == "black" {
			role = session.State.BlackSide
		}
		if role == "player" {
			break
		}
		if iterations > maxLoops {
			break
		}
		movetime := 0
		depthVal := 0
		thinkBudget := 600
		if session.State.Mode == "time" {
			movetime = session.State.MoveTimeMS
			if movetime > 0 {
				thinkBudget = movetime
			}
		} else {
			depthVal = session.State.Depth
		}
		if role == "stockfish" && session.State.Adaptive && session.State.LastEvalCP != nil {
			delta := clampEval(*session.State.LastEvalCP)
			if session.State.Mode == "time" {
				factor := 1.0 - 0.35*(float64(delta)/800.0)
				if delta < 0 {
					factor = 1.0 + 0.35*(float64(-delta)/800.0)
				}
				newTime := int(float64(session.State.MoveTimeMS) * factor)
				if newTime < 150 {
					newTime = 150
				}
				if newTime > session.State.MoveTimeMS*2 {
					newTime = session.State.MoveTimeMS * 2
				}
				movetime = newTime
			} else {
				factor := 1.0 - 0.3*(float64(delta)/800.0)
				if delta < 0 {
					factor = 1.0 + 0.3*(float64(-delta)/800.0)
				}
				newDepth := int(float64(session.State.Depth) * factor)
				if newDepth < 2 {
					newDepth = 2
				}
				if newDepth > session.State.Depth*2 {
					newDepth = session.State.Depth * 2
				}
				depthVal = newDepth
			}
		}
		if session.State.Mode == "time" && movetime > 0 {
			thinkBudget = movetime
		}
		engine := a.engineForSide(role)
		move, score, err := engine.BestMove(session.State.Moves, movetime, depthVal, session.State.BaseFEN)
		if err != nil {
			return meta, err
		}
		if move == "0000" {
			break
		}
		a.spendClockLocked(&session.State, currentSide, thinkBudget)
		session.State.Moves = append(session.State.Moves, move)
		a.applyIncrementLocked(&session.State, currentSide)
		now = now.Add(time.Duration(thinkBudget) * time.Millisecond)
		session.State.LastMoveAt = now
		if engine == a.analysisEngine {
			session.State.LastEvalCP = score
		}
		meta, timedOut, err = a.computeStatusLocked(session, now)
		if err != nil {
			return meta, err
		}
		if timedOut {
			break
		}
		if meta.Status != "playing" {
			break
		}
		iterations++
	}
	return meta, nil
}

func (a *App) tickClockLocked(st *game.State, now time.Time) {
	if st.LastMoveAt.IsZero() {
		st.LastMoveAt = now
		return
	}
	elapsed := int(now.Sub(st.LastMoveAt).Milliseconds())
	if elapsed <= 0 {
		return
	}
	a.applyElapsedLocked(st, st.Turn(), now)
}

func (a *App) applyElapsedLocked(st *game.State, turn string, now time.Time) {
	elapsed := int(now.Sub(st.LastMoveAt).Milliseconds())
	if elapsed < 0 {
		elapsed = 0
	}
	if turn == "white" {
		st.WhiteTimeMS -= elapsed
		if st.WhiteTimeMS < 0 {
			st.WhiteTimeMS = 0
		}
	} else {
		st.BlackTimeMS -= elapsed
		if st.BlackTimeMS < 0 {
			st.BlackTimeMS = 0
		}
	}
	st.LastMoveAt = now
}

func (a *App) applyIncrementLocked(st *game.State, turn string) {
	if st.TimeIncrementSec <= 0 {
		return
	}
	inc := st.TimeIncrementSec * 1000
	if turn == "white" {
		st.WhiteTimeMS += inc
	} else {
		st.BlackTimeMS += inc
	}
}

func (a *App) spendClockLocked(st *game.State, turn string, ms int) {
	if ms <= 0 {
		return
	}
	if turn == "white" {
		st.WhiteTimeMS -= ms
		if st.WhiteTimeMS < 0 {
			st.WhiteTimeMS = 0
		}
	} else {
		st.BlackTimeMS -= ms
		if st.BlackTimeMS < 0 {
			st.BlackTimeMS = 0
		}
	}
}

func (a *App) clockTimeoutWinner(st *game.State) (bool, string) {
	if st.WhiteTimeMS > 0 && st.BlackTimeMS > 0 {
		return false, ""
	}
	if st.WhiteTimeMS <= 0 && st.BlackTimeMS <= 0 {
		if st.Turn() == "white" {
			return true, "black"
		}
		return true, "white"
	}
	if st.WhiteTimeMS <= 0 {
		return true, "black"
	}
	return true, "white"
}

func (a *App) computeBoardStatusLocked(st *game.State) (game.StatusMeta, error) {
	legal, err := a.gameEngine.LegalMoves(st.Moves, st.BaseFEN)
	if err != nil {
		return game.StatusMeta{}, err
	}
	inCheck, err := a.gameEngine.InCheck(st.Moves, st.BaseFEN)
	if err != nil {
		return game.StatusMeta{}, err
	}
	side := "white"
	if game.ExtractTurn(st.BaseFEN) == "b" {
		side = "black"
	}
	if len(st.Moves)%2 == 1 {
		if side == "white" {
			side = "black"
		} else {
			side = "white"
		}
	}
	status := "playing"
	var winner *string
	if len(legal) == 0 {
		if inCheck {
			status = "checkmate"
			w := "black"
			if side == "black" {
				w = "white"
			}
			winner = &w
		} else {
			status = "stalemate"
		}
	}
	return game.StatusMeta{
		Legal:   legal,
		InCheck: inCheck,
		Status:  status,
		Winner:  winner,
	}, nil
}

func (a *App) computeStatusLocked(session *GameSession, now time.Time) (game.StatusMeta, bool, error) {
	a.tickClockLocked(&session.State, now)
	if session.State.TimeBaseSec > 0 {
		if timeout, winner := a.clockTimeoutWinner(&session.State); timeout {
			return game.StatusMeta{
				Legal:   []string{},
				InCheck: false,
				Status:  "timeout",
				Winner:  &winner,
			}, true, nil
		}
	}
	boardMeta, err := a.computeBoardStatusLocked(&session.State)
	if err != nil {
		return boardMeta, false, err
	}
	return boardMeta, false, nil
}

func (a *App) engineForSide(role string) *engine.Process {
	if role == "stockfish" {
		return a.analysisEngine
	}
	return a.gameEngine
}

func respondJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func defaultString(val, fallback string) string {
	if strings.TrimSpace(val) == "" {
		return fallback
	}
	return val
}

// tokenFromRequest extracts a user token from the request payload, query, or headers.
func tokenFromRequest(r *http.Request, bodyToken string) string {
	if tok := strings.TrimSpace(bodyToken); tok != "" {
		return tok
	}
	if r == nil {
		return ""
	}
	if tok := strings.TrimSpace(r.URL.Query().Get("token")); tok != "" {
		return tok
	}
	if tok := strings.TrimSpace(r.Header.Get("X-Token")); tok != "" {
		return tok
	}
	auth := strings.TrimSpace(r.Header.Get("Authorization"))
	if strings.HasPrefix(strings.ToLower(auth), "bearer ") {
		return strings.TrimSpace(auth[7:])
	}
	return ""
}

func contains(list []string, needle string) bool {
	for _, v := range list {
		if v == needle {
			return true
		}
	}
	return false
}

func clampEval(v int) int {
	if v > 800 {
		return 800
	}
	if v < -800 {
		return -800
	}
	return v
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
