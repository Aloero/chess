package engine

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"

	goprocess "github.com/shirou/gopsutil/v3/process"
)

type Process struct {
	cmd    *exec.Cmd
	stdin  io.WriteCloser
	reader *bufio.Reader
	mu     sync.Mutex
	proc   *goprocess.Process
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
	if p, err := goprocess.NewProcess(int32(cmd.Process.Pid)); err == nil {
		ep.proc = p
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

func (e *Process) LegalMoves(moves []string, baseFEN string) ([]string, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if err := e.setPosition(moves, baseFEN); err != nil {
		return nil, err
	}
	if err := e.send("legal"); err != nil {
		return nil, err
	}
	line, err := e.waitFor("legal")
	if err != nil {
		return nil, err
	}
	parts := strings.Fields(line)
	if len(parts) <= 1 {
		return []string{}, nil
	}
	return parts[1:], nil
}

func (e *Process) FEN(moves []string, baseFEN string) (string, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if err := e.setPosition(moves, baseFEN); err != nil {
		return "", err
	}
	if err := e.send("fen"); err != nil {
		return "", err
	}
	line, err := e.waitFor("fen")
	if err != nil {
		return "", err
	}
	if idx := strings.IndexByte(line, ' '); idx >= 0 && idx+1 < len(line) {
		return line[idx+1:], nil
	}
	return "", errors.New("unexpected fen response: " + line)
}

func (e *Process) InCheck(moves []string, baseFEN string) (bool, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if err := e.setPosition(moves, baseFEN); err != nil {
		return false, err
	}
	if err := e.send("check"); err != nil {
		return false, err
	}
	line, err := e.waitFor("check")
	if err != nil {
		return false, err
	}
	return strings.HasSuffix(line, "1"), nil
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
	BestMove string        `json:"bestmove"`
	Score    *int          `json:"score,omitempty"`
	Mate     *int          `json:"mate,omitempty"`
	PV       []string      `json:"pv,omitempty"`
	Depth    *int          `json:"depth,omitempty"`
	SelDepth *int          `json:"seldepth,omitempty"`
	Nodes    *int          `json:"nodes,omitempty"`
	NPS      *int          `json:"nps,omitempty"`
	Lines    []AnalyzeLine `json:"lines,omitempty"`
	BaseFEN  string        `json:"base_fen,omitempty"`
	EvalHistory []EvalPoint `json:"eval_history,omitempty"`
}

type EvalPoint struct {
	Ply   int  `json:"ply"`
	Score *int `json:"score,omitempty"`
	Mate  *int `json:"mate,omitempty"`
}

func (e *Process) Analyze(moves []string, moveTimeMS, depth int, baseFEN string, multipv int) (*AnalyzeResult, error) {
	best := "0000"
	lines := make(map[int]AnalyzeLine)
	history := make([]EvalPoint, 0, len(moves)+2)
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
						if len(moves) > 0 {
							history = append(history, EvalPoint{Ply: len(moves), Score: cp})
						}
					} else if mate != nil {
						entry.Mate = mate
						if len(moves) > 0 {
							history = append(history, EvalPoint{Ply: len(moves), Mate: mate})
						}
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
	result.EvalHistory = history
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

func (e *Process) CPULoad() *float64 {
	if e.proc == nil {
		return nil
	}
	if pct, err := e.proc.CPUPercentWithContext(context.Background()); err == nil {
		return &pct
	}
	return nil
}

func (e *Process) PID() *int {
	if e == nil || e.cmd == nil || e.cmd.Process == nil {
		return nil
	}
	pid := e.cmd.Process.Pid
	return &pid
}
