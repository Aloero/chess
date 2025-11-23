const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const pieceIcons = {
  p: "♟",
  r: "♜",
  n: "♞",
  b: "♝",
  q: "♛",
  k: "♚",
  P: "♙",
  R: "♖",
  N: "♘",
  B: "♗",
  Q: "♕",
  K: "♔",
};

const initialEditorState = () => ({
  active: false,
  board: {},
  selectedPiece: "P",
  sideToMove: "w",
  castling: { K: true, Q: true, k: true, q: true },
  halfmove: 0,
  fullmove: 1,
});

const state = {
  orientation: "white",
  selected: null,
  board: {},
  legalMoves: [],
  moves: [],
  turn: "white",
  inCheck: false,
  status: "playing",
  winner: null,
  settings: {
    player_color: "white",
    move_time_ms: 2000,
    depth: 5,
    mode: "time",
    adaptive: false,
    base_fen: "startpos",
    white_side: "player",
    black_side: "stockfish",
    last_eval_cp: null,
    last_lines: [],
    time_base_sec: 180,
    time_increment_sec: 2,
  },
  pendingPromotion: null,
  promoContext: null,
  premoveQueue: [],
  analysisOn: false,
  analysisData: null,
  evalBarEnabled: true,
  hint: null,
  sides: { white: "player", black: "stockfish" },
  baseFen: "startpos",
  editor: initialEditorState(),
  dragging: null,
  multipvCount: 3,
  user: null,
  challenges: { incoming: [], outgoing: [] },
};

const boardEl = document.getElementById("board");
const moveListEl = document.getElementById("moveList");
const statusBar = document.getElementById("statusBar");
const turnBadge = document.getElementById("turnBadge");
const checkBadge = document.getElementById("checkBadge");
const newGameBtn = document.getElementById("newGameBtn");
const refreshBtn = document.getElementById("refreshBtn");
const refreshMovesBtn = document.getElementById("refreshMoves");
const undoBtn = document.getElementById("undoBtn");
const hintBtn = document.getElementById("hintBtn");
const hintInlineBtn = document.getElementById("hintInlineBtn");
const analysisToggle = document.getElementById("analysisToggle");
const analysisToggleInline = document.getElementById("analysisToggleInline");
const analysisBtn = document.getElementById("analysisBtn");
const analysisBtnInline = document.getElementById("analysisBtnInline");
const evalToggle = document.getElementById("evalToggle");
const flipBtn = document.getElementById("flipBtn");
const editorToggle = document.getElementById("editorToggle");
const promotionModal = document.getElementById("promotionModal");
const cancelPromo = document.getElementById("cancelPromo");
const adaptiveCheckbox = document.getElementById("adaptive");
const modeInputs = Array.from(document.querySelectorAll('input[name="mode"]'));
const colorInputs = Array.from(document.querySelectorAll('input[name="color"]'));
const evalFill = document.getElementById("evalFill");
const evalScoreEl = document.getElementById("evalScore");
const evalColumn = document.getElementById("evalColumn");
const boardRow = document.getElementById("boardRow");
const whiteSideSelect = document.getElementById("whiteSide");
const blackSideSelect = document.getElementById("blackSide");
const whiteSideLabel = document.getElementById("whiteSideLabel");
const blackSideLabel = document.getElementById("blackSideLabel");
const cpuLoadEl = document.getElementById("cpuLoad");
const statDepthEl = document.getElementById("statDepth");
const statNpsEl = document.getElementById("statNps");
const cpuProgress = document.getElementById("cpuProgress");
const evalBox = document.getElementById("evalBox");
const linesListEl = document.getElementById("linesList");
const multipvCountInput = document.getElementById("multipvCount");
const evalProgress = document.getElementById("evalProgress");
const piecePalette = document.getElementById("piecePalette");
const clearBoardBtn = document.getElementById("clearBoardBtn");
const startPosBtn = document.getElementById("startPosBtn");
const applyEditorBtn = document.getElementById("applyEditorBtn");
const sideTabs = Array.from(document.querySelectorAll('#sideTabs button'));
const tabBodies = Array.from(document.querySelectorAll('.tab-body'));
const dragGhost = document.getElementById("dragGhost");
const castleK = document.getElementById("castleK");
const castleQ = document.getElementById("castleQ");
const castlek = document.getElementById("castlek");
const castleq = document.getElementById("castleq");
const lineBox = document.getElementById("lineBox");
const accountName = document.getElementById("accountName");
const usernameInput = document.getElementById("usernameInput");
const registerBtn = document.getElementById("registerBtn");
const saveUserBtn = document.getElementById("saveUserBtn");
const activeUsersEl = document.getElementById("activeUsers");
const incomingChallengesEl = document.getElementById("incomingChallenges");
const refreshUsersBtn = document.getElementById("refreshUsersBtn");
const timeBaseInput = document.getElementById("timeBase");
const timeIncrementInput = document.getElementById("timeIncrement");
const timeBaseInline = document.getElementById("timeBaseInline");
const timeIncrementInline = document.getElementById("timeIncrementInline");
const timePresets = Array.from(document.querySelectorAll("#timePresets button"));
const timePresetsInline = Array.from(document.querySelectorAll("#timePresetsInline button"));
const menuToggle = document.getElementById("menuToggle");
const menuClose = document.getElementById("menuClose");
const menuOverlay = document.getElementById("menuOverlay");
const menuNavButtons = Array.from(document.querySelectorAll(".menu-nav [data-scroll]"));
const homeScreen = document.getElementById("homeScreen");
const homePlayBtn = document.getElementById("homePlayBtn");
const homeEditorBtn = document.getElementById("homeEditorBtn");
const homeToBoardBtn = document.getElementById("homeToBoardBtn");
const homeCloseBtn = document.getElementById("homeCloseBtn");
const homeUsernameInput = document.getElementById("homeUsername");
const homeRegisterBtn = document.getElementById("homeRegisterBtn");
const homeRefreshUsersBtn = document.getElementById("homeRefreshUsers");
const homeUsersEl = document.getElementById("homeUsers");
const backBtn = document.querySelector(".appbar-left .icon-btn");
const settingsBtn = document.querySelector('.appbar-right .icon-btn[aria-label="Настройки"]');

let analysisTimer = null;
let stateSyncing = false;
const API_BASE = window.BASE_PATH || "";
const apiUrl = (path) => `${API_BASE}${path}`;

