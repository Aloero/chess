export type StatusMeta = {
  legal_moves: string[];
  in_check: boolean;
  status: string;
  winner: string | null;
};

export type GameSettings = {
  player_color: "white" | "black";
  move_time_ms: number;
  depth: number;
  mode: "time" | "depth";
  adaptive: boolean;
  last_eval_cp: number | null;
  base_fen: string;
  white_side: string;
  black_side: string;
  last_lines?: any;
  time_base_sec: number;
  time_increment_sec: number;
  white_time_ms?: number;
  black_time_ms?: number;
  turn_started_at?: number;
};

export type GameState = {
  fen: string;
  moves: string[];
  turn: "white" | "black";
  legal_moves: string[];
  in_check: boolean;
  status: string;
  winner: string | null;
  settings: GameSettings;
  engine_move?: string;
  game_id?: string;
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
  // fallback: root
  return "";
}

export const API_BASE = detectBasePath();

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, init);
  if (!res.ok) {
    throw new Error(await res.text());
  }
  return res.json();
}

export function fetchState(gameId?: string): Promise<GameState> {
  const suffix = gameId ? `?game_id=${encodeURIComponent(gameId)}` : "";
  return request<GameState>(`/api/state${suffix}`);
}

export function newGame(body: any, gameId?: string): Promise<GameState> {
  const suffix = gameId ? `?game_id=${encodeURIComponent(gameId)}` : "";
  return request<GameState>(`/api/new${suffix}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function sendMove(move: string, gameId?: string, token?: string): Promise<GameState> {
  const suffix = gameId ? `?game_id=${encodeURIComponent(gameId)}` : "";
  return request<GameState>(`/api/move${suffix}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ move, token }),
  });
}

export function undoMove(gameId?: string): Promise<GameState> {
  const suffix = gameId ? `?game_id=${encodeURIComponent(gameId)}` : "";
  return request<GameState>(`/api/undo${suffix}`, { method: "POST" });
}

export type AnalyzeResult = {
  bestmove: string;
  score?: number;
  mate?: number;
  pv?: string[];
  lines?: { pv?: string[]; score?: number; mate?: number; depth?: number }[];
  depth?: number;
  nps?: number;
  seldepth?: number;
};

export function hint(moves: string[], base_fen: string, multipv = 1, gameId?: string): Promise<AnalyzeResult> {
  const suffix = gameId ? `?game_id=${encodeURIComponent(gameId)}` : "";
  return request<AnalyzeResult>(`/api/hint${suffix}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ moves, base_fen, multipv }),
  });
}

export function analyze(moves: string[], base_fen: string, multipv = 3, gameId?: string): Promise<AnalyzeResult> {
  const suffix = gameId ? `?game_id=${encodeURIComponent(gameId)}` : "";
  return request<AnalyzeResult>(`/api/analyze${suffix}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ moves, base_fen, multipv }),
  });
}

export type UserProfile = {
  id: number;
  name: string;
};

export type Challenge = {
  id: string;
  from_id: number;
  to_id: number;
  from_name: string;
  to_name: string;
  base: number;
  inc: number;
  ts: number;
  game_id?: string;
};

export function registerUser(name: string, token?: string) {
  return request<{ token: string; user: UserProfile }>("/api/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, token }),
  });
}

export function fetchUsers(token?: string) {
  const suffix = token ? `?token=${encodeURIComponent(token)}` : "";
  return request<{ users: UserProfile[]; incoming: Challenge[]; outgoing: Challenge[] }>(`/api/users${suffix}`);
}

export function issueChallenge(token: string, target: number, base: number, inc: number, color?: "white" | "black") {
  return request<{ challenge: Challenge }>("/api/challenge", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, target, base, inc, color }),
  });
}

export function acceptChallenge(token: string, id: string) {
  return request<{ challenge: Challenge }>("/api/challenge/accept", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, id }),
  });
}

export function listGames() {
  return request<{ games: string[] }>("/api/games");
}
