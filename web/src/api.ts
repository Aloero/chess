export type GameMode = "HUMAN_VS_STOCKFISH" | "STOCKFISH_VS_STOCKFISH";

export type StockfishLimit = {
  mode: "time" | "depth";
  value: number;
};

export type AnalyzeLine = {
  score?: number;
  mate?: number;
  pv?: string[];
  depth?: number;
  seldepth?: number;
  nodes?: number;
  nps?: number;
  index?: number;
};

export type AnalyzeResult = {
  bestmove: string;
  score?: number;
  mate?: number;
  pv?: string[];
  depth?: number;
  seldepth?: number;
  nodes?: number;
  nps?: number;
  lines?: AnalyzeLine[];
};

export type GameState = {
  id: string;
  base_fen: string;
  fen: string;
  moves: string[];
  turn: "white" | "black";
  in_check: boolean;
  status: string;
  winner?: string;
  legal_moves: string[];
  mode: GameMode;
  white: "HUMAN" | "ENGINE";
  black: "HUMAN" | "ENGINE";
  stockfish: StockfishLimit;
  last_engine_move?: string;
  last_analysis?: AnalyzeResult;
};

function detectBasePath() {
  const fromGlobal = (window as any).BASE_PATH;
  if (typeof fromGlobal === "string" && fromGlobal.length > 0) {
    return fromGlobal;
  }
  const script = document.querySelector('script[src*="assets/app.js"]') as HTMLScriptElement | null;
  if (script?.src) {
    const url = new URL(script.src, window.location.href);
    const idx = url.pathname.indexOf("/static/");
    if (idx > 0) {
      return url.pathname.slice(0, idx);
    }
  }
  const path = window.location.pathname || "";
  if (path.includes("/static/")) {
    return path.slice(0, path.indexOf("/static/"));
  }
  return "";
}

export const API_BASE = detectBasePath();

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, init);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || res.statusText);
  }
  return res.json();
}

export function fetchState(id?: string): Promise<GameState> {
  const suffix = id ? `?id=${encodeURIComponent(id)}` : "";
  return request<GameState>(`/api/game/state${suffix}`);
}

export function newGame(body: {
  id?: string;
  mode: GameMode;
  human_color?: "white" | "black";
  base_fen?: string;
  stockfish: StockfishLimit;
}): Promise<GameState> {
  return request<GameState>("/api/game/new", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function sendMove(id: string, move: string): Promise<GameState> {
  return request<GameState>("/api/game/move", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, move }),
  });
}

export function engineMove(id: string): Promise<GameState> {
  return request<GameState>("/api/game/engine-move", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  });
}

export function analyse(body: {
  id?: string;
  moves?: string[];
  base_fen?: string;
  stockfish?: StockfishLimit;
  multipv?: number;
}): Promise<AnalyzeResult> {
  return request<AnalyzeResult>("/api/game/analyse", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
