package engine

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
)

// Process wraps a UCI engine (Stockfish) process.
type Process struct {
	cmd    *exec.Cmd
	stdin  io.WriteCloser
	reader *bufio.Reader
	mu     sync.Mutex
}

func NewProcess(path string) (*Process, error) {
	if _, err := os.Stat(path); err != nil {
		return nil, fmt.Errorf("engine binary not found at %s: %w", path, err)
	}
	cmd := exec.Command(path)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, fmt.Errorf("stdin pipe: %w", err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, fmt.Errorf("stdout pipe: %w", err)
	}
	cmd.Stderr = os.Stderr
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("start engine: %w", err)
	}
	ep := &Process{
		cmd:    cmd,
		stdin:  stdin,
		reader: bufio.NewReader(stdout),
	}
	if err := ep.initUCI(); err != nil {
		return nil, err
	}
	return ep, nil
}

func (e *Process) send(cmd string) error {
	if e.stdin == nil {
		return errors.New("engine stdin is nil")
	}
	_, err := io.WriteString(e.stdin, cmd+"\n")
	return err
}

func (e *Process) readLine() (string, error) {
	if e.reader == nil {
		return "", errors.New("engine reader is nil")
	}
	line, err := e.reader.ReadString('\n')
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(line), nil
}

func (e *Process) waitFor(prefix string) (string, error) {
	for {
		line, err := e.readLine()
		if err != nil {
			return "", err
		}
		if strings.HasPrefix(line, prefix) {
			return line, nil
		}
	}
}

func (e *Process) initUCI() error {
	e.mu.Lock()
	defer e.mu.Unlock()
	if err := e.send("uci"); err != nil {
		return err
	}
	if _, err := e.waitFor("uciok"); err != nil {
		return err
	}
	if err := e.send("isready"); err != nil {
		return err
	}
	_, err := e.waitFor("readyok")
	return err
}

func (e *Process) Reset() error {
	e.mu.Lock()
	defer e.mu.Unlock()
	if err := e.send("ucinewgame"); err != nil {
		return err
	}
	if err := e.send("isready"); err != nil {
		return err
	}
	_, err := e.waitFor("readyok")
	return err
}

func (e *Process) setPosition(moves []string, baseFEN string) error {
	base := strings.TrimSpace(baseFEN)
	cmd := "position startpos"
	if base != "" && base != "startpos" {
		cmd = "position fen " + base
	}
	if len(moves) > 0 {
		cmd += " moves " + strings.Join(moves, " ")
	}
	return e.send(cmd)
}

// boardInfo parses Stockfish debug output (command `d`) to extract FEN, legal moves and check status.
func (e *Process) boardInfo(moves []string, baseFEN string) (string, []string, bool, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if err := e.setPosition(moves, baseFEN); err != nil {
		return "", nil, false, err
	}
	if err := e.send("d"); err != nil {
		return "", nil, false, err
	}
	// Use a cheap perft to fetch legal moves.
	if err := e.send("go perft 1"); err != nil {
		return "", nil, false, err
	}
	fen := ""
	legal := []string{}
	inCheck := false
	for {
		line, err := e.readLine()
		if err != nil {
			return fen, legal, inCheck, err
		}
		l := strings.TrimSpace(line)
		if strings.HasPrefix(l, "Nodes searched") {
			return fen, legal, inCheck, nil
		}
		switch {
		case strings.HasPrefix(l, "Fen:"):
			fen = strings.TrimSpace(strings.TrimPrefix(l, "Fen:"))
		case strings.HasPrefix(l, "Legal moves:"):
			parts := strings.Fields(l)
			if len(parts) > 2 {
				legal = parts[2:]
			} else {
				legal = []string{}
			}
		case strings.HasPrefix(l, "Checkers:"):
			val := strings.TrimSpace(strings.TrimPrefix(l, "Checkers:"))
			if val != "" && val != "-" && val != "(none)" {
				inCheck = true
			} else {
				inCheck = false
			}
		case strings.Contains(l, ":"):
			parts := strings.SplitN(l, ":", 2)
			mv := strings.TrimSpace(parts[0])
			if len(mv) >= 4 && len(parts) == 2 {
				legal = append(legal, mv)
			}
		}
	}
}

// LegalMoves returns legal UCI moves using Stockfish debug output.
func (e *Process) LegalMoves(moves []string, baseFEN string) ([]string, error) {
	_, legal, _, err := e.boardInfo(moves, baseFEN)
	return legal, err
}

// FEN returns the current FEN using Stockfish debug output.
func (e *Process) FEN(moves []string, baseFEN string) (string, error) {
	fen, _, _, err := e.boardInfo(moves, baseFEN)
	return fen, err
}

// InCheck reports if the side to move is in check.
func (e *Process) InCheck(moves []string, baseFEN string) (bool, error) {
	_, _, inCheck, err := e.boardInfo(moves, baseFEN)
	return inCheck, err
}

func (e *Process) BestMove(moves []string, moveTimeMS, depth int, baseFEN string) (string, *int, error) {
	var lastScore *int
	e.mu.Lock()
	defer e.mu.Unlock()
	if err := e.setPosition(moves, baseFEN); err != nil {
		return "", nil, err
	}
	if depth > 0 {
		if err := e.send(fmt.Sprintf("go depth %d", depth)); err != nil {
			return "", nil, err
		}
	} else {
		mt := moveTimeMS
		if mt < 100 {
			mt = 100
		}
		if err := e.send(fmt.Sprintf("go movetime %d", mt)); err != nil {
			return "", nil, err
		}
	}
	for {
		line, err := e.readLine()
		if err != nil {
			return "", nil, err
		}
		if strings.HasPrefix(line, "info") && strings.Contains(line, "score") {
			parts := strings.Fields(line)
			for i, p := range parts {
				if p == "score" {
					if cp, mate := parseScore(parts, i); cp != nil {
						lastScore = cp
					} else if mate != nil {
						m := *mate
						score := 100000
						if m < 0 {
							score = -100000
						}
						lastScore = &score
					}
				}
			}
		}
		if strings.HasPrefix(line, "bestmove") {
			parts := strings.Fields(line)
			if len(parts) >= 2 {
				return parts[1], lastScore, nil
			}
			return "", lastScore, errors.New("unexpected bestmove response")
		}
	}
}

