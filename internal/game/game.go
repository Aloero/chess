package game

import "strings"

type Mode string

const (
	ModeHumanVsStockfish     Mode = "HUMAN_VS_STOCKFISH"
	ModeStockfishVsStockfish Mode = "STOCKFISH_VS_STOCKFISH"
)

type Player string

const (
	PlayerHuman  Player = "HUMAN"
	PlayerEngine Player = "ENGINE"
)

// Limit describes how Stockfish should think: by fixed movetime or depth.
type Limit struct {
	Mode  string `json:"mode"`  // "time" or "depth"
	Value int    `json:"value"` // milliseconds for time, plies for depth
}

// Turn returns which side moves next given the base FEN and list of moves.
func Turn(baseFEN string, moves []string) string {
	startWhite := ExtractTurn(baseFEN) != "b"
	if len(moves)%2 == 0 {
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

// ExtractTurn pulls the active color from a FEN string.
func ExtractTurn(fen string) string {
	parts := strings.Fields(fen)
	if len(parts) >= 2 && (parts[1] == "w" || parts[1] == "b") {
		return parts[1]
	}
	return "w"
}

// NormalizeLimit applies sane defaults and clamps input.
func NormalizeLimit(l Limit) Limit {
	mode := strings.ToLower(strings.TrimSpace(l.Mode))
	if mode != "depth" {
		mode = "time"
	}
	val := l.Value
	if val <= 0 {
		if mode == "depth" {
			val = 14
		} else {
			val = 1000
		}
	}
	if mode == "time" && val < 100 {
		val = 100
	}
	if mode == "depth" && val < 1 {
		val = 1
	}
	return Limit{Mode: mode, Value: val}
}
