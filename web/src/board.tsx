import React, { useMemo, useRef } from "react";
import { BoardMap, parseFEN, pieceColor, pieceIcons, uciToSquares } from "./chess";

type Props = {
  fen: string;
  legalMap: Record<string, string[]>;
  orientation: "white" | "black";
  selected: string | null;
  lastMove?: string | null;
  premoves?: string[];
  premoveMarkers?: { from: string; to: string }[];
  hintMove?: string | null;
  checkSquare?: string | null;
  controllable: (sq: string, piece?: string) => boolean;
  onSelectSquare: (sq: string, piece?: string) => void;
  onMove: (from: string, to: string, meta?: { via?: "click" | "drag" }) => void;
};

function fileLabel(idx: number) {
  return String.fromCharCode("a".charCodeAt(0) + idx);
}

const ranks = [1, 2, 3, 4, 5, 6, 7, 8];
const files = [0, 1, 2, 3, 4, 5, 6, 7];

function labelsForSquare(
  rank: number,
  file: number,
  orientation: "white" | "black",
): { showFile: boolean; showRank: boolean } {
  const homeRank = orientation === "white" ? 0 : 7;
  const homeFile = orientation === "white" ? 0 : 7;
  return { showFile: rank === homeRank, showRank: file === homeFile };
}

function targetSquares(moves: string[]) {
  return new Set(moves.map((m) => m.slice(2, 4)));
}

function squareColor(square: string, board: BoardMap) {
  return pieceColor(board[square]);
}

function sqToCoords(sq: string) {
  const file = sq.charCodeAt(0) - "a".charCodeAt(0);
  const rank = parseInt(sq[1], 10) - 1;
  return { file, rank };
}