type AnalyzeLine struct {
	Score    *int     `json:"score,omitempty"`
	Mate     *int     `json:"mate,omitempty"`
	PV       []string `json:"pv,omitempty"`
	Depth    *int     `json:"depth,omitempty"`
	SelDepth *int     `json:"seldepth,omitempty"`
	Nodes    *int     `json:"nodes,omitempty"`
	NPS      *int     `json:"nps,omitempty"`
	Index    int      `json:"index"`
}

type AnalyzeResult struct {
	BestMove  string        `json:"bestmove"`
	Score     *int          `json:"score,omitempty"`
	Mate      *int          `json:"mate,omitempty"`
	PV        []string      `json:"pv,omitempty"`
	Depth     *int          `json:"depth,omitempty"`
	SelDepth  *int          `json:"seldepth,omitempty"`
	Nodes     *int          `json:"nodes,omitempty"`
	NPS       *int          `json:"nps,omitempty"`
	Lines     []AnalyzeLine `json:"lines,omitempty"`
	BaseFEN   string        `json:"base_fen,omitempty"`
}

func (e *Process) Analyze(moves []string, moveTimeMS, depth int, baseFEN string, multipv int) (*AnalyzeResult, error) {
	best := "0000"
	lines := make(map[int]AnalyzeLine)
	e.mu.Lock()
	defer e.mu.Unlock()
	if err := e.setPosition(moves, baseFEN); err != nil {
		return nil, err
	}
	if multipv > 1 {
		if err := e.send(fmt.Sprintf("setoption name MultiPV value %d", multipv)); err != nil {
			return nil, err
		}
	}
	if depth > 0 {
		if err := e.send(fmt.Sprintf("go depth %d", depth)); err != nil {
			return nil, err
		}
	} else {
		mt := moveTimeMS
		if mt < 150 {
			mt = 150
		}
		if err := e.send(fmt.Sprintf("go movetime %d", mt)); err != nil {
			return nil, err
		}
	}
	for {
		line, err := e.readLine()
		if err != nil {
			return nil, err
		}
		if strings.HasPrefix(line, "info") && strings.Contains(line, "score") {
			parts := strings.Fields(line)
			mpv := 1
			for i, p := range parts {
				if p == "multipv" && i+1 < len(parts) {
					if v, err := strconv.Atoi(parts[i+1]); err == nil {
						mpv = v
					}
				}
			}
			entry := lines[mpv]
			entry.Index = mpv
			for i, p := range parts {
				switch p {
				case "score":
					if cp, mate := parseScore(parts, i); cp != nil {
						entry.Score = cp
						entry.Mate = nil
					} else if mate != nil {
						entry.Mate = mate
					}
				case "pv":
					if i+1 < len(parts) {
						entry.PV = append([]string{}, parts[i+1:]...)
					}
				case "depth":
					if i+1 < len(parts) {
						if v, err := strconv.Atoi(parts[i+1]); err == nil {
							entry.Depth = &v
						}
					}
				case "seldepth":
					if i+1 < len(parts) {
						if v, err := strconv.Atoi(parts[i+1]); err == nil {
							entry.SelDepth = &v
						}
					}
				case "nodes":
					if i+1 < len(parts) {
						if v, err := strconv.Atoi(parts[i+1]); err == nil {
							entry.Nodes = &v
						}
					}
				case "nps":
					if i+1 < len(parts) {
						if v, err := strconv.Atoi(parts[i+1]); err == nil {
							entry.NPS = &v
						}
					}
				}
			}
			lines[mpv] = entry
		}
		if strings.HasPrefix(line, "bestmove") {
			parts := strings.Fields(line)
			if len(parts) >= 2 {
				best = parts[1]
			}
			break
		}
	}
	if multipv > 1 {
		_ = e.send("setoption name MultiPV value 1")
	}
	ordered := make([]AnalyzeLine, 0, len(lines))
	for i := 1; i <= multipv; i++ {
		if line, ok := lines[i]; ok {
			ordered = append(ordered, line)
		}
	}
	if len(ordered) == 0 {
		for _, v := range lines {
			ordered = append(ordered, v)
		}
	}
	var result AnalyzeResult
	result.BestMove = best
	result.Lines = ordered
	if len(ordered) > 0 {
		first := ordered[0]
		result.Score = first.Score
		result.Mate = first.Mate
		result.PV = first.PV
		result.Depth = first.Depth
		result.SelDepth = first.SelDepth
		result.Nodes = first.Nodes
		result.NPS = first.NPS
	}
	return &result, nil
}

func parseScore(parts []string, idx int) (*int, *int) {
	if idx+2 >= len(parts) {
		return nil, nil
	}
	switch parts[idx+1] {
	case "cp":
		if v, err := strconv.Atoi(parts[idx+2]); err == nil {
			return &v, nil
		}
	case "mate":
		if v, err := strconv.Atoi(parts[idx+2]); err == nil {
			return nil, &v
		}
	}
	return nil, nil
}
