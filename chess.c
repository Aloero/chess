// Strong lightweight chess engine with UCI-style interface plus helper commands
// Author: Codex GPT-5
// Build: gcc -O3 -std=c11 -march=native chess.c -o chess

#define _POSIX_C_SOURCE 200809L

#include <ctype.h>
#include <errno.h>
#include <inttypes.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#define MAX_MOVES 256
#define MAX_PLY 128
#define INF 32000
#define MATE_SCORE 30000
#define MATE_BOUND 29000
#define TT_SIZE (1u << 20)  // ~1M entries
#define RANK_2 0x000000000000FF00ull
#define RANK_3 0x0000000000FF0000ull
#define RANK_4 0x00000000FF000000ull
#define RANK_5 0x000000FF00000000ull
#define RANK_1 0x00000000000000FFull
#define RANK_7 0x00FF000000000000ull
#define RANK_6 0x0000FF0000000000ull
#define RANK_8 0xFF00000000000000ull
#define FILE_A 0x0101010101010101ull
#define FILE_H 0x8080808080808080ull
#define NOT_FILE_A 0xFEFEFEFEFEFEFEFEull
#define NOT_FILE_H 0x7F7F7F7F7F7F7F7Full

static const int piece_value[6] = {100, 320, 330, 500, 900, 20000};
static const int pst_pawn[64] = {
    0,   0,   0,   0,   0,   0,   0,   0,  50,  50,  50,  50,  50,  50,  50,  50,
    10,  10,  20,  30,  30,  20,  10,  10,  5,   5,  10,  25,  25,  10,   5,   5,
    0,   0,   0,  20,  20,   0,   0,   0,  5,  -5, -10,   0,   0, -10,  -5,   5,
    5,  10,  10, -20, -20,  10,  10,   5,  0,   0,   0,   0,   0,   0,   0,   0};
static const int pst_knight[64] = {
    -50, -40, -30, -30, -30, -30, -40, -50, -40, -20,   0,   5,   5,   0, -20, -40,
    -30,   5,  10,  15,  15,  10,   5, -30, -30,   0,  15,  20,  20,  15,   0, -30,
    -30,   5,  15,  20,  20,  15,   5, -30, -30,   0,  10,  15,  15,  10,   0, -30,
    -40, -20,   0,   0,   0,   0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50};
static const int pst_bishop[64] = {
    -20, -10, -10, -10, -10, -10, -10, -20, -10,   5,   0,   0,   0,   0,   5, -10,
    -10,  10,  10,  10,  10,  10,  10, -10, -10,   0,  10,  10,  10,  10,   0, -10,
    -10,   5,   5,  10,  10,   5,   5, -10, -10,   0,   5,  10,  10,   5,   0, -10,
    -20, -10, -10, -10, -10, -10, -10, -20, -20, -10, -10, -10, -10, -10, -10, -20};
static const int pst_rook[64] = {
    0,   0,   5,  10,  10,   5,   0,   0, -5,   0,   0,   0,   0,   0,   0,  -5,
    -5,   0,   0,   0,   0,   0,   0,  -5, -5,   0,   0,   0,   0,   0,   0,  -5,
    -5,   0,   0,   0,   0,   0,   0,  -5,  5,  10,  10,  10,  10,  10,  10,   5,
    0,   0,   5,  10,  10,   5,   0,   0};
static const int pst_queen[64] = {
    -20, -10, -10,  -5,  -5, -10, -10, -20, -10,   0,   5,   0,   0,   5,   0, -10,
    -10,   5,   5,   5,   5,   5,   5, -10, -5,   0,   5,   5,   5,   5,   0,  -5,
    0,   0,   5,   5,   5,   5,   0,  -5, -10,   5,   5,   5,   5,   5,   0, -10,
    -20, -10, -10,  -5,  -5, -10, -10, -20};
static const int pst_king_mg[64] = {
    -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30, -30, -30, -30, -40, -40, -30, -30, -30,
    -20, -20, -20, -20, -20, -20, -20, -20, -10, -10, -10, -10, -10, -10, -10, -10,
    0,   10,  10, -10,   0,  10,  20,   0};
static const int pst_king_eg[64] = {
    -50, -40, -30, -20, -20, -30, -40, -50, -30, -20, -10,   0,   0, -10, -20, -30,
    -30, -10,  20,  30,  30,  20, -10, -30, -30, -10,  30,  40,  40,  30, -10, -30,
    -30, -10,  30,  40,  40,  30, -10, -30, -30, -10,  20,  30,  30,  20, -10, -30,
    -50, -40, -30, -20, -20, -30, -40, -50};
static const int phase_value[6] = {0, 1, 1, 2, 4, 0};
static const int *pst_mid[6] = {pst_pawn, pst_knight, pst_bishop, pst_rook, pst_queen, pst_king_mg};
static const int *pst_end[6] = {pst_pawn, pst_knight, pst_bishop, pst_rook, pst_queen, pst_king_eg};
static const int mvv_lva[6][6] = {
    {15, 14, 13, 12, 11, 10}, {25, 24, 23, 22, 21, 20}, {35, 34, 33, 32, 31, 30},
    {45, 44, 43, 42, 41, 40}, {55, 54, 53, 52, 51, 50}, {65, 64, 63, 62, 61, 60}};

typedef uint64_t U64;

enum { WHITE, BLACK, COLOR_NONE };
enum { PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING, PIECE_NONE };
enum { FLAG_NONE = 0, FLAG_CAPTURE = 1, FLAG_ENPASSANT = 2, FLAG_CASTLE = 4, FLAG_PROMO = 8, FLAG_DOUBLE = 16 };

typedef struct {
    int from, to;
    int piece;
    int captured;
    int promotion;
    int flags;
} Move;

typedef struct {
    Move moves[MAX_MOVES];
    int count;
} MoveList;

typedef struct {
    U64 pieces[2][6];
    U64 occ[2];
    U64 occ_all;
    int side;          // side to move
    int castle_rights; // bitmask: 1=K,2=Q,4=k,8=q
    int ep_square;     // -1 if none, else square index 0..63
    int halfmove_clock;
    int fullmove_number;
    uint64_t zobrist;
} Board;

typedef struct {
    uint64_t key;
    int depth;
    int score;
    Move best;
    enum { TT_EXACT, TT_ALPHA, TT_BETA } flag;
} TTEntry;

typedef struct {
    Board board_stack[MAX_PLY];
    Move move_stack[MAX_PLY];
    int ply;
    uint64_t start_time_ms;
    uint64_t time_limit_ms;
    uint64_t nodes;
} SearchCtx;