function showStatus(text, tone = "info") {
  statusBar.textContent = text;
  statusBar.classList.remove("warn", "error");
  if (tone === "warn") statusBar.classList.add("warn");
  if (tone === "error") statusBar.classList.add("error");
}

function syncModeFields() {
  const mode = modeInputs.find((el) => el.checked)?.value || "time";
  const moveTimeInput = document.getElementById("moveTime");
  const depthInput = document.getElementById("depth");
  const timeFields = Array.from(document.querySelectorAll(".field-time"));
  const depthField = document.querySelector(".field-depth");
  const timePickers = Array.from(document.querySelectorAll(".time-pickers"));
  const isTime = mode === "time";
  moveTimeInput.disabled = !isTime;
  depthInput.disabled = isTime;
  timeFields.forEach((field) => {
    field.style.display = isTime ? "flex" : "none";
  });
  timePickers.forEach((field) => {
    field.style.display = isTime ? "block" : "none";
  });
  if (depthField) depthField.style.display = isTime ? "none" : "flex";
}

function setSelectValue(select, value) {
  if (!select) return;
  Array.from(select.options).forEach((opt) => {
    opt.selected = opt.value === value;
  });
}

function setRadioValue(name, value) {
  const radios = Array.from(document.querySelectorAll(`input[name="${name}"]`));
  radios.forEach((r) => {
    r.checked = r.value === value;
  });
}

function normalizeNumber(val, fallback) {
  const num = Number(val);
  return Number.isFinite(num) ? num : fallback;
}

function computeMoveTimeMs(baseSec, incSec) {
  const safeBase = Math.max(0, baseSec);
  const safeInc = Math.max(0, incSec);
  // приблизительный расчет времени на ход под заданный контроль
  return Math.max(600, Math.min(12000, Math.round(safeBase * 20 + safeInc * 400 + 800)));
}

function syncTimeControl(baseSec, incSec) {
  const baseMinutes = Math.max(0.5, baseSec / 60);
  const inc = Math.max(0, incSec);
  const fmt = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
  if (timeBaseInput) timeBaseInput.value = fmt(baseMinutes);
  if (timeIncrementInput) timeIncrementInput.value = inc;
  if (timeBaseInline) timeBaseInline.value = fmt(baseMinutes);
  if (timeIncrementInline) timeIncrementInline.value = inc;
  state.settings.time_base_sec = Math.round(baseMinutes * 60);
  state.settings.time_increment_sec = Math.round(inc);
  const derived = computeMoveTimeMs(state.settings.time_base_sec, state.settings.time_increment_sec);
  const moveTimeInput = document.getElementById("moveTime");
  if (moveTimeInput) moveTimeInput.value = derived;
  return { baseSec: state.settings.time_base_sec, incSec: state.settings.time_increment_sec, derived };
}

function getTimeControl() {
  const baseSource = timeBaseInline?.value ?? timeBaseInput?.value ?? state.settings.time_base_sec / 60;
  const incSource = timeIncrementInline?.value ?? timeIncrementInput?.value ?? state.settings.time_increment_sec;
  const baseMinutes = Math.max(0.5, normalizeNumber(baseSource, 3));
  const incSec = Math.max(0, normalizeNumber(incSource, 2));
  const baseSec = Math.round(baseMinutes * 60);
  return syncTimeControl(baseSec, incSec);
}

function applyTimePreset(baseSec, incSec) {
  syncTimeControl(baseSec, incSec);
  showStatus(`Контроль ${Math.round(baseSec / 60)}+${incSec} выбран`);
}

function fenToMap(fen) {
  const [placement] = fen.split(" ");
  const rows = placement.split("/");
  const map = {};
  for (let r = 0; r < 8; r++) {
    let file = 0;
    for (const ch of rows[r]) {
      if (!Number.isNaN(Number(ch))) {
        file += Number(ch);
      } else {
        const sq = String.fromCharCode(97 + file) + (8 - r);
        map[sq] = ch;
        file++;
      }
    }
  }
  return map;
}

function fenToEditorState(fen) {
  const normalized = fen === "startpos" ? START_FEN : fen;
  const parts = normalized.split(" ");
  return {
    active: true,
    board: fenToMap(normalized),
    selectedPiece: "P",
    sideToMove: parts[1] || "w",
    castling: {
      K: (parts[2] || "").includes("K"),
      Q: (parts[2] || "").includes("Q"),
      k: (parts[2] || "").includes("k"),
      q: (parts[2] || "").includes("q"),
    },
    halfmove: Number(parts[4] || 0) || 0,
    fullmove: Number(parts[5] || 1) || 1,
  };
}

function mapToFen(boardMap, meta) {
  const files = ["a", "b", "c", "d", "e", "f", "g", "h"];
  const rows = [];
  for (let rank = 8; rank >= 1; rank--) {
    let row = "";
    let empty = 0;
    for (const f of files) {
      const sq = f + rank;
      const piece = boardMap[sq];
      if (piece) {
        if (empty > 0) {
          row += empty;
          empty = 0;
        }
        row += piece;
      } else {
        empty += 1;
      }
    }
    if (empty > 0) row += empty;
    rows.push(row || "8");
  }
  const castling = ["K", "Q", "k", "q"].filter((c) => meta.castling?.[c]).join("") || "-";
  const ep = meta.enpassant || "-";
  return `${rows.join("/")} ${meta.sideToMove || "w"} ${castling} ${ep} ${meta.halfmove ?? 0} ${meta.fullmove ?? 1}`;
}

function getBoardMap() {
  return state.editor.active ? state.editor.board : state.board;
}

function pieceColor(piece) {
  if (!piece) return null;
  return piece === piece.toUpperCase() ? "white" : "black";
}

function isPlayersTurn() {
  const sideRole = state.sides[state.turn] || "player";
  const bothPlayers = state.sides.white === "player" && state.sides.black === "player";
  if (bothPlayers) return true;
  return sideRole === "player" && state.turn === state.settings.player_color;
}

function isPlayersPiece(square) {
  const board = getBoardMap();
  const piece = board[square];
  if (!piece) return false;
  const color = pieceColor(piece);
  const sideRole = state.sides[color] || "player";
  const bothPlayers = state.sides.white === "player" && state.sides.black === "player";
  if (bothPlayers) return sideRole === "player";
  return sideRole === "player" && color === state.settings.player_color;
}

