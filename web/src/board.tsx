import React, { useEffect, useMemo, useRef, useState } from "react";
import { BoardMap, parseFEN, pieceColor, pieceIcons, uciToSquares } from "./chess";

type Props = {
  fen: string;
  prevFen?: string;
  legalMap: Record<string, string[]>;
  orientation: "white" | "black";
  selected: string | null;
  lastMove?: string | null;
  animateLastMove?: boolean;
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
  prevFen,
  legalMap,
  orientation,
  selected,
  lastMove,
  animateLastMove = true,
  premoves = [],
  premoveMarkers = [],
  hintMove,
  checkSquare,
  controllable,
  onSelectSquare,
  onMove,
}) => {
  const board = useMemo(() => parseFEN(fen), [fen]);
  const prevBoard = useMemo(() => (prevFen ? parseFEN(prevFen) : null), [prevFen]);
  const boardRef = useRef<HTMLDivElement | null>(null);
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
  const [draggingPiece, setDraggingPiece] = useState<string | null>(null);
  const [dragState, setDragState] = useState<{ from: string | null; xp: number; yp: number }>({ from: null, xp: 0, yp: 0 });

  const eventToSquare = (e: React.PointerEvent<HTMLDivElement>): string | null => {
    const rect = boardRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const xp = (e.clientX - rect.left) / rect.width;
    const yp = (e.clientY - rect.top) / rect.height;
    if (xp < 0 || xp > 1 || yp < 0 || yp > 1) return null;
    const colIdx = Math.min(7, Math.max(0, Math.floor(xp * 8)));
    const rowIdx = Math.min(7, Math.max(0, Math.floor(yp * 8)));
    const colVal = cols[colIdx];
    const rowVal = rows[rowIdx];
    return `${fileLabel(colVal)}${rowVal + 1}`;
  };

  const handlePointerDown = (sq: string, piece?: string) => {
    if (controllable(sq, piece)) {
      dragFrom.current = sq;
      dragActive.current = true;
      setDraggingPiece(piece || null);
      const { col, row } = screenCoords(sq);
      setDragState({ from: sq, xp: (col + 0.5) * 12.5, yp: (row + 0.5) * 12.5 });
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

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>, fallbackSq: string) => {
    const targetSq = eventToSquare(e) || fallbackSq;
    if (dragFrom.current && targetSq && dragFrom.current !== targetSq) {
      onMove(dragFrom.current, targetSq, { via: "drag" });
    }
    dragFrom.current = null;
    dragActive.current = false;
    setDraggingPiece(null);
    setDragState({ from: null, xp: 0, yp: 0 });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>, sq: string) => {
    if (!dragActive.current || dragFrom.current !== sq) return;
    const rect = boardRef.current?.getBoundingClientRect();
    if (!rect) return;
    const xp = ((e.clientX - rect.left) / rect.width) * 100;
    const yp = ((e.clientY - rect.top) / rect.height) * 100;
    setDragState((prev) => (prev.from ? { ...prev, xp: Math.max(0, Math.min(100, xp)), yp: Math.max(0, Math.min(100, yp)) } : prev));
    e.preventDefault();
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

  const clearDrag = () => {
    dragFrom.current = null;
    dragActive.current = false;
    setDraggingPiece(null);
    setDragState({ from: null, xp: 0, yp: 0 });
  };

  useEffect(() => {
    const stop = () => {
      if (dragActive.current) {
        clearDrag();
      }
    };
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    return () => {
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
  }, []);

  return (
    <div className="board-shell">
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
      <div className="board-grid select-none" ref={boardRef}>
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
              const overlays = premoveOverlay.filter((m) => m.sq === sq);
              const labels = labelsForSquare(r, c, orientation);
              const sqColor = squareColor(sq, board);
              const moving = animateLastMove && last?.to === sq && moveVector;
              const isDraggingFrom = dragActive.current && dragFrom.current === sq && draggingPiece;
              const pieceKey = moving ? `${lastMove}-${piece}` : `${piece}-${sq}`;
              const capturedHere =
                moving && last?.to === sq && prevBoard && prevBoard[sq] && prevBoard[sq] !== piece ? prevBoard[sq] : null;
              const zBoost = isDraggingFrom ? 30 : moving ? 20 : isSelected ? 12 : isLast ? 10 : undefined;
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
                  style={zBoost ? { zIndex: zBoost } : undefined}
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
                    handlePointerUp(e, sq);
                  }}
                  onPointerMove={(e) => {
                    handlePointerMove(e, sq);
                  }}
                >
                  {isTarget && (piece ? <span className="capture-ring" /> : <span className="move-dot" />)}
                  {capturedHere && (
                    <span className="piece captured-fade">
                      <img src={pieceIcons[capturedHere]} alt={capturedHere} draggable={false} />
                    </span>
                  )}
                  {overlays.map((overlay, idx) => (
                    <span key={`${overlay.sq}-${overlay.type}-${overlay.idx}-${idx}`} className={`premove ${overlay.type === "to" ? "premove-to" : "premove-from"} stack-${overlay.idx + 1}`} />
                  ))}
                  {piece && (
                    <span
                      key={pieceKey}
                      className={`piece ${sqColor === "white" ? "white" : "black"} ${moving ? "piece-moving" : ""} ${
                        dragActive.current && dragFrom.current === sq ? "piece-dragging" : ""
                      }`}
                      style={{
                        ...moveStyle,
                        opacity: isDraggingFrom ? 0 : 1,
                        visibility: isDraggingFrom ? "hidden" : "visible",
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
      {draggingPiece && dragState.from && (
        <div
          className="drag-ghost"
          style={{
            left: `${dragState.xp}%`,
            top: `${dragState.yp}%`,
          }}
        >
          <span className={`piece ${pieceColor(draggingPiece) === "white" ? "white" : "black"} piece-dragging`}>
            <img src={pieceIcons[draggingPiece]} alt={draggingPiece} draggable={false} />
          </span>
        </div>
      )}
    </div>
  );
};