static U64 knight_attacks[64];
static U64 king_attacks[64];
static U64 pawn_attacks[2][64];
static uint64_t zobrist_table[12][64];
static uint64_t zobrist_castle[16];
static uint64_t zobrist_ep[65]; // 64 squares + none at index 64
static uint64_t zobrist_turn;

static TTEntry tt[TT_SIZE];

static inline uint64_t now_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000ull + (uint64_t)ts.tv_nsec / 1000000ull;
}

static inline int square_idx(int file, int rank) { return rank * 8 + file; }
static inline int file_of(int sq) { return sq & 7; }
static inline int rank_of(int sq) { return sq >> 3; }
static inline U64 bit(int sq) { return 1ull << sq; }
static inline int mirror_sq(int sq) { return sq ^ 56; }

static inline int pop_lsb(U64 *b) {
    U64 bb = *b;
    int idx = __builtin_ctzll(bb);
    *b = bb & (bb - 1);
    return idx;
}

static inline int count_bits(U64 b) { return __builtin_popcountll(b); }

static void add_move(MoveList *list, int from, int to, int piece, int captured, int promo, int flags) {
    Move *m = &list->moves[list->count++];
    m->from = from;
    m->to = to;
    m->piece = piece;
    m->captured = captured;
    m->promotion = promo;
    m->flags = flags;
}

static uint64_t rng_state = 88172645463325252ull;
static uint64_t rng_rand64(void) {
    rng_state ^= rng_state << 7;
    rng_state ^= rng_state >> 9;
    rng_state ^= rng_state << 8;
    return rng_state;
}

static void init_attack_tables(void) {
    for (int sq = 0; sq < 64; ++sq) {
        int f = file_of(sq), r = rank_of(sq);
        U64 k = 0, n = 0;
        for (int df = -1; df <= 1; ++df) {
            for (int dr = -1; dr <= 1; ++dr) {
                if (df == 0 && dr == 0) continue;
                int nf = f + df, nr = r + dr;
                if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
                    k |= bit(square_idx(nf, nr));
                }
            }
        }
        king_attacks[sq] = k;

        const int knight_dirs[8][2] = {{1, 2},  {2, 1},  {2, -1}, {1, -2},
                                       {-1, -2}, {-2, -1}, {-2, 1}, {-1, 2}};
        for (int i = 0; i < 8; ++i) {
            int nf = f + knight_dirs[i][0];
            int nr = r + knight_dirs[i][1];
            if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
                n |= bit(square_idx(nf, nr));
            }
        }
        knight_attacks[sq] = n;

        pawn_attacks[WHITE][sq] = 0;
        pawn_attacks[BLACK][sq] = 0;
        if (r < 7) {
            if (f > 0) pawn_attacks[WHITE][sq] |= bit(square_idx(f - 1, r + 1));
            if (f < 7) pawn_attacks[WHITE][sq] |= bit(square_idx(f + 1, r + 1));
        }
        if (r > 0) {
            if (f > 0) pawn_attacks[BLACK][sq] |= bit(square_idx(f - 1, r - 1));
            if (f < 7) pawn_attacks[BLACK][sq] |= bit(square_idx(f + 1, r - 1));
        }
    }
}

static void init_zobrist(void) {
    for (int p = 0; p < 12; ++p)
        for (int sq = 0; sq < 64; ++sq) zobrist_table[p][sq] = rng_rand64();
    for (int i = 0; i < 16; ++i) zobrist_castle[i] = rng_rand64();
    for (int i = 0; i < 65; ++i) zobrist_ep[i] = rng_rand64();
    zobrist_turn = rng_rand64();
}

static uint64_t compute_hash(const Board *b) {
    uint64_t h = 0;
    for (int c = 0; c < 2; ++c) {
        for (int p = 0; p < 6; ++p) {
            U64 bb = b->pieces[c][p];
            while (bb) {
                int sq = pop_lsb(&bb);
                h ^= zobrist_table[p + 6 * c][sq];
            }
        }
    }
    h ^= zobrist_castle[b->castle_rights & 0xF];
    h ^= zobrist_ep[b->ep_square == -1 ? 64 : b->ep_square];
    if (b->side == WHITE) h ^= zobrist_turn;
    return h;
}

static void clear_board(Board *b) {
    memset(b, 0, sizeof(*b));
    b->ep_square = -1;
}

static void update_occupancy(Board *b) {
    b->occ[WHITE] = b->occ[BLACK] = 0;
    for (int p = 0; p < 6; ++p) {
        b->occ[WHITE] |= b->pieces[WHITE][p];
        b->occ[BLACK] |= b->pieces[BLACK][p];
    }
    b->occ_all = b->occ[WHITE] | b->occ[BLACK];
}

static void set_startpos(Board *b) {
    clear_board(b);
    b->pieces[WHITE][ROOK] = bit(0) | bit(7);
    b->pieces[WHITE][KNIGHT] = bit(1) | bit(6);
    b->pieces[WHITE][BISHOP] = bit(2) | bit(5);
    b->pieces[WHITE][QUEEN] = bit(3);
    b->pieces[WHITE][KING] = bit(4);
    b->pieces[WHITE][PAWN] = 0xFF00ull;

    b->pieces[BLACK][ROOK] = bit(56) | bit(63);
    b->pieces[BLACK][KNIGHT] = bit(57) | bit(62);
    b->pieces[BLACK][BISHOP] = bit(58) | bit(61);
    b->pieces[BLACK][QUEEN] = bit(59);
    b->pieces[BLACK][KING] = bit(60);
    b->pieces[BLACK][PAWN] = 0x00FF000000000000ull;

    b->side = WHITE;
    b->castle_rights = 0xF;
    b->ep_square = -1;
    b->halfmove_clock = 0;
    b->fullmove_number = 1;
    update_occupancy(b);
    b->zobrist = compute_hash(b);
}

static int piece_from_char(char c) {
    switch (tolower(c)) {
    case 'p': return PAWN;
    case 'n': return KNIGHT;
    case 'b': return BISHOP;
    case 'r': return ROOK;
    case 'q': return QUEEN;
    case 'k': return KING;
    default: return PIECE_NONE;
    }
}

static char char_from_piece(int piece, int color) {
    const char symbols[6] = {'p', 'n', 'b', 'r', 'q', 'k'};
    char c = symbols[piece];
    return color == WHITE ? toupper(c) : c;
}