function formatEval(score, mate) {
  if (mate !== null && mate !== undefined) return `M${mate}`;
  if (score === null || score === undefined) return "–";
  const pawn = (score / 100).toFixed(2);
  return (score > 0 ? "+" : "") + pawn;
}

function evalToPercent(score, mate) {
  if (mate !== null && mate !== undefined) return mate > 0 ? 100 : 0;
  const cp = Number(score || 0);
  const clamped = Math.max(-900, Math.min(900, cp));
  return 50 + (clamped / 900) * 50;
}

function renderLines(lines) {
  if (!linesListEl) return;
  linesListEl.innerHTML = "";
  const list = Array.isArray(lines) ? lines.slice(0, state.multipvCount || 1) : [];
  if (!list.length) {
    linesListEl.innerHTML = `<div class="muted small">Нет линий</div>`;
    if (lineBox) lineBox.textContent = "Нет анализа";
    return;
  }
  list.forEach((line, idx) => {
    const row = document.createElement("div");
    row.className = "line-row";
    const id = document.createElement("div");
    id.className = "idx";
    id.textContent = idx + 1;
    const pv = document.createElement("div");
    pv.className = "pv";
    pv.textContent = (line.pv || []).join(" ");
    const evalEl = document.createElement("div");
    evalEl.className = "eval";
    evalEl.textContent = formatEval(line.score, line.mate);
    row.appendChild(id);
    row.appendChild(pv);
    row.appendChild(evalEl);
    linesListEl.appendChild(row);
  });
  const head = list[0];
  if (lineBox) {
    if (head?.pv?.length) {
      lineBox.textContent = head.pv.join(" ");
    } else if (head?.bestmove) {
      lineBox.textContent = head.bestmove;
    } else {
      lineBox.textContent = "Нет анализа";
    }
  }
}

function renderEvalBar() {
  if (!evalColumn) return;
  if (boardRow) boardRow.classList.toggle("no-eval", !state.evalBarEnabled);
  evalColumn.style.display = state.evalBarEnabled ? "flex" : "none";
  if (!state.evalBarEnabled) return;
  const score = state.analysisData?.score ?? state.settings.last_eval_cp;
  const mate = state.analysisData?.mate;
  const percent = evalToPercent(score, mate);
  const bar = evalColumn.querySelector(".eval-bar-vert");
  if (bar) {
    const vertical = bar.clientHeight >= bar.clientWidth;
    if (vertical) {
      evalFill.style.height = `${percent}%`;
      evalFill.style.width = "100%";
      evalFill.style.bottom = "0";
      evalFill.style.left = "0";
    } else {
      evalFill.style.width = `${percent}%`;
      evalFill.style.height = "100%";
      evalFill.style.left = "0";
    }
  }
  if (evalScoreEl) evalScoreEl.textContent = formatEval(score, mate);
  if (evalProgress) evalProgress.style.width = `${percent}%`;
}

function setAnalysis(data) {
  state.analysisData = data;
  if (data?.lines) state.settings.last_lines = data.lines;
  evalBox.textContent = formatEval(data?.score, data?.mate);
  const depthText = data?.depth ? `d${data.depth}` : "";
  if (statDepthEl && data?.depth) statDepthEl.textContent = `d${data.depth}`;
  if (statNpsEl && data?.nps) statNpsEl.textContent = data.nps.toLocaleString("ru-RU");
  if (data?.lines?.length) {
    renderLines(data.lines);
  } else {
    renderLines(data?.pv ? [{ pv: data.pv || [], score: data.score, mate: data.mate }] : []);
  }
  renderEvalBar();
}

function stopAnalysis() {
  state.analysisOn = false;
  if (analysisTimer) {
    clearTimeout(analysisTimer);
    analysisTimer = null;
  }
  if (analysisBtn) analysisBtn.textContent = "Живой анализ";
  if (analysisBtnInline) analysisBtnInline.textContent = "Старт/стоп";
}

