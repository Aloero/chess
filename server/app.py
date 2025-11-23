import os
import secrets
import subprocess
import threading
import time
from pathlib import Path
from typing import Optional

from flask import Flask, jsonify, render_template, request


def _load_env_file(path: Path) -> None:
    """Load simple KEY=VALUE lines into os.environ if not already set."""
    if not path.exists():
        return
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        if key and key not in os.environ:
            os.environ[key] = val.strip()


ROOT = Path(__file__).resolve().parent.parent
_load_env_file(ROOT / "config.env")

try:
    import psutil
except Exception:  # noqa: BLE001
    psutil = None


ROOT = Path(__file__).resolve().parent.parent
GAME_ENGINE_PATH = Path(os.environ.get("GAME_ENGINE_BIN") or (ROOT / "chess"))
ANALYSIS_ENGINE_ENV = os.environ.get("ANALYSIS_ENGINE_BIN") or os.environ.get("ENGINE_BIN")
ANALYSIS_ENGINE_PATH = Path(ANALYSIS_ENGINE_ENV) if ANALYSIS_ENGINE_ENV else GAME_ENGINE_PATH


def _normalize_path(path: str) -> str:
    base = (path or "").strip()
    if not base or base == "/":
        return ""
    if not base.startswith("/"):
        base = "/" + base
    return base.rstrip("/")


BASE_PATH = _normalize_path(os.environ.get("WEB_PATH", ""))
STATIC_URL_PATH = f"{BASE_PATH}/static" if BASE_PATH else "/static"

USER_LOCK = threading.Lock()
USERS: dict[str, dict] = {}
CHALLENGES: dict[str, dict] = {}


def _now() -> float:
    return time.time()


def _prune_users(max_age: int = 240) -> None:
    cutoff = _now() - max_age
    stale = [tok for tok, user in USERS.items() if user.get("last_seen", 0) < cutoff]
    for tok in stale:
        USERS.pop(tok, None)


def _prune_challenges(max_age: int = 1200) -> None:
    cutoff = _now() - max_age
    stale = [cid for cid, ch in CHALLENGES.items() if ch.get("ts", 0) < cutoff]
    for cid in stale:
        CHALLENGES.pop(cid, None)


def _find_user_by_id(user_id: int) -> Optional[dict]:
    for user in USERS.values():
        if user.get("id") == user_id:
            return user
    return None


def _touch_user(user: dict) -> None:
    user["last_seen"] = _now()