static bool parse_fen(Board *b, const char *fen) {
    clear_board(b);
    b->fullmove_number = 1;
    b->halfmove_clock = 0;
    b->ep_square = -1;
    b->castle_rights = 0;

    const char *ptr = fen;
    int sq = 56; // start from a8
    while (*ptr && *ptr != ' ') {
        if (*ptr == '/') {
            sq -= 16;
            ptr++;
            continue;
        }
        if (isdigit((unsigned char)*ptr)) {
            sq += *ptr - '0';
            ptr++;
            continue;
        }
        int piece = piece_from_char(*ptr);
        if (piece == PIECE_NONE) return false;
        int color = isupper((unsigned char)*ptr) ? WHITE : BLACK;
        b->pieces[color][piece] |= bit(sq);
        sq++;
        ptr++;
    }
    if (*ptr != ' ') return false;
    ptr++;

    b->side = (*ptr == 'w') ? WHITE : BLACK;
    while (*ptr && *ptr != ' ') ptr++;
    if (*ptr == ' ') ptr++;

    if (*ptr == '-') {
        ptr++;
    } else {
        while (*ptr && *ptr != ' ') {
            switch (*ptr) {
            case 'K': b->castle_rights |= 1; break;
            case 'Q': b->castle_rights |= 2; break;
            case 'k': b->castle_rights |= 4; break;
            case 'q': b->castle_rights |= 8; break;
            default: return false;
            }
            ptr++;
        }
    }
    if (*ptr == ' ') ptr++;

    if (*ptr == '-') {
        b->ep_square = -1;
        ptr++;
    } else {
        if (ptr[0] >= 'a' && ptr[0] <= 'h' && (ptr[1] == '3' || ptr[1] == '6')) {
            int file = ptr[0] - 'a';
            int rank = ptr[1] - '1';
            b->ep_square = square_idx(file, rank);
        } else {
            return false;
        }
        ptr += 2;
    }
    if (*ptr == ' ') ptr++;
    if (*ptr) {
        b->halfmove_clock = atoi(ptr);
        while (*ptr && *ptr != ' ') ptr++;
    }
    if (*ptr == ' ') {
        b->fullmove_number = atoi(ptr + 1);
    }

    update_occupancy(b);
    b->zobrist = compute_hash(b);
    return true;
}

static void board_to_fen(const Board *b, char *out, size_t out_sz) {
    char buf[128];
    int idx = 0;
    for (int r = 7; r >= 0; --r) {
        int empty = 0;
        for (int f = 0; f < 8; ++f) {
            int sq = square_idx(f, r);
            char symbol = 0;
            for (int c = 0; c < 2; ++c) {
                for (int p = 0; p < 6; ++p) {
                    if (b->pieces[c][p] & bit(sq)) {
                        symbol = char_from_piece(p, c);
                        break;
                    }
                }
            }
            if (symbol) {
                if (empty) {
                    buf[idx++] = '0' + empty;
                    empty = 0;
                }
                buf[idx++] = symbol;
            } else {
                empty++;
            }
        }
        if (empty) buf[idx++] = '0' + empty;
        if (r > 0) buf[idx++] = '/';
    }
    buf[idx++] = ' ';
    buf[idx++] = b->side == WHITE ? 'w' : 'b';
    buf[idx++] = ' ';
    if (b->castle_rights == 0) {
        buf[idx++] = '-';
    } else {
        if (b->castle_rights & 1) buf[idx++] = 'K';
        if (b->castle_rights & 2) buf[idx++] = 'Q';
        if (b->castle_rights & 4) buf[idx++] = 'k';
        if (b->castle_rights & 8) buf[idx++] = 'q';
    }
    buf[idx++] = ' ';
    if (b->ep_square == -1) {
        buf[idx++] = '-';
    } else {
        buf[idx++] = 'a' + file_of(b->ep_square);
        buf[idx++] = '1' + rank_of(b->ep_square);
    }
    idx += snprintf(buf + idx, sizeof(buf) - idx, " %d %d", b->halfmove_clock, b->fullmove_number);
    buf[idx] = '\0';
    snprintf(out, out_sz, "%s", buf);
}

static int piece_on(const Board *b, int sq, int *color_out) {
    for (int c = 0; c < 2; ++c) {
        for (int p = 0; p < 6; ++p) {
            if (b->pieces[c][p] & bit(sq)) {
                if (color_out) *color_out = c;
                return p;
            }
        }
    }
    return PIECE_NONE;
}

static int king_square(const Board *b, int color) {
    U64 bb = b->pieces[color][KING];
    if (bb == 0) return -1;
    return __builtin_ctzll(bb);
}

static U64 sliding_attacks(const Board *b, int sq, const int *dirs, int dir_count) {
    U64 attacks = 0;
    int f = file_of(sq), r = rank_of(sq);
    for (int i = 0; i < dir_count; ++i) {
        int df = dirs[i * 2];
        int dr = dirs[i * 2 + 1];
        int nf = f + df, nr = r + dr;
        while (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
            int nsq = square_idx(nf, nr);
            attacks |= bit(nsq);
            if (b->occ_all & bit(nsq)) break;
            nf += df;
            nr += dr;
        }
    }
    return attacks;
}

static bool is_square_attacked(const Board *b, int sq, int by_color) {
    if (pawn_attacks[by_color ^ 1][sq] & b->pieces[by_color][PAWN]) return true;
    if (knight_attacks[sq] & b->pieces[by_color][KNIGHT]) return true;
    if (king_attacks[sq] & b->pieces[by_color][KING]) return true;

    const int bishop_dirs[8] = {1, 1, 1, -1, -1, 1, -1, -1};
    const int rook_dirs[8] = {1, 0, -1, 0, 0, 1, 0, -1};

    U64 bishops = b->pieces[by_color][BISHOP] | b->pieces[by_color][QUEEN];
    U64 rooks = b->pieces[by_color][ROOK] | b->pieces[by_color][QUEEN];

    int dirs_b[4][2] = {{1, 1}, {1, -1}, {-1, 1}, {-1, -1}};
    for (int i = 0; i < 4; ++i) {
        int nf = file_of(sq) + dirs_b[i][0];
        int nr = rank_of(sq) + dirs_b[i][1];
        while (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
            int nsq = square_idx(nf, nr);
            if (bit(nsq) & bishops) return true;
            if (b->occ_all & bit(nsq)) break;
            nf += dirs_b[i][0];
            nr += dirs_b[i][1];
        }
    }
    int dirs_r[4][2] = {{1, 0}, {-1, 0}, {0, 1}, {0, -1}};
    for (int i = 0; i < 4; ++i) {
        int nf = file_of(sq) + dirs_r[i][0];
        int nr = rank_of(sq) + dirs_r[i][1];
        while (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
            int nsq = square_idx(nf, nr);
            if (bit(nsq) & rooks) return true;
            if (b->occ_all & bit(nsq)) break;
            nf += dirs_r[i][0];
            nr += dirs_r[i][1];
        }
    }
    (void)bishop_dirs;
    (void)rook_dirs;
    return false;
}