async function runAnalysis() {
  if (!state.analysisOn) return;
  try {
    const mode = modeInputs.find((el) => el.checked)?.value || "time";
    const payload = {
      moves: state.moves,
      mode,
      move_time_ms: Number(document.getElementById("moveTime").value || 2000),
      depth: Number(document.getElementById("depth").value || 5),
      base_fen: state.baseFen,
      multipv: state.multipvCount || 1,
    };
    const res = await fetch(apiUrl("/api/analyze"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!data.error) setAnalysis(data);
  } catch (e) {
    // swallow errors to keep loop alive
  } finally {
    if (state.analysisOn) {
      analysisTimer = setTimeout(runAnalysis, 1600);
    }
  }
}

function toggleAnalysis() {
  if (state.analysisOn) {
    stopAnalysis();
    return;
  }
  state.analysisOn = true;
  if (analysisBtn) analysisBtn.textContent = "Стоп анализа";
  if (analysisBtnInline) analysisBtnInline.textContent = "Стоп анализа";
  runAnalysis();
}

function toggleEvalBar() {
  state.evalBarEnabled = !state.evalBarEnabled;
  const label = state.evalBarEnabled ? "Бар включен" : "Бар выключен";
  if (evalToggle) evalToggle.textContent = label;
  if (analysisToggle) analysisToggle.textContent = state.evalBarEnabled ? "Бар анализа" : "Бар скрыт";
  if (analysisToggleInline) analysisToggleInline.textContent = label;
  renderEvalBar();
}

function cloneBoard(board) {
  return { ...board };
}

function applyLocalMove(boardMap, move) {
  const from = move.slice(0, 2);
  const to = move.slice(2, 4);
  const promo = move.length === 5 ? move[4] : null;
  const piece = boardMap[from];
  if (!piece) return;
  const isPawn = piece.toLowerCase() === "p";
  const fromFile = from.charCodeAt(0);
  const toFile = to.charCodeAt(0);
  const toRank = Number(to[1]);
  if (isPawn && fromFile !== toFile && !boardMap[to]) {
    const dir = piece === piece.toUpperCase() ? -1 : 1;
    const capSq = `${to[0]}${toRank + dir}`;
    delete boardMap[capSq];
  }
  if (piece.toLowerCase() === "k" && Math.abs(fromFile - toFile) === 2) {
    if (to === "g1") {
      boardMap["f1"] = boardMap["h1"];
      delete boardMap["h1"];
    } else if (to === "c1") {
      boardMap["d1"] = boardMap["a1"];
      delete boardMap["a1"];
    } else if (to === "g8") {
      boardMap["f8"] = boardMap["h8"];
      delete boardMap["h8"];
    } else if (to === "c8") {
      boardMap["d8"] = boardMap["a8"];
      delete boardMap["a8"];
    }
  }
  delete boardMap[from];
  boardMap[to] = promo ? (piece === piece.toUpperCase() ? promo.toUpperCase() : promo) : piece;
}

function renderBoard() {
  boardEl.innerHTML = "";
  const boardMap = getBoardMap();
  const files = state.orientation === "white" ? ["a", "b", "c", "d", "e", "f", "g", "h"] : ["h", "g", "f", "e", "d", "c", "b", "a"];
  const ranks = state.orientation === "white" ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8];
  const lastMove = state.moves[state.moves.length - 1];
  const lastFrom = lastMove ? lastMove.slice(0, 2) : null;
  const lastTo = lastMove ? lastMove.slice(2, 4) : null;
  const lastMover = state.moves.length % 2 === 1 ? "white" : "black";
  const opponentMove = lastMover !== state.settings.player_color;
  const canAct = isPlayersTurn();
  const selectedTargets =
    state.selected && canAct && !state.editor.active
      ? state.legalMoves.filter((m) => m.startsWith(state.selected)).map((m) => m.slice(2, 4))
      : [];
  const premoveSquares = new Set();
  state.premoveQueue.forEach((m) => {
    if (m?.length >= 4) {
      premoveSquares.add(m.slice(0, 2));
      premoveSquares.add(m.slice(2, 4));
    }
  });
  for (const r of ranks) {
    for (const f of files) {
      const sq = f + r;
      const isLight = (f.charCodeAt(0) - 97 + r) % 2 === 0;
      const div = document.createElement("div");
      div.className = `square ${isLight ? "light" : "dark"}`;
      div.dataset.square = sq;
      const piece = boardMap[sq];
      if (piece) {
        const label = document.createElement("span");
        label.textContent = pieceIcons[piece] || piece;
        label.className = `piece ${piece === piece.toUpperCase() ? "white" : "black"}`;
        div.appendChild(label);
      }

      if (!state.editor.active) {
        if (state.selected === sq) div.classList.add("selected");
        if (lastFrom === sq || lastTo === sq) {
          div.classList.add("lastmove");
          if (opponentMove) div.classList.add("enemy-move");
        }
        if (state.selected && selectedTargets.includes(sq) && state.selected !== sq) {
          div.classList.add("highlight");
          const dot = document.createElement("div");
          if (boardMap[sq]) {
            dot.className = "move-ring";
          } else {
            dot.className = "move-dot";
          }
          div.appendChild(dot);
        }
        if (premoveSquares.has(sq)) {
          div.classList.add("premove");
        }
        if (state.hint && (state.hint.from === sq || state.hint.to === sq)) {
          div.classList.add("hint");
        }
      }

      div.addEventListener("click", () => onSquareClick(sq));
      div.addEventListener("pointerdown", (e) => startDrag(e, sq));
      boardEl.appendChild(div);
    }
  }
}

function updateMoveList() {
  moveListEl.innerHTML = "";
  for (let i = 0; i < state.moves.length; i += 2) {
    const li = document.createElement("li");
    const whiteMove = state.moves[i] || "";
    const blackMove = state.moves[i + 1] || "";
    li.textContent = `${whiteMove}${blackMove ? "   " + blackMove : ""}`;
    if (i >= state.moves.length - 2) li.classList.add("latest");
    moveListEl.appendChild(li);
  }
}

function needsPromotion(from, to) {
  const piece = state.board[from];
  if (!piece) return false;
  const isPawn = piece.toLowerCase() === "p";
  const targetRank = Number(to[1]);
  return isPawn && (targetRank === 8 || targetRank === 1);
}

function openPromotion(moveBase, isPremove = false) {
  state.pendingPromotion = moveBase;
  state.promoContext = { moveBase, isPremove };
  promotionModal.hidden = false;
}

function closePromotion() {
  state.pendingPromotion = null;
  state.promoContext = null;
  promotionModal.hidden = true;
}

async function sendMove(move, { optimistic = true } = {}) {
  const snapshot = {
    board: cloneBoard(state.board),
    moves: [...state.moves],
    turn: state.turn,
    selected: state.selected,
  };

  if (optimistic) {
    applyLocalMove(state.board, move);
    state.moves.push(move);
    state.turn = state.turn === "white" ? "black" : "white";
    state.selected = null;
    renderBoard();
    updateMoveList();
    showStatus("Отправляем ход...");
  }

  let res;
  try {
    res = await fetch(apiUrl("/api/move"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ move }),
    });
  } catch (e) {
    Object.assign(state, snapshot);
    renderBoard();
    updateMoveList();
    showStatus("Сеть недоступна, попробуйте еще раз", "error");
    return;
  }
  if (!res.ok) {
    Object.assign(state, snapshot);
    renderBoard();
    updateMoveList();
    const err = await res.json().catch(() => ({}));
    showStatus(err.error || "Ход не принят", "error");
    return;
  }
  const data = await res.json();
  if (data.error) {
    showStatus(data.error, "warn");
  }
  state.hint = null;
  handleState(data);
}

function handleEditorSquare(square) {
  const piece = state.editor.selectedPiece;
  if (piece === "erase") {
    delete state.editor.board[square];
  } else {
    state.editor.board[square] = piece;
  }
  renderBoard();
}

function pseudoLegalMove(boardMap, move, color) {
  if (!move || move.length < 4) return false;
  const from = move.slice(0, 2);
  const to = move.slice(2, 4);
  const piece = boardMap[from];
  if (!piece) return false;
  if (pieceColor(piece) !== color) return false;
  const targetPiece = boardMap[to];
  if (targetPiece && pieceColor(targetPiece) === color) return false;
  const fileDiff = to.charCodeAt(0) - from.charCodeAt(0);
  const rankDiff = Number(to[1]) - Number(from[1]);
  const lower = piece.toLowerCase();
  if (lower === "p") {
    const dir = color === "white" ? 1 : -1;
    const startRank = color === "white" ? 2 : 7;
    // движение вперед
    if (fileDiff === 0) {
      if (targetPiece) return false;
      if (rankDiff === dir) return true;
      if (rankDiff === 2 * dir && Number(from[1]) === startRank) {
        const midRank = Number(from[1]) + dir;
        const midSq = `${from[0]}${midRank}`;
        if (boardMap[midSq]) return false;
        return true;
      }
      return false;
    }
    // взятия по диагонали
    if (Math.abs(fileDiff) === 1 && rankDiff === dir) {
      return !!targetPiece;
    }
    return false;
  }
  return true;
}

