package game

import (
	"strings"
	"time"
)

type State struct {
	Moves            []string
	PlayerColor      string
	MoveTimeMS       int
	Depth            int
	Mode             string
	Adaptive         bool
	LastEvalCP       *int
	BaseFEN          string
	BaseTurn         string
	WhiteSide        string
	BlackSide        string
	TimeBaseSec      int
	TimeIncrementSec int
	WhiteTimeMS      int
	BlackTimeMS      int
	LastMoveAt       time.Time
	WhiteOwnerToken  string
	BlackOwnerToken  string
}

func (g *State) Reset(playerColor string, moveTimeMS, depth int, mode string, adaptive bool, baseFEN, whiteSide, blackSide string, timeBaseSec, timeIncrementSec int) {
	g.Moves = []string{}
	g.PlayerColor = playerColor
	g.MoveTimeMS = moveTimeMS
	g.Depth = depth
	g.Mode = mode
	g.Adaptive = adaptive
	g.LastEvalCP = nil
	g.BaseFEN = strings.TrimSpace(baseFEN)
	if g.BaseFEN == "" {
		g.BaseFEN = "startpos"
	}
	g.BaseTurn = ExtractTurn(g.BaseFEN)
	g.WhiteSide = whiteSide
	g.BlackSide = blackSide
	if timeBaseSec < 30 {
		timeBaseSec = 30
	}
	if timeIncrementSec < 0 {
		timeIncrementSec = 0
	}
	g.TimeBaseSec = timeBaseSec
	g.TimeIncrementSec = timeIncrementSec
	g.WhiteTimeMS = timeBaseSec * 1000
	g.BlackTimeMS = timeBaseSec * 1000
	g.LastMoveAt = time.Now()
	g.WhiteOwnerToken = ""
	g.BlackOwnerToken = ""
}

func (g *State) Turn() string {
	startWhite := g.BaseTurn != "b"
	if len(g.Moves)%2 == 0 {
		if startWhite {
			return "white"
		}
		return "black"
	}
	if startWhite {
		return "black"
	}
	return "white"
}

func ExtractTurn(fen string) string {
	parts := strings.Fields(fen)
	if len(parts) >= 2 && (parts[1] == "w" || parts[1] == "b") {
		return parts[1]
	}
	return "w"
}

type StatusMeta struct {
	Legal   []string `json:"legal"`
	InCheck bool     `json:"in_check"`
	Status  string   `json:"status"`
	Winner  *string  `json:"winner"`
}