static bool make_move(Board *b, Move m, Board *undo) {
    *undo = *b;
    int us = b->side;
    int them = us ^ 1;
    b->halfmove_clock++;
    b->ep_square = -1;

    U64 from_bb = bit(m.from);
    U64 to_bb = bit(m.to);

    b->pieces[us][m.piece] &= ~from_bb;

    if (m.flags & FLAG_ENPASSANT) {
        int cap_sq = us == WHITE ? m.to - 8 : m.to + 8;
        b->pieces[them][PAWN] &= ~bit(cap_sq);
        b->halfmove_clock = 0;
    } else if (m.captured != PIECE_NONE) {
        b->pieces[them][m.captured] &= ~to_bb;
        b->halfmove_clock = 0;
    }

    int placed_piece = (m.flags & FLAG_PROMO) ? m.promotion : m.piece;
    b->pieces[us][placed_piece] |= to_bb;
    if (m.piece == PAWN) b->halfmove_clock = 0;

    if (m.flags & FLAG_CASTLE) {
        if (m.to == 6) { // white king side
            b->pieces[WHITE][ROOK] &= ~bit(7);
            b->pieces[WHITE][ROOK] |= bit(5);
        } else if (m.to == 2) { // white queen side
            b->pieces[WHITE][ROOK] &= ~bit(0);
            b->pieces[WHITE][ROOK] |= bit(3);
        } else if (m.to == 62) { // black king side
            b->pieces[BLACK][ROOK] &= ~bit(63);
            b->pieces[BLACK][ROOK] |= bit(61);
        } else if (m.to == 58) { // black queen side
            b->pieces[BLACK][ROOK] &= ~bit(56);
            b->pieces[BLACK][ROOK] |= bit(59);
        }
    }

    if ((m.flags & FLAG_DOUBLE) && m.piece == PAWN) {
        b->ep_square = us == WHITE ? m.from + 8 : m.from - 8;
    }

    int cr = b->castle_rights;
    if (m.piece == KING) {
        cr &= us == WHITE ? 0xC : 0x3;
    } else if (m.piece == ROOK) {
        if (us == WHITE) {
            if (m.from == 0) cr &= ~2;
            if (m.from == 7) cr &= ~1;
        } else {
            if (m.from == 56) cr &= ~8;
            if (m.from == 63) cr &= ~4;
        }
    }
    if (m.captured == ROOK) {
        if (them == WHITE) {
            if (m.to == 0) cr &= ~2;
            if (m.to == 7) cr &= ~1;
        } else {
            if (m.to == 56) cr &= ~8;
            if (m.to == 63) cr &= ~4;
        }
    }
    b->castle_rights = cr;

    b->side ^= 1;
    if (b->side == WHITE) b->fullmove_number++;

    update_occupancy(b);
    b->zobrist = compute_hash(b);

    int ksq = king_square(b, us);
    if (ksq == -1 || is_square_attacked(b, ksq, b->side)) {
        *b = *undo;
        return false;
    }
    return true;
}