function tryMove(from, to) {
  if (state.editor.active) {
    // в редакторе — просто переставляем фигуру
    if (state.editor.board[from]) {
      state.editor.board[to] = state.editor.board[from];
      delete state.editor.board[from];
      renderBoard();
    } else {
      handleEditorSquare(to);
    }
    return;
  }

  const playersTurn = isPlayersTurn();
  const moveBase = from + to;
  if (playersTurn) {
    if (!state.legalMoves.some((m) => m.startsWith(moveBase))) {
      state.selected = null;
      renderBoard();
      return;
    }
    if (needsPromotion(from, to)) {
      openPromotion(moveBase, false);
      return;
    }
    state.selected = null;
    renderBoard();
    sendMove(moveBase);
  } else {
    const boardMap = getBoardMap();
    const piece = boardMap[from];
    const color = pieceColor(piece);
    if (!piece || color !== state.settings.player_color || !pseudoLegalMove(boardMap, moveBase, color)) {
      state.selected = null;
      renderBoard();
      showStatus("Премув невозможен", "warn");
      return;
    }
    if (needsPromotion(from, to)) {
      openPromotion(moveBase, true);
      return;
    }
    state.premoveQueue.push(moveBase);
    state.selected = null;
    renderBoard();
    updateStatusBar();
    showStatus("Премув готов — выполнится после ответа соперника");
  }
}

function onSquareClick(square) {
  if (state.status !== "playing" && !state.editor.active) return;
  if (state.editor.active) {
    handleEditorSquare(square);
    return;
  }
  const playersTurn = isPlayersTurn();
  const clickedOwn = isPlayersPiece(square);

  if (!state.selected) {
    if (clickedOwn) {
      state.selected = square;
      renderBoard();
    } else if (!playersTurn && state.premoveQueue.length) {
      state.premoveQueue = [];
      state.selected = null;
      renderBoard();
      updateStatusBar();
    }
    return;
  }

  if (clickedOwn && square !== state.selected) {
    state.selected = square;
    renderBoard();
    return;
  }

  tryMove(state.selected, square);
}

function bindPromotionButtons() {
  document.querySelectorAll(".promo-options button").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!state.promoContext) return;
      const move = state.promoContext.moveBase + btn.dataset.promo;
      const isPremove = state.promoContext.isPremove;
      closePromotion();
      if (isPremove) {
        state.premoveQueue.push(move);
        state.selected = null;
        renderBoard();
        showStatus("Премув готов — выполнится после ответа соперника");
      } else {
        sendMove(move);
      }
    });
  });
  cancelPromo.addEventListener("click", closePromotion);
}

function processPremove() {
  if (!isPlayersTurn()) return;
  if (!state.premoveQueue.length) return;
  const next = state.premoveQueue[0];
  const board = getBoardMap();
  const from = next.slice(0, 2);
  const piece = board[from];
  if (!piece || pieceColor(piece) !== state.settings.player_color) {
    state.premoveQueue = [];
    renderBoard();
    updateStatusBar();
    return;
  }
  if (state.legalMoves.includes(next)) {
    state.premoveQueue.shift();
    sendMove(next, { optimistic: false });
  } else {
    // если ход не стал легальным после ответа соперника — очистить всю очередь
    state.premoveQueue = [];
    renderBoard();
    updateStatusBar();
  }
}

function updateStatusBar() {
  const turnText = state.turn === "white" ? "Белые" : "Черные";
  checkBadge.hidden = !state.inCheck;
  if (state.status === "checkmate") {
    showStatus(`Мат. Победа: ${state.winner}`, "warn");
  } else if (state.status === "stalemate") {
    showStatus("Пат", "warn");
  } else {
    const premoveInfo = state.premoveQueue.length ? ` • Премувов: ${state.premoveQueue.length}` : "";
    const checkNote = state.inCheck ? " • шах" : "";
    showStatus(`Ход: ${turnText}${checkNote}${premoveInfo}`);
  }
  if (turnBadge) turnBadge.textContent = `Ход: ${turnText}`;
}

function sideLabel(role) {
  if (role === "player") return "Игрок";
  if (role === "engine") return "Самописный";
  return "stockfish";
}

function handleState(data) {
  const prevSelected = state.selected;
  const prevTurn = state.turn;
  const prevMovesLen = state.moves?.length || 0;
  const prevPlayerColor = state.settings.player_color;
  if (!state.editor.active) {
    state.board = fenToMap(data.fen);
  }
  state.moves = data.moves || [];
  state.legalMoves = data.legal_moves || [];
  state.turn = data.turn;
  state.inCheck = data.in_check;
  state.status = data.status;
  state.winner = data.winner;
  state.settings = data.settings || state.settings;
  state.baseFen = state.settings.base_fen || "startpos";
  state.sides = {
    white: state.settings.white_side || "player",
    black: state.settings.black_side || "stockfish",
  };
  state.orientation = state.settings.player_color || "white";
  syncTimeControl(state.settings.time_base_sec || 180, state.settings.time_increment_sec || 0);
  const mode = state.settings.mode || "time";
  modeInputs.forEach((el) => {
    el.checked = el.value === mode;
  });
  setSelectValue(whiteSideSelect, state.sides.white);
  setSelectValue(blackSideSelect, state.sides.black);
  setRadioValue("color", state.settings.player_color || "white");
  adaptiveCheckbox.checked = !!state.settings.adaptive;
  syncModeFields();
  const sameMoveCount = (data.moves || []).length === prevMovesLen;
  const sameTurn = state.turn === prevTurn;
  const sameColor = state.settings.player_color === prevPlayerColor;
  let keepSelection = false;
  if (prevSelected && sameMoveCount && sameTurn && sameColor && !state.editor.active) {
    const boardMap = getBoardMap();
    const piece = boardMap[prevSelected];
    if (piece && pieceColor(piece) === state.settings.player_color) {
      keepSelection = true;
    }
  }
  state.selected = keepSelection ? prevSelected : null;
  if ((data.moves || []).length === 0) {
    state.premoveQueue = [];
  }
  state.pendingPromotion = null;
  state.promoContext = null;
  state.hint = null;
  promotionModal.hidden = true;
  renderBoard();
  updateMoveList();
  updateStatusBar();
  processPremove();
  updateSideLabels();
  renderLines(state.analysisData?.lines || state.settings.last_lines || []);
  renderEvalBar();
  if (state.analysisOn) {
    if (analysisTimer) {
      clearTimeout(analysisTimer);
      analysisTimer = null;
    }
    runAnalysis();
  }
}

