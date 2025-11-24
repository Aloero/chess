import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  acceptChallenge,
  API_BASE,
  analyze,
  fetchState,
  listGames,
  fetchUsers,
  GameState,
  hint,
  issueChallenge,
  newGame,
  Challenge,
  registerUser,
  sendMove,
  undoMove,
  UserProfile,
} from "./api";
import { Board } from "./board";
import { buildLegalMap, findKingSquare, legalMovesForColor, parseFEN, pieceColor, uciToSquares, flipTurn } from "./chess";
import { EvalPoint } from "./types";

function evalToPercent(score?: number | null, mate?: number | null) {
  if (mate != null && mate !== 0) {
    return mate > 0 ? 100 : 0;
  }
  if (score == null) return 50;
  const capped = Math.max(-800, Math.min(800, score));
  return 50 + (capped / 800) * 50;
}

function formatClock(ms?: number | null) {
  if (ms == null) return "—";
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(totalSec / 60);
  const seconds = totalSec % 60;
  const hours = Math.floor(minutes / 60);
  if (hours > 0) {
    const minPart = (minutes % 60).toString().padStart(2, "0");
    return `${hours}:${minPart}:${seconds.toString().padStart(2, "0")}`;
  }
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

type Status = "idle" | "loading" | "error" | "ready";

type PendingPromotion = {
  from: string;
  to: string;
  options: string[];
  premove: boolean;
};

const defaultNewGame = {
  player_color: "white" as const,
  move_time_ms: 2000,
  depth: 5,
  mode: "time" as const,
  adaptive: false,
  time_base_sec: 180,
  time_increment_sec: 2,
  white_side: "player",
  black_side: "stockfish",
};

export default function App() {
  const [status, setStatus] = useState<Status>("loading");
  const [state, setState] = useState<GameState | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [orientation, setOrientation] = useState<"white" | "black">("white");
  const [loadingAction, setLoadingAction] = useState(false);
  const [analysis, setAnalysis] = useState<any>(null);
  const [hintMove, setHintMove] = useState<string | null>(null);
  const [newGameOpts, setNewGameOpts] = useState(defaultNewGame);
  const [premoveQueue, setPremoveQueue] = useState<string[]>([]);
  const [premovePreview, setPremovePreview] = useState<{ from: string; to: string }[]>([]);
  const [evalHistory, setEvalHistory] = useState<EvalPoint[]>([]);
  const [postAnalysisMode, setPostAnalysisMode] = useState(false);
  const [pendingPromotion, setPendingPromotion] = useState<PendingPromotion | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [lineCount, setLineCount] = useState(3);
  const initialOrientationSet = useRef(false);
  const [customFEN, setCustomFEN] = useState("");
  const [identity, setIdentity] = useState<{ token: string; name: string; id: number } | null>(null);
  const [nameInput, setNameInput] = useState("");
  const [activeUsers, setActiveUsers] = useState<UserProfile[]>([]);
  const [incomingChallenges, setIncomingChallenges] = useState<Challenge[]>([]);
  const [outgoingChallenges, setOutgoingChallenges] = useState<Challenge[]>([]);
const [challengeBase, setChallengeBase] = useState(180);
const [challengeInc, setChallengeInc] = useState(2);
const [challengeColor, setChallengeColor] = useState<"" | "white" | "black">("");
const [mobileSideTab, setMobileSideTab] = useState<"moves" | "analysis">("moves");
const [tokenInput, setTokenInput] = useState("");
const [evalBarVisible, setEvalBarVisible] = useState(true);

  const currentToken = useMemo(() => {
    return identity?.token || tokenInput || localStorage.getItem("chess_token") || "";
  }, [identity?.token, tokenInput]);
const [view, setView] = useState<"menu" | "play" | "analysis" | "online">("menu");
  const [nowTs, setNowTs] = useState(() => Date.now());
  const [gameId, setGameId] = useState<string>(() => localStorage.getItem("game_id") || "default");
  const [knownGames, setKnownGames] = useState<string[]>(() => {
    const stored = localStorage.getItem("game_ids");
    if (!stored) return ["default"];
    try {
      const arr = JSON.parse(stored);
      return Array.isArray(arr) && arr.length ? arr : ["default"];
    } catch {
      return ["default"];
    }
  });

  const makeGameId = useCallback(() => `g-${Math.random().toString(36).slice(2, 8)}-${Date.now()}`, []);
  const syncKnownGames = useCallback(async () => {
    try {
      const res = await listGames();
      if (Array.isArray(res.games)) {
        setKnownGames((prev) => {
          const merged = Array.from(new Set([...prev, ...res.games]));
          localStorage.setItem("game_ids", JSON.stringify(merged));
          return merged;
        });
      }
    } catch {
      // silent
    }
  }, []);

  const persistGameId = useCallback(
    (id: string) => {
      setGameId(id);
      localStorage.setItem("game_id", id);
      setKnownGames((prev) => {
        const next = Array.from(new Set([id, ...prev]));
        localStorage.setItem("game_ids", JSON.stringify(next));
        return next;
      });
      void syncKnownGames();
    },
    [syncKnownGames],
  );

  const autoPremoveRef = useRef(false);

  useEffect(() => {
    refreshState();
    void syncKnownGames();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const savedToken = localStorage.getItem("chess_token");
    const savedName = localStorage.getItem("chess_name") || "";
    if (savedToken) {
      registerUser(savedName, savedToken)
        .then((res) => {
          setIdentity({ token: res.token, name: res.user.name, id: res.user.id });
          setNameInput(res.user.name);
        })
        .catch(() => setToast("Не удалось восстановить сессию"));
    }
  }, []);

  useEffect(() => {
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    const params = new URLSearchParams();
    params.set("game_id", gameId);
    if (currentToken) params.set("token", currentToken);
    const url = `${proto}://${window.location.host}${API_BASE}/api/ws?${params.toString()}`;
    const ws = new WebSocket(url);
    ws.onmessage = (event) => {
      try {
        const payload: GameState = JSON.parse(event.data);
        setState(payload);
        if (payload.game_id) {
          persistGameId(payload.game_id);
        }
        setStatus("ready");
        setSelected(null);
        if (!initialOrientationSet.current) {
          setOrientation(payload.settings.player_color);
          initialOrientationSet.current = true;
        }
      } catch (err) {
        console.error("ws parse", err);
      }
    };
    ws.onerror = () => setStatus("error");
    ws.onclose = () => setStatus("error");
    return () => ws.close();
  }, [gameId, persistGameId, currentToken]);

  useEffect(() => {
    const id = setInterval(() => setNowTs(Date.now()), 240);
    return () => clearInterval(id);
  }, []);

  const board = useMemo(() => (state ? parseFEN(state.fen) : {}), [state?.fen]);
  const legalMap = useMemo(() => buildLegalMap(state?.legal_moves || []), [state?.legal_moves]);
  const controls = useMemo(
    () => ({
      white: state?.settings.white_side === "player",
      black: state?.settings.black_side === "player",
    }),
    [state?.settings?.white_side, state?.settings?.black_side],
  );
  const isPlayersTurn = useMemo(() => {
    if (!state) return false;
    return state.turn === "white" ? controls.white : controls.black;
  }, [state, controls]);
  const premoveColor = useMemo(() => {
    if (!state) return null;
    if (state.turn === "white" && controls.black) return "black";
    if (state.turn === "black" && controls.white) return "white";
    // both sides are player: allow premove for the opposite color
    if (!isPlayersTurn && controls.white && controls.black) {
      return state.turn === "white" ? "black" : "white";
    }
    return null;
  }, [state, controls, isPlayersTurn]);
  const premoveLegalMap = useMemo(() => {
    if (!state || !premoveColor) return {};
    const flipped = flipTurn(state.fen, premoveColor);
    return buildLegalMap(legalMovesForColor(flipped, premoveColor));
  }, [state?.fen, premoveColor]);
  const activeLegalMap = isPlayersTurn ? legalMap : premoveLegalMap;
  const premoveSquares = useMemo(() => premoveQueue.map((p) => uciToSquares(p)).filter(Boolean) as any[], [premoveQueue]);
  const lastMove = useMemo(() => (state?.moves.length ? state.moves[state.moves.length - 1] : null), [state?.moves]);
  const checkSquare = useMemo(
    () => (state?.in_check ? findKingSquare(board, state.turn) : null),
    [board, state?.in_check, state?.turn],
  );

  const computeClock = useCallback(
    (color: "white" | "black") => {
      if (!state?.settings) return null;
      const base = color === "white" ? state.settings.white_time_ms : state.settings.black_time_ms;
      if (base == null) return null;
      let remain = base;
      const turnStart = state.settings.turn_started_at || 0;
      if (state.status === "playing" && state.turn === color && turnStart) {
        remain -= nowTs - turnStart;
      }
      return remain > 0 ? remain : 0;
    },
    [nowTs, state?.settings, state?.status, state?.turn],
  );

  const clocks = useMemo(
    () => ({ white: computeClock("white"), black: computeClock("black") }),
    [computeClock],
  );

  const currentEval = useMemo(() => {
    if (analysis) {
      return { score: analysis.score, mate: analysis.mate };
    }
    if (state?.settings.last_eval_cp != null) {
      return { score: state.settings.last_eval_cp, mate: null };
    }
    return null;
  }, [analysis, state?.settings.last_eval_cp]);

  useEffect(() => {
    if (state?.settings?.eval_history) {
      setEvalHistory(state.settings.eval_history as EvalPoint[]);
    }
  }, [state?.settings?.eval_history]);

  const clockEnabled = useMemo(() => (state?.settings.time_base_sec || 0) > 0, [state?.settings.time_base_sec]);

  const clearPremoves = useCallback(() => {
    setPremoveQueue([]);
    setPremovePreview([]);
    setToast("Очередь ходов очищена");
  }, []);

  const refreshState = useCallback(
    async (silent = false) => {
      if (!silent) setStatus("loading");
      try {
        const data = await fetchState(gameId);
        setState(data);
        if (data.game_id) {
          persistGameId(data.game_id);
        }
        setStatus("ready");
        if (!initialOrientationSet.current) {
          setOrientation(data.settings.player_color);
          initialOrientationSet.current = true;
        }
        if (!silent) {
          setToast("Состояние обновлено");
        }
      } catch (e: any) {
        console.error(e);
        setStatus("error");
        setToast("Не удалось получить состояние");
      }
    },
    [gameId, persistGameId],
  );

  const syncUsers = useCallback(async () => {
    if (!identity?.token) return;
    try {
      const res = await fetchUsers(identity.token);
      setActiveUsers(res.users || []);
      setIncomingChallenges(res.incoming || []);
      setOutgoingChallenges(res.outgoing || []);
    } catch {
      // keep silent to avoid UI noise
    }
  }, [identity?.token]);

  const controllable = useCallback(
    (sq: string, piece?: string) => {
      const color = pieceColor(piece || board[sq]);
      if (!color) return false;
      return (color === "white" && controls.white) || (color === "black" && controls.black);
    },
    [board, controls],
  );

  const pushMove = useCallback(
    async (move: string, fromPremove = false) => {
      if (!state) return;
      // optimistic: сразу показать ход, пока ждем ответ сервера
      const prevState = state;
      const optimistic: GameState = {
        ...state,
        moves: [...state.moves, move],
        turn: state.turn === "white" ? "black" : "white",
        in_check: false,
        legal_moves: [],
        status: state.status,
      };
      setState(optimistic);
      setSelected(null);
      setHintMove(null);
      setAnalysis(null);
      setLoadingAction(true);
      try {
        const data = await sendMove(move, gameId, identity?.token || tokenInput || undefined);
        setState(data);
        if (data.game_id) {
          persistGameId(data.game_id);
        }
        setHintMove(null);
        setAnalysis(null);
        setSelected(null);
        setPremoveQueue((prev) => (fromPremove ? prev.slice(1) : prev));
      setToast(fromPremove ? "Очередь хода сработала" : "Ход отправлен");
      } catch (e: any) {
        const msg = e?.message || "Ошибка отправки хода";
        setToast(msg);
        if (fromPremove) {
          setPremoveQueue([]);
        } else {
          // откатить оптимистичное состояние
          setState(prevState);
          void refreshState(true);
        }
      } finally {
        setLoadingAction(false);
      }
    },
    [refreshState, gameId, persistGameId],
  );

  const queuePremove = useCallback(
    (move: string) => {
      setPremoveQueue((prev) => {
        const next = [...prev, move];
        setPremovePreview(next.map((m) => uciToSquares(m)).filter(Boolean) as any[]);
        return next;
      });
      setToast("Ход поставлен в очередь");
    },
    [setToast],
  );

  const handleMoveIntent = useCallback(
    (from: string, to: string) => {
      if (!state) return;
      const target = `${from}${to}`;
      const map = activeLegalMap[from] || [];
      const candidates = map.filter((m) => m.startsWith(target));
      const wantsPremove = !isPlayersTurn;

      if (candidates.length === 0) {
        setSelected(null);
        // Без навязчивых тостов — тихо игнорируем
        return;
      }
      if (candidates.length > 1) {
        setPendingPromotion({ from, to, options: candidates, premove: wantsPremove });
        return;
      }
      const move = candidates[0];
      setSelected(null);
      if (wantsPremove) {
        queuePremove(move);
        setPremovePreview((prev) => [...prev, { from, to }]);
        return;
      }
      void pushMove(move);
    },
    [activeLegalMap, isPlayersTurn, pushMove, queuePremove, setSelected, state],
  );

  const handleSelectSquare = useCallback(
    (sq: string, piece?: string) => {
      if (!state) return;
      const canControl = controllable(sq, piece);
      if (selected && selected !== sq) {
        if (canControl) {
          setSelected(sq);
          return;
        }
        handleMoveIntent(selected, sq);
        return;
      }
      if (selected === sq) {
        setSelected(null);
        return;
      }
      if (canControl) {
        setSelected(sq);
      } else if (!piece) {
        setSelected(null);
        if (premoveQueue.length) {
        setPremoveQueue([]);
        setToast("Очередь ходов очищена");
        }
      }
    },
    [state, selected, controllable, handleMoveIntent, premoveQueue],
  );

  useEffect(() => {
    if (!state || premoveQueue.length === 0) return;
    if (!isPlayersTurn) return;
    if (autoPremoveRef.current) return;
    const premove = premoveQueue[0];
    if (!state.legal_moves.includes(premove)) {
      setPremoveQueue([]);
      setPremovePreview([]);
      setToast("Отменено: сохраненный ход недоступен");
      return;
    }
    autoPremoveRef.current = true;
    void pushMove(premove, true).finally(() => {
      autoPremoveRef.current = false;
      setPremovePreview((prev) => prev.slice(1));
    });
  }, [state?.fen, state?.turn, isPlayersTurn, premoveQueue, pushMove]);

  // Trim premove chain when position changes (validate future sequence)
  useEffect(() => {
    if (!identity?.token) {
      setActiveUsers([]);
      setIncomingChallenges([]);
      setOutgoingChallenges([]);
      return;
    }
    syncUsers();
    const timer = setInterval(syncUsers, 8000);
    return () => clearInterval(timer);
  }, [identity?.token, syncUsers]);

  useEffect(() => {
    setSelected(null);
  }, [state?.turn, state?.fen]);

  useEffect(() => {
    const needsPoll =
      state?.status === "playing" && (state?.settings.white_side !== "player" || state?.settings.black_side !== "player");
    if (!needsPoll) return;
    const timer = setInterval(() => refreshState(true), 2200);
    return () => clearInterval(timer);
  }, [state?.status, state?.settings.white_side, state?.settings.black_side, refreshState]);

  const startNewGame = useCallback(async () => {
    setLoadingAction(true);
    try {
      const baseFen = customFEN.trim() || "startpos";
      const targetGame = gameId || makeGameId();
      persistGameId(targetGame);
      const data = await newGame({ ...newGameOpts, initial_fen: baseFen }, targetGame);
      setState(data);
      if (data.game_id) {
        persistGameId(data.game_id);
      }
      setOrientation(data.settings.player_color);
      initialOrientationSet.current = true;
      setSelected(null);
      setHintMove(null);
      setAnalysis(null);
      setEvalHistory([]);
      setPremoveQueue([]);
      setPendingPromotion(null);
      setToast("Новая партия запущена");
    } catch (e: any) {
      setToast(e?.message || "Не удалось запустить новую партию");
    } finally {
      setLoadingAction(false);
    }
  }, [newGameOpts, customFEN, gameId, makeGameId, persistGameId]);

  const openPlay = useCallback(() => {
    setView("play");
    if (!state) {
      void startNewGame();
    }
  }, [startNewGame, state]);

  const openOnline = useCallback(() => setView("online"), []);
  const openAnalysis = useCallback(() => setView("analysis"), []);

  const handleUndo = useCallback(async () => {
    setLoadingAction(true);
    try {
      const data = await undoMove(gameId);
      setState(data);
      setSelected(null);
      setHintMove(null);
      setAnalysis(null);
      setPremoveQueue([]);
      setToast("Ход отменен");
    } catch (e: any) {
      setToast(e?.message || "Не удалось отменить ход");
    } finally {
      setLoadingAction(false);
    }
  }, []);

  const handleHint = useCallback(async () => {
    if (!state) return;
    setLoadingAction(true);
    try {
      const res = await hint(state.moves, state.settings.base_fen, lineCount, gameId);
      setHintMove(res.bestmove);
      setAnalysis(res);
      setEvalHistory((prev) => [...prev, { ply: state.moves.length, score: res.score, mate: res.mate }]);
      setToast("Подсказка получена");
    } catch (e: any) {
      setToast(e?.message || "Ошибка подсказки");
    } finally {
      setLoadingAction(false);
    }
  }, [state, lineCount, gameId]);

  const handleAnalyze = useCallback(async () => {
    if (!state) return;
    setLoadingAction(true);
    try {
      const res = await analyze(state.moves, state.settings.base_fen, lineCount, gameId);
      setAnalysis(res);
      setEvalHistory((prev) => [...prev, { ply: state.moves.length, score: res.score, mate: res.mate }]);
      setToast("Анализ обновлен");
    } catch (e: any) {
      setToast(e?.message || "Ошибка анализа");
    } finally {
      setLoadingAction(false);
    }
  }, [state, lineCount, gameId]);

  const handleRegister = useCallback(async () => {
    try {
      const res = await registerUser(nameInput || "Гость", identity?.token);
      setIdentity({ token: res.token, name: res.user.name, id: res.user.id });
      setNameInput(res.user.name);
      localStorage.setItem("chess_token", res.token);
      localStorage.setItem("chess_name", res.user.name);
      setToast("Профиль активен");
      void syncUsers();
    } catch (e: any) {
      setToast(e?.message || "Не удалось активировать профиль");
    }
  }, [identity?.token, nameInput, syncUsers]);

  const handleChallengeSend = useCallback(
    async (targetId: number) => {
      if (!identity?.token) {
        setToast("Сначала зарегистрируйтесь");
        return;
      }
      try {
        await issueChallenge(identity.token, targetId, challengeBase, challengeInc, challengeColor || undefined);
        setToast("Вызов отправлен");
        void syncUsers();
      } catch (e: any) {
        setToast(e?.message || "Не удалось отправить вызов");
      }
    },
    [identity?.token, challengeBase, challengeInc, challengeColor, syncUsers],
  );

  const handleAcceptChallenge = useCallback(
    async (id: string) => {
      if (!identity?.token) {
        setToast("Сначала зарегистрируйтесь");
        return;
      }
      try {
        const res = await acceptChallenge(identity.token, id);
        if (res.challenge.game_id) {
          persistGameId(res.challenge.game_id);
        }
        setToast(`Вызов принят: ${res.challenge.from_name || res.challenge.from_id}`);
        setNewGameOpts((prev) => ({
          ...prev,
          time_base_sec: res.challenge.base,
          time_increment_sec: res.challenge.inc,
        }));
        // автоматически стартуем новую партию с полученным game_id
        void startNewGame();
        void syncUsers();
      } catch (e: any) {
        setToast(e?.message || "Не удалось принять вызов");
      }
    },
    [identity?.token, syncUsers, startNewGame, persistGameId],
  );

  const moveList = useMemo(() => {
    if (!state) return [];
    const pairs: string[][] = [];
    for (let i = 0; i < state.moves.length; i += 2) {
      pairs.push([state.moves[i], state.moves[i + 1]]);
    }
    return pairs;
  }, [state]);

  const pendingPromotionChoices = pendingPromotion
    ? pendingPromotion.options.map((m) => (m.length > 4 ? m.slice(4) : "q"))
    : [];

  if (view === "menu") {
    const menuFen = state?.fen || "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    return (
      <div className="page-shell p-4 md:p-6 space-y-5">
        <div className="panel p-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="logo-tile">♔</div>
            <div>
              <div className="text-xs uppercase tracking-wide text-slate-400">Codex Chess</div>
              <div className="text-xl font-semibold">Главный экран</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="tag">{state?.status || "Готово"}</span>
            <button className="pill ghost" onClick={() => refreshState()}>
              Обновить
            </button>
          </div>
        </div>

        <div className="panel p-6 grid md:grid-cols-2 gap-6 items-center">
          <div className="space-y-4">
            <div className="text-2xl font-semibold">Выберите режим</div>
            <p className="text-slate-400 text-sm">
              Играть против движка, встретиться онлайн или открыть глубокий анализ — выберите карточку, чтобы перейти к нужному экрану. Доска
              сохраняет ваше текущее состояние.
            </p>
            <div className="grid sm:grid-cols-3 gap-3">
              <button className="pill bg-board-accent/40 border-board-accent text-base" onClick={openPlay}>
                Играть
              </button>
              <button className="pill bg-panel-raise text-base" onClick={openOnline}>
                Онлайн
              </button>
              <button className="pill bg-panel-raise text-base" onClick={openAnalysis}>
                Анализ
              </button>
            </div>
            <div className="space-y-2">
              <label className="text-sm text-slate-300 flex flex-col gap-1">
                Ваш токен
                <input
                  className="pill bg-transparent"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="будет использован для ходов и онлайн"
                />
              </label>
              <div className="text-xs text-slate-500">
                Токен также сохраняется в профиле/авторизации и используется для защиты партии.
              </div>
            </div>
          </div>
          <div className="board-frame">
            <Board
              fen={menuFen}
              legalMap={{}}
              orientation={orientation}
              selected={null}
              lastMove={lastMove}
              premoves={[]}
              hintMove={null}
              checkSquare={checkSquare || undefined}
              controllable={() => false}
              onSelectSquare={() => {}}
              onMove={() => {}}
            />
          </div>
        </div>
        {toast && <div className="toast">{toast}</div>}
      </div>
    );
  }

  return (
    <div className="page-shell p-4 md:p-6 space-y-5">
      <header className="panel topbar p-3 md:p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="logo-tile">♔</div>
          <div>
            <div className="text-xs uppercase tracking-wide text-slate-400">Codex Chess</div>
            <div className="text-xl font-semibold">Arena</div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button className="nav-pill" onClick={() => setView("menu")}>
            Меню
          </button>
          <button className="nav-pill" onClick={openPlay}>
            Партия
          </button>
          <button className="nav-pill" onClick={openOnline}>
            Онлайн
          </button>
          <button className="nav-pill" onClick={openAnalysis}>
            Анализ
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="pill bg-transparent text-sm"
            value={gameId}
            onChange={(e) => {
              const next = e.target.value;
              setState(null);
              persistGameId(next);
              void refreshState(true);
            }}
          >
            {knownGames.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
          <button
            className="pill ghost"
            onClick={() => {
              const next = makeGameId();
              persistGameId(next);
              setState(null);
              void startNewGame();
            }}
          >
            Новая
          </button>
          <span className={`tag ${status === "error" ? "tag-error" : ""}`}>
            {status === "ready" ? "OK" : status}
          </span>
          {identity ? <span className="tag">Вы: {identity.name}</span> : <span className="tag muted">Гость</span>}
          <button className="pill ghost" onClick={() => refreshState()}>
            Обновить
          </button>
        </div>
      </header>

      {view === "online" && (
      <section className="grid gap-4 xl:grid-cols-[1.15fr_1fr_1.15fr]">
        <div className="panel p-4 lg:p-6 space-y-4">
          <div>
            <div className="text-sm text-slate-400">Профиль</div>
            <div className="text-lg font-semibold">{identity?.name || "Гость"}</div>
          </div>
          <p className="text-sm text-slate-400">
            Регистрация без пароля: укажите ник, нажмите «Активировать». Сессия сохраняется локально, можно заходить с разных вкладок.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              className="pill flex-1 bg-transparent"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="Ваш ник"
            />
            <button className="pill bg-board-accent/30 border-board-accent" onClick={handleRegister}>
              Активировать
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs text-slate-400">
            <div className="pill muted">ID: {identity?.id ?? "—"}</div>
            <div className="pill muted">{identity ? "Токен сохранен" : "Без токена"}</div>
          </div>
          <div className="pill note text-xs text-slate-400">
            После активации вы появляетесь в списке онлайн и можете принимать вызовы.
          </div>
        </div>

          <div className="panel p-4 lg:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm text-slate-400">Онлайн</div>
                <div className="text-lg font-semibold">Активные пользователи</div>
            </div>
            <button className="pill ghost" onClick={() => syncUsers()}>
              Обновить онлайн
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2 text-sm">
            <label className="flex flex-col gap-1 text-slate-300">
              База, c
              <input
                className="pill bg-transparent"
                type="number"
                value={challengeBase}
                min={30}
                onChange={(e) => setChallengeBase(Number(e.target.value))}
              />
            </label>
            <label className="flex flex-col gap-1 text-slate-300">
              Инкремент, c
              <input
                className="pill bg-transparent"
                type="number"
                value={challengeInc}
                min={0}
                onChange={(e) => setChallengeInc(Number(e.target.value))}
              />
            </label>
            <label className="flex flex-col gap-1 text-slate-300">
              Цвет
              <select
                className="pill bg-transparent"
                value={challengeColor}
                onChange={(e) => setChallengeColor(e.target.value as any)}
              >
                <option value="">Любой</option>
                <option value="white">Белые</option>
                <option value="black">Черные</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-slate-300">
              Ваш токен (для хода)
              <input
                className="pill bg-transparent"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder="авто из профиля"
              />
            </label>
          </div>
          <div className="scroll-area max-h-[220px] overflow-y-auto space-y-2">
            {activeUsers.map((u) => (
              <div
                key={u.id}
                className="flex items-center justify-between gap-3 rounded-lg bg-panel-raise/60 px-3 py-2 border border-panel-border"
              >
                <div className="flex items-center gap-2">
                  <span className="count-badge">{u.id}</span>
                  <span>{u.name}</span>
                </div>
                {identity?.id !== u.id ? (
                  <button className="pill ghost" onClick={() => handleChallengeSend(u.id)}>
                    Вызвать
                  </button>
                ) : (
                  <span className="tag muted">Это вы</span>
                )}
              </div>
            ))}
            {activeUsers.length === 0 && <div className="text-sm text-slate-500">Пока никого нет онлайн</div>}
          </div>
          <div className="space-y-2 text-sm">
            <div className="text-slate-400">Входящие вызовы</div>
            {incomingChallenges.map((ch) => (
              <div key={ch.id} className="pill inline-flex items-center gap-2 justify-between w-full">
                <span>
                  {ch.from_name || ch.from_id}: {ch.base}+{ch.inc}
                </span>
                <button className="pill bg-board-accent/30 border-board-accent" onClick={() => handleAcceptChallenge(ch.id)}>
                  Принять
                </button>
              </div>
            ))}
            {incomingChallenges.length === 0 && <div className="text-xs text-slate-500">Нет вызовов</div>}
            <div className="text-slate-400 pt-2">Исходящие</div>
            {outgoingChallenges.map((ch) => (
              <div key={ch.id} className="pill inline-flex items-center gap-2 justify-between w-full">
                <span>
                  {ch.to_name || ch.to_id}: {ch.base}+{ch.inc} {ch.color ? `· ${ch.color}` : ""}
                </span>
                <span className="tag muted">отправлено</span>
              </div>
            ))}
            {outgoingChallenges.length === 0 && <div className="text-xs text-slate-500">Нет активных вызовов</div>}
          </div>
        </div>

        <div className="panel p-4 lg:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm text-slate-400">Новая партия</div>
              <div className="text-lg font-semibold">Быстрый старт</div>
            </div>
            <span className="tag">
              {newGameOpts.time_base_sec}+{newGameOpts.time_increment_sec}
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm text-slate-300 flex flex-col gap-1">
              Вы играете
              <select
                className="pill bg-transparent"
                value={newGameOpts.player_color}
                onChange={(e) => setNewGameOpts({ ...newGameOpts, player_color: e.target.value as "white" | "black" })}
              >
                <option value="white">Белыми</option>
                <option value="black">Черными</option>
              </select>
            </label>
            <label className="text-sm text-slate-300 flex flex-col gap-1">
              Режим
              <select
                className="pill bg-transparent"
                value={newGameOpts.mode}
                onChange={(e) => setNewGameOpts({ ...newGameOpts, mode: e.target.value as "time" | "depth" })}
              >
                <option value="time">Ограничение по времени</option>
                <option value="depth">Ограничение по глубине</option>
              </select>
            </label>
            {newGameOpts.mode === "time" ? (
              <label className="text-sm text-slate-300 flex flex-col gap-1">
                Время на ход, мс
                <input
                  className="pill bg-transparent"
                  type="number"
                  value={newGameOpts.move_time_ms}
                  onChange={(e) => setNewGameOpts({ ...newGameOpts, move_time_ms: Number(e.target.value) })}
                />
              </label>
            ) : (
              <label className="text-sm text-slate-300 flex flex-col gap-1">
                Глубина
                <input
                  className="pill bg-transparent"
                  type="number"
                  value={newGameOpts.depth}
                  onChange={(e) => setNewGameOpts({ ...newGameOpts, depth: Number(e.target.value) })}
                />
              </label>
            )}
            <label className="text-sm text-slate-300 flex flex-col gap-1">
              Адаптивный бот
              <input
                className="h-10 w-10"
                type="checkbox"
                checked={newGameOpts.adaptive}
                onChange={(e) => setNewGameOpts({ ...newGameOpts, adaptive: e.target.checked })}
              />
            </label>
            <label className="text-sm text-slate-300 flex flex-col gap-1">
              Контроль: база, с
              <input
                className="pill bg-transparent"
                type="number"
                min={30}
                value={newGameOpts.time_base_sec}
                onChange={(e) => setNewGameOpts({ ...newGameOpts, time_base_sec: Number(e.target.value) })}
              />
            </label>
            <label className="text-sm text-slate-300 flex flex-col gap-1">
              Инкремент, с
              <input
                className="pill bg-transparent"
                type="number"
                min={0}
                value={newGameOpts.time_increment_sec}
                onChange={(e) => setNewGameOpts({ ...newGameOpts, time_increment_sec: Number(e.target.value) })}
              />
            </label>
            <label className="text-sm text-slate-300 flex flex-col gap-1">
              Белые
              <select
                className="pill bg-transparent"
                value={newGameOpts.white_side}
                onChange={(e) => setNewGameOpts({ ...newGameOpts, white_side: e.target.value })}
              >
                <option value="player">Игрок</option>
                <option value="stockfish">stockfish</option>
                <option value="engine">Самописный</option>
              </select>
            </label>
            <label className="text-sm text-slate-300 flex flex-col gap-1">
              Черные
              <select
                className="pill bg-transparent"
                value={newGameOpts.black_side}
                onChange={(e) => setNewGameOpts({ ...newGameOpts, black_side: e.target.value })}
              >
                <option value="player">Игрок</option>
                <option value="stockfish">stockfish</option>
                <option value="engine">Самописный</option>
              </select>
            </label>
          </div>
          <div className="flex flex-col gap-2">
            <label className="text-sm text-slate-300 flex flex-col gap-1">
              Начальная позиция (FEN или startpos)
              <input
                className="pill bg-transparent"
                value={customFEN}
                onChange={(e) => setCustomFEN(e.target.value)}
                placeholder="startpos"
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="pill bg-board-accent/30 border-board-accent text-base" onClick={startNewGame} disabled={loadingAction}>
              Играть
            </button>
            <button className="pill ghost" onClick={() => setOrientation("white")}>
              Белые снизу
            </button>
            <button className="pill ghost" onClick={() => setOrientation("black")}>
              Черные снизу
            </button>
          </div>
        </div>
      </section>
      )}

      {(view === "play" || view === "analysis") && (
      <section className="grid gap-4 lg:grid-cols-[minmax(620px,1.55fr)_minmax(320px,0.85fr)] xl:grid-cols-[minmax(700px,1.65fr)_minmax(360px,0.9fr)] items-start">
        <div className="panel p-4 lg:p-6 flex flex-col gap-4 board-panel">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm text-slate-400">Ход</div>
              <div className="text-lg font-semibold">
                {state?.turn === "white" ? "Белые" : "Черные"} · {isPlayersTurn ? "Вы/ручной" : "Оппонент/бот"}
              </div>
              <div className="text-xs text-slate-500">
                Токен хода: {state?.turn === "white" ? state?.settings.white_owner_token || "—" : state?.settings.black_owner_token || "—"}
              </div>
            </div>
          <div className="flex flex-wrap gap-2">
              <span className="tag">Белые: {state?.settings.white_side || "–"}</span>
              <span className="tag">
                Токен: {state?.settings.white_owner_token ? `${state?.settings.white_owner_token.slice(0, 6)}…` : "—"}
              </span>
              <span className="tag">Черные: {state?.settings.black_side || "–"}</span>
              <span className="tag">
                Токен: {state?.settings.black_owner_token ? `${state?.settings.black_owner_token.slice(0, 6)}…` : "—"}
              </span>
              <span className="tag">
                Контроль {state?.settings.time_base_sec ?? newGameOpts.time_base_sec}+{state?.settings.time_increment_sec ?? newGameOpts.time_increment_sec}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <button className="pill ghost" onClick={() => setOrientation(orientation === "white" ? "black" : "white")}>
                Повернуть
              </button>
              <button className="pill ghost" onClick={refreshState}>
                Обновить
              </button>
              <button className="pill ghost" onClick={clearPremoves} disabled={premoveQueue.length === 0}>
                Сбросить очередь
              </button>
              <button className="pill bg-panel-raise" onClick={startNewGame} disabled={loadingAction}>
                Новая партия
              </button>
            </div>
          </div>

          <div className="board-frame">
            <div className="board-stack">
              {state ? (
                <Board
                  fen={state.fen}
                  legalMap={activeLegalMap}
                  orientation={orientation}
                  selected={selected}
                  lastMove={lastMove}
                  premoves={premoveQueue}
                  premoveMarkers={premovePreview}
                  hintMove={hintMove || undefined}
                  checkSquare={checkSquare || undefined}
                  controllable={controllable}
                  onSelectSquare={handleSelectSquare}
                  onMove={handleMoveIntent}
                />
              ) : (
                <div className="h-[420px] flex items-center justify-center text-slate-400">Загрузка позиции...</div>
              )}
              {evalBarVisible && (
                <div className="eval-bar" aria-label="Оценка позиции">
                  <div
                    className="fill"
                    style={{
                      height: `${evalToPercent(currentEval?.score, currentEval?.mate)}%`,
                      top: `${100 - evalToPercent(currentEval?.score, currentEval?.mate)}%`,
                    }}
                  />
                  <div className="marker" style={{ top: `${100 - evalToPercent(currentEval?.score, currentEval?.mate)}%` }} />
                  <div className="label">
                    {currentEval?.mate
                      ? `#${currentEval.mate}`
                      : currentEval?.score != null
                      ? (currentEval.score / 100).toFixed(2)
                      : "—"}
                  </div>
                </div>
              )}
              {clockEnabled && (
                <div className="clock-rail hidden lg:grid">
                  <div className={`clock-card ${state?.turn === "white" ? "active" : ""}`}>
                    <div className="clock-label">
                      Белые · {state?.settings.white_side === "player" ? "Игрок" : state?.settings.white_side || "—"}
                    </div>
                    <div className="clock-time">{formatClock(clocks.white)}</div>
                  </div>
                  <div className={`clock-card ${state?.turn === "black" ? "active" : ""}`}>
                    <div className="clock-label">
                      Черные · {state?.settings.black_side === "player" ? "Игрок" : state?.settings.black_side || "—"}
                    </div>
                    <div className="clock-time">{formatClock(clocks.black)}</div>
                  </div>
                </div>
              )}
            </div>
            {clockEnabled && (
              <div className="clock-row-mobile lg:hidden">
                <div className="clock-row">
                  <div className={`clock-card ${state?.turn === "black" ? "active" : ""}`}>
                    <div className="clock-label">
                      Черные · {state?.settings.black_side === "player" ? "Игрок" : state?.settings.black_side || "—"}
                    </div>
                    <div className="clock-time">{formatClock(clocks.black)}</div>
                  </div>
                  <div className={`clock-card ${state?.turn === "white" ? "active" : ""}`}>
                    <div className="clock-label">
                      Белые · {state?.settings.white_side === "player" ? "Игрок" : state?.settings.white_side || "—"}
                    </div>
                    <div className="clock-time">{formatClock(clocks.white)}</div>
                  </div>
                </div>
              </div>
            )}
            {pendingPromotion && (
              <div className="absolute inset-0 bg-black/45 backdrop-blur-sm flex items-center justify-center">
                <div className="panel p-4 flex flex-col gap-3 w-[260px]">
                  <div className="text-sm text-slate-300">Выберите фигуру</div>
                  <div className="grid grid-cols-4 gap-2">
                    {pendingPromotionChoices.map((p) => (
                      <button
                        key={p}
                        className="pill hover:bg-board-accent/20 transition"
                        onClick={() => {
                          const move = pendingPromotion.options.find((m) => m === `${pendingPromotion.from}${pendingPromotion.to}${p}`);
                          if (!move) return;
                          setPendingPromotion(null);
                          if (pendingPromotion.premove) {
                            queuePremove(move);
                          } else {
                            void pushMove(move);
                          }
                        }}
                      >
                        {p.toUpperCase()}
                      </button>
                    ))}
                  </div>
                  <button className="text-left text-slate-400 hover:text-white" onClick={() => setPendingPromotion(null)}>
                    Отмена
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="control-strip">
            <button className="pill primary-button" onClick={handleUndo} disabled={loadingAction}>
              Отменить ход
            </button>
            <button className="pill bg-panel-raise" onClick={handleHint} disabled={loadingAction}>
              Лучший ход
            </button>
            <button className="pill bg-panel-raise" onClick={handleAnalyze} disabled={loadingAction}>
              Анализ {lineCount} PV
            </button>
            <button className="pill ghost" onClick={() => setEvalBarVisible((v) => !v)}>
              Бар оценки: {evalBarVisible ? "скрыть" : "показать"}
            </button>
          </div>
          <div className="sticky-actions lg:hidden">
            <div className="grid grid-cols-3 gap-2">
              <button className="pill bg-board-accent/30 border-board-accent" onClick={handleUndo} disabled={loadingAction}>
                Отменить
              </button>
              <button className="pill bg-panel-raise" onClick={handleHint} disabled={loadingAction}>
                Подсказка
              </button>
              <button className="pill bg-panel-raise" onClick={handleAnalyze} disabled={loadingAction}>
                Анализ
              </button>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="mini-card">
              <div className="text-xs text-slate-400 uppercase tracking-wide">Режим</div>
              <div className="text-sm text-slate-200">
                {state?.settings.mode === "depth"
                  ? `По глубине · d${state?.settings.depth ?? newGameOpts.depth}`
                  : `По времени · ${state?.settings.move_time_ms ?? newGameOpts.move_time_ms} мс`}
              </div>
              <div className="text-xs text-slate-500">Адаптив: {state?.settings.adaptive ? "вкл" : "выкл"}</div>
            </div>
            <div className="mini-card">
              <div className="text-xs text-slate-400 uppercase tracking-wide">Очередь ходов / подсветка</div>
              <div className="text-sm text-slate-200">Отложено: {premoveQueue.length}</div>
              <div className="text-xs text-slate-500">
                Подсказка: {hintMove || "—"} · Последний ход: {lastMove || "—"}
              </div>
            </div>
          </div>
        </div>

        <div className="grid gap-3 w-full side-stack">
          <div className="lg:hidden flex items-center gap-2">
            <button
              className={`pill flex-1 ${mobileSideTab === "moves" ? "bg-panel-raise" : "ghost"}`}
              onClick={() => setMobileSideTab("moves")}
            >
              Ходы
            </button>
            <button
              className={`pill flex-1 ${mobileSideTab === "analysis" ? "bg-panel-raise" : "ghost"}`}
              onClick={() => setMobileSideTab("analysis")}
            >
              Анализ
            </button>
          </div>
          <div className="space-y-3">
            <div className={`panel p-4 flex flex-col gap-3 ${mobileSideTab !== "moves" ? "hidden lg:flex" : ""}`}>
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm text-slate-400">Лента ходов</div>
                  <div className="text-lg font-semibold">История</div>
                </div>
                <div className="tag">Всего: {state?.moves.length || 0}</div>
              </div>
              <div className="scroll-area max-h-[360px] overflow-y-auto pr-1">
                <ol className="space-y-1">
                  {moveList.map((pair, idx) => (
                    <li key={idx} className="grid grid-cols-[32px_1fr_1fr] items-center gap-2 rounded-lg bg-panel-raise/60 px-3 py-2 text-sm">
                      <span className="text-slate-400 font-semibold text-center">{idx + 1}.</span>
                      <span className="font-mono">{pair[0]}</span>
                      <span className="font-mono">{pair[1] || ""}</span>
                    </li>
                  ))}
                  {moveList.length === 0 && <li className="text-slate-500 text-sm">Ходов пока нет</li>}
                </ol>
              </div>
            </div>

          <div className={`panel p-4 flex flex-col gap-3 ${mobileSideTab !== "analysis" ? "hidden lg:flex" : ""}`}>
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm text-slate-400">Оценка</div>
                <div className="text-lg font-semibold">Анализ</div>
              </div>
              <div className="flex items-center gap-2">
                <span className="tag">PV: {lineCount}</span>
                <input
                  className="w-24"
                  type="range"
                  min={1}
                  max={5}
                  value={lineCount}
                  onChange={(e) => setLineCount(Number(e.target.value))}
                />
                <button className="pill ghost" onClick={() => setEvalBarVisible((v) => !v)}>
                  Бар: {evalBarVisible ? "вкл" : "выкл"}
                </button>
              </div>
            </div>
            {analysis ? (
              <div className="space-y-3">
                <div className="flex items-center gap-3">
                  <div className="text-3xl font-bold">
                    {analysis.mate ? `#${analysis.mate}` : analysis.score ? (analysis.score / 100).toFixed(2) : "–"}
                  </div>
                  <div className="text-xs text-slate-400">
                    depth {analysis.depth || "–"} / nps {analysis.nps ? Math.round(analysis.nps / 1000) + "k" : "–"}
                  </div>
                </div>
                <div className="space-y-2">
                  {(analysis.lines || []).slice(0, 5).map((l: any) => (
                    <div key={l.index} className="p-2 rounded-lg bg-panel-raise/50 border border-panel-border">
                      <div className="text-sm text-slate-300 flex items-center gap-2">
                        <span className="tag">#{l.index}</span>
                        <span className="font-semibold">
                          {l.mate ? `#${l.mate}` : l.score ? (l.score / 100).toFixed(2) : "–"}
                        </span>
                        <span className="text-slate-500 text-xs">d{l.depth || analysis.depth || "?"}</span>
                      </div>
                      <div className="text-slate-400 text-sm mt-1">{(l.pv || []).join(" ")}</div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-slate-500 text-sm">Запустите подсказку или анализ, чтобы увидеть лучшие линии.</p>
            )}
            <div className="analysis-card">
              <div className="text-xs uppercase text-slate-400 mb-1">История оценки</div>
              <div className="space-y-1 max-h-36 overflow-y-auto">
                {evalHistory
                  .slice()
                  .reverse()
                  .map((e, idx) => (
                    <div key={idx} className="flex items-center justify-between text-sm">
                      <span className="text-slate-400">Ply {e.ply}</span>
                      <span className="font-mono">
                        {e.mate ? `#${e.mate}` : e.score != null ? (e.score / 100).toFixed(2) : "—"}
                      </span>
                    </div>
                  ))}
                {evalHistory.length === 0 && <div className="text-xs text-slate-500">История появится после анализа</div>}
              </div>
            </div>
          </div>

          <div className={`panel p-4 flex flex-col gap-3 ${mobileSideTab !== "analysis" ? "hidden lg:flex" : ""}`}>
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm text-slate-400">Состояние</div>
                <div className="text-lg font-semibold">Сервер</div>
              </div>
              <div className="tag">{status}</div>
            </div>
            <p className="text-slate-300 text-sm">
              {(window as any).BASE_PATH || "/"} · базовый путь. Очередь ходов подсвечивается мягко, ошибки — аккуратным тостом.
            </p>
          </div>
          </div>
        </div>
      </section>
      )}

      {state && state.status !== "playing" && (
        <div className="panel p-4 text-sm text-slate-200">
          <strong>Игра завершена:</strong> {state.status} {state.winner ? ` · победитель ${state.winner}` : ""}
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