export const Board: React.FC<Props> = ({
  fen,
  legalMap,
  orientation,
  selected,
  lastMove,
  premoves = [],
  premoveMarkers = [],
  hintMove,
  checkSquare,
  controllable,
  onSelectSquare,
  onMove,
}) => {
  const board = useMemo(() => parseFEN(fen), [fen]);
  const rows = orientation === "white" ? [...files].reverse() : files;
  const cols = orientation === "white" ? files : [...files].reverse();
  const moveTargets = useMemo(() => targetSquares(legalMap[selected || ""] || []), [legalMap, selected]);
  const last = useMemo(() => uciToSquares(lastMove), [lastMove]);
  const hint = useMemo(() => uciToSquares(hintMove || undefined), [hintMove]);
  const premoveSquares = useMemo(() => premoves.map((p) => uciToSquares(p)).filter(Boolean) as { from: string; to: string }[], [premoves]);
  const premoveOverlay = useMemo(() => {
    const all = [...premoveSquares, ...premoveMarkers].filter(Boolean);
    const entries: { sq: string; type: "from" | "to"; idx: number }[] = [];
    all.forEach((m, idx) => {
      entries.push({ sq: m.from, type: "from", idx });
      entries.push({ sq: m.to, type: "to", idx });
    });
    return entries;
  }, [premoveSquares, premoveMarkers]);
  const dragFrom = useRef<string | null>(null);
  const dragActive = useRef(false);
  const dragOffset = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const handlePointerDown = (sq: string, piece?: string) => {
    if (controllable(sq, piece)) {
      dragFrom.current = sq;
      dragActive.current = true;
      try {
        // держим pointer capture, чтобы не было задержек при таче/драге
        (window.getSelection && window.getSelection()?.removeAllRanges?.());
      } catch {
        /* ignore */
      }
    } else {
      dragFrom.current = null;
      dragActive.current = false;
    }
    onSelectSquare(sq, piece);
  };

  const handlePointerUp = (sq: string) => {
    if (dragFrom.current && dragFrom.current !== sq) {
      onMove(dragFrom.current, sq, { via: "drag" });
    }
    dragFrom.current = null;
    dragActive.current = false;
    dragOffset.current = { x: 0, y: 0 };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>, sq: string) => {
    if (!dragActive.current || dragFrom.current !== sq) return;
    const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width - 0.5;
    const y = (e.clientY - rect.top) / rect.height - 0.5;
    dragOffset.current = { x, y };
    e.currentTarget.style.setProperty("--drag-x", `${x * 100}%`);
    e.currentTarget.style.setProperty("--drag-y", `${y * 100}%`);
  };

  const screenCoords = (sq: string) => {
    const { file, rank } = sqToCoords(sq);
    return {
      col: cols.indexOf(file),
      row: rows.indexOf(rank),
    };
  };

  const moveVector =
    last && last.from && last.to
      ? (() => {
          const from = screenCoords(last.from);
          const to = screenCoords(last.to);
          return { dx: from.col - to.col, dy: from.row - to.row };
        })()
      : null;

  return (
    <div className="board-shell">
      <div className={`board-coords files top ${orientation}`}>
        {(orientation === "white" ? files : [...files].reverse()).map((f) => (
          <span key={`ft-${f}`}>{fileLabel(f)}</span>
        ))}
      </div>
      <div className={`board-coords files bottom ${orientation}`}>
        {(orientation === "white" ? files : [...files].reverse()).map((f) => (
          <span key={`fb-${f}`}>{fileLabel(f)}</span>
        ))}
      </div>
      <div className={`board-coords ranks left ${orientation}`}>
        {(orientation === "white" ? [...ranks].reverse() : ranks).map((r) => (
          <span key={`rl-${r}`}>{r}</span>
        ))}
      </div>
      <div className={`board-coords ranks right ${orientation}`}>
        {(orientation === "white" ? [...ranks].reverse() : ranks).map((r) => (
          <span key={`rr-${r}`}>{r}</span>
        ))}
      </div>
      <div className="board-grid select-none">
        {rows.map((r) => (
          <React.Fragment key={r}>
            {cols.map((c) => {
              const sq = `${fileLabel(c)}${r + 1}`;
              const piece = board[sq];
              const isLight = (r + c) % 2 === 0;
              const isSelected = selected === sq;
              const isLast = last && (last.from === sq || last.to === sq);
              const isHint = hint && (hint.from === sq || hint.to === sq);
              const isCheck = checkSquare === sq;
              const isTarget = moveTargets.has(sq);
              const overlays = premoveMarkers.filter((m) => m.sq === sq);
              const labels = labelsForSquare(r, c, orientation);
              const sqColor = squareColor(sq, board);
              const moving = last?.to === sq && moveVector;
              const moveStyle =
                moving != null
                  ? ({ ["--move-dx" as any]: moving.dx, ["--move-dy" as any]: moving.dy } as React.CSSProperties)
                  : undefined;

              return (
                <div
                  key={sq}
                  className={`square ${isLight ? "light" : "dark"} ${isSelected ? "selected" : ""} ${
                    isLast ? "last-move" : ""
                  } ${isHint ? "hint" : ""} ${isCheck ? "in-check" : ""}`}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    try {
                      e.currentTarget.setPointerCapture(e.pointerId);
                    } catch {
                      /* ignore */
                    }
                    handlePointerDown(sq, piece);
                  }}
                  onPointerUp={(e) => {
                    e.preventDefault();
                    try {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    } catch {
                      /* ignore */
                    }
                    handlePointerUp(sq);
                  }}
                  onPointerMove={(e) => {
                    handlePointerMove(e, sq);
                  }}
                >
                  {isTarget && (piece ? <span className="capture-ring" /> : <span className="move-dot" />)}
                  {overlays.map((overlay, idx) => (
                    <span key={`${overlay.sq}-${overlay.type}-${overlay.idx}-${idx}`} className={`premove ${overlay.type === "to" ? "premove-to" : "premove-from"} stack-${overlay.idx + 1}`} />
                  ))}
                  {piece && (
                    <span
                      className={`piece ${sqColor === "white" ? "white" : "black"} ${moving ? "piece-moving" : ""} ${
                        dragActive.current && dragFrom.current === sq ? "piece-dragging" : ""
                      }`}
                      style={{
                        ...moveStyle,
                        transform:
                          dragActive.current && dragFrom.current === sq
                            ? `translate(var(--drag-x, 0), var(--drag-y, 0)) scale(1.08)`
                            : moveStyle?.transform,
                      }}
                    >
                      <img src={pieceIcons[piece]} alt={piece} draggable={false} />
                    </span>
                  )}
                  {labels.showFile && <span className="label-file">{fileLabel(c)}</span>}
                  {labels.showRank && <span className="label-rank">{r + 1}</span>}
                </div>
              );
            })}
          </React.Fragment>
        ))}
      </div>
    </div>
  );
};