async function fetchState(silent = false) {
  if (stateSyncing) return;
  stateSyncing = true;
  try {
    const res = await fetch(apiUrl("/api/state"));
    const data = await res.json();
    handleState(data);
  } catch (e) {
    if (!silent) showStatus("Не удалось получить состояние игры", "error");
  } finally {
    stateSyncing = false;
  }
}

function updateSideLabels() {
  if (whiteSideLabel) whiteSideLabel.textContent = sideLabel(state.sides.white);
  if (blackSideLabel) blackSideLabel.textContent = sideLabel(state.sides.black);
}

async function startNewGame(initialFenOverride) {
  const playerColor = document.querySelector('input[name="color"]:checked').value;
  const { baseSec, incSec, derived } = getTimeControl();
  const moveTime = computeMoveTimeMs(baseSec, incSec);
  const depth = Number(document.getElementById("depth").value || 5);
  const mode = modeInputs.find((el) => el.checked)?.value || "time";
  const adaptive = adaptiveCheckbox.checked;
  const payload = {
    player_color: playerColor,
    move_time_ms: mode === "time" ? moveTime : Number(document.getElementById("moveTime").value || derived),
    depth,
    mode,
    adaptive,
    white_side: whiteSideSelect?.value || "player",
    black_side: blackSideSelect?.value || "stockfish",
    initial_fen: initialFenOverride || state.baseFen || "startpos",
    time_base_sec: baseSec,
    time_increment_sec: incSec,
  };
  try {
    const res = await fetch(apiUrl("/api/new"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    handleState(data);
    showStatus("Новая партия запущена");
  } catch (e) {
    showStatus("Не удалось запустить новую партию", "error");
  }
}

async function undoMove() {
  try {
    const res = await fetch(apiUrl("/api/undo"), { method: "POST" });
    const data = await res.json();
    handleState(data);
    showStatus("Ход отменен");
  } catch (e) {
    showStatus("Не удалось отменить ход", "error");
  }
}

async function requestHint() {
  try {
    const mode = modeInputs.find((el) => el.checked)?.value || "time";
    const move_time_ms = Number(document.getElementById("moveTime").value || 2000);
    const depth = Number(document.getElementById("depth").value || 5);
    const res = await fetch(apiUrl("/api/hint"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        moves: state.moves,
        base_fen: state.baseFen,
        multipv: state.multipvCount || 1,
        move_time_ms,
        depth,
        mode,
      }),
    });
    const data = await res.json();
    if (data.error) {
      showStatus(data.error, "warn");
      return;
    }
    state.hint = { from: data.bestmove?.slice(0, 2), to: data.bestmove?.slice(2, 4) };
    setAnalysis(data);
    renderBoard();
    showStatus("Лучший ход подсвечен");
  } catch (e) {
    showStatus("Не удалось получить подсказку", "error");
  }
}

async function pullEngineStats() {
  try {
    const res = await fetch(apiUrl("/api/engine_stats"));
    const data = await res.json();
    if (cpuLoadEl && data.stockfish_cpu !== undefined && data.stockfish_cpu !== null) {
      cpuLoadEl.textContent = `${data.stockfish_cpu.toFixed(1)}%`;
      const pct = Math.max(0, Math.min(100, data.stockfish_cpu));
      if (cpuProgress) cpuProgress.style.width = `${pct}%`;
    }
    if (data.last_analysis) {
      if (statDepthEl && data.last_analysis.depth) statDepthEl.textContent = `d${data.last_analysis.depth}`;
      if (statNpsEl && data.last_analysis.nps) statNpsEl.textContent = data.last_analysis.nps.toLocaleString("ru-RU");
    }
  } catch (e) {
    // ignore
  }
}

function setUser(user) {
  state.user = user;
  if (accountName) accountName.textContent = user?.name || "Гость";
  if (usernameInput && user?.name) usernameInput.value = user.name;
  try {
    if (user) {
      localStorage.setItem("chess_user", JSON.stringify(user));
    } else {
      localStorage.removeItem("chess_user");
    }
  } catch (e) {
    // ignore storage errors
  }
}

function loadUserFromStorage() {
  try {
    const raw = localStorage.getItem("chess_user");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.token) {
        setUser(parsed);
      }
    }
  } catch (e) {
    // ignore
  }
}

async function registerUser(nameOverride) {
  const nickname = (nameOverride || usernameInput?.value || "").trim();
  if (!nickname) {
    showStatus("Введите никнейм, пароль не нужен", "warn");
    return;
  }
  try {
    const res = await fetch(apiUrl("/api/register"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: nickname, token: state.user?.token }),
    });
    const data = await res.json();
    if (!res.ok || data.error) {
      showStatus(data.error || "Не удалось зарегистрироваться", "error");
      return;
    }
    const user = data.user || { id: data.id, name: data.name };
    setUser({ token: data.token, id: user.id, name: user.name || nickname });
    showStatus(`Вы вошли как ${user.name || nickname}`);
    refreshUsers(true);
  } catch (e) {
    showStatus("Регистрация недоступна", "error");
  }
}

function renderActiveUsers(users, targetEl = activeUsersEl) {
  if (!targetEl) return;
  targetEl.innerHTML = "";
  const filtered = (users || []).filter((u) => u.id !== state.user?.id);
  if (!filtered.length) {
    targetEl.innerHTML = `<div class="muted small">Пока никого онлайн</div>`;
    return;
  }
  filtered.forEach((user) => {
    const row = document.createElement("div");
    row.className = "user-row";
    const name = document.createElement("div");
    name.className = "user-name";
    name.textContent = user.name || "Гость";
    const btn = document.createElement("button");
    btn.textContent = "Вызвать";
    btn.className = "btn mini";
    btn.addEventListener("click", () => sendChallenge(user.id));
    row.appendChild(name);
    row.appendChild(btn);
    targetEl.appendChild(row);
  });
}