static void generate_pseudo_moves(const Board *b, MoveList *list) {
    list->count = 0;
    int us = b->side;
    int them = us ^ 1;
    U64 pawns = b->pieces[us][PAWN];

    if (us == WHITE) {
        U64 single = (pawns << 8) & ~b->occ_all;
        U64 promo_push = single & RANK_8;
        U64 quiet_push = single & ~RANK_8;
        while (quiet_push) {
            int to = pop_lsb(&quiet_push);
            add_move(list, to - 8, to, PAWN, PIECE_NONE, PIECE_NONE, FLAG_NONE);
        }
        while (promo_push) {
            int to = pop_lsb(&promo_push);
            int from = to - 8;
            add_move(list, from, to, PAWN, PIECE_NONE, QUEEN, FLAG_PROMO);
            add_move(list, from, to, PAWN, PIECE_NONE, ROOK, FLAG_PROMO);
            add_move(list, from, to, PAWN, PIECE_NONE, BISHOP, FLAG_PROMO);
            add_move(list, from, to, PAWN, PIECE_NONE, KNIGHT, FLAG_PROMO);
        }
        U64 double_push = (((pawns & RANK_2) << 8) & ~b->occ_all) << 8 & ~b->occ_all;
        while (double_push) {
            int to = pop_lsb(&double_push);
            add_move(list, to - 16, to, PAWN, PIECE_NONE, PIECE_NONE, FLAG_DOUBLE);
        }
        U64 captures_left = (pawns << 7) & NOT_FILE_H & b->occ[them];
        U64 captures_right = (pawns << 9) & NOT_FILE_A & b->occ[them];
        while (captures_left) {
            int to = pop_lsb(&captures_left);
            int from = to - 7;
            int cap_piece = piece_on(b, to, NULL);
            if (rank_of(to) == 7) {
                add_move(list, from, to, PAWN, cap_piece, QUEEN, FLAG_PROMO | FLAG_CAPTURE);
                add_move(list, from, to, PAWN, cap_piece, ROOK, FLAG_PROMO | FLAG_CAPTURE);
                add_move(list, from, to, PAWN, cap_piece, BISHOP, FLAG_PROMO | FLAG_CAPTURE);
                add_move(list, from, to, PAWN, cap_piece, KNIGHT, FLAG_PROMO | FLAG_CAPTURE);
            } else {
                add_move(list, from, to, PAWN, cap_piece, PIECE_NONE, FLAG_CAPTURE);
            }
        }
        while (captures_right) {
            int to = pop_lsb(&captures_right);
            int from = to - 9;
            int cap_piece = piece_on(b, to, NULL);
            if (rank_of(to) == 7) {
                add_move(list, from, to, PAWN, cap_piece, QUEEN, FLAG_PROMO | FLAG_CAPTURE);
                add_move(list, from, to, PAWN, cap_piece, ROOK, FLAG_PROMO | FLAG_CAPTURE);
                add_move(list, from, to, PAWN, cap_piece, BISHOP, FLAG_PROMO | FLAG_CAPTURE);
                add_move(list, from, to, PAWN, cap_piece, KNIGHT, FLAG_PROMO | FLAG_CAPTURE);
            } else {
                add_move(list, from, to, PAWN, cap_piece, PIECE_NONE, FLAG_CAPTURE);
            }
        }
        if (b->ep_square != -1) {
            U64 ep_bb = bit(b->ep_square);
            U64 ep_left = (pawns << 7) & NOT_FILE_H & ep_bb;
            U64 ep_right = (pawns << 9) & NOT_FILE_A & ep_bb;
            if (ep_left) {
                add_move(list, b->ep_square - 7, b->ep_square, PAWN, PAWN, PIECE_NONE, FLAG_ENPASSANT | FLAG_CAPTURE);
            }
            if (ep_right) {
                add_move(list, b->ep_square - 9, b->ep_square, PAWN, PAWN, PIECE_NONE, FLAG_ENPASSANT | FLAG_CAPTURE);
            }
        }
        // castling
        if ((b->castle_rights & 1) && !(b->occ_all & (bit(5) | bit(6)))) {
            if (!is_square_attacked(b, 4, them) && !is_square_attacked(b, 5, them) && !is_square_attacked(b, 6, them)) {
                add_move(list, 4, 6, KING, PIECE_NONE, PIECE_NONE, FLAG_CASTLE);
            }
        }
        if ((b->castle_rights & 2) && !(b->occ_all & (bit(1) | bit(2) | bit(3)))) {
            if (!is_square_attacked(b, 4, them) && !is_square_attacked(b, 3, them) && !is_square_attacked(b, 2, them)) {
                add_move(list, 4, 2, KING, PIECE_NONE, PIECE_NONE, FLAG_CASTLE);
            }
        }
    } else {
        U64 single = (pawns >> 8) & ~b->occ_all;
        U64 promo_push = single & RANK_1;
        U64 quiet_push = single & ~RANK_1;
        while (quiet_push) {
            int to = pop_lsb(&quiet_push);
            add_move(list, to + 8, to, PAWN, PIECE_NONE, PIECE_NONE, FLAG_NONE);
        }
        while (promo_push) {
            int to = pop_lsb(&promo_push);
            int from = to + 8;
            add_move(list, from, to, PAWN, PIECE_NONE, QUEEN, FLAG_PROMO);
            add_move(list, from, to, PAWN, PIECE_NONE, ROOK, FLAG_PROMO);
            add_move(list, from, to, PAWN, PIECE_NONE, BISHOP, FLAG_PROMO);
            add_move(list, from, to, PAWN, PIECE_NONE, KNIGHT, FLAG_PROMO);
        }
        U64 double_push = (((pawns & RANK_7) >> 8) & ~b->occ_all) >> 8 & ~b->occ_all;
        while (double_push) {
            int to = pop_lsb(&double_push);
            add_move(list, to + 16, to, PAWN, PIECE_NONE, PIECE_NONE, FLAG_DOUBLE);
        }
        U64 captures_left = (pawns >> 9) & NOT_FILE_H & b->occ[them];
        U64 captures_right = (pawns >> 7) & NOT_FILE_A & b->occ[them];
        while (captures_left) {
            int to = pop_lsb(&captures_left);
            int from = to + 9;
            int cap_piece = piece_on(b, to, NULL);
            if (rank_of(to) == 0) {
                add_move(list, from, to, PAWN, cap_piece, QUEEN, FLAG_PROMO | FLAG_CAPTURE);
                add_move(list, from, to, PAWN, cap_piece, ROOK, FLAG_PROMO | FLAG_CAPTURE);
                add_move(list, from, to, PAWN, cap_piece, BISHOP, FLAG_PROMO | FLAG_CAPTURE);
                add_move(list, from, to, PAWN, cap_piece, KNIGHT, FLAG_PROMO | FLAG_CAPTURE);
            } else {
                add_move(list, from, to, PAWN, cap_piece, PIECE_NONE, FLAG_CAPTURE);
            }
        }
        while (captures_right) {
            int to = pop_lsb(&captures_right);
            int from = to + 7;
            int cap_piece = piece_on(b, to, NULL);
            if (rank_of(to) == 0) {
                add_move(list, from, to, PAWN, cap_piece, QUEEN, FLAG_PROMO | FLAG_CAPTURE);
                add_move(list, from, to, PAWN, cap_piece, ROOK, FLAG_PROMO | FLAG_CAPTURE);
                add_move(list, from, to, PAWN, cap_piece, BISHOP, FLAG_PROMO | FLAG_CAPTURE);
                add_move(list, from, to, PAWN, cap_piece, KNIGHT, FLAG_PROMO | FLAG_CAPTURE);
            } else {
                add_move(list, from, to, PAWN, cap_piece, PIECE_NONE, FLAG_CAPTURE);
            }
        }
        if (b->ep_square != -1) {
            U64 ep_bb = bit(b->ep_square);
            U64 ep_left = (pawns >> 9) & NOT_FILE_H & ep_bb;
            U64 ep_right = (pawns >> 7) & NOT_FILE_A & ep_bb;
            if (ep_left) add_move(list, b->ep_square + 9, b->ep_square, PAWN, PAWN, PIECE_NONE, FLAG_ENPASSANT | FLAG_CAPTURE);
            if (ep_right) add_move(list, b->ep_square + 7, b->ep_square, PAWN, PAWN, PIECE_NONE, FLAG_ENPASSANT | FLAG_CAPTURE);
        }
        if ((b->castle_rights & 4) && !(b->occ_all & (bit(61) | bit(62)))) {
            if (!is_square_attacked(b, 60, them) && !is_square_attacked(b, 61, them) && !is_square_attacked(b, 62, them)) {
                add_move(list, 60, 62, KING, PIECE_NONE, PIECE_NONE, FLAG_CASTLE);
            }
        }
        if ((b->castle_rights & 8) && !(b->occ_all & (bit(57) | bit(58) | bit(59)))) {
            if (!is_square_attacked(b, 60, them) && !is_square_attacked(b, 59, them) && !is_square_attacked(b, 58, them)) {
                add_move(list, 60, 58, KING, PIECE_NONE, PIECE_NONE, FLAG_CASTLE);
            }
        }
    }

    U64 knights = b->pieces[us][KNIGHT];
    while (knights) {
        int sq = pop_lsb(&knights);
        U64 targets = knight_attacks[sq] & ~b->occ[us];
        while (targets) {
            int to = pop_lsb(&targets);
            int cap = PIECE_NONE;
            if (b->occ[them] & bit(to)) cap = piece_on(b, to, NULL);
            add_move(list, sq, to, KNIGHT, cap, PIECE_NONE, cap != PIECE_NONE ? FLAG_CAPTURE : FLAG_NONE);
        }
    }

    const int bishop_dirs[8] = {1, 1, 1, -1, -1, 1, -1, -1};
    const int rook_dirs[8] = {1, 0, -1, 0, 0, 1, 0, -1};

    U64 bishops = b->pieces[us][BISHOP];
    while (bishops) {
        int sq = pop_lsb(&bishops);
        U64 targets = sliding_attacks(b, sq, bishop_dirs, 4) & ~b->occ[us];
        while (targets) {
            int to = pop_lsb(&targets);
            int cap = PIECE_NONE;
            if (b->occ[them] & bit(to)) cap = piece_on(b, to, NULL);
            add_move(list, sq, to, BISHOP, cap, PIECE_NONE, cap != PIECE_NONE ? FLAG_CAPTURE : FLAG_NONE);
        }
    }

    U64 rooks = b->pieces[us][ROOK];
    while (rooks) {
        int sq = pop_lsb(&rooks);
        U64 targets = sliding_attacks(b, sq, rook_dirs, 4) & ~b->occ[us];
        while (targets) {
            int to = pop_lsb(&targets);
            int cap = PIECE_NONE;
            if (b->occ[them] & bit(to)) cap = piece_on(b, to, NULL);
            add_move(list, sq, to, ROOK, cap, PIECE_NONE, cap != PIECE_NONE ? FLAG_CAPTURE : FLAG_NONE);
        }
    }

    U64 queens = b->pieces[us][QUEEN];
    while (queens) {
        int sq = pop_lsb(&queens);
        U64 targets = (sliding_attacks(b, sq, bishop_dirs, 4) | sliding_attacks(b, sq, rook_dirs, 4)) & ~b->occ[us];
        while (targets) {
            int to = pop_lsb(&targets);
            int cap = PIECE_NONE;
            if (b->occ[them] & bit(to)) cap = piece_on(b, to, NULL);
            add_move(list, sq, to, QUEEN, cap, PIECE_NONE, cap != PIECE_NONE ? FLAG_CAPTURE : FLAG_NONE);
        }
    }

    int ksq = king_square(b, us);
    if (ksq != -1) {
        U64 targets = king_attacks[ksq] & ~b->occ[us];
        while (targets) {
            int to = pop_lsb(&targets);
            int cap = PIECE_NONE;
            if (b->occ[them] & bit(to)) cap = piece_on(b, to, NULL);
            add_move(list, ksq, to, KING, cap, PIECE_NONE, cap != PIECE_NONE ? FLAG_CAPTURE : FLAG_NONE);
        }
    }
}

