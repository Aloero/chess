import bB from "./assets/pieces/neo/bB.svg";
import bK from "./assets/pieces/neo/bK.svg";
import bN from "./assets/pieces/neo/bN.svg";
import bP from "./assets/pieces/neo/bP.svg";
import bQ from "./assets/pieces/neo/bQ.svg";
import bR from "./assets/pieces/neo/bR.svg";
import wB from "./assets/pieces/neo/wB.svg";
import wK from "./assets/pieces/neo/wK.svg";
import wN from "./assets/pieces/neo/wN.svg";
import wP from "./assets/pieces/neo/wP.svg";
import wQ from "./assets/pieces/neo/wQ.svg";
import wR from "./assets/pieces/neo/wR.svg";
import { Chess } from "chess.js";

export const pieceIcons: Record<string, string> = {
  p: bP,
  r: bR,
  n: bN,
  b: bB,
  q: bQ,
  k: bK,
  P: wP,
  R: wR,
  N: wN,
  B: wB,
  Q: wQ,
  K: wK,
};

export type BoardMap = Record<string, string>;

export function parseFEN(fen: string): BoardMap {
  const parts = fen.split(" ");
  const rows = parts[0].split("/");
  const map: BoardMap = {};
  rows.forEach((row, rankIdx) => {
    let file = 0;
    for (const ch of row) {
      const num = parseInt(ch, 10);
      if (!Number.isNaN(num)) {
        file += num;
        continue;
      }
      const sq = `${String.fromCharCode("a".charCodeAt(0) + file)}${8 - rankIdx}`;
      map[sq] = ch;
      file += 1;
    }
  });
  return map;
}

export function pieceColor(piece: string | undefined): "white" | "black" | null {
  if (!piece) return null;
  return piece === piece.toUpperCase() ? "white" : "black";
}

export function isOwnPiece(piece: string | undefined, color: "white" | "black") {
  return pieceColor(piece) === color;
}

export function needsPromotion(piece: string | undefined, to: string) {
  if (!piece) return false;
  const isWhite = piece === piece.toUpperCase();
  const rank = parseInt(to[1], 10);
  return (isWhite && piece.toUpperCase() === "P" && rank === 8) || (!isWhite && piece.toLowerCase() === "p" && rank === 1);
}

export function uciToSquares(move?: string | null) {
  if (!move || move.length < 4) return null;
  return { from: move.slice(0, 2), to: move.slice(2, 4), promo: move.length > 4 ? move.slice(4) : undefined };
}

export function buildLegalMap(moves: string[]): Record<string, string[]> {
  const map: Record<string, string[]> = {};
  moves.forEach((m) => {
    const from = m.slice(0, 2);
    if (!map[from]) {
      map[from] = [];
    }
    map[from].push(m);
  });
  return map;
}

export function findKingSquare(board: BoardMap, color: "white" | "black") {
  const target = color === "white" ? "K" : "k";
  for (const [sq, piece] of Object.entries(board)) {
    if (piece === target) return sq;
  }
  return null;
}

export function flipTurn(fen: string, color: "white" | "black") {
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 2) return fen;
  parts[1] = color === "white" ? "w" : "b";
  return parts.join(" ");
}

export function legalMovesForColor(fen: string, color: "white" | "black"): string[] {
  const fenWithTurn = flipTurn(fen, color);
  try {
    const game = new Chess(fenWithTurn);
    return game
      .moves({ verbose: true })
      .filter((m) => m.color === (color === "white" ? "w" : "b"))
      .map((m) => `${m.from}${m.to}${m.promotion || ""}`);
  } catch {
    return [];
  }
}

function toUCI(m: any) {
  let move = `${m.from}${m.to}`;
  if (m.promotion) {
    move += m.promotion;
  }
  return move;
}