function renderIncoming(incoming) {
  if (!incomingChallengesEl) return;
  incomingChallengesEl.innerHTML = "";
  if (!incoming || !incoming.length) {
    incomingChallengesEl.innerHTML = `<div class="muted small">Нет входящих</div>`;
    return;
  }
  incoming.forEach((challenge) => {
    const row = document.createElement("div");
    row.className = "incoming-row";
    const info = document.createElement("div");
    info.className = "incoming-info";
    const baseMin = Math.round((challenge.base || 0) / 60);
    info.textContent = `${challenge.from_name || "Оппонент"} • ${baseMin}+${challenge.inc || 0}`;
    const btn = document.createElement("button");
    btn.textContent = "Принять";
    btn.className = "btn mini primary";
    btn.addEventListener("click", () => acceptChallenge(challenge.id));
    row.appendChild(info);
    row.appendChild(btn);
    incomingChallengesEl.appendChild(row);
  });
}

async function refreshUsers(silent = false) {
  try {
    const token = state.user?.token;
    const query = token ? `?token=${encodeURIComponent(token)}` : "";
    const res = await fetch(apiUrl(`/api/users${query}`));
    const data = await res.json();
    if (!res.ok || data.error) {
      if (!silent) showStatus(data.error || "Не удалось загрузить список", "warn");
      return;
    }
    renderActiveUsers(data.users || [], activeUsersEl);
    renderActiveUsers(data.users || [], homeUsersEl);
    renderIncoming(data.incoming || []);
    state.challenges = { incoming: data.incoming || [], outgoing: data.outgoing || [] };
  } catch (e) {
    if (!silent) showStatus("Не удалось загрузить список пользователей", "warn");
  }
}

async function sendChallenge(targetId) {
  if (!state.user?.token) {
    showStatus("Сначала войдите без пароля", "warn");
    return;
  }
  const { baseSec, incSec } = getTimeControl();
  try {
    const res = await fetch(apiUrl("/api/challenge"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: state.user.token, target: targetId, base: baseSec, inc: incSec }),
    });
    const data = await res.json();
    if (!res.ok || data.error) {
      showStatus(data.error || "Не удалось отправить вызов", "error");
      return;
    }
    showStatus("Вызов отправлен");
    refreshUsers(true);
  } catch (e) {
    showStatus("Сеть недоступна для вызова", "error");
  }
}

async function acceptChallenge(challengeId) {
  if (!state.user?.token) {
    showStatus("Сначала войдите без пароля", "warn");
    return;
  }
  try {
    const res = await fetch(apiUrl("/api/challenge/accept"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: state.user.token, id: challengeId }),
    });
    const data = await res.json();
    if (!res.ok || data.error) {
      showStatus(data.error || "Не удалось принять вызов", "error");
      return;
    }
    if (data.challenge) {
      syncTimeControl(data.challenge.base || 180, data.challenge.inc || 0);
      setSelectValue(whiteSideSelect, "player");
      setSelectValue(blackSideSelect, "player");
      state.sides.white = "player";
      state.sides.black = "player";
      renderBoard();
      showStatus(`Вызов принят от ${data.challenge.from_name || "оппонента"}`);
      startNewGame();
    }
    refreshUsers(true);
  } catch (e) {
    showStatus("Ошибка принятия вызова", "error");
  }
}

function bindTabs() {
  sideTabs.forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.tab;
      sideTabs.forEach((b) => b.classList.toggle("active", b === btn));
      tabBodies.forEach((body) => body.classList.toggle("active", body.dataset.tab === tab));
    });
  });
}

function bindPalette() {
  if (!piecePalette) return;
  piecePalette.querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const piece = btn.dataset.piece;
      state.editor.selectedPiece = piece === "erase" ? "erase" : piece;
    });
  });
}

function bindCastleFlags() {
  const updateFlags = () => {
    state.editor.castling = {
      K: !!castleK?.checked,
      Q: !!castleQ?.checked,
      k: !!castlek?.checked,
      q: !!castleq?.checked,
    };
  };
  [castleK, castleQ, castlek, castleq].forEach((el) => el?.addEventListener("change", updateFlags));
  document.querySelectorAll('input[name="sideToMove"]').forEach((el) => {
    el.addEventListener("change", (ev) => {
      state.editor.sideToMove = ev.target.value;
    });
  });
}

function toggleMenu(open) {
  const shouldOpen = open ?? !document.body.classList.contains("menu-open");
  if (shouldOpen) {
    document.body.classList.add("menu-open");
  } else {
    document.body.classList.remove("menu-open");
  }
}