static void generate_legal_moves(const Board *b, MoveList *legal) {
    MoveList pseudo;
    generate_pseudo_moves(b, &pseudo);
    legal->count = 0;
    for (int i = 0; i < pseudo.count; ++i) {
        Board tmp, undo;
        tmp = *b;
        if (make_move(&tmp, pseudo.moves[i], &undo)) {
            legal->moves[legal->count++] = pseudo.moves[i];
        }
    }
}

static int evaluate(const Board *b) {
    int mg_score = 0, eg_score = 0, phase = 0;
    for (int c = 0; c < 2; ++c) {
        int sign = (c == WHITE) ? 1 : -1;
        for (int p = PAWN; p <= KING; ++p) {
            U64 bb = b->pieces[c][p];
            while (bb) {
                int sq = pop_lsb(&bb);
                int idx = c == WHITE ? sq : mirror_sq(sq);
                mg_score += sign * (piece_value[p] + pst_mid[p][idx]);
                eg_score += sign * (piece_value[p] + pst_end[p][idx]);
                phase += phase_value[p];
            }
        }
    }
    if (phase > 24) phase = 24;
    int score = (mg_score * phase + eg_score * (24 - phase)) / 24;
    return b->side == WHITE ? score : -score;
}

static int score_move(const Move *m) {
    int score = 0;
    if (m->flags & FLAG_CAPTURE) {
        score = 1000 + mvv_lva[m->captured][m->piece];
    } else if (m->flags & FLAG_PROMO) {
        score = 800 + piece_value[m->promotion];
    } else if (m->flags & FLAG_CASTLE) {
        score = 50;
    } else if (m->flags & FLAG_DOUBLE) {
        score = 10;
    }
    return score;
}

static int to_tt_score(int score, int ply) {
    if (score > MATE_BOUND) return score + ply;
    if (score < -MATE_BOUND) return score - ply;
    return score;
}

static int from_tt_score(int score, int ply) {
    if (score > MATE_BOUND) return score - ply;
    if (score < -MATE_BOUND) return score + ply;
    return score;
}

static void tt_store(uint64_t key, int depth, int score, int flag, Move best, int ply) {
    uint32_t idx = key & (TT_SIZE - 1);
    tt[idx].key = key;
    tt[idx].depth = depth;
    tt[idx].score = to_tt_score(score, ply);
    tt[idx].best = best;
    tt[idx].flag = flag;
}

static bool tt_probe(uint64_t key, int depth, int alpha, int beta, int *score, Move *best, int ply) {
    uint32_t idx = key & (TT_SIZE - 1);
    TTEntry *e = &tt[idx];
    if (e->key == key) {
        *best = e->best;
        if (e->depth >= depth) {
            int s = from_tt_score(e->score, ply);
            if (e->flag == TT_EXACT) {
                *score = s;
                return true;
            } else if (e->flag == TT_ALPHA && s <= alpha) {
                *score = alpha;
                return true;
            } else if (e->flag == TT_BETA && s >= beta) {
                *score = beta;
                return true;
            }
        }
    }
    return false;
}

static bool time_up(SearchCtx *ctx) {
    if (ctx->time_limit_ms == 0) return false;
    return now_ms() - ctx->start_time_ms >= ctx->time_limit_ms;
}

static int quiesce(Board *b, SearchCtx *ctx, int alpha, int beta, int ply) {
    if (time_up(ctx)) return 0;
    ctx->nodes++;
    int stand_pat = evaluate(b);
    int in_check = is_square_attacked(b, king_square(b, b->side), b->side ^ 1);
    if (stand_pat >= beta && !in_check) return beta;
    if (stand_pat > alpha) alpha = stand_pat;

    MoveList pseudo;
    generate_pseudo_moves(b, &pseudo);
    for (int i = 0; i < pseudo.count; ++i) {
        Move m = pseudo.moves[i];
        if (!(m.flags & (FLAG_CAPTURE | FLAG_PROMO | FLAG_ENPASSANT)) && !in_check) continue;
        Board tmp, undo;
        tmp = *b;
        if (!make_move(&tmp, m, &undo)) continue;
        int score = -quiesce(&tmp, ctx, -beta, -alpha, ply + 1);
        if (score >= beta) return beta;
        if (score > alpha) alpha = score;
    }
    return alpha;
}

