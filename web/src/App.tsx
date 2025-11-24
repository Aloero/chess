import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";
import { analyse, engineMove, fetchState, GameMode, GameState, newGame, sendMove, StockfishLimit, AnalyzeResult } from "./api";
import { Board } from "./board";
import { buildLegalMap, findKingSquare, parseFEN, pieceColor, uciToSquares, legalMovesForColor } from "./chess";

type Status = "idle" | "loading" | "ready" | "error";

const defaultLimit: StockfishLimit = { mode: "time", value: 1200 };

export default function App() {
  const [gameId, setGameId] = useState("local");
  const [game, setGame] = useState<GameState | null>(null);
  const [prevFen, setPrevFen] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [orientation, setOrientation] = useState<"white" | "black">("white");
  const [status, setStatus] = useState<Status>("loading");
  const [analysis, setAnalysis] = useState<AnalyzeResult | null>(null);
  const [lineCount, setLineCount] = useState(3);
  const [autoEngines, setAutoEngines] = useState(false);
  const [engineBusy, setEngineBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [premoveQueue, setPremoveQueue] = useState<string[]>([]);
  const [lastMoveVia, setLastMoveVia] = useState<"click" | "drag" | "premove" | null>(null);
  const [options, setOptions] = useState({
    mode: "HUMAN_VS_STOCKFISH" as GameMode,
    humanColor: "white" as "white" | "black",
    limitMode: defaultLimit.mode,
    value: defaultLimit.value,
    baseFen: "startpos",
  });
  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastPlayedMoveRef = useRef<string | null>(null);
  const [showGameOver, setShowGameOver] = useState(false);

  useEffect(() => {
    void loadState();
  }, []);

  useEffect(() => {
    if (!autoEngines || engineBusy || !game) return;
    if (game.mode !== "STOCKFISH_VS_STOCKFISH" || game.status !== "playing") return;
    setEngineBusy(true);
    void engineMove(game.id)
      .then(handleGameUpdate)
      .catch((err) => setMessage(err.message || "Engine move failed"))
      .finally(() => setEngineBusy(false));
  }, [autoEngines, engineBusy, game]);

  const legalMap = useMemo(() => buildLegalMap(game?.legal_moves || []), [game?.legal_moves]);
  const board = useMemo(() => parseFEN(game?.fen || "startpos"), [game?.fen]);
  const lastMove = useMemo(() => (game?.moves.length ? game.moves[game.moves.length - 1] : null), [game?.moves]);
  const checkSquare = useMemo(() => (game?.in_check ? findKingSquare(board, game.turn) : null), [board, game?.in_check, game?.turn]);
  const humanColor = useMemo<"white" | "black" | null>(() => {
    if (!game) return null;
    if (game.white === "HUMAN") return "white";
    if (game.black === "HUMAN") return "black";
    return null;
  }, [game?.white, game?.black]);

  const currentRole = useMemo(() => {
    if (!game) return null;
    return game.turn === "white" ? game.white : game.black;
  }, [game?.turn, game?.white, game?.black]);

  const currentLimit = useMemo<StockfishLimit>(() => {
    if (game) return game.stockfish;
    return { mode: options.limitMode, value: options.value };
  }, [game?.stockfish, options.limitMode, options.value]);

  const moveList = useMemo(() => {
    if (!game) return [];
    const pairs: string[][] = [];
    for (let i = 0; i < game.moves.length; i += 2) {
      pairs.push([game.moves[i], game.moves[i + 1]]);
    }
    return pairs;
  }, [game?.moves]);

  const ensureAudio = useCallback(() => {
    if (!audioCtxRef.current) {
      audioCtxRef.current = new AudioContext();
    }
    if (audioCtxRef.current.state === "suspended") {
      void audioCtxRef.current.resume();
    }
    return audioCtxRef.current;
  }, []);

  const playMoveSound = useCallback(() => {
    const ctx = ensureAudio();
    if (!ctx) return;
    const t = ctx.currentTime;

    // soft wooden tap: filtered noise + short sine
    const noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.08, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.04)) * 0.25;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuf;
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.4, t);
    noiseGain.gain.exponentialRampToValueAtTime(0.01, t + 0.08);
    noise.connect(noiseGain).connect(ctx.destination);
    noise.start(t);

    const click = ctx.createOscillator();
    const clickGain = ctx.createGain();
    click.type = "sine";
    click.frequency.setValueAtTime(130, t);
    click.frequency.exponentialRampToValueAtTime(90, t + 0.12);
    clickGain.gain.setValueAtTime(0.35, t);
    clickGain.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    click.connect(clickGain).connect(ctx.destination);
    click.start(t);
    click.stop(t + 0.14);
  }, [ensureAudio]);

  useEffect(() => {
    const unlock = () => {
      ensureAudio();
      window.removeEventListener("pointerdown", unlock);
    };
    window.addEventListener("pointerdown", unlock);
    return () => window.removeEventListener("pointerdown", unlock);
  }, [ensureAudio]);

  useEffect(() => {
    const last = game?.moves?.length ? game.moves[game.moves.length - 1] : null;
    if (!last) {
      lastPlayedMoveRef.current = null;
      return;
    }
    const sig = `${game?.id || "local"}:${game.moves.length}:${last}`;
    if (sig !== lastPlayedMoveRef.current) {
      lastPlayedMoveRef.current = sig;
      playMoveSound();
    }
  }, [game?.id, game?.moves, playMoveSound]);

  useEffect(() => {
    if (!game) return;
    if (game.status && game.status !== "playing") {
      setShowGameOver(true);
    } else {
      setShowGameOver(false);
    }
  }, [game?.status]);

  async function loadState() {
    setStatus("loading");
    try {
      const data = await fetchState(gameId);
      handleGameUpdate(data);
      setStatus("ready");
    } catch (err: any) {
      setStatus("error");
      setMessage(err?.message || "Failed to load state");
    }
  }

  async function startNewGame() {
    setStatus("loading");
    try {
      const payload = await newGame({
        id: gameId,
        mode: options.mode,
        human_color: options.humanColor,
        base_fen: options.baseFen,
        stockfish: { mode: options.limitMode, value: options.value },
      });
      setSelected(null);
      setAnalysis(null);
      handleGameUpdate(payload);
      setOrientation(options.mode === "HUMAN_VS_STOCKFISH" ? options.humanColor : "white");
      setAutoEngines(options.mode === "STOCKFISH_VS_STOCKFISH");
      setStatus("ready");
    } catch (err: any) {
      setStatus("error");
      setMessage(err?.message || "Unable to start a new game");
    }
  }

  function handleGameUpdate(data: GameState) {
    setPrevFen(game?.fen || null);
    setGame(data);
    setAnalysis(data.last_analysis || null);
    setSelected(null);
    setMessage(null);
    setPremove(null);
    setLastMoveVia(null);
    setAutoEngines(data.mode === "STOCKFISH_VS_STOCKFISH");
    if (data.white === "HUMAN") {
      setOrientation("white");
    } else if (data.black === "HUMAN") {
      setOrientation("black");
    }
    if (data.status && data.status !== "playing") {
      setShowGameOver(true);
    }
  }

  async function submitMove(move: string) {
    if (!game) return;
    setStatus("loading");
    try {
      const updated = await sendMove(game.id, move);
      handleGameUpdate(updated);
      setStatus("ready");
    } catch (err: any) {
      setStatus("error");
      setMessage(err?.message || "Move failed");
      void loadState();
    }
  }

  const applyLocalMove = (move: string) => {
    setGame((prev) => {
      if (!prev) return prev;
      try {
        const chess = new Chess(prev.fen === "startpos" ? undefined : prev.fen);
        const promo = move.length > 4 ? move.slice(4) : undefined;
        const made = chess.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: promo });
        if (!made) return prev;
        const nextTurn = chess.turn() === "w" ? "white" : "black";
        const nextLegal = chess
          .moves({ verbose: true })
          .filter((m) => m.color === (nextTurn === "white" ? "w" : "b"))
          .map((m) => `${m.from}${m.to}${m.promotion || ""}`);
        return {
          ...prev,
          fen: chess.fen(),
          moves: [...prev.moves, move],
          turn: nextTurn,
          in_check: chess.in_check(),
          legal_moves: nextLegal,
          last_analysis: null,
        };
      } catch {
        return prev;
      }
    });
  };

  async function runEngineMove() {
    if (!game) return;
    setEngineBusy(true);
    try {
      const updated = await engineMove(game.id);
      handleGameUpdate(updated);
    } catch (err: any) {
      setMessage(err?.message || "Engine move failed");
    } finally {
      setEngineBusy(false);
    }
  }

  async function runAnalysis() {
    if (!game) return;
    setStatus("loading");
    try {
      const res = await analyse({
        id: game.id,
        stockfish: currentLimit,
        multipv: lineCount,
      });
      setAnalysis(res);
      setStatus("ready");
    } catch (err: any) {
      setStatus("error");
      setMessage(err?.message || "Analysis failed");
    }
  }

  function controllable(square: string, piece?: string) {
    if (!game || !piece) return false;
    const color = pieceColor(piece);
    if (!color) return false;
    if (game.status !== "playing") return false;
    const humanSide = game.white === "HUMAN" ? "white" : game.black === "HUMAN" ? "black" : null;
    if (!humanSide) return false;
    return color === humanSide;
  }

  function handleMoveIntent(from: string, to: string, meta?: { via?: "click" | "drag" }) {
    if (!game || currentRole !== "HUMAN" || game.status !== "playing") {
      setSelected(null);
      return;
    }
    const target = `${from}${to}`;
    const candidates = (legalMap[from] || []).filter((m) => m.startsWith(target));
    const isOurTurn = humanColor != null && game.turn === humanColor;

    if (isOurTurn && candidates.length > 0) {
      const move = candidates[0];
      setSelected(null);
      setPremove(null);
      setLastMoveVia(meta?.via || "click");
      applyLocalMove(move);
      void submitMove(move);
      return;
    }

    // Premove when not our turn
    if (!isOurTurn && humanColor && pieceColor(board[from]) === humanColor) {
      const futureMoves = legalMovesForColor(game.fen, humanColor);
      const premoveCandidate = futureMoves.find((m) => m.startsWith(target));
      if (premoveCandidate) {
        setPremove(premoveCandidate);
        setMessage(null);
      } else {
        setMessage("Предход невозможен для этого хода");
        setPremove(null);
      }
    }
    setSelected(null);
  }

  function handleSelectSquare(sq: string, piece?: string) {
    if (selected && selected !== sq) {
      if (controllable(sq, piece)) {
        setSelected(sq);
        return;
      }
      handleMoveIntent(selected, sq);
      return;
    }
    if (!controllable(sq, piece)) {
      setSelected(null);
      return;
    }
    setSelected((prev) => (prev === sq ? null : sq));
  }

  // auto-play premove when ход переходит к человеку
  useEffect(() => {
    if (!game || !premove) return;
    if (game.status !== "playing") return;
    if (!humanColor || game.turn !== humanColor) return;
    const move = uciToSquares(premove);
    if (!move) {
      setPremove(null);
      return;
    }
    const candidates = (legalMap[move.from] || []).filter((m) => m.startsWith(`${move.from}${move.to}`));
    if (candidates.length > 0) {
      const next = candidates[0];
      setPremove(null);
      setLastMoveVia("premove");
      applyLocalMove(next);
      void submitMove(next);
    } else {
      setPremove(null);
    }
  }, [game?.turn, game?.fen, game?.status, premove, legalMap, humanColor]);

  const infoEval = useMemo(() => {
    const src = analysis || game?.last_analysis;
    if (!src) return null;
    return src.mate != null ? `#${src.mate}` : src.score != null ? (src.score / 100).toFixed(2) : null;
  }, [analysis, game?.last_analysis]);

  const lines = useMemo(() => analysis?.lines || game?.last_analysis?.lines || [], [analysis?.lines, game?.last_analysis?.lines]);
  const gameOverTitle = useMemo(() => {
    if (!game || game.status === "playing") return null;
    if (game.winner) {
      return game.winner === "white" ? "Победа белых" : "Победа чёрных";
    }
    return "Ничья";
  }, [game]);

  return (
    <div className="page-shell p-4 md:p-6 space-y-4">
      <header className="panel p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="logo-tile">♟</div>
          <div>
            <div className="text-xs uppercase tracking-wide text-slate-400">Minimal Chess</div>
            <div className="text-lg font-semibold">Stockfish playground</div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`tag ${status === "error" ? "tag-error" : ""}`}>{status}</span>
          <button className="pill ghost" onClick={() => setOrientation(orientation === "white" ? "black" : "white")}>
            Flip board
          </button>
          <button className="pill ghost" onClick={() => loadState()}>
            Refresh
          </button>
        </div>
      </header>

      <section className="grid gap-4 lg:grid-cols-[minmax(620px,1.6fr)_minmax(320px,0.9fr)] items-start">
        <div className="panel p-4 lg:p-6 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm text-slate-400">Turn</div>
              <div className="text-lg font-semibold">
                {game ? (game.turn === "white" ? "White" : "Black") : "—"} · {currentRole === "HUMAN" ? "You" : "Engine"}
              </div>
              <div className="text-xs text-slate-500">
                Mode: {game?.mode || options.mode} · Limit: {currentLimit.mode === "time" ? `${currentLimit.value} ms` : `depth ${currentLimit.value}`}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button className="pill bg-panel-raise" onClick={startNewGame} disabled={status === "loading"}>
                New game
              </button>
              <button className="pill ghost" onClick={() => runAnalysis()} disabled={status === "loading" || !game}>
                Analyse {lineCount} PV
              </button>
              <button
                className="pill ghost"
                onClick={() => runEngineMove()}
                disabled={!game || currentRole !== "ENGINE" || engineBusy || game.status !== "playing"}
              >
                Engine move
              </button>
              {game?.mode === "STOCKFISH_VS_STOCKFISH" && (
                <button className="pill ghost" onClick={() => setAutoEngines((v) => !v)}>
                  {autoEngines ? "Stop auto" : "Auto play"}
                </button>
              )}
            </div>
          </div>

          <div className="board-frame">
            {game ? (
              <Board
                fen={game.fen}
                prevFen={prevFen || undefined}
                legalMap={legalMap}
                orientation={orientation}
                selected={selected}
                lastMove={lastMove}
                animateLastMove={lastMoveVia !== "drag"}
                premoves={premove ? [premove] : []}
                premoveMarkers={premove ? [uciToSquares(premove)!] : []}
                hintMove={null}
                checkSquare={checkSquare || undefined}
                controllable={controllable}
                onSelectSquare={handleSelectSquare}
                onMove={handleMoveIntent}
              />
            ) : (
              <div className="h-[440px] flex items-center justify-center text-slate-500">Loading board…</div>
            )}
            {gameOverTitle && showGameOver && (
              <div
                className="gameover-overlay"
                role="dialog"
                aria-live="polite"
                onClick={() => setShowGameOver(false)}
              >
                <div className="gameover-card" onClick={(e) => e.stopPropagation()}>
                  <button className="close-btn" aria-label="Закрыть" onClick={() => setShowGameOver(false)}>
                    ×
                  </button>
                  <div className="text-xs uppercase tracking-wide text-slate-400">Game over</div>
                  <div className="text-xl font-semibold">{gameOverTitle}</div>
                </div>
              </div>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="mini-card">
              <div className="text-xs text-slate-400 uppercase tracking-wide">Status</div>
              <div className="text-sm text-slate-200">
                {game?.status || "—"} {game?.winner ? `· Winner ${game.winner}` : ""}
              </div>
              <div className="text-xs text-slate-500">Last move: {lastMove || "—"}</div>
            </div>
            <div className="mini-card">
              <div className="text-xs text-slate-400 uppercase tracking-wide">Evaluation</div>
              <div className="text-sm text-slate-200">{infoEval || "—"}</div>
              <div className="text-xs text-slate-500">PV lines: {lines.length || 0}</div>
            </div>
          </div>
        </div>

        <div className="grid gap-3">
          <div className="panel p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm text-slate-400">Game setup</div>
                <div className="text-lg font-semibold">New session</div>
              </div>
              <span className="tag">{gameId}</span>
            </div>
            <label className="text-sm text-slate-300 flex flex-col gap-1">
              Game ID
              <input className="pill bg-transparent" value={gameId} onChange={(e) => setGameId(e.target.value)} />
            </label>
            <label className="text-sm text-slate-300 flex flex-col gap-1">
              Mode
              <select
                className="pill bg-transparent"
                value={options.mode}
                onChange={(e) => setOptions((prev) => ({ ...prev, mode: e.target.value as GameMode }))}
              >
                <option value="HUMAN_VS_STOCKFISH">Human vs Stockfish</option>
                <option value="STOCKFISH_VS_STOCKFISH">Stockfish vs Stockfish</option>
              </select>
            </label>
            {options.mode === "HUMAN_VS_STOCKFISH" && (
              <label className="text-sm text-slate-300 flex flex-col gap-1">
                Play as
                <select
                  className="pill bg-transparent"
                  value={options.humanColor}
                  onChange={(e) => setOptions((prev) => ({ ...prev, humanColor: e.target.value as "white" | "black" }))}
                >
                  <option value="white">White</option>
                  <option value="black">Black</option>
                </select>
              </label>
            )}
            <div className="grid grid-cols-2 gap-2">
              <label className="text-sm text-slate-300 flex flex-col gap-1">
                Stockfish limit
                <select
                  className="pill bg-transparent"
                  value={options.limitMode}
                  onChange={(e) => setOptions((prev) => ({ ...prev, limitMode: e.target.value as "time" | "depth" }))}
                >
                  <option value="time">Time per move</option>
                  <option value="depth">Depth</option>
                </select>
              </label>
              <label className="text-sm text-slate-300 flex flex-col gap-1">
                {options.limitMode === "time" ? "Move time (ms)" : "Depth"}
                <input
                  className="pill bg-transparent"
                  type="number"
                  value={options.value}
                  min={options.limitMode === "time" ? 100 : 1}
                  onChange={(e) => setOptions((prev) => ({ ...prev, value: Number(e.target.value) }))}
                />
              </label>
            </div>
            <label className="text-sm text-slate-300 flex flex-col gap-1">
              Starting position (FEN or startpos)
              <input
                className="pill bg-transparent"
                value={options.baseFen}
                onChange={(e) => setOptions((prev) => ({ ...prev, baseFen: e.target.value }))}
                placeholder="startpos"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button className="pill primary-button" onClick={startNewGame} disabled={status === "loading"}>
                Start
              </button>
              <button className="pill ghost" onClick={() => setOrientation("white")}>
                White bottom
              </button>
              <button className="pill ghost" onClick={() => setOrientation("black")}>
                Black bottom
              </button>
            </div>
          </div>

          <div className="panel p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm text-slate-400">Moves</div>
                <div className="text-lg font-semibold">History</div>
              </div>
              <div className="tag">Total: {game?.moves.length || 0}</div>
            </div>
            <div className="scroll-area max-h-[320px] overflow-y-auto pr-1">
              <ol className="space-y-1">
                {moveList.map((pair, idx) => (
                  <li key={idx} className="grid grid-cols-[32px_1fr_1fr] items-center gap-2 rounded-lg bg-panel-raise/60 px-3 py-2 text-sm">
                    <span className="text-slate-400 font-semibold text-center">{idx + 1}.</span>
                    <span className="font-mono">{pair[0] || ""}</span>
                    <span className="font-mono">{pair[1] || ""}</span>
                  </li>
                ))}
                {moveList.length === 0 && <li className="text-slate-500 text-sm">No moves yet</li>}
              </ol>
            </div>
          </div>

          <div className="panel p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm text-slate-400">Stockfish insight</div>
                <div className="text-lg font-semibold">Analysis</div>
              </div>
              <div className="flex items-center gap-2">
                <span className="tag">PV: {lineCount}</span>
                <input className="w-28" type="range" min={1} max={5} value={lineCount} onChange={(e) => setLineCount(Number(e.target.value))} />
              </div>
            </div>
            {lines.length > 0 ? (
              <div className="space-y-2">
                {lines.slice(0, 5).map((l, idx) => (
                  <div key={idx} className="p-2 rounded-lg bg-panel-raise/50 border border-panel-border">
                    <div className="text-sm text-slate-300 flex items-center gap-2">
                      <span className="tag">#{l.index || idx + 1}</span>
                      <span className="font-semibold">
                        {l.mate ? `#${l.mate}` : l.score != null ? (l.score / 100).toFixed(2) : "—"}
                      </span>
                      <span className="text-slate-500 text-xs">d{l.depth || analysis?.depth || "?"}</span>
                    </div>
                    <div className="text-slate-400 text-sm mt-1">{(l.pv || []).join(" ")}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-slate-500 text-sm">Run analysis to see PV lines.</p>
            )}
          </div>
        </div>
      </section>

      {message && <div className="toast">{message}</div>}
    </div>
  );
}