class EngineProcess:
    def __init__(self, path: Path):
        if not path.exists():
            raise FileNotFoundError(f"Engine binary not found at {path}")
        self.proc = subprocess.Popen(
            [str(path)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
            bufsize=1,
        )
        self._ps = psutil.Process(self.proc.pid) if psutil else None
        self.lock = threading.Lock()
        self._init_uci()

    def _send(self, cmd: str):
        assert self.proc.stdin
        self.proc.stdin.write(cmd + "\n")
        self.proc.stdin.flush()

    def _read_line(self) -> str:
        assert self.proc.stdout
        line = self.proc.stdout.readline()
        return line.strip() if line else ""

    def _wait_for(self, prefix: str) -> str:
        while True:
            line = self._read_line()
            if line.startswith(prefix):
                return line

    def _init_uci(self):
        with self.lock:
            self._send("uci")
            self._wait_for("uciok")
            self._send("isready")
            self._wait_for("readyok")

    def reset(self):
        with self.lock:
            self._send("ucinewgame")
            self._send("isready")
            self._wait_for("readyok")

    def set_position(self, moves: list[str], base_fen: str = "startpos"):
        base = (base_fen or "startpos").strip()
        if base and base != "startpos":
            cmd = f"position fen {base}"
        else:
            cmd = "position startpos"
        if moves:
            cmd += " moves " + " ".join(moves)
        self._send(cmd)

    def legal_moves(self, moves: list[str], base_fen: str = "startpos") -> list[str]:
        with self.lock:
            self.set_position(moves, base_fen)
            self._send("legal")
            line = self._wait_for("legal")
        parts = line.split()
        return parts[1:] if len(parts) > 1 else []

    def fen(self, moves: list[str], base_fen: str = "startpos") -> str:
        with self.lock:
            self.set_position(moves, base_fen)
            self._send("fen")
            line = self._wait_for("fen")
        return line.split(" ", 1)[1]

    def in_check(self, moves: list[str], base_fen: str = "startpos") -> bool:
        with self.lock:
            self.set_position(moves, base_fen)
            self._send("check")
            line = self._wait_for("check")
        return line.endswith("1")

    def best_move(
        self,
        moves: list[str],
        movetime_ms: int,
        depth: int,
        base_fen: str = "startpos",
    ) -> tuple[str, Optional[int]]:
        last_score: Optional[int] = None
        with self.lock:
            self.set_position(moves, base_fen)
            if depth and depth > 0:
                self._send(f"go depth {depth}")
            else:
                self._send(f"go movetime {max(100, movetime_ms)}")
            while True:
                line = self._read_line()
                if line.startswith("info") and "score" in line:
                    parts = line.split()
                    if "score" in parts:
                        idx = parts.index("score")
                        if idx + 2 < len(parts):
                            if parts[idx + 1] == "cp":
                                try:
                                    last_score = int(parts[idx + 2])
                                except ValueError:
                                    pass
                            elif parts[idx + 1] == "mate":
                                try:
                                    mate_val = int(parts[idx + 2])
                                    last_score = 100000 if mate_val > 0 else -100000
                                except ValueError:
                                    pass
                if line.startswith("bestmove"):
                    parts = line.split()
                    return parts[1], last_score
                if line == "":
                    raise RuntimeError("Engine stopped unexpectedly")

    def analyze(
        self,
        moves: list[str],
        movetime_ms: int,
        depth: int,
        base_fen: str = "startpos",
        multipv: int = 1,
    ) -> dict:
        best = "0000"
        score: Optional[int] = None
        mate: Optional[int] = None
        pv: list[str] = []
        depth_seen: Optional[int] = None
        nodes: Optional[int] = None
        nps: Optional[int] = None
        seldepth: Optional[int] = None
        lines: dict[int, dict] = {}
        with self.lock:
            self.set_position(moves, base_fen)
            if multipv and multipv > 1:
                self._send(f"setoption name MultiPV value {max(1, multipv)}")
            if depth and depth > 0:
                self._send(f"go depth {depth}")
            else:
                self._send(f"go movetime {max(150, movetime_ms)}")
            while True:
                line = self._read_line()
                if line.startswith("info") and "score" in line:
                    parts = line.split()
                    mpv = 1
                    if "multipv" in parts:
                        try:
                            mpv = int(parts[parts.index("multipv") + 1])
                        except Exception:  # noqa: BLE001
                            mpv = 1
                    entry = lines.get(mpv, {})
                    if "score" in parts:
                        idx = parts.index("score")
                        if idx + 2 < len(parts):
                            if parts[idx + 1] == "cp":
                                try:
                                    entry["score"] = int(parts[idx + 2])
                                    entry["mate"] = None
                                except ValueError:
                                    pass
                            elif parts[idx + 1] == "mate":
                                try:
                                    entry["mate"] = int(parts[idx + 2])
                                except ValueError:
                                    pass
                    if "pv" in parts:
                        try:
                            pv_index = parts.index("pv")
                            entry["pv"] = parts[pv_index + 1 :]
                        except ValueError:
                            pass
                    if "depth" in parts:
                        try:
                            entry["depth"] = int(parts[parts.index("depth") + 1])
                        except Exception:  # noqa: BLE001
                            pass
                    if "seldepth" in parts:
                        try:
                            entry["seldepth"] = int(parts[parts.index("seldepth") + 1])
                        except Exception:  # noqa: BLE001
                            pass
                    if "nodes" in parts:
                        try:
                            entry["nodes"] = int(parts[parts.index("nodes") + 1])
                        except Exception:  # noqa: BLE001
                            pass
                    if "nps" in parts:
                        try:
                            entry["nps"] = int(parts[parts.index("nps") + 1])
                        except Exception:  # noqa: BLE001
                            pass
                    entry["index"] = mpv
                    lines[mpv] = entry
                if line.startswith("bestmove"):
                    parts = line.split()
                    best = parts[1]
                    break
                if line == "":
                    raise RuntimeError("Engine stopped unexpectedly")
            if multipv and multipv > 1:
                # вернуть MultiPV в 1, чтобы не влиять на следующие команды
                self._send("setoption name MultiPV value 1")
        ordered = [lines[k] for k in sorted(lines.keys())] if lines else []
        if ordered:
            score = ordered[0].get("score", score)
            mate = ordered[0].get("mate", mate)
            pv = ordered[0].get("pv", pv)
            depth_seen = ordered[0].get("depth", depth_seen)
            seldepth = ordered[0].get("seldepth", seldepth)
            nodes = ordered[0].get("nodes", nodes)
            nps = ordered[0].get("nps", nps)
        return {
            "bestmove": best,
            "score": score,
            "mate": mate,
            "pv": pv,
            "depth": depth_seen,
            "seldepth": seldepth,
            "nodes": nodes,
            "nps": nps,
            "lines": ordered,
        }

    def cpu_load(self) -> Optional[float]:
        if not self._ps:
            return None
        try:
            return self._ps.cpu_percent(interval=None)
        except Exception:  # noqa: BLE001
            return None


class GameState:
    def __init__(self):
        self.moves: list[str] = []
        self.player_color: str = "white"
        self.move_time_ms: int = 2000
        self.depth: int = 5
        self.mode: str = "time"  # "time" or "depth"
        self.adaptive: bool = False
        self.last_eval_cp: Optional[int] = None
        self.status: str = "playing"
        self.winner: Optional[str] = None
        self.base_fen: str = "startpos"
        self.base_turn: str = "w"
        self.white_side: str = "player"
        self.black_side: str = "stockfish"
        self.time_base_sec: int = 180
        self.time_increment_sec: int = 2

    def reset(
        self,
        player_color: str,
        move_time_ms: int,
        depth: int,
        mode: str,
        adaptive: bool,
        base_fen: str = "startpos",
        white_side: str = "player",
        black_side: str = "stockfish",
        time_base_sec: int = 180,
        time_increment_sec: int = 0,
    ):
        self.moves = []
        self.player_color = player_color
        self.move_time_ms = move_time_ms
        self.depth = depth
        self.mode = mode
        self.adaptive = adaptive
        self.last_eval_cp = None
        self.status = "playing"
        self.winner = None
        self.base_fen = base_fen or "startpos"
        self.base_turn = self._extract_turn(self.base_fen)
        self.white_side = white_side
        self.black_side = black_side
        self.time_base_sec = max(30, time_base_sec)
        self.time_increment_sec = max(0, time_increment_sec)

    @property
    def turn(self) -> str:
        start_is_white = self.base_turn != "b"
        if len(self.moves) % 2 == 0:
            return "white" if start_is_white else "black"
        return "black" if start_is_white else "white"

    @staticmethod
    def _extract_turn(fen: str) -> str:
        parts = fen.split()
        if len(parts) >= 2 and parts[1] in ("w", "b"):
            return parts[1]
        return "w"


app = Flask(
    __name__,
    static_folder="static",
    static_url_path=STATIC_URL_PATH,
    template_folder="templates",
)
game_engine = EngineProcess(GAME_ENGINE_PATH)
analysis_engine = EngineProcess(ANALYSIS_ENGINE_PATH) if ANALYSIS_ENGINE_PATH != GAME_ENGINE_PATH else game_engine
state = GameState()
state.reset("white", 2000, 5, "time", False)
game_engine.reset()
STATE_LOCK = threading.Lock()
LAST_ANALYSIS: Optional[dict] = None


def _prefixed(rule: str) -> str:
    return f"{BASE_PATH}{rule}"


def compute_status(moves: list[str], base_fen: str) -> dict:
    legal = game_engine.legal_moves(moves, base_fen)
    in_check = game_engine.in_check(moves, base_fen)
    side = "white" if GameState._extract_turn(base_fen) == "w" else "black"
    if len(moves) % 2 == 1:
        side = "black" if side == "white" else "white"
    status = "playing"
    winner = None
    if not legal:
        status = "checkmate" if in_check else "stalemate"
        if status == "checkmate":
            winner = "black" if side == "white" else "white"
    return {"legal": legal, "in_check": in_check, "status": status, "winner": winner}


def build_state_payload(meta: Optional[dict] = None, fen_str: Optional[str] = None) -> dict:
    meta = meta or compute_status(state.moves, state.base_fen)
    fen_str = fen_str or game_engine.fen(state.moves, state.base_fen)
    last_lines = LAST_ANALYSIS.get("lines") if isinstance(LAST_ANALYSIS, dict) else None
    return {
        "fen": fen_str,
        "moves": state.moves,
        "turn": state.turn,
        "legal_moves": meta["legal"],
        "in_check": meta["in_check"],
        "status": meta["status"],
        "winner": meta["winner"],
        "settings": {
            "player_color": state.player_color,
            "move_time_ms": state.move_time_ms,
            "depth": state.depth,
            "mode": state.mode,
            "adaptive": state.adaptive,
            "last_eval_cp": state.last_eval_cp,
            "base_fen": state.base_fen,
            "white_side": state.white_side,
            "black_side": state.black_side,
            "last_lines": last_lines,
            "time_base_sec": state.time_base_sec,
            "time_increment_sec": state.time_increment_sec,
        },
    }


def _engine_for_side(role: str) -> EngineProcess:
    return analysis_engine if role == "stockfish" else game_engine


def _maybe_engine_play_locked() -> dict:
    meta = compute_status(state.moves, state.base_fen)
    iterations = 0
    max_loops = 200
    while meta["status"] == "playing":
        current_side = state.turn
        role = state.white_side if current_side == "white" else state.black_side
        if role == "player":
            break
        if iterations > max_loops:
            break
        movetime = state.move_time_ms if state.mode == "time" else 0
        depth_val = state.depth if state.mode == "depth" else 0
        if role == "stockfish" and state.adaptive and state.last_eval_cp is not None:
            delta = max(-800, min(800, state.last_eval_cp))
            if state.mode == "time":
                factor = 1.0 - 0.35 * (delta / 800.0)
                if delta < 0:
                    factor = 1.0 + 0.35 * (-delta / 800.0)
                movetime = int(max(150, min(state.move_time_ms * 2, state.move_time_ms * factor)))
            else:
                factor = 1.0 - 0.3 * (delta / 800.0)
                if delta < 0:
                    factor = 1.0 + 0.3 * (-delta / 800.0)
                depth_val = max(2, min(int(state.depth * factor), state.depth * 2))
        engine = _engine_for_side(role)
        mv, score = engine.best_move(state.moves, movetime, depth_val, state.base_fen)
        if mv == "0000":
            break
        state.moves.append(mv)
        if engine is analysis_engine:
            state.last_eval_cp = score
        meta = compute_status(state.moves, state.base_fen)
        if meta["status"] != "playing":
            break
        iterations += 1
    return meta


@app.route(_prefixed("/"))
def index():
    return render_template(
        "index.html",
        base_path=BASE_PATH,
        static_path=STATIC_URL_PATH,
    )


if BASE_PATH:
    app.add_url_rule(BASE_PATH, endpoint="index_base", view_func=index)


@app.get(_prefixed("/api/state"))
def api_state():
    with STATE_LOCK:
        # если обе стороны — движки, позволяем им ходить при запросе состояния
        if state.white_side != "player" and state.black_side != "player":
            meta = _maybe_engine_play_locked()
        else:
            meta = compute_status(state.moves, state.base_fen)
        fen_str = game_engine.fen(state.moves, state.base_fen)
        return jsonify(build_state_payload(meta, fen_str))


@app.post(_prefixed("/api/new"))
def api_new():
    data = request.get_json(force=True)
    player_color = data.get("player_color", "white")
    move_time_ms = int(data.get("move_time_ms", 2000))
    depth = int(data.get("depth", 5))
    mode = data.get("mode", "time")
    adaptive = bool(data.get("adaptive", False))
    initial_fen = data.get("initial_fen", "startpos") or "startpos"
    white_side = data.get("white_side", "player")
    black_side = data.get("black_side", "stockfish")
    time_base_sec = int(data.get("time_base_sec", 180))
    time_increment_sec = int(data.get("time_increment_sec", 0))
    with STATE_LOCK:
        global LAST_ANALYSIS
        state.reset(
            player_color,
            move_time_ms,
            depth,
            mode,
            adaptive,
            initial_fen,
            white_side,
            black_side,
            time_base_sec,
            time_increment_sec,
        )
        game_engine.reset()
        LAST_ANALYSIS = None
        meta = _maybe_engine_play_locked()
        fen_str = game_engine.fen(state.moves, state.base_fen)
        payload = build_state_payload(meta, fen_str)
    return jsonify(payload)


@app.post(_prefixed("/api/move"))
def api_move():
    data = request.get_json(force=True)
    move = data.get("move", "").strip()
    if len(move) < 4:
        return jsonify({"error": "invalid move"}), 400
    with STATE_LOCK:
        current_role = state.white_side if state.turn == "white" else state.black_side
        if current_role != "player":
            return jsonify({"error": "now engine turn"}), 400
        legal = game_engine.legal_moves(state.moves, state.base_fen)
        if move not in legal:
            return jsonify({"error": "illegal move"}), 400
        engine_start_idx = len(state.moves) + 1
        state.moves.append(move)
        meta = _maybe_engine_play_locked()
        engine_move = None
        if len(state.moves) > engine_start_idx:
            engine_move = state.moves[engine_start_idx]
        fen_str = game_engine.fen(state.moves, state.base_fen)
        payload = build_state_payload(meta, fen_str)
        payload["engine_move"] = engine_move
        return jsonify(payload)


@app.get(_prefixed("/health"))
def health():
    return {"ok": True}


@app.post(_prefixed("/api/undo"))
def api_undo():
    data = request.get_json(force=True, silent=True) or {}
    with STATE_LOCK:
        if not state.moves:
            return api_state()
        # remove last move and ensure player's turn
        state.moves.pop()
        # roll back until ход игрока (если есть)
        while state.moves and (state.white_side if state.turn == "white" else state.black_side) != "player":
            state.moves.pop()
        state.last_eval_cp = None
        meta = compute_status(state.moves, state.base_fen)
        fen_str = game_engine.fen(state.moves, state.base_fen)
        return jsonify(build_state_payload(meta, fen_str))


@app.post(_prefixed("/api/analyze"))
def api_analyze():
    data = request.get_json(force=True, silent=True) or {}
    moves = data.get("moves", state.moves)
    mode = data.get("mode", state.mode)
    move_time_ms = int(data.get("move_time_ms", state.move_time_ms))
    depth = int(data.get("depth", state.depth))
    base_fen = data.get("base_fen", state.base_fen)
    multipv = max(1, min(5, int(data.get("multipv", 1))))
    movetime = move_time_ms if mode == "time" else 0
    depth_val = depth if mode == "depth" else 0
    try:
        global LAST_ANALYSIS
        result = analysis_engine.analyze(moves, movetime, depth_val, base_fen, multipv)
        result["base_fen"] = base_fen
        state.last_eval_cp = result.get("score", state.last_eval_cp)
        LAST_ANALYSIS = result
        return jsonify(result)
    except Exception as exc:  # noqa: BLE001
        return jsonify({"error": str(exc)}), 500


@app.post(_prefixed("/api/hint"))
def api_hint():
    data = request.get_json(force=True, silent=True) or {}
    moves = data.get("moves", state.moves)
    base_fen = data.get("base_fen", state.base_fen)
    # быстрый совет по умолчанию — чуть более короткий, чтобы не блокировать UI
    move_time_ms = int(data.get("move_time_ms", 1200 if state.mode == "time" else state.move_time_ms))
    depth = int(data.get("depth", state.depth if state.mode == "depth" else 0))
    multipv = max(1, min(5, int(data.get("multipv", 1))))
    try:
        global LAST_ANALYSIS
        result = analysis_engine.analyze(moves, move_time_ms, depth, base_fen, multipv)
        LAST_ANALYSIS = result
        return jsonify(result)
    except Exception as exc:  # noqa: BLE001
        return jsonify({"error": str(exc)}), 500


@app.get(_prefixed("/api/engine_stats"))
def api_engine_stats():
    with STATE_LOCK:
        load = analysis_engine.cpu_load()
        payload = {
            "stockfish_cpu": load,
            "engine_pid": analysis_engine.proc.pid if analysis_engine and analysis_engine.proc else None,
            "last_eval_cp": state.last_eval_cp,
            "moves_played": len(state.moves),
            "last_analysis": LAST_ANALYSIS,
        }
    return jsonify(payload)


@app.post(_prefixed("/api/register"))
def api_register():
    data = request.get_json(force=True, silent=True) or {}
    name = (data.get("name") or "Гость").strip() or "Гость"
    token = data.get("token")
    with USER_LOCK:
        _prune_users()
        if token and token in USERS:
            user = USERS[token]
            user["name"] = name
            _touch_user(user)
        else:
            token = secrets.token_hex(16)
            next_id = max([u["id"] for u in USERS.values()] or [0]) + 1
            user = {"id": next_id, "name": name, "token": token}
            _touch_user(user)
            USERS[token] = user
    return jsonify({"token": token, "user": {"id": user["id"], "name": user["name"]}})


@app.get(_prefixed("/api/users"))
def api_users():
    token = request.args.get("token", "")
    incoming = []
    outgoing = []
    with USER_LOCK:
        _prune_users()
        _prune_challenges()
        user = USERS.get(token)
        if user:
            _touch_user(user)
        active = [
            {"id": u["id"], "name": u.get("name", "Гость")}
            for u in USERS.values()
            if _now() - u.get("last_seen", 0) < 260
        ]
        if user:
            for ch in CHALLENGES.values():
                if ch.get("to_id") == user["id"]:
                    incoming.append(ch)
                if ch.get("from_id") == user["id"]:
                    outgoing.append(ch)
    return jsonify({"users": active, "incoming": incoming, "outgoing": outgoing})


@app.post(_prefixed("/api/challenge"))
def api_challenge():
    data = request.get_json(force=True, silent=True) or {}
    token = data.get("token", "")
    target_id = int(data.get("target", 0))
    base = max(30, int(data.get("base", 180)))
    inc = max(0, int(data.get("inc", 0)))
    with USER_LOCK:
        _prune_users()
        _prune_challenges()
        user = USERS.get(token)
        if not user:
            return jsonify({"error": "unauthorized"}), 401
        target = _find_user_by_id(target_id)
        if not target:
            return jsonify({"error": "оппонент не найден"}), 404
        if target["id"] == user["id"]:
            return jsonify({"error": "нельзя вызвать себя"}), 400
        cid = secrets.token_hex(8)
        challenge = {
            "id": cid,
            "from_id": user["id"],
            "to_id": target["id"],
            "from_name": user.get("name"),
            "to_name": target.get("name"),
            "base": base,
            "inc": inc,
            "ts": _now(),
        }
        CHALLENGES[cid] = challenge
    return jsonify({"challenge": challenge})


@app.post(_prefixed("/api/challenge/accept"))
def api_challenge_accept():
    data = request.get_json(force=True, silent=True) or {}
    token = data.get("token", "")
    cid = data.get("id", "")
    with USER_LOCK:
        _prune_users()
        _prune_challenges()
        user = USERS.get(token)
        if not user:
            return jsonify({"error": "unauthorized"}), 401
        challenge = CHALLENGES.get(cid)
        if not challenge:
            return jsonify({"error": "вызов не найден"}), 404
        if challenge.get("to_id") != user["id"]:
            return jsonify({"error": "не ваш вызов"}), 403
        CHALLENGES.pop(cid, None)
    return jsonify({"challenge": challenge})


def main():
    port = int(os.environ.get("PORT", "8000"))
    app.run(host="0.0.0.0", port=port, debug=False)


if __name__ == "__main__":
    main()