static int alpha_beta(Board *b, SearchCtx *ctx, int depth, int alpha, int beta, int ply) {
    if (time_up(ctx)) return 0;
    if (depth == 0) return quiesce(b, ctx, alpha, beta, ply);

    int tt_score;
    Move tt_move = {0};
    if (tt_probe(b->zobrist, depth, alpha, beta, &tt_score, &tt_move, ply)) return tt_score;

    MoveList moves;
    generate_legal_moves(b, &moves);
    if (moves.count == 0) {
        int in_check = is_square_attacked(b, king_square(b, b->side), b->side ^ 1);
        if (in_check) return -MATE_SCORE + ply;
        return 0;
    }

    // simple move ordering by score
    int move_scores[MAX_MOVES];
    for (int i = 0; i < moves.count; ++i) {
        move_scores[i] = score_move(&moves.moves[i]);
        if (moves.moves[i].from == tt_move.from && moves.moves[i].to == tt_move.to &&
            moves.moves[i].promotion == tt_move.promotion && moves.moves[i].piece == tt_move.piece)
            move_scores[i] += 2000;
    }
    for (int i = 0; i < moves.count; ++i) {
        for (int j = i + 1; j < moves.count; ++j) {
            if (move_scores[j] > move_scores[i]) {
                Move tmpm = moves.moves[i];
                moves.moves[i] = moves.moves[j];
                moves.moves[j] = tmpm;
                int ts = move_scores[i];
                move_scores[i] = move_scores[j];
                move_scores[j] = ts;
            }
        }
    }

    Move best_move = moves.moves[0];
    int best_score = -INF;
    int alpha_orig = alpha;
    for (int i = 0; i < moves.count; ++i) {
        Board tmp, undo;
        tmp = *b;
        if (!make_move(&tmp, moves.moves[i], &undo)) continue;
        ctx->nodes++;
        int score = -alpha_beta(&tmp, ctx, depth - 1, -beta, -alpha, ply + 1);
        if (time_up(ctx)) return 0;
        if (score > best_score) {
            best_score = score;
            best_move = moves.moves[i];
        }
        if (score > alpha) {
            alpha = score;
        }
        if (alpha >= beta) {
            tt_store(b->zobrist, depth, beta, TT_BETA, moves.moves[i], ply);
            return beta;
        }
    }
    int flag = TT_EXACT;
    if (best_score <= alpha_orig) flag = TT_ALPHA;
    else if (best_score >= beta) flag = TT_BETA;
    tt_store(b->zobrist, depth, best_score, flag, best_move, ply);
    return best_score;
}

static int search_root(Board *b, SearchCtx *ctx, int depth, Move *best_out) {
    MoveList moves;
    generate_legal_moves(b, &moves);
    int alpha = -INF, beta = INF;
    int best_score = -INF;
    Move best_move = {0};

    if (moves.count == 0) {
        int in_check = is_square_attacked(b, king_square(b, b->side), b->side ^ 1);
        if (best_out) *best_out = best_move;
        return in_check ? -MATE_SCORE : 0;
    }

    int move_scores[MAX_MOVES];
    for (int i = 0; i < moves.count; ++i) {
        move_scores[i] = score_move(&moves.moves[i]);
    }
    for (int i = 0; i < moves.count; ++i) {
        for (int j = i + 1; j < moves.count; ++j) {
            if (move_scores[j] > move_scores[i]) {
                Move tmp = moves.moves[i];
                moves.moves[i] = moves.moves[j];
                moves.moves[j] = tmp;
                int ts = move_scores[i];
                move_scores[i] = move_scores[j];
                move_scores[j] = ts;
            }
        }
    }

    for (int i = 0; i < moves.count; ++i) {
        Board tmp, undo;
        tmp = *b;
        if (!make_move(&tmp, moves.moves[i], &undo)) continue;
        ctx->nodes++;
        int score = -alpha_beta(&tmp, ctx, depth - 1, -beta, -alpha, 1);
        if (time_up(ctx)) break;
        if (score > best_score) {
            best_score = score;
            best_move = moves.moves[i];
        }
        if (score > alpha) alpha = score;
    }

    if (best_out) *best_out = best_move;
    return best_score;
}

static int iterative_deepening(Board *b, int max_depth, uint64_t time_ms, Move *best_move, uint64_t *nodes_out) {
    SearchCtx ctx = {0};
    ctx.start_time_ms = now_ms();
    ctx.time_limit_ms = time_ms;
    ctx.nodes = 0;
    int best_score = 0;
    for (int depth = 1; depth <= max_depth; ++depth) {
        int score = search_root(b, &ctx, depth, best_move);
        if (time_up(&ctx)) break;
        best_score = score;
    }
    if (nodes_out) *nodes_out = ctx.nodes;
    return best_score;
}

static void move_to_str(const Move *m, char *out) {
    out[0] = 'a' + file_of(m->from);
    out[1] = '1' + rank_of(m->from);
    out[2] = 'a' + file_of(m->to);
    out[3] = '1' + rank_of(m->to);
    if (m->flags & FLAG_PROMO) {
        char pc = 'q';
        switch (m->promotion) {
        case QUEEN: pc = 'q'; break;
        case ROOK: pc = 'r'; break;
        case BISHOP: pc = 'b'; break;
        case KNIGHT: pc = 'n'; break;
        default: break;
        }
        out[4] = pc;
        out[5] = '\0';
    } else {
        out[4] = '\0';
    }
}

static bool parse_move(const Board *b, const char *str, Move *out) {
    if (strlen(str) < 4) return false;
    int from_file = str[0] - 'a';
    int from_rank = str[1] - '1';
    int to_file = str[2] - 'a';
    int to_rank = str[3] - '1';
    if (from_file < 0 || from_file > 7 || to_file < 0 || to_file > 7 || from_rank < 0 || from_rank > 7 || to_rank < 0 || to_rank > 7)
        return false;
    int promo_piece = PIECE_NONE;
    if (strlen(str) == 5) {
        switch (tolower(str[4])) {
        case 'q': promo_piece = QUEEN; break;
        case 'r': promo_piece = ROOK; break;
        case 'b': promo_piece = BISHOP; break;
        case 'n': promo_piece = KNIGHT; break;
        default: return false;
        }
    }
    int from = square_idx(from_file, from_rank);
    int to = square_idx(to_file, to_rank);
    MoveList legal;
    generate_legal_moves(b, &legal);
    for (int i = 0; i < legal.count; ++i) {
        Move m = legal.moves[i];
        if (m.from == from && m.to == to) {
            if ((m.flags & FLAG_PROMO) && promo_piece != PIECE_NONE) {
                if (m.promotion != promo_piece) continue;
            } else if ((m.flags & FLAG_PROMO) && promo_piece == PIECE_NONE) {
                continue;
            }
            *out = m;
            return true;
        }
    }
    return false;
}