function bindMenuNavigation() {
  menuToggle?.addEventListener("click", () => toggleMenu());
  menuClose?.addEventListener("click", () => toggleMenu(false));
  menuOverlay?.addEventListener("click", () => toggleMenu(false));
  menuNavButtons.forEach((btn) =>
    btn.addEventListener("click", () => {
      const selector = btn.dataset.scroll;
      if (selector) {
        const target = document.querySelector(selector);
        if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      toggleMenu(false);
    }),
  );
  window.addEventListener("resize", () => {
    if (window.innerWidth > 960) toggleMenu(false);
  });
}

function showHome(force = true) {
  if (!homeScreen) return;
  homeScreen.classList.add("active");
  if (force) document.body.classList.add("home-open");
}

function hideHome() {
  if (!homeScreen) return;
  homeScreen.classList.remove("active");
  document.body.classList.remove("home-open");
  try {
    localStorage.setItem("home_seen", "1");
  } catch (e) {
    // ignore
  }
}

function bindHomeScreen() {
  homePlayBtn?.addEventListener("click", () => {
    hideHome();
    startNewGame();
  });
  homeEditorBtn?.addEventListener("click", () => {
    hideHome();
    state.editor.active = true;
    activateEditor();
  });
  homeToBoardBtn?.addEventListener("click", hideHome);
  homeCloseBtn?.addEventListener("click", hideHome);
  homeRegisterBtn?.addEventListener("click", () => registerUser(homeUsernameInput?.value));
  homeRefreshUsersBtn?.addEventListener("click", () => refreshUsers());
}

function activateEditor(fromCurrent = true) {
  state.editor = fromCurrent ? fenToEditorState(state.baseFen) : initialEditorState();
  state.editor.active = true;
  if (castleK) castleK.checked = !!state.editor.castling.K;
  if (castleQ) castleQ.checked = !!state.editor.castling.Q;
  if (castlek) castlek.checked = !!state.editor.castling.k;
  if (castleq) castleq.checked = !!state.editor.castling.q;
  setRadioValue("sideToMove", state.editor.sideToMove || "w");
  renderBoard();
  showStatus("Редактор включен. Кликните, чтобы расставить фигуры.");
}

function applyEditorPosition() {
  const pieces = Object.values(state.editor.board || {});
  if (!pieces.includes("K") || !pieces.includes("k")) {
    showStatus("Нужно поставить обоих королей", "warn");
    return;
  }
  const fen = mapToFen(state.editor.board, {
    sideToMove: state.editor.sideToMove,
    castling: state.editor.castling,
    enpassant: "-",
    halfmove: state.editor.halfmove,
    fullmove: state.editor.fullmove || 1,
  });
  state.baseFen = fen;
  state.editor.active = false;
  startNewGame(fen);
}

function startDrag(e, square) {
  if (state.status !== "playing" && !state.editor.active) return;
  const boardMap = getBoardMap();
  const piece = boardMap[square];
  if (!piece) return;
  if (!state.editor.active && !isPlayersPiece(square)) return;
  state.dragging = { from: square, piece };
  if (dragGhost) {
    dragGhost.textContent = pieceIcons[piece] || piece;
    dragGhost.hidden = false;
    dragGhost.style.transform = `translate(${e.clientX - 28}px, ${e.clientY - 28}px)`;
  }
  e.preventDefault();
}

document.addEventListener("pointermove", (e) => {
  if (!state.dragging || !dragGhost || dragGhost.hidden) return;
  dragGhost.style.transform = `translate(${e.clientX - 28}px, ${e.clientY - 28}px)`;
});

document.addEventListener("pointerup", (e) => {
  if (!state.dragging) return;
  const target = document.elementFromPoint(e.clientX, e.clientY);
  const sq = target?.closest?.(".square")?.dataset.square;
  dragGhost.hidden = true;
  const from = state.dragging.from;
  state.dragging = null;
  if (sq) {
    tryMove(from, sq);
  }
});

function init() {
  promotionModal.hidden = true;
  loadUserFromStorage();
  syncTimeControl(state.settings.time_base_sec, state.settings.time_increment_sec);
  state.multipvCount = Number(multipvCountInput?.value || state.multipvCount || 3);
  // показываем домашний экран при первом визите
  let seen = false;
  try {
    seen = localStorage.getItem("home_seen") === "1";
  } catch (e) {
    seen = false;
  }
  if (!seen || !state.user) {
    showHome();
  }
  fetchState();
  if (state.user) refreshUsers(true);
  newGameBtn?.addEventListener("click", () => startNewGame());
  refreshBtn?.addEventListener("click", fetchState);
  refreshMovesBtn?.addEventListener("click", fetchState);
  undoBtn?.addEventListener("click", undoMove);
  modeInputs.forEach((el) => el.addEventListener("change", syncModeFields));
  colorInputs.forEach((el) =>
    el.addEventListener("change", (ev) => {
      state.orientation = ev.target.value;
      state.settings.player_color = ev.target.value;
      renderBoard();
    }),
  );
  syncModeFields();
  bindPromotionButtons();
  analysisBtn?.addEventListener("click", toggleAnalysis);
  analysisBtnInline?.addEventListener("click", toggleAnalysis);
  analysisToggle?.addEventListener("click", toggleEvalBar);
  analysisToggleInline?.addEventListener("click", toggleEvalBar);
  evalToggle?.addEventListener("click", toggleEvalBar);
  hintBtn?.addEventListener("click", requestHint);
  hintInlineBtn?.addEventListener("click", requestHint);
  whiteSideSelect?.addEventListener("change", () => {
    state.sides.white = whiteSideSelect.value;
    updateSideLabels();
  });
  blackSideSelect?.addEventListener("change", () => {
    state.sides.black = blackSideSelect.value;
    updateSideLabels();
  });
  flipBtn?.addEventListener("click", () => {
    state.orientation = state.orientation === "white" ? "black" : "white";
    renderBoard();
  });
  editorToggle?.addEventListener("click", () => {
    state.editor.active = !state.editor.active;
    if (state.editor.active) {
      activateEditor();
    } else {
      state.editor = initialEditorState();
      renderBoard();
      showStatus("Редактор выключен");
    }
  });
  clearBoardBtn?.addEventListener("click", () => {
    state.editor.board = {};
    renderBoard();
  });
  startPosBtn?.addEventListener("click", () => {
    state.editor = fenToEditorState(START_FEN);
    state.editor.active = true;
    renderBoard();
  });
  applyEditorBtn?.addEventListener("click", applyEditorPosition);
  multipvCountInput?.addEventListener("change", () => {
    const val = Math.max(1, Math.min(5, Number(multipvCountInput.value || 1)));
    state.multipvCount = val;
    multipvCountInput.value = val;
    if (state.analysisOn) runAnalysis();
  });
  [...timePresets, ...timePresetsInline].forEach((btn) =>
    btn.addEventListener("click", () => {
      const base = Number(btn.dataset.base || 180);
      const inc = Number(btn.dataset.inc || 0);
      applyTimePreset(base, inc);
    }),
  );
  [timeBaseInput, timeIncrementInput, timeBaseInline, timeIncrementInline].forEach((input) => {
    input?.addEventListener("change", () => getTimeControl());
  });
  registerBtn?.addEventListener("click", () => registerUser());
  saveUserBtn?.addEventListener("click", () => registerUser());
  refreshUsersBtn?.addEventListener("click", () => refreshUsers());
  bindMenuNavigation();
  bindHomeScreen();
  backBtn?.addEventListener("click", () => showHome());
  settingsBtn?.addEventListener("click", () => toggleMenu(true));
  setInterval(() => fetchState(true), 1800);
  setInterval(() => {
    if (state.user) refreshUsers(true);
  }, 10000);
  bindTabs();
  bindPalette();
  bindCastleFlags();
  setInterval(pullEngineStats, 2500);
  if (evalToggle) evalToggle.textContent = state.evalBarEnabled ? "Бар включен" : "Бар выключен";
  if (analysisToggle) analysisToggle.textContent = state.evalBarEnabled ? "Бар анализа" : "Бар скрыт";
  if (analysisToggleInline) analysisToggleInline.textContent = state.evalBarEnabled ? "Бар включен" : "Бар выключен";
  renderEvalBar();
}

init();