static uint64_t perft(Board *b, int depth) {
    if (depth == 0) return 1;
    MoveList legal;
    generate_legal_moves(b, &legal);
    if (depth == 1) return legal.count;
    uint64_t nodes = 0;
    for (int i = 0; i < legal.count; ++i) {
        Board tmp, undo;
        tmp = *b;
        if (!make_move(&tmp, legal.moves[i], &undo)) continue;
        nodes += perft(&tmp, depth - 1);
    }
    return nodes;
}

static void print_legal_moves(const Board *b) {
    MoveList legal;
    generate_legal_moves(b, &legal);
    printf("legal");
    for (int i = 0; i < legal.count; ++i) {
        char buf[6];
        move_to_str(&legal.moves[i], buf);
        printf(" %s", buf);
    }
    printf("\n");
}

typedef struct {
    int skill;
    int max_depth;
    int move_time_ms;
} EngineOptions;

static bool apply_move_str(Board *b, const char *move_str) {
    Move m;
    Board undo;
    if (!parse_move(b, move_str, &m)) return false;
    return make_move(b, m, &undo);
}

static void set_position(Board *b, const char *cmd) {
    if (strncmp(cmd, "startpos", 8) == 0) {
        set_startpos(b);
        cmd += 8;
    } else if (strncmp(cmd, "fen", 3) == 0) {
        cmd += 3;
        while (*cmd == ' ') cmd++;
        char fen_buf[128] = {0};
        int idx = 0;
        while (*cmd && strncmp(cmd, " moves", 6) != 0 && idx < (int)sizeof(fen_buf) - 1) {
            fen_buf[idx++] = *cmd++;
        }
        fen_buf[idx] = '\0';
        if (!parse_fen(b, fen_buf)) {
            fprintf(stderr, "info string invalid FEN\n");
            set_startpos(b);
        }
    } else {
        set_startpos(b);
    }
    const char *moves_ptr = strstr(cmd, "moves");
    if (moves_ptr) {
        moves_ptr += 5;
        while (*moves_ptr) {
            while (*moves_ptr == ' ') moves_ptr++;
            if (*moves_ptr == '\0') break;
            char mstr[6] = {0};
            int idx = 0;
            while (*moves_ptr && *moves_ptr != ' ' && idx < 5) {
                mstr[idx++] = *moves_ptr++;
            }
            mstr[idx] = '\0';
            if (idx >= 4) {
                if (!apply_move_str(b, mstr)) {
                    fprintf(stderr, "info string illegal move in position: %s\n", mstr);
                    break;
                }
            }
        }
    }
    b->zobrist = compute_hash(b);
}

static void handle_go(Board *b, EngineOptions *opts, const char *cmd) {
    int depth = opts->max_depth;
    int movetime = opts->move_time_ms;
    const char *p = cmd;
    while (*p) {
        if (strncmp(p, "depth", 5) == 0) {
            depth = atoi(p + 6);
        } else if (strncmp(p, "movetime", 8) == 0) {
            movetime = atoi(p + 9);
        }
        p++;
    }
    MoveList legal;
    generate_legal_moves(b, &legal);
    if (legal.count == 0) {
        printf("bestmove 0000\n");
        return;
    }
    Move best = {0};
    uint64_t nodes = 0;
    uint64_t start = now_ms();
    int score = iterative_deepening(b, depth, movetime, &best, &nodes);
    uint64_t elapsed = now_ms() - start;
    int mate = 0;
    if (score > MATE_BOUND) mate = (MATE_SCORE - score + 1) / 2;
    else if (score < -MATE_BOUND) mate = (-MATE_SCORE - score + 1) / 2;
    if (mate) {
        printf("info depth %d score mate %d nodes %" PRIu64 " time %" PRIu64 "\n", depth, mate, nodes, elapsed);
    } else {
        printf("info depth %d score cp %d nodes %" PRIu64 " time %" PRIu64 "\n", depth, score, nodes, elapsed);
    }
    char buf[6];
    move_to_str(&best, buf);
    printf("bestmove %s\n", buf);
}

static void uci_loop(void) {
    Board board;
    EngineOptions opts = {.skill = 5, .max_depth = 6, .move_time_ms = 2000};
    set_startpos(&board);
    char line[512];
    while (fgets(line, sizeof(line), stdin)) {
        size_t len = strlen(line);
        if (len && line[len - 1] == '\n') line[len - 1] = '\0';
        if (line[0] == '\0') continue;
        if (strncmp(line, "uci", 3) == 0) {
            printf("id name Codex Engine\n");
            printf("id author OpenAI Codex\n");
            printf("option name SkillLevel type spin default %d min 1 max 10\n", opts.skill);
            printf("option name MaxDepth type spin default %d min 1 max 12\n", opts.max_depth);
            printf("option name MoveTime type spin default %d min 100 max 10000\n", opts.move_time_ms);
            printf("uciok\n");
        } else if (strncmp(line, "isready", 7) == 0) {
            printf("readyok\n");
        } else if (strncmp(line, "ucinewgame", 10) == 0) {
            set_startpos(&board);
            memset(tt, 0, sizeof(tt));
        } else if (strncmp(line, "position", 8) == 0) {
            set_position(&board, line + 9);
        } else if (strncmp(line, "go", 2) == 0) {
            handle_go(&board, &opts, line + 2);
        } else if (strncmp(line, "setoption", 9) == 0) {
            if (strstr(line, "SkillLevel")) {
                int val = atoi(strrchr(line, ' ') + 1);
                if (val < 1) val = 1;
                if (val > 10) val = 10;
                opts.skill = val;
                opts.max_depth = 3 + val / 2;
            } else if (strstr(line, "MaxDepth")) {
                opts.max_depth = atoi(strrchr(line, ' ') + 1);
            } else if (strstr(line, "MoveTime")) {
                opts.move_time_ms = atoi(strrchr(line, ' ') + 1);
            }
        } else if (strncmp(line, "perft", 5) == 0) {
            int depth = atoi(line + 6);
            uint64_t nodes = perft(&board, depth);
            printf("nodes %" PRIu64 "\n", nodes);
        } else if (strncmp(line, "legal", 5) == 0) {
            print_legal_moves(&board);
        } else if (strncmp(line, "fen", 3) == 0) {
            char fen[128];
            board_to_fen(&board, fen, sizeof(fen));
            printf("fen %s\n", fen);
        } else if (strncmp(line, "check", 5) == 0) {
            int in_check = is_square_attacked(&board, king_square(&board, board.side), board.side ^ 1);
            printf("check %d\n", in_check);
        } else if (strncmp(line, "quit", 4) == 0) {
            break;
        }
        fflush(stdout);
    }
}

int main(void) {
    init_attack_tables();
    init_zobrist();
    uci_loop();
    return 0;
}
